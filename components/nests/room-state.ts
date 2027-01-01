import { formatLagosDate, formatLagosDateTime, todayInLagos } from "@/lib/lagos-date"

/** The November (Nest) room rules that need no screen: arrival groups, stay order, wording and inspection results. */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** A stored date or time in Lagos words. A date without a time is not given a made-up hour. */
export function formatRoomDate(value: string | null | undefined, blank = "Pending"): string {
  if (!value) return blank
  return DATE_ONLY.test(value) ? formatLagosDate(value, blank) : formatLagosDateTime(value, blank)
}

/** What was typed in a date-and-time box is Lagos time, whatever the phone is set to (Lagos has no summer time). */
export function lagosInputToIso(value: string): string | null {
  if (!value) return null
  const date = new Date(`${value.length === 16 ? `${value}:00` : value}+01:00`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** "inspection_due" → "Inspection due". */
export function statusLabel(status: string | null | undefined, blank = "Unknown"): string {
  if (!status) return blank
  const words = status.replace(/_/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Every value the database can give a room, so the picker never goes blank. */
export const ROOM_STATUSES = ["available", "preparing", "inspection_due", "ready", "occupied", "out_of_service"] as const

/**
 * Whether a hotel, stay or posting belongs on the chosen programme's view. One
 * with no programme is general, so it shows on every programme: the page picks
 * the only open programme by itself, and would otherwise hide it unasked.
 */
export const showsOnProgramme = (record: { program_id?: string | null }, selected: string) =>
  selected === "all" || !record.program_id || record.program_id === selected

const CLOSED_ISSUES = ["resolved", "verified", "closed"]
/** The same meaning of "open" as the database rule that blocks a room. */
export const isOpenIssue = (issue: { status?: string | null }) => !CLOSED_ISSUES.includes(issue.status || "open")

// ── Arrivals ────────────────────────────────────────────────────────────────

export type ArrivalPapa = {
  id: string
  full_name?: string | null
  arrival_date?: string | null
  departure_date?: string | null
  flight_arrival_time?: string | null
}
export type ArrivalGroup = "today" | "next" | "here" | "past"

/** A Papa with no departure date is taken to be here this long after arriving. */
const UNKNOWN_STAY_DAYS = 7

function lagosDay(value: string | null | undefined): string | null {
  if (!value) return null
  if (DATE_ONLY.test(value)) return value
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : todayInLagos(date)
}

/**
 * Who is arriving today, who is next, who is staying now and who has left.
 * `inHouse` holds the Papas already checked in, who are here whatever their
 * travel dates say. Someone with no date yet stays under Next, last. Someone
 * with no departure date is Staying now for a week: one who came yesterday must
 * not be folded away under Past.
 */
export function groupArrivals<T extends ArrivalPapa>(papas: readonly T[], today: string, inHouse: ReadonlySet<string> = new Set()): Record<ArrivalGroup, T[]> {
  const groups: Record<ArrivalGroup, T[]> = { today: [], next: [], here: [], past: [] }
  const arrives = (papa: ArrivalPapa) => lagosDay(papa.arrival_date) ?? lagosDay(papa.flight_arrival_time)
  const daysSince = (day: string) => (Date.parse(today) - Date.parse(day)) / 86_400_000
  for (const papa of papas) {
    const arrival = arrives(papa)
    const departure = lagosDay(papa.departure_date)
    if (inHouse.has(papa.id)) groups.here.push(papa)
    else if (departure && departure < today) groups.past.push(papa)
    else if (!arrival || arrival > today) groups.next.push(papa)
    else if (arrival === today) groups.today.push(papa)
    else if (departure || daysSince(arrival) <= UNKNOWN_STAY_DAYS) groups.here.push(papa)
    else groups.past.push(papa)
  }
  const byName = (a: T, b: T) => (a.full_name ?? "").localeCompare(b.full_name ?? "")
  const time = (papa: T) => papa.flight_arrival_time ?? "9999"
  groups.today.sort((a, b) => time(a).localeCompare(time(b)) || byName(a, b))
  groups.next.sort((a, b) => (arrives(a) ?? "9999").localeCompare(arrives(b) ?? "9999") || byName(a, b))
  groups.here.sort((a, b) => (lagosDay(a.departure_date) ?? "9999").localeCompare(lagosDay(b.departure_date) ?? "9999") || byName(a, b))
  groups.past.sort((a, b) => (arrives(b) ?? "").localeCompare(arrives(a) ?? "") || byName(a, b))
  return groups
}

// ── Stays ───────────────────────────────────────────────────────────────────

export type RoomStay = {
  id: string
  papa_id: string | null
  room_id: string
  status: string | null
  planned_check_in: string | null
  planned_check_out: string | null
}

const isOver = (stay: RoomStay) => stay.status === "checked_out" || stay.status === "cancelled"
const starts = (stay: RoomStay) => stay.planned_check_in ? new Date(stay.planned_check_in).getTime() : Number.MAX_SAFE_INTEGER

/** Checked-in guests, then the next to come, then finished stays with the newest first. */
export function orderStays<T extends RoomStay>(stays: readonly T[]): T[] {
  const rank = (stay: T) => stay.status === "checked_in" ? 0 : isOver(stay) ? 2 : 1
  return [...stays].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? starts(b) - starts(a) : starts(a) - starts(b)))
}

/** The room this Papa is in, or is booked into next. */
export function currentStay<T extends RoomStay>(stays: readonly T[], papaId: string, now = Date.now()): T | null {
  return orderStays(stays.filter(stay => stay.papa_id === papaId && !isOver(stay)
    && (stay.status === "checked_in" || !stay.planned_check_out || new Date(stay.planned_check_out).getTime() >= now)))[0] ?? null
}

// ── Inspections ─────────────────────────────────────────────────────────────

export const INSPECTION_CHECKS = [
  { key: "linen", label: "Linen is clean and made up" },
  { key: "bathroom", label: "Bathroom is clean and working" },
  { key: "climate", label: "Air-conditioning works" },
  { key: "refreshments", label: "Refreshments are in place" },
  { key: "gifts", label: "Gifts and welcome note are in place" },
  { key: "security", label: "Locks, windows and safety are in order" },
] as const

export type InspectionKey = (typeof INSPECTION_CHECKS)[number]["key"]
/** true = passed, false = a problem, missing = not looked at yet. */
export type InspectionAnswers = Partial<Record<InspectionKey, boolean>>

/**
 * What to save, or what is still missing. A check nobody answered is never
 * recorded, and a room that needs attention always says why.
 */
export function inspectionResult(answers: InspectionAnswers, note: string):
  | { ok: false; reason: string }
  | { ok: true; status: "passed" | "attention"; checklist: Record<InspectionKey, boolean>; failed: string[] } {
  const missing = INSPECTION_CHECKS.filter(check => answers[check.key] === undefined)
  if (missing.length > 0) return { ok: false, reason: `Answer every check first: ${missing.length} left.` }
  const failed = INSPECTION_CHECKS.filter(check => !answers[check.key]).map(check => statusLabel(check.key))
  if (failed.length > 0 && !note.trim()) return { ok: false, reason: "Say what is wrong so it can be put right." }
  return { ok: true, status: failed.length ? "attention" : "passed", checklist: answers as Record<InspectionKey, boolean>, failed }
}

const DONE_INSPECTIONS = ["passed", "attention", "failed"]
export const isOpenInspection = (inspection: { status?: string | null }) => !DONE_INSPECTIONS.includes(inspection.status || "assigned")

/** Still to do after its due time. */
export const isLateInspection = (inspection: { status?: string | null; due_at?: string | null }, now = Date.now()) =>
  isOpenInspection(inspection) && Boolean(inspection.due_at) && new Date(inspection.due_at as string).getTime() < now

/** Inspections still to do by due time, then finished ones with the newest first. */
export function orderInspections<T extends { status?: string | null; due_at?: string | null; inspected_at?: string | null }>(inspections: readonly T[]): T[] {
  const due = (row: T) => row.due_at ? new Date(row.due_at).getTime() : Number.MAX_SAFE_INTEGER
  const done = (row: T) => new Date(row.inspected_at || row.due_at || 0).getTime()
  return [...inspections].sort((a, b) => {
    const open = Number(isOpenInspection(b)) - Number(isOpenInspection(a))
    return open || (isOpenInspection(a) ? due(a) - due(b) : done(b) - done(a))
  })
}
