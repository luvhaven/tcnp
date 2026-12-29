/**
 * Meeting attendance, as the browser sees it.
 *
 * Meetings are held for a Team, an Oscar (a unit) or everyone, in person,
 * online or both. The rules live in the database
 * (20261214120000_meeting_attendance.sql); this file holds the types, the
 * plain helpers that mirror those rules for display, and one wrapper per
 * database function.
 *
 * Nothing here polls or subscribes. Before the migration is applied the list
 * read answers null and the page shows a "not available yet" notice.
 */

import { format, isSameDay } from 'date-fns'
import { createClient } from '@/lib/supabase/client'
import { UserFacingError } from '@/lib/notify'
import { isMissingPlatformFunction } from '@/lib/platform-controls'
import { OFFICER_TEAMS } from '@/lib/utils'

// ─── Types ──────────────────────────────────────────────────────────────────
export type MeetingAudienceKind = 'general' | 'team' | 'oscar'
export type MeetingMode = 'in_person' | 'online' | 'hybrid'
export type MeetingPlatform = 'zoom' | 'google_meet' | 'other'
export type MeetingStatus = 'scheduled' | 'closed' | 'cancelled'
/** 'joined' = tapped Join in the app, not yet confirmed by an organiser. */
export type AttendanceStatus = 'present' | 'late' | 'joined' | 'excused'
export type AttendanceChannel = 'in_person' | 'online'
export type AttendanceMethod = 'code' | 'join_link' | 'marked'
export type AttendanceMark = 'present' | 'late' | 'excused' | 'remove'

export type MeetingAttendance = {
  status: AttendanceStatus
  channel: AttendanceChannel | null
  method: AttendanceMethod
  checked_in_at: string
  note?: string | null
}

export type MeetingCounts = {
  expected: number
  present: number
  late: number
  joined: number
  excused: number
  /** Expected with no row: "not yet" while the register is open, "absent" once closed. */
  absent: number
}

export type Meeting = {
  id: string
  title: string
  audience_kind: MeetingAudienceKind
  audience_value: string | null
  /** The unit's own name for an Oscar meeting. */
  audience_label: string | null
  mode: MeetingMode
  platform: MeetingPlatform | null
  join_url: string | null
  venue: string | null
  starts_at: string
  ends_at: string
  status: MeetingStatus
  notes: string | null
  closed_at: string | null
  can_organise: boolean
  expected: boolean
  my_attendance: MeetingAttendance | null
  /** Organisers only. */
  counts: MeetingCounts | null
}

export type OrganiseOptions = {
  general: boolean
  teams: string[]
  units: { slug: string; name: string }[]
}

export type MyMeetings = { meetings: Meeting[]; organise: OrganiseOptions }

export type RegisterOfficer = {
  user_id: string
  full_name: string | null
  team: string | null
  oscar: string | null
  photo_url: string | null
  /** False for someone who attended without being on the expected list. */
  expected: boolean
  attendance: MeetingAttendance | null
}

export type MeetingRegister = {
  meeting: Meeting & { check_in_code: string }
  counts: MeetingCounts
  officers: RegisterOfficer[]
  /** Only on the answer to "confirm all who joined online". */
  confirmed?: number
}

export type AttendanceSummary = {
  days: number
  expected: number
  attended: number
  late: number
  excused: number
  unconfirmed: number
}

export type MeetingDetails = {
  title: string
  mode: MeetingMode
  starts_at: string
  ends_at: string
  platform: MeetingPlatform | null
  join_url: string | null
  venue: string | null
  notes: string | null
}

export type NewMeeting = MeetingDetails & { audience_kind: MeetingAudienceKind; audience_value: string | null }

export type CheckInResult =
  | { ok: true; already: boolean; status: 'present' | 'late'; channel: AttendanceChannel }
  | { ok: false; reason: 'wrong_code'; attempts_left: number }

export const MY_MEETINGS_QUERY_KEY = ['meetings', 'mine'] as const
export const MEETING_SUMMARY_QUERY_KEY = ['meetings', 'summary'] as const
export const meetingRegisterKey = (meetingId: string) => ['meetings', 'register', meetingId] as const

