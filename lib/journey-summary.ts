import { CALL_SIGN_KEY_TO_DB_ENUM } from '@/lib/constants/call-signs'
import { completionLabel, isSelfArrival, travelFromRow, type DOCompletionReason } from '@/lib/duty-workflow'
import { didNotTakePlace } from '@/lib/journey-not-held'
import { isPlatformAdminAuthority } from '@/lib/unit-access'

/**
 * How one finished journey went, put together from what the app recorded while
 * it ran: its times, call signs, incidents and check-ins. Nothing is stored for
 * it. The server route reads the rows; this file turns them into the summary.
 */

/**
 * Administrators, the executive, the Head of Command, and the journey's own
 * HOP. The HOP keeps it after the programme closes, which is when it is read;
 * their right to change the programme still ends then.
 */
export function canReadJourneySummary(
  viewer: { id?: string | null; role?: string | null; has_admin_access?: boolean | null } | null | undefined,
  programme: { hop_user_id?: string | null } | null | undefined,
): boolean {
  if (!viewer?.id) return false
  return isPlatformAdminAuthority(viewer.role, viewer.has_admin_access)
    || viewer.role === 'head_of_command'
    || programme?.hop_user_id === viewer.id
}

export type JourneySummaryStep = {
  id: string
  sign: string
  at: string
  by: string | null
  note: string | null
  /** The report was corrected afterwards, so it does not count. */
  undone: boolean
}

export type JourneySummaryIncident = {
  id: string
  type: string
  severity: string | null
  status: string | null
  description: string | null
  openedAt: string | null
  reportedBy: string | null
  acknowledgedAt: string | null
  resolvedAt: string | null
}

export type JourneySummary = {
  id: string
  outcome: 'completed' | 'cancelled' | 'not_held' | 'open'
  /** How it ended, in words. */
  ending: string
  papa: string
  programme: string | null
  origin: string | null
  destination: string | null
  cheetah: string | null
  driver: string | null
  officers: { name: string; lead: boolean }[]
  notes: string | null
  times: {
    plannedDeparture: string | null
    plannedArrival: string | null
    /** The first movement call sign. Null when Papa came by himself, or none was sent. */
    setOff: string | null
    /** Reported at the gate or at the destination. */
    arrived: string | null
    closed: string | null
    closedBy: string | null
    /** Positive is late, negative is early. Null when either time is missing. */
    departureLateMs: number | null
    arrivalLateMs: number | null
    /** From the first report until it was closed. */
    durationMs: number | null
  }
  steps: JourneySummaryStep[]
  incidents: JourneySummaryIncident[]
  /** A Broken Arrow is on the timeline, but no incident record is left. */
  alarmWithoutIncident: boolean
  traffic: { sign: string; count: number }[]
  /** "All normal" check-ins. */
  checkIns: number
  /** Parts that could not be read, so a gap is never shown as "none". */
  incomplete: ('timeline' | 'incidents' | 'checkIns' | 'officers')[]
}

type Row = Record<string, any>
export type JourneySummarySource = {
  journey: Row
  programme: Row | null
  papa: Row | null
  cheetah: Row | null
  team: readonly Row[]
  events: readonly Row[]
  incidents: readonly Row[]
  checkIns: number
  /** Names by officer id. */
  names: ReadonlyMap<string, string>
  incomplete?: JourneySummary['incomplete']
  now: number
}

const SIGN = CALL_SIGN_KEY_TO_DB_ENUM
const MOVEMENTS = [SIGN.first_course, SIGN.cocktail, SIGN.dessert]
const ARRIVALS = [SIGN.chapman, SIGN.arrived]
const TRAFFIC = [SIGN.blue_cocktail, SIGN.red_cocktail, SIGN.re_order] as string[]

const timeOf = (value: string | null | undefined) => {
  const at = Date.parse(value ?? '')
  return Number.isNaN(at) ? null : at
}
const between = (from: string | null, to: string | null) => {
  const start = timeOf(from), end = timeOf(to)
  return start === null || end === null ? null : end - start
}

