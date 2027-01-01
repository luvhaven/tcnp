"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { notificationService } from '@/lib/services/notificationService'
import { isAdmin } from '@/lib/utils'
import { withMusicMinisterMark } from '@/lib/music-ministers'
import { fetchActiveUnitMemberships, memberUnitSlugs } from '@/lib/unit-access'
import { useOnlineStatus } from '@/hooks/useBrowserSnapshot'
import { finishedPapaParticipations, papaDutyKey, type DOCompletionReason, type DOReturnDestination } from '@/lib/duty-workflow'
import { didNotTakePlace } from '@/lib/journey-not-held'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ActiveProgram {
  id: string
  name: string
  description: string | null
  status: string
  start_date: string
  end_date: string | null
  theatre_name: string | null
  theatre_address: string | null
  assigned_title: string | null
  assigned_unit: string | null
  assigned_at: string | null
}

export interface DutyOfficer {
  user_id: string
  is_lead: boolean
  status?: string
  acknowledged_at?: string | null
  users: { full_name: string; role: string; oscar: string | null; photo_url: string | null; phone?: string | null } | null
}

export interface JourneyDriver {
  driver_name: string | null
  driver_phone: string | null
}

export interface OpsJourney {
  id: string
  status: string
  origin: string
  destination: string
  scheduled_departure: string | null
  scheduled_arrival: string | null
  etd: string | null
  eta: string | null
  notes: string | null
  status_updated_at: string | null
  program_id: string | null
  papa_id: string | null
  assigned_duty_officer_id: string | null
  assigned_nest_id: string | null
  assigned_eagle_square_id: string | null
  assigned_theatre_id: string | null
  journey_type?: string | null
  do_return_destination?: DOReturnDestination | null
  do_completion_reason?: DOCompletionReason | null
  completed_at?: string | null
  papas: { full_name: string; title: string; is_music_minister?: boolean | null } | null
  cheetahs: { id: string; call_sign: string | null; registration_number: string } | null
  nests: { name: string } | null
  eagle_squares: { name: string; code: string } | null
  duty_officers?: DutyOfficer[]
  driver?: JourneyDriver | null
}

export type LiveState = 'live' | 'reconnecting' | 'offline' | 'stale'

const JOURNEY_COLUMNS = `
  id, status, origin, destination,
  scheduled_departure, scheduled_arrival, etd, eta, notes, status_updated_at,
  program_id, papa_id, assigned_duty_officer_id,
  assigned_nest_id, assigned_eagle_square_id, assigned_theatre_id, journey_type,
  do_return_destination, do_completion_reason, completed_at,
  papas:papas!papa_id(full_name, title, is_music_minister),
  cheetahs:cheetahs!assigned_cheetah_id(id, call_sign, registration_number),
  nests:nests!assigned_nest_id(name),
  eagle_squares:eagle_squares!assigned_eagle_square_id(name, code)
`
const DO_COLUMNS = 'journey_id, user_id, is_lead, status, acknowledged_at, users:user_id(full_name, role, oscar, photo_url, phone)'
const PROGRAM_COLUMNS = 'id, name, description, status, start_date, end_date, theatres:theatre_id(name, address)'
const ACTIVE_DO_STATUSES = ['pending', 'acknowledged']
const RELOAD_DEBOUNCE_MS = 1500
/** Extra random wait, so one call sign does not make every open phone ask at the same moment. */
const RELOAD_SPREAD_MS = 1500

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** The officer holds a live (pending/acknowledged) DO assignment on this journey. */
export function isOwnAssignment(journey: Pick<OpsJourney, 'duty_officers' | 'assigned_duty_officer_id'>, userId: string | null): boolean {
  if (!userId) return false
  const own = journey.duty_officers?.find(d => d.user_id === userId)
  return own
    ? ACTIVE_DO_STATUSES.includes(own.status ?? 'acknowledged')
    : journey.assigned_duty_officer_id === userId
}

type ScopedJourney = Pick<OpsJourney,
  'duty_officers' | 'assigned_duty_officer_id' | 'program_id' | 'origin' | 'destination'
  | 'assigned_eagle_square_id' | 'assigned_theatre_id' | 'assigned_nest_id'>

const mentions = (journey: ScopedJourney, word: string) =>
  Boolean(journey.origin?.toLowerCase().includes(word) || journey.destination?.toLowerCase().includes(word))