// ─── The rules, mirrored for display (the database is the authority) ───────
export const CHECK_IN_OPENS_MINUTES_BEFORE = 30
export const CHECK_IN_CLOSES_MINUTES_AFTER_END = 60
export const LATE_AFTER_MINUTES = 15
export const MAX_CODE_ATTEMPTS = 5
export const CHECK_IN_CODE_LENGTH = 6
/** No I, O, 0 or 1. */
export const CHECK_IN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const MINUTE = 60_000
const time = (value: string | number | Date) => new Date(value).getTime()

export function checkInOpensAt(meeting: Pick<Meeting, 'starts_at'>): Date {
  return new Date(time(meeting.starts_at) - CHECK_IN_OPENS_MINUTES_BEFORE * MINUTE)
}

export function checkInClosesAt(meeting: Pick<Meeting, 'ends_at'>): Date {
  return new Date(time(meeting.ends_at) + CHECK_IN_CLOSES_MINUTES_AFTER_END * MINUTE)
}

export type CheckInWindow = 'cancelled' | 'closed' | 'not_open' | 'open' | 'ended'

/** Where a meeting stands for self check-in at `now`. */
export function checkInWindow(meeting: Pick<Meeting, 'starts_at' | 'ends_at' | 'status'>, now: number | Date = Date.now()): CheckInWindow {
  if (meeting.status === 'cancelled') return 'cancelled'
  if (meeting.status === 'closed') return 'closed'
  const at = time(now)
  if (at < checkInOpensAt(meeting).getTime()) return 'not_open'
  if (at > checkInClosesAt(meeting).getTime()) return 'ended'
  return 'open'
}

/** Present, or late when more than 15 minutes after the start. */
export function arrivalStatus(startsAt: string, at: number | Date | string = Date.now()): 'present' | 'late' {
  return time(at) > time(startsAt) + LATE_AFTER_MINUTES * MINUTE ? 'late' : 'present'
}

/** True while a meeting still belongs under "Now and coming up". */
export function isCurrentMeeting(meeting: Pick<Meeting, 'starts_at' | 'ends_at' | 'status'>, now: number | Date = Date.now()): boolean {
  const state = checkInWindow(meeting, now)
  return state === 'not_open' || state === 'open'
}

/** What the officer typed, as the database compares it. */
export function normaliseCheckInCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, CHECK_IN_CODE_LENGTH)
}

export function isCompleteCheckInCode(input: string): boolean {
  return normaliseCheckInCode(input).length === CHECK_IN_CODE_LENGTH
}

export function modeHasOnline(mode: MeetingMode): boolean {
  return mode === 'online' || mode === 'hybrid'
}

export function modeHasVenue(mode: MeetingMode): boolean {
  return mode === 'in_person' || mode === 'hybrid'
}

// ─── Labels ─────────────────────────────────────────────────────────────────
export const MEETING_MODE_LABELS: Record<MeetingMode, string> = {
  in_person: 'In person',
  online: 'Online',
  hybrid: 'In person and online',
}

export const MEETING_PLATFORM_LABELS: Record<MeetingPlatform, string> = {
  zoom: 'Zoom',
  google_meet: 'Google Meet',
  other: 'Online',
}

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  late: 'Late',
  joined: 'Joined online, not confirmed',
  excused: 'Excused',
}

export const ATTENDANCE_CHANNEL_LABELS: Record<AttendanceChannel, string> = {
  in_person: 'In the hall',
  online: 'Online',
}

export const ATTENDANCE_METHOD_LABELS: Record<AttendanceMethod, string> = {
  code: 'Code',
  join_link: 'Join button',
  marked: 'Marked by an organiser',
}

/** "Present, in the hall", "Late, online", "Excused". */
export function attendanceLabel(attendance: Pick<MeetingAttendance, 'status' | 'channel'>): string {
  if ((attendance.status === 'present' || attendance.status === 'late') && attendance.channel) {
    return `${ATTENDANCE_STATUS_LABELS[attendance.status]}, ${ATTENDANCE_CHANNEL_LABELS[attendance.channel].toLowerCase()}`
  }
  return ATTENDANCE_STATUS_LABELS[attendance.status]
}