export function buildJourneySummary(source: JourneySummarySource): JourneySummary {
  const { journey, programme, names } = source
  const nameOf = (id: string | null | undefined) => (id ? names.get(id) ?? null : null)

  const steps: JourneySummaryStep[] = source.events
    .map(event => ({
      id: event.id,
      sign: event.event_type,
      at: event.triggered_at ?? event.created_at,
      by: nameOf(event.triggered_by),
      note: event.description?.trim() || null,
      undone: Boolean(event.metadata?.undone_at),
    }))
    .sort((a, b) => (timeOf(a.at) ?? 0) - (timeOf(b.at) ?? 0))
  const stood = steps.filter(step => !step.undone)
  const first = (signs: readonly (string | undefined)[]) => stood.find(step => signs.includes(step.sign))?.at ?? null

  const outcome: JourneySummary['outcome'] = journey.status === 'completed' ? 'completed'
    : journey.status === 'cancelled' ? 'cancelled'
    : didNotTakePlace(journey, programme, source.now) ? 'not_held'
    : 'open'
  const reason = journey.do_completion_reason as DOCompletionReason | null
  const ending = outcome === 'completed' ? (reason ? completionLabel(reason, travelFromRow(journey)) : 'Completed')
    : outcome === 'cancelled' ? (first([...MOVEMENTS, SIGN.chapman]) ? 'Cancelled after it had started' : 'Cancelled before it started')
    : outcome === 'not_held' ? 'It was never started, and its programme has ended'
    : 'Not finished yet'

  const setOff = isSelfArrival(journey) ? null : first(MOVEMENTS)
  const arrived = first(ARRIVALS)
  const closed = outcome === 'completed' ? journey.completed_at ?? journey.status_updated_at ?? null
    : outcome === 'cancelled' ? journey.status_updated_at ?? null
    : null
  const plannedDeparture = journey.etd ?? journey.scheduled_departure ?? null
  const plannedArrival = journey.eta ?? journey.scheduled_arrival ?? null
  const duration = between(setOff ?? arrived, closed)

  const team = source.team.filter(row => row.status !== 'rejected')
  const lead = journey.assigned_duty_officer_id ?? journey.assigned_do_id ?? null
  const officerIds = team.length > 0
    ? [...team].sort((a, b) => Number(Boolean(b.is_lead)) - Number(Boolean(a.is_lead))).map(row => ({ id: row.user_id as string, lead: Boolean(row.is_lead) }))
    : lead ? [{ id: lead as string, lead: true }] : []

  const incidents: JourneySummaryIncident[] = source.incidents.map(row => ({
    id: row.id,
    type: row.type,
    severity: row.severity ?? null,
    status: row.status ?? null,
    description: row.description?.trim() || null,
    openedAt: row.reported_at ?? row.created_at ?? null,
    reportedBy: nameOf(row.reported_by ?? row.created_by),
    acknowledgedAt: row.acknowledged_at ?? null,
    resolvedAt: row.resolved_at ?? null,
  })).sort((a, b) => (timeOf(a.openedAt) ?? 0) - (timeOf(b.openedAt) ?? 0))

  const incomplete = source.incomplete ?? []
  return {
    id: journey.id,
    outcome,
    ending,
    papa: [source.papa?.title, source.papa?.full_name].filter(Boolean).join(' ') || 'This Papa',
    programme: programme?.name ?? null,
    origin: journey.origin ?? null,
    destination: journey.destination ?? null,
    cheetah: [source.cheetah?.call_sign, source.cheetah?.registration_number].filter(Boolean).join(' · ') || null,
    driver: source.cheetah?.driver_name ?? null,
    officers: officerIds.map(officer => ({ name: nameOf(officer.id) ?? 'Name not available', lead: officer.lead })),
    notes: journey.notes?.trim() || null,
    times: {
      plannedDeparture,
      plannedArrival,
      setOff,
      arrived,
      closed,
      closedBy: outcome === 'completed' ? nameOf(journey.completed_by) : null,
      departureLateMs: between(plannedDeparture, setOff),
      arrivalLateMs: between(plannedArrival, arrived),
      durationMs: duration !== null && duration >= 0 ? duration : null,
    },
    steps,
    incidents,
    alarmWithoutIncident: incidents.length === 0 && !incomplete.includes('incidents') && stood.some(step => step.sign === SIGN.broken_arrow),
    traffic: TRAFFIC.map(sign => ({ sign, count: stood.filter(step => step.sign === sign).length })).filter(row => row.count > 0),
    checkIns: source.checkIns,
    incomplete,
  }
}