/** Units whose members see only their own stage of each journey. */
const STAGE_SCOPES: Record<string, (journey: ScopedJourney) => boolean> = {
  alpha: j => Boolean(j.assigned_eagle_square_id) || mentions(j, 'eagle'),
  tango: () => true, // Transport oversees every active journey
  victor: j => Boolean(j.assigned_theatre_id) || mentions(j, 'theatre'),
  november_den: j => Boolean(j.assigned_nest_id || j.assigned_theatre_id) || mentions(j, 'nest') || mentions(j, 'theatre'),
  november_nest: j => Boolean(j.assigned_nest_id || j.assigned_theatre_id) || mentions(j, 'nest') || mentions(j, 'theatre'),
}

/**
 * Whether a non-leadership officer's My Operations feed shows this journey.
 * The unit scope comes from the officer's active unit memberships (one rule:
 * membership, never role or Oscar text). A Delta Oscar keeps their unit
 * membership, so their own unit scope still applies, and every officer always
 * sees journeys they are assigned to as DO.
 *
 * - A member of Alpha, Tango, Victor or November sees the journeys in any of
 *   their units' stages (the union when they belong to several).
 * - An officer in none of those units sees every journey of the programmes
 *   already loaded for them (the Program Feed).
 * Leadership (admin / Command) is handled by the caller and sees everything.
 */
export function journeyInUnitScope(journey: ScopedJourney, unitSlugs: readonly string[], userId: string): boolean {
  if (isOwnAssignment(journey, userId)) return true
  const scopes = unitSlugs.map(slug => STAGE_SCOPES[slug]).filter(Boolean)
  if (scopes.length > 0) return scopes.some(inScope => inScope(journey))
  return Boolean(journey.program_id)
}

/**
 * A programme that is finished (completed or archived) no longer belongs on
 * My Operations: not its card, and not its journeys feed. The officer's title
 * assignment stays on record (it is their participation history), so the
 * programme's own status decides, not the assignment.
 */
export function isOpenProgramStatus(status: string | null | undefined): boolean {
  return status !== 'completed' && status !== 'archived'
}

/**
 * The programme to name first: one that is running, then the next to start. A
 * leader with no title of his own used to be told he was deployed to the
 * programme furthest in the future.
 */
export function currentProgramFirst<T extends Pick<ActiveProgram, 'status' | 'start_date'>>(programs: readonly T[]): T[] {
  const startsAt = (p: T) => Date.parse(p.start_date ?? '') || Number.POSITIVE_INFINITY
  const group = (p: T) => (p.status === 'active' ? 0 : 1)
  return [...programs].sort((a, b) => {
    if (group(a) !== group(b)) return group(a) - group(b)
    const first = startsAt(a), second = startsAt(b)
    return first === second ? 0 : first - second
  })
}

// ── What a live journey change means for this phone ─────────────────────────

const CLOSED_STATUSES = ['completed', 'cancelled']
/** Columns that tie a journey to other rows (Papa, vehicle, places): a change needs a real read. */
const LINK_COLUMNS = ['program_id', 'papa_id', 'assigned_duty_officer_id', 'assigned_cheetah_id', 'assigned_nest_id', 'assigned_eagle_square_id', 'assigned_theatre_id'] as const
/** Columns shown as they are, which the live message already carries. */
const PLAIN_COLUMNS = ['status', 'origin', 'destination', 'scheduled_departure', 'scheduled_arrival', 'etd', 'eta', 'notes', 'status_updated_at', 'journey_type', 'do_return_destination', 'do_completion_reason', 'completed_at'] as const

type JourneyChange = { eventType: string; new?: Record<string, any> | null; old?: Record<string, any> | null }
export type JourneyChangeContext = {
  userId: string
  isAdminUser: boolean
  unitSlugs: readonly string[]
  /** The programmes this officer's feed covers. */
  programIds: ReadonlySet<string>
  journeys: readonly OpsJourney[]
  /** Finished duties, and the Papas in them: another trip decides when a report is due. */
  completedIds: ReadonlySet<string>
  completedPapaIds: ReadonlySet<string>
}
export type JourneyChangeEffect =
  | { kind: 'ignore' }
  | { kind: 'reload' }
  | { kind: 'remove'; id: string }
  | { kind: 'patch'; id: string; patch: Partial<OpsJourney> }