/** No row yet: "Not yet" while the register is open, "Absent" once it is closed. */
export function noAttendanceLabel(status: MeetingStatus): string {
  return status === 'closed' ? 'Absent' : 'Not yet'
}

/**
 * What an officer sees for their own attendance at a meeting, or null when
 * there is nothing to say yet (an upcoming meeting they have not checked in to).
 */
export function myAttendanceLabel(meeting: Pick<Meeting, 'starts_at' | 'ends_at' | 'status' | 'my_attendance' | 'expected'>, now: number | Date = Date.now()): string | null {
  if (meeting.status === 'cancelled') return 'Cancelled'
  if (meeting.my_attendance) return attendanceLabel(meeting.my_attendance)
  if (!meeting.expected) return null
  const state = checkInWindow(meeting, now)
  return state === 'closed' || state === 'ended' ? 'Absent' : null
}

/** Who the meeting is for, with the names the rest of the app uses. */
export function meetingAudienceLabel(meeting: Pick<Meeting, 'audience_kind' | 'audience_value' | 'audience_label'>): string {
  if (meeting.audience_kind === 'general') return 'General'
  if (meeting.audience_kind === 'team') {
    return OFFICER_TEAMS.find(team => team.value === meeting.audience_value)?.label ?? 'Team'
  }
  return meeting.audience_label || 'Unit'
}

/** "Main Hall", "Zoom", or "Main Hall and Zoom". */
export function meetingWhere(meeting: Pick<Meeting, 'mode' | 'platform' | 'venue'>): string {
  const online = modeHasOnline(meeting.mode) ? MEETING_PLATFORM_LABELS[meeting.platform ?? 'other'] : null
  const venue = modeHasVenue(meeting.mode) ? (meeting.venue?.trim() || 'In person') : null
  return [venue, online].filter(Boolean).join(' and ')
}

/** "Mon 14 Dec, 20:00 – 21:00" in the viewer's own time zone. */
export function formatMeetingTime(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt), end = new Date(endsAt)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return ''
  const from = format(start, 'EEE d MMM, HH:mm')
  return isSameDay(start, end) ? `${from} – ${format(end, 'HH:mm')}` : `${from} – ${format(end, 'EEE d MMM, HH:mm')}`
}

export function formatClock(value: string | Date): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : format(date, 'HH:mm')
}

// ─── Form helpers ───────────────────────────────────────────────────────────
/** An ISO time as the value of an <input type="datetime-local">, in local time. */
export function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : format(date, "yyyy-MM-dd'T'HH:mm")
}

/** The other way: what the officer picked, as an ISO time, or null when blank. */
export function fromLocalInputValue(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day, hour, minute)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** True for a web address the database will accept as a meeting link. */
export function isMeetingLink(value: string): boolean {
  const trimmed = value.trim()
  if (!/^https?:\/\/\S+$/i.test(trimmed) || trimmed.length > 500) return false
  try {
    const url = new URL(trimmed)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

/** A link is opened only when it is a plain web address. */
export function safeMeetingLink(value: string | null | undefined): string | null {
  return value && isMeetingLink(value) ? value.trim() : null
}

/** Zoom or Google Meet when the link says so, so the organiser need not choose twice. */
export function platformFromLink(value: string): MeetingPlatform | null {
  if (!isMeetingLink(value)) return null
  const host = new URL(value.trim()).hostname.toLowerCase()
  if (host === 'zoom.us' || host.endsWith('.zoom.us')) return 'zoom'
  if (host === 'meet.google.com') return 'google_meet'
  return 'other'
}

/** The first thing wrong with the form, in the words the database would use, or null. */
export function meetingDetailsProblem(details: MeetingDetails, now: number = Date.now()): string | null {
  const title = details.title.trim()
  if (!title) return 'Give the meeting a title.'
  if (title.length > 120) return 'Keep the title to 120 characters or fewer.'
  if (!details.starts_at || !details.ends_at) return 'Choose when the meeting starts and ends.'
  const start = time(details.starts_at), end = time(details.ends_at)
  if (Number.isNaN(start) || Number.isNaN(end)) return 'Choose when the meeting starts and ends.'
  if (end <= start) return 'The meeting must end after it starts.'
  if (end - start > 24 * 60 * MINUTE) return 'A meeting cannot last longer than 24 hours.'
  if (start < now - 60 * 24 * 60 * MINUTE) return 'A meeting cannot be recorded more than 60 days after it started.'
  if (modeHasOnline(details.mode)) {
    if (!details.platform) return 'Choose where the online meeting is held: Zoom, Google Meet or another service.'
    if (details.join_url?.trim() && !isMeetingLink(details.join_url)) return 'The meeting link must be a web address that starts with https:// or http://.'
  }
  if (modeHasVenue(details.mode) && !details.venue?.trim()) return 'Say where the meeting is held.'
  return null
}

// ─── Register helpers ───────────────────────────────────────────────────────
export type RegisterFilter = 'all' | 'present' | 'late' | 'joined' | 'excused' | 'none'

export const REGISTER_FILTERS: { value: RegisterFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'joined', label: 'Joined' },
  { value: 'excused', label: 'Excused' },
  { value: 'none', label: 'Not yet' },
]

/**
 * The register narrowed by status and by a name search. `keep` holds officers
 * marked just now: they stay in their place under a status filter, so the next
 * row does not slide under the thumb.
 */
export function filterRegister(officers: readonly RegisterOfficer[], filter: RegisterFilter, search = '', keep?: ReadonlySet<string>): RegisterOfficer[] {
  const term = search.trim().toLowerCase()
  return officers.filter(officer => {
    if (keep?.has(officer.user_id)) return true
    if (filter === 'none' ? officer.attendance !== null : filter !== 'all' && officer.attendance?.status !== filter) return false
    return !term || (officer.full_name ?? '').toLowerCase().includes(term)
  })
}

/** A mark the organiser made that the database has not answered yet. */
export type PendingMark = { mark: AttendanceMark; channel: AttendanceChannel | null; at: string }

/** The register as it will be once the marks still being saved are in. */
export function withPendingMarks(register: MeetingRegister, pending: Readonly<Record<string, PendingMark>>): MeetingRegister {
  if (!Object.keys(pending).length) return register
  const counts = { ...register.counts }
  const officers = register.officers.map(officer => {
    const change = pending[officer.user_id]
    if (!change) return officer
    const before = officer.attendance?.status, after = change.mark === 'remove' ? undefined : change.mark
    if (before) counts[before] -= 1
    else if (officer.expected) counts.absent -= 1
    if (after) counts[after] += 1
    else if (officer.expected) counts.absent += 1
    return {
      ...officer,
      attendance: after ? { status: after, channel: change.channel, method: 'marked' as const, checked_in_at: officer.attendance?.checked_in_at || change.at } : null,
    }
  })
  return { ...register, counts, officers }
}

/** How many people each filter would show. */
export function registerFilterCounts(officers: readonly RegisterOfficer[]): Record<RegisterFilter, number> {
  const counts: Record<RegisterFilter, number> = { all: officers.length, present: 0, late: 0, joined: 0, excused: 0, none: 0 }
  for (const officer of officers) counts[officer.attendance?.status ?? 'none']++
  return counts
}

/** Whole-number percentage, or null when nothing was expected. */
export function attendancePercentage(attended: number, expected: number): number | null {
  if (!Number.isFinite(attended) || !Number.isFinite(expected) || expected <= 0) return null
  return Math.min(100, Math.max(0, Math.round((attended / expected) * 100)))
}

/** "7 of 9 meetings (78%)" for the last 90 days. */
export function attendanceSummaryLine(summary: Pick<AttendanceSummary, 'attended' | 'expected'>): string {
  const percentage = attendancePercentage(summary.attended, summary.expected)
  if (percentage === null) return 'No meetings yet'
  return `${summary.attended} of ${summary.expected} ${summary.expected === 1 ? 'meeting' : 'meetings'} (${percentage}%)`
}

/** One CSV cell. A leading =, +, - or @ is defused so a spreadsheet does not run it. */
export function csvCell(value: unknown): string {
  let text = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The register as a CSV file: one line per officer, absentees included. */
export function registerToCsv(
  register: MeetingRegister,
  options: { teamLabel?: (team: string | null) => string; unitLabel?: (oscar: string | null) => string } = {},
): string {
  const { meeting } = register
  const teamLabel = options.teamLabel ?? (team => OFFICER_TEAMS.find(entry => entry.value === team)?.label ?? '')
  const unitLabel = options.unitLabel ?? (oscar => oscar ?? '')
  const lines: unknown[][] = [
    ['Meeting', meeting.title],
    ['For', meetingAudienceLabel(meeting)],
    ['When', formatMeetingTime(meeting.starts_at, meeting.ends_at)],
    ['Where', meetingWhere(meeting)],
    ['Register', meeting.status === 'closed' ? 'Closed' : meeting.status === 'cancelled' ? 'Cancelled' : 'Open'],
    [],
    ['Name', 'Team', 'Unit', 'Expected', 'Status', 'Where', 'How', 'Time', 'Note'],
    ...register.officers.map(officer => {
      const row = officer.attendance
      const checkedIn = row ? new Date(row.checked_in_at) : null
      return [
        officer.full_name ?? '',
        teamLabel(officer.team),
        unitLabel(officer.oscar),
        officer.expected ? 'Yes' : 'No',
        row ? ATTENDANCE_STATUS_LABELS[row.status] : noAttendanceLabel(meeting.status),
        row?.channel ? ATTENDANCE_CHANNEL_LABELS[row.channel] : '',
        row ? ATTENDANCE_METHOD_LABELS[row.method] : '',
        checkedIn && !Number.isNaN(checkedIn.getTime()) && row?.status !== 'excused' ? format(checkedIn, 'yyyy-MM-dd HH:mm') : '',
        row?.note ?? '',
      ]
    }),
  ]
  return lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** "general-meeting-2026-12-14-register.csv" */
export function registerFileName(meeting: Pick<Meeting, 'title' | 'starts_at'>): string {
  const slug = meeting.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'meeting'
  const date = new Date(meeting.starts_at)
  return `${slug}-${Number.isNaN(date.getTime()) ? 'undated' : format(date, 'yyyy-MM-dd')}-register.csv`
}

// ─── Parsing what the database returns ──────────────────────────────────────
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0)
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly unknown[]).includes(value) ? value as T : fallback

function parseAttendance(value: unknown): MeetingAttendance | null {
  if (!isRecord(value)) return null
  const status = oneOf<AttendanceStatus | ''>(value.status, ['present', 'late', 'joined', 'excused'], '')
  if (!status) return null
  return {
    status,
    channel: value.channel === 'in_person' || value.channel === 'online' ? value.channel : null,
    method: oneOf<AttendanceMethod>(value.method, ['code', 'join_link', 'marked'], 'marked'),
    checked_in_at: text(value.checked_in_at) ?? '',
    note: text(value.note),
  }
}

function parseCounts(value: unknown): MeetingCounts | null {
  if (!isRecord(value)) return null
  return {
    expected: count(value.expected), present: count(value.present), late: count(value.late),
    joined: count(value.joined), excused: count(value.excused), absent: count(value.absent),
  }
}

function parseMeeting(value: unknown): Meeting | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.starts_at !== 'string' || typeof value.ends_at !== 'string') return null
  return {
    id: value.id,
    title: text(value.title) ?? 'Meeting',
    audience_kind: oneOf<MeetingAudienceKind>(value.audience_kind, ['general', 'team', 'oscar'], 'general'),
    audience_value: text(value.audience_value),
    audience_label: text(value.audience_label),
    mode: oneOf<MeetingMode>(value.mode, ['in_person', 'online', 'hybrid'], 'in_person'),
    platform: value.platform === 'zoom' || value.platform === 'google_meet' || value.platform === 'other' ? value.platform : null,
    join_url: text(value.join_url),
    venue: text(value.venue),
    starts_at: value.starts_at,
    ends_at: value.ends_at,
    status: oneOf<MeetingStatus>(value.status, ['scheduled', 'closed', 'cancelled'], 'scheduled'),
    notes: text(value.notes),
    closed_at: text(value.closed_at),
    can_organise: value.can_organise === true,
    expected: value.expected === true,
    my_attendance: parseAttendance(value.my_attendance),
    counts: parseCounts(value.counts),
  }
}