/**
 * Every call sign in the system reaches every phone with My Operations open.
 * Reading everything again each time was about ten requests per phone, mostly
 * for journeys the officer does not hold. The message already carries the new
 * row, so a journey that is only in his feed is updated from it; a full read is
 * kept for his own journeys and for anything the message cannot answer.
 */
export function journeyChangeEffect(change: JourneyChange, context: JourneyChangeContext): JourneyChangeEffect {
  const row = change.new && change.new.id ? change.new : null
  const id: string | undefined = row?.id ?? change.old?.id
  if (!id) return { kind: 'reload' }
  const listed = context.journeys.find(j => j.id === id)
  if (listed ? isOwnAssignment(listed, context.userId) : context.completedIds.has(id)) return { kind: 'reload' }
  if (change.eventType === 'DELETE') return listed ? { kind: 'remove', id } : { kind: 'ignore' }
  if (!row || typeof row.status !== 'string') return { kind: 'reload' }
  if (row.assigned_duty_officer_id === context.userId) return { kind: 'reload' }
  if (row.papa_id && context.completedPapaIds.has(row.papa_id)) return { kind: 'reload' }

  const closed = CLOSED_STATUSES.includes(row.status) || row.is_deleted === true
  if (listed) {
    if (closed) return { kind: 'remove', id }
    if (change.eventType !== 'UPDATE') return { kind: 'reload' }
    const known = listed as Record<string, any>
    const linkChanged = LINK_COLUMNS.some(column => {
      const before = column === 'assigned_cheetah_id' ? listed.cheetahs?.id : known[column]
      return column in row && (row[column] ?? null) !== (before ?? null)
    })
    if (linkChanged) return { kind: 'reload' }
    const patch: Record<string, any> = {}
    for (const column of PLAIN_COLUMNS) if (column in row) patch[column] = row[column]
    return { kind: 'patch', id, patch: patch as Partial<OpsJourney> }
  }
  // Not on this phone: read again only if it now belongs here.
  if (closed) return { kind: 'ignore' }
  const inFeed = context.isAdminUser || Boolean(row.program_id && context.programIds.has(row.program_id)
    && journeyInUnitScope(row as OpsJourney, context.unitSlugs, context.userId))
  return inFeed ? { kind: 'reload' } : { kind: 'ignore' }
}

function toActiveProgram(p: any, extra: Pick<ActiveProgram, 'assigned_title' | 'assigned_unit' | 'assigned_at'>): ActiveProgram {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    status: p.status,
    start_date: p.start_date,
    end_date: p.end_date,
    theatre_name: p.theatres?.name || null,
    theatre_address: p.theatres?.address || null,
    ...extra,
  }
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Everything the My Operations page reads: the officer's programs, active
 * journeys (own assignments + program feed), completed assignments awaiting a
 * post-op report, and a live-connection indicator.
 *
 * Reloads are sequence-guarded (a slow, older load can never overwrite a newer
 * one) and realtime-triggered reloads are debounced, because a single call sign
 * touches journeys + journey_events + journey_duty_officers in quick succession.
 */