export const NO_ORGANISE_OPTIONS: OrganiseOptions = { general: false, teams: [], units: [] }

export function canOrganiseAnything(options: OrganiseOptions): boolean {
  return options.general || options.teams.length > 0 || options.units.length > 0
}

export function parseMyMeetings(data: unknown): MyMeetings {
  const root = isRecord(data) ? data : {}
  const organise = isRecord(root.organise) ? root.organise : {}
  return {
    meetings: (Array.isArray(root.meetings) ? root.meetings : []).map(parseMeeting).filter((meeting): meeting is Meeting => meeting !== null),
    organise: {
      general: organise.general === true,
      teams: (Array.isArray(organise.teams) ? organise.teams : []).filter((team): team is string => typeof team === 'string'),
      units: (Array.isArray(organise.units) ? organise.units : [])
        .filter(isRecord)
        .filter(unit => typeof unit.slug === 'string')
        .map(unit => ({ slug: unit.slug as string, name: text(unit.name) || (unit.slug as string) })),
    },
  }
}

export function parseRegister(data: unknown): MeetingRegister {
  const root = isRecord(data) ? data : {}
  const meeting = parseMeeting(root.meeting)
  const code = isRecord(root.meeting) ? text(root.meeting.check_in_code) : null
  if (!meeting || !code) throw new Error('The register came back in a form this page does not understand.')
  return {
    meeting: { ...meeting, check_in_code: code },
    counts: parseCounts(root.counts) ?? { expected: 0, present: 0, late: 0, joined: 0, excused: 0, absent: 0 },
    officers: (Array.isArray(root.officers) ? root.officers : [])
      .filter(isRecord)
      .filter(officer => typeof officer.user_id === 'string')
      .map(officer => ({
        user_id: officer.user_id as string,
        full_name: text(officer.full_name),
        team: text(officer.team),
        oscar: text(officer.oscar),
        photo_url: text(officer.photo_url),
        expected: officer.expected !== false,
        attendance: parseAttendance(officer.attendance),
      })),
    ...(typeof root.confirmed === 'number' ? { confirmed: root.confirmed } : {}),
  }
}

export function parseAttendanceSummary(data: unknown): AttendanceSummary {
  const root = isRecord(data) ? data : {}
  return {
    days: count(root.days) || 90,
    expected: count(root.expected), attended: count(root.attended), late: count(root.late),
    excused: count(root.excused), unconfirmed: count(root.unconfirmed),
  }
}

export function parseCheckInResult(data: unknown): CheckInResult {
  const root = isRecord(data) ? data : {}
  if (root.ok === true) {
    return {
      ok: true,
      already: root.already === true,
      status: root.status === 'late' ? 'late' : 'present',
      channel: root.channel === 'online' ? 'online' : 'in_person',
    }
  }
  return { ok: false, reason: 'wrong_code', attempts_left: count(root.attempts_left) }
}

/** What to tell an officer whose code was wrong. */
export function wrongCodeMessage(attemptsLeft: number): string {
  if (attemptsLeft <= 0) return 'That code is not right, and you have no tries left. Ask the organiser to mark you present.'
  return `That code is not right. You have ${attemptsLeft} ${attemptsLeft === 1 ? 'try' : 'tries'} left.`
}

// ─── Database calls: one request each ───────────────────────────────────────
type RpcError = { code?: string | null; message?: string | null }

/** The functions raise sentences written for the officer (22023, 42501). */
function toThrowable(error: RpcError): unknown {
  if ((error.code === '22023' || error.code === '42501') && error.message) return new UserFacingError(error.message)
  if (isMissingPlatformFunction(error)) return new UserFacingError('Meetings are not available yet. Please try again later.')
  return error
}