export function useMyOperations() {
  const supabase = createClient()
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [journeys, setJourneys] = useState<OpsJourney[]>([])
  const [activePrograms, setActivePrograms] = useState<ActiveProgram[]>([])
  const [completedAssignments, setCompletedAssignments] = useState<OpsJourney[]>([])
  // His trips that never took place: their programme closed before anyone set off.
  const [notHeldAssignments, setNotHeldAssignments] = useState<OpsJourney[]>([])
  const [submittedReportIds, setSubmittedReportIds] = useState<Set<string>>(() => new Set())
  // Papas (papaDutyKey) whose whole participation is over: their post-op reports are due.
  const [finishedPapaKeys, setFinishedPapaKeys] = useState<Set<string>>(() => new Set())
  const [userId, setUserId] = useState<string | null>(null)
  const [userRole, setUserRole] = useState<string | null>(null)
  const [adminGranted, setAdminGranted] = useState(false)
  const [channelStatus, setChannelStatus] = useState<'live' | 'reconnecting'>('reconnecting')
  const online = useOnlineStatus()

  const loadSeq = useRef(0)
  const knownOwnIds = useRef<Set<string> | null>(null)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastUnitSlugs = useRef<string[] | null>(null)
  // Last good answers of the reads the page can live without for one reload.
  const lastTitleViewRows = useRef<any[]>([])
  const lastDrivers = useRef<Record<string, JourneyDriver>>({})
  const lastPapaNames = useRef<Record<string, NonNullable<OpsJourney['papas']>>>({})
  // What journeyChangeEffect needs, as of the last good load.
  const feedScope = useRef<Omit<JourneyChangeContext, 'journeys' | 'userId'> | null>(null)
  const journeysRef = useRef<OpsJourney[]>([])
  const settledSeq = useRef(0)
  useEffect(() => { journeysRef.current = journeys }, [journeys])

  // A failed background reload must not leave the pill saying "Live".
  const [loadFailed, setLoadFailed] = useState(false)
  const load = useCallback(async (isInitial = false) => {
    const seq = ++loadSeq.current
    const isCurrent = () => seq === loadSeq.current
    try {
      if (isInitial) setLoading(true)
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (!isCurrent()) return
      if (!user) {
        // Only a phone with no stored session is signed out. A sign-in that
        // could not be checked on a weak signal is a failed load: saying
        // nothing here left an officer in transit reading "No active mission".
        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (!isCurrent()) return
        if (!session && !sessionError) { setLoadFailed(true); router.replace('/login'); return }
        throw userError ?? sessionError ?? new Error('Your sign-in could not be checked')
      }

      const [{ data: userData, error: userDataError }, membershipRes] = await Promise.all([
        supabase
          .from('users')
          .select('id, role, has_admin_access')
          .eq('id', user.id)
          .single(),
        // The officer's own session client: RLS lets them read their own rows.
        fetchActiveUnitMemberships(supabase as any, user.id),
      ])

      // Without the profile a leader is treated as an officer and loses the feed.
      if (userDataError) throw userDataError
      const role = (userData as any)?.role ?? null
      // Leadership comes from the role or the admin grant only; the Oscar is a label.
      const isAdminUser = isAdmin(role, userData?.has_admin_access)
      if (membershipRes.error) {
        // Keep the last good unit scope on a flaky connection; with none yet the
        // officer gets the programme feed (RLS already limits what they read).
        console.error('unit_memberships read failed:', membershipRes.error)
      } else {
        lastUnitSlugs.current = memberUnitSlugs(membershipRes.memberships)
      }
      const unitSlugs = lastUnitSlugs.current ?? []

      // ── Program assignments (direct title assignments + view fallback) ─────
      // Both reads are independent, so run them together.
      const [titleRes, currentRes, myDORes] = await Promise.all([
        (supabase as any)
          .from('title_assignments')
          .select(`
            id, program_id, assigned_at, is_active,
            official_titles:title_id ( name, code, unit ),
            programs:program_id ( ${PROGRAM_COLUMNS} )
          `)
          .eq('user_id', user.id)
          .eq('is_active', true)
          .not('program_id', 'is', null),
        (supabase as any)
          .from('current_title_assignments')
          .select('program_id, program_name, title_name, unit, assigned_at')
          .eq('user_id', user.id)
          .eq('is_active', true)
          .not('program_id', 'is', null),
        // Every journey this user is a DO for (lead or not)
        (supabase as any)
          .from('journey_duty_officers')
          .select('journey_id, status')
          .eq('user_id', user.id),
      ])
      // Both decide which journeys are asked for. Going on without them took the
      // officer's own mission off the screen and still said "Live"; failing keeps
      // the last good page and says "Out of date".
      if (titleRes.error) throw titleRes.error
      if (myDORes.error) throw myDORes.error
      if (currentRes.error) console.error('current_title_assignments read failed:', currentRes.error)
      else lastTitleViewRows.current = currentRes.data || []

      const programs: ActiveProgram[] = []
      const programIds = new Set<string>()
      for (const row of titleRes.data || []) {
        const p = row.programs
        if (p && !programIds.has(p.id) && isOpenProgramStatus(p.status)) {
          programIds.add(p.id)
          programs.push(toActiveProgram(p, {
            assigned_title: row.official_titles?.name || null,
            assigned_unit: row.official_titles?.unit || null,
            assigned_at: row.assigned_at || null,
          }))
        }
      }

      // Fallback rows from the view: fetch their programs in ONE batched read
      const fallbackRows = lastTitleViewRows.current.filter((r: any) => r.program_id && !programIds.has(r.program_id))
      const fallbackIds = Array.from(new Set<string>(fallbackRows.map((r: any) => r.program_id)))
      if (fallbackIds.length > 0) {
        const { data: progRows, error: progError } = await (supabase as any)
          .from('programs')
          .select(PROGRAM_COLUMNS)
          .in('id', fallbackIds)
        if (progError) throw progError
        const byId = new Map<string, any>((progRows || []).map((p: any) => [p.id, p]))
        for (const row of fallbackRows) {
          const p = byId.get(row.program_id)
          if (p && !programIds.has(p.id) && isOpenProgramStatus(p.status)) {
            programIds.add(p.id)
            programs.push(toActiveProgram(p, {
              assigned_title: row.title_name || null,
              assigned_unit: row.unit || null,
              assigned_at: row.assigned_at || null,
            }))
          }
        }
      }

      // Leadership/admins without direct title assignments see active/planning programs
      if (isAdminUser && programs.length === 0) {
        const { data: allProgs, error: allError } = await (supabase as any)
          .from('programs')
          .select(PROGRAM_COLUMNS)
          .in('status', ['active', 'planning'])
          .order('start_date', { ascending: false })
        if (allError) throw allError
        for (const p of currentProgramFirst<any>(allProgs || [])) {
          if (!programIds.has(p.id)) {
            programIds.add(p.id)
            programs.push(toActiveProgram(p, { assigned_title: 'Leadership / Command', assigned_unit: 'Command', assigned_at: null }))
          }
        }
      }

      const myDOJourneyIds: string[] = (myDORes.data || [])
        .filter((r: any) => ACTIVE_DO_STATUSES.includes(r.status ?? 'acknowledged'))
        .map((r: any) => r.journey_id)
        .filter(Boolean)

      // ── Active journeys ────────────────────────────────────────────────────
      let activeQuery = (supabase as any)
        .from('journeys')
        .select(JOURNEY_COLUMNS)
        .not('status', 'in', '(completed,cancelled)')
        // Soft-deleted journeys must never reach a DO's queue (null = legacy rows)
        .or('is_deleted.is.null,is_deleted.eq.false')
        .order('etd', { ascending: true, nullsFirst: false })

      if (!isAdminUser) {
        // Journeys in my programs OR journeys I'm a DO for OR I'm the lead on
        const orParts: string[] = []
        if (programIds.size > 0) orParts.push(`program_id.in.(${Array.from(programIds).join(',')})`)
        if (myDOJourneyIds.length > 0) orParts.push(`id.in.(${myDOJourneyIds.join(',')})`)
        orParts.push(`assigned_duty_officer_id.eq.${user.id}`)
        activeQuery = activeQuery.or(orParts.join(','))
      }

      // ── Completed assignments (post-op reports) ────────────────────────────
      // Either a DO row or the legacy lead column makes it the officer's report.
      const completedOr = [`assigned_duty_officer_id.eq.${user.id}`]
      if (myDOJourneyIds.length > 0) completedOr.push(`id.in.(${myDOJourneyIds.join(',')})`)
      const completedQuery = (supabase as any)
        .from('journeys')
        .select(JOURNEY_COLUMNS)
        .eq('status', 'completed')
        .or(completedOr.join(','))
        .or('is_deleted.is.null,is_deleted.eq.false')
        .order('scheduled_departure', { ascending: false, nullsFirst: false })
        .limit(50)

      const [activeRes, completedRes] = await Promise.all([activeQuery, completedQuery])
      if (activeRes.error) throw activeRes.error
      if (completedRes.error) console.error('Completed assignments read failed:', completedRes.error)

      let rawActive: any[] = activeRes.data || []
      const rawCompleted: any[] = completedRes.data || []

      // A journey left open inside a programme that has since been completed
      // or archived goes with its programme. Only programmes not already known
      // to be open need checking, so this is usually no request at all.
      const unknownProgramIds = Array.from(new Set<string>(
        rawActive.map(j => j.program_id).filter((id: string | null) => id && !programIds.has(id))
      ))
      // His own trips in there that never set off still need his report.
      let rawNotHeld: any[] = []
      let programmesKnown = true
      const now = Date.now()
      if (unknownProgramIds.length > 0) {
        const { data: statusRows, error: statusError } = await (supabase as any)
          .from('programs').select('id, status, end_date').in('id', unknownProgramIds)
        if (statusError) { console.error('programme status read failed:', statusError); programmesKnown = false }
        const closed = new Map<string, any>((statusRows || []).filter((p: any) => !isOpenProgramStatus(p.status)).map((p: any) => [p.id, p]))
        if (closed.size > 0) {
          rawNotHeld = rawActive
            .filter(j => closed.has(j.program_id) && (myDOJourneyIds.includes(j.id) || j.assigned_duty_officer_id === user.id))
            .map(j => ({ ...j, programs: closed.get(j.program_id) }))
            .filter(j => didNotTakePlace(j, j.programs, now))
          rawActive = rawActive.filter(j => !j.program_id || !closed.has(j.program_id))
        }
      }
      const rawFinished = [...rawCompleted, ...rawNotHeld]
      const allIds = [...rawActive, ...rawFinished].map(j => j.id)
      const finishedIds = rawFinished.map(j => j.id)

      // Every journey of the Papas in the officer's finished duties, to tell
      // whether each Papa's whole participation is over (post-op timing).
      const finishedPapaIds = Array.from(new Set<string>(rawFinished.map(j => j.papa_id).filter(Boolean)))

      // DO teams, primary drivers, already-submitted reports and the Papas'
      // other journeys, in parallel
      const [doRes, driverRes, feedbackRes, papaJourneysRes] = await Promise.all([
        allIds.length
          ? (supabase as any).from('journey_duty_officers').select(DO_COLUMNS).in('journey_id', allIds)
          : Promise.resolve({ data: [], error: null }),
        allIds.length
          ? (supabase as any).from('journey_cheetahs').select('journey_id, assignment_role, driver_name, driver_phone').in('journey_id', allIds)
          : Promise.resolve({ data: [], error: null }),
        finishedIds.length
          ? (supabase as any).from('do_feedback_forms').select('journey_id').eq('submitted_by', user.id).in('journey_id', finishedIds)
          : Promise.resolve({ data: [], error: null }),
        finishedPapaIds.length
          ? (supabase as any).from('journeys')
            // The programme rides along in the same request: the report waits for
            // its sessions to be over unless the Papa has boarded his last flight.
            // created_at and completed_at tell whether a trip came after that.
            .select('id, papa_id, program_id, status, created_at, completed_at, status_updated_at, origin, destination, etd, scheduled_departure, assigned_theatre_id, journey_type, do_completion_reason, do_return_destination, programs:programs!program_id(status, end_date)')
            .in('papa_id', finishedPapaIds)
            .or('is_deleted.is.null,is_deleted.eq.false')
          : Promise.resolve({ data: [], error: null }),
      ])
      // The team rows say which missions are his and whether he has accepted.
      if (doRes.error) throw doRes.error
      if (driverRes.error) console.warn('Driver contact read failed (non-critical):', driverRes.error)
      if (feedbackRes.error) console.error('Submitted report read failed:', feedbackRes.error)
      if (papaJourneysRes.error) console.warn('Papa journeys read failed; using own journeys only:', papaJourneysRes.error)
      // Journeys the officer cannot see fall back to their own rows.
      const papaJourneys = new Map<string, any>()
      for (const row of [...rawActive, ...rawFinished, ...(papaJourneysRes.data || [])]) papaJourneys.set(row.id, row)
      const finishedPapas = finishedPapaParticipations(Array.from(papaJourneys.values()), undefined, row => didNotTakePlace(row, row.programs, now))
      // The programme is closed and this officer's trip never ran: his duty to
      // that Papa is over, whatever became of anybody else's trip.
      for (const row of rawNotHeld) if (row.papa_id) finishedPapas.add(papaDutyKey(row))

      const doMap: Record<string, DutyOfficer[]> = {}
      for (const row of doRes.data || []) (doMap[row.journey_id] ??= []).push(row)
      const driverMap: Record<string, JourneyDriver> = driverRes.error ? { ...lastDrivers.current } : {}
      for (const row of driverRes.data || []) {
        if (!row.driver_name && !row.driver_phone) continue
        // Prefer the primary vehicle's driver when a journey has several
        if (!driverMap[row.journey_id] || row.assignment_role === 'primary') {
          driverMap[row.journey_id] = { driver_name: row.driver_name ?? null, driver_phone: row.driver_phone ?? null }
        }
      }
      lastDrivers.current = driverMap
      // The full papas table is closed to most officers by RLS (stage-scoped),
      // so the embedded Papa comes back null for the very duty officer who is
      // escorting them and the mission read "Unknown Papa". papas_basic is the
      // name-and-title view every officer may read; fill the gap from it.
      const namelessPapaIds = Array.from(new Set(
        [...rawActive, ...rawFinished].filter(j => j.papa_id && !j.papas).map(j => j.papa_id as string)
      ))
      const papaNames: Record<string, NonNullable<OpsJourney['papas']>> = { ...lastPapaNames.current }
      if (namelessPapaIds.length) {
        const basicRes = await withMusicMinisterMark<any>(hasMark => (supabase as any).from('papas_basic').select(`id, full_name, title${hasMark ? ', is_music_minister' : ''}`).in('id', namelessPapaIds))
        if (basicRes.error) console.warn('Papa names read failed (non-critical):', basicRes.error)
        for (const row of basicRes.data || []) papaNames[row.id] = { full_name: row.full_name, title: row.title ?? '', is_music_minister: row.is_music_minister }
        lastPapaNames.current = papaNames
      }
      const enrich = (j: any): OpsJourney => ({
        ...j,
        papas: j.papas ?? (j.papa_id ? papaNames[j.papa_id] ?? null : null),
        duty_officers: doMap[j.id] || [],
        driver: driverMap[j.id] ?? null,
      })

      const active = rawActive.map(enrich).filter(j => isAdminUser || journeyInUnitScope(j, unitSlugs, user.id))
      const completed = rawCompleted.map(enrich).filter(j => isOwnAssignment(j, user.id))
      const notHeld = rawNotHeld.map(enrich).filter(j => isOwnAssignment(j, user.id))

      if (!isCurrent()) return // a newer load started while this one was in flight

      // ── New-assignment alert: only for the officer's OWN assignments ───────
      const ownIds = new Set(active.filter(j => isOwnAssignment(j, user.id)).map(j => j.id))
      if (!isInitial && knownOwnIds.current) {
        for (const j of active) {
          if (!ownIds.has(j.id) || knownOwnIds.current.has(j.id)) continue
          const papa = j.papas?.full_name || 'Unknown Papa'
          toast.info(`New assignment: ${papa}`, {
            description: `${j.origin} → ${j.destination}`,
            duration: 10000,
          })
          void notificationService.showNotification({
            title: `New assignment: ${papa}`,
            body: `${j.origin} → ${j.destination}`,
            tag: `assign-${j.id}`,
            requireInteraction: true,
          })
        }
      }
      knownOwnIds.current = ownIds

      setUserId(user.id)
      setUserRole(role)
      setAdminGranted(userData?.has_admin_access === true)
      setActivePrograms(programs)
      setJourneys(active)
      // Finished duties and the reports already sent for them belong together:
      // without the second, a report that was sent is asked for again. When
      // either read fails, what was on the page stays.
      const reportsKnown = !completedRes.error && !feedbackRes.error
      if (reportsKnown) {
        setCompletedAssignments(completed)
        if (programmesKnown) setNotHeldAssignments(notHeld)
        setSubmittedReportIds(new Set((feedbackRes.data || []).map((r: any) => r.journey_id)))
        if (!papaJourneysRes.error && programmesKnown) setFinishedPapaKeys(finishedPapas)
      }
      feedScope.current = {
        isAdminUser,
        unitSlugs,
        programIds,
        completedIds: new Set(finishedIds),
        completedPapaIds: new Set(finishedPapaIds),
      }
      // The pill says "Out of date" while any part of the page is the older copy.
      setLoadFailed(Boolean(completedRes.error || feedbackRes.error || papaJourneysRes.error || driverRes.error || currentRes.error))
    } catch (err) {
      console.error('Error loading operations:', err)
      if (isCurrent()) setLoadFailed(true)
      if (isInitial && isCurrent()) toast.error('Failed to load operations')
    } finally {
      // Whichever load is newest ends the spinner. A background reload that
      // starts while the first load is still running supersedes it; if only
      // the first load could clear the spinner, it would spin forever.
      if (isCurrent()) { settledSeq.current = seq; setLoading(false) }
    }
  }, [router, supabase])

  /** Coalesce bursts of realtime events into one reload. */
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current)
    reloadTimer.current = setTimeout(() => {
      reloadTimer.current = null
      void load(false)
    }, RELOAD_DEBOUNCE_MS + Math.random() * RELOAD_SPREAD_MS)
  }, [load])

  const reload = useCallback(() => load(false), [load])
  useReloadOnDeletion(['programs', 'journeys', 'papas', 'cheetahs', 'nests', 'journey_cheetahs'], scheduleReload)

  useEffect(() => {
    void load(true)
    return () => { if (reloadTimer.current) clearTimeout(reloadTimer.current) }
  }, [load])

  const onJourneyChange = useCallback((change: JourneyChange) => {
    const scope = feedScope.current
    // A load on its way may have read the row before this change: ask again.
    if (!scope || !userId || settledSeq.current !== loadSeq.current) { scheduleReload(); return }
    const effect = journeyChangeEffect(change, { ...scope, userId, journeys: journeysRef.current })
    if (effect.kind === 'reload') scheduleReload()
    else if (effect.kind === 'remove') setJourneys(prev => prev.filter(j => j.id !== effect.id))
    else if (effect.kind === 'patch') setJourneys(prev => prev.map(j => (j.id === effect.id ? { ...j, ...effect.patch } : j)))
  }, [scheduleReload, userId])

  // Live updates start as soon as any load has told us who the officer is. They
  // used to be tried once, after the first load: opened on a weak signal, the
  // page then stayed on "Reconnecting" for the whole visit.
  useEffect(() => {
    if (!userId) return
    let active = true
    // Unique per mount: a fast remount must not join the topic the previous
    // mount is still tearing down.
    const suffix = Math.random().toString(36).slice(2, 10)
    const channel = supabase
      .channel(`my-ops-${userId}-${suffix}`)
      // journeys can't be filtered to "mine": feed rows appear by program_id.
      // journeyChangeEffect decides what each change is worth.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'journeys' }, onJourneyChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'journey_duty_officers', filter: `user_id=eq.${userId}` }, scheduleReload)
      // A programme marked completed or archived leaves this page at once,
      // without waiting for the officer to reload.
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'programs' }, scheduleReload)
      .subscribe((status) => {
        if (!active) return
        if (status === 'SUBSCRIBED') setChannelStatus('live')
        else setChannelStatus('reconnecting') // CHANNEL_ERROR | TIMED_OUT | CLOSED
      })
    return () => {
      active = false
      void supabase.removeChannel(channel)
    }
  }, [onJourneyChange, scheduleReload, supabase, userId])

  // Catch up after the phone sleeps or the network returns — realtime events
  // sent while the socket was down are not replayed.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void load(false) }
    const onOnline = () => { void load(false) }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [load])

  /** Optimistic local patch — realtime/reload confirms it afterwards. */
  const patchJourney = useCallback((journeyId: string, patch: Partial<OpsJourney>) => {
    setJourneys(prev => prev.map(j => (j.id === journeyId ? { ...j, ...patch } : j)))
  }, [])

  const patchOwnDutyOfficer = useCallback((journeyId: string, patch: Partial<DutyOfficer>) => {
    setJourneys(prev => prev.map(j => (j.id !== journeyId ? j : {
      ...j,
      duty_officers: j.duty_officers?.map(d => (d.user_id === userId ? { ...d, ...patch } : d)),
    })))
  }, [userId])

  const markReportSubmitted = useCallback((journeyId: string) => {
    setSubmittedReportIds(prev => new Set(prev).add(journeyId))
  }, [])

  const isAdminUser = Boolean(userRole && isAdmin(userRole, adminGranted))
  const liveState: LiveState = !online ? 'offline' : loadFailed ? 'stale' : channelStatus

  return {
    loading,
    journeys,
    activePrograms,
    completedAssignments,
    notHeldAssignments,
    submittedReportIds,
    finishedPapaKeys,
    userId,
    userRole,
    isAdminUser,
    liveState,
    /** The latest load failed. Distinct from "stale", which also covers a dropped live connection. */
    loadFailed,
    reload,
    patchJourney,
    patchOwnDutyOfficer,
    markReportSubmitted,
  }
}