async function rpc(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const supabase = createClient()
  const { data, error } = await (supabase as any).rpc(fn, args)
  if (error) throw toThrowable(error)
  return data
}

/** null means the database does not have meetings yet (migration not applied). */
export async function fetchMyMeetings(): Promise<MyMeetings | null> {
  const supabase = createClient()
  const { data, error } = await (supabase as any).rpc('my_meetings')
  if (isMissingPlatformFunction(error)) return null
  if (error) throw toThrowable(error)
  return parseMyMeetings(data)
}

/** null before the migration is applied. */
export async function fetchMyAttendanceSummary(): Promise<AttendanceSummary | null> {
  const supabase = createClient()
  const { data, error } = await (supabase as any).rpc('my_meeting_attendance_summary')
  if (isMissingPlatformFunction(error)) return null
  if (error) throw toThrowable(error)
  return parseAttendanceSummary(data)
}

export async function fetchMeetingRegister(meetingId: string): Promise<MeetingRegister> {
  return parseRegister(await rpc('meeting_register', { target_meeting: meetingId }))
}

const detailArgs = (details: MeetingDetails) => ({
  title: details.title.trim(),
  mode: details.mode,
  starts_at: details.starts_at,
  ends_at: details.ends_at,
  platform: modeHasOnline(details.mode) ? details.platform : null,
  join_url: modeHasOnline(details.mode) ? details.join_url?.trim() || null : null,
  venue: modeHasVenue(details.mode) ? details.venue?.trim() || null : null,
  notes: details.notes?.trim() || null,
})

export async function createMeeting(meeting: NewMeeting): Promise<MeetingRegister> {
  return parseRegister(await rpc('create_meeting', {
    ...detailArgs(meeting),
    audience_kind: meeting.audience_kind,
    audience_value: meeting.audience_kind === 'general' ? null : meeting.audience_value,
  }))
}

export async function updateMeeting(meetingId: string, details: MeetingDetails): Promise<MeetingRegister> {
  return parseRegister(await rpc('update_meeting', { target_meeting: meetingId, ...detailArgs(details) }))
}

export async function cancelMeeting(meetingId: string): Promise<MeetingRegister> {
  return parseRegister(await rpc('cancel_meeting', { target_meeting: meetingId }))
}

export async function closeMeeting(meetingId: string): Promise<MeetingRegister> {
  return parseRegister(await rpc('close_meeting', { target_meeting: meetingId }))
}

export async function checkInToMeeting(meetingId: string, code: string, attending: AttendanceChannel | null): Promise<CheckInResult> {
  return parseCheckInResult(await rpc('check_in_to_meeting', {
    target_meeting: meetingId, code: normaliseCheckInCode(code), attending,
  }))
}

/** Records the Join tap. Answers the officer's attendance status afterwards. */
export async function recordMeetingJoin(meetingId: string): Promise<{ recorded: boolean; status: AttendanceStatus | null }> {
  const data = await rpc('record_meeting_join', { target_meeting: meetingId })
  const root = isRecord(data) ? data : {}
  return {
    recorded: root.recorded === true,
    status: oneOf<AttendanceStatus | ''>(root.status, ['present', 'late', 'joined', 'excused'], '') || null,
  }
}

export async function markMeetingAttendance(
  meetingId: string, userId: string, mark: AttendanceMark, attending: AttendanceChannel | null = null,
): Promise<MeetingRegister> {
  return parseRegister(await rpc('mark_meeting_attendance', {
    target_meeting: meetingId, target_user: userId, mark, attending,
  }))
}

export async function confirmMeetingJoined(meetingId: string): Promise<MeetingRegister> {
  return parseRegister(await rpc('confirm_meeting_joined', { target_meeting: meetingId }))
}
