export type DOReturnDestination = 'nest' | 'eagle_square'
export type DOCompletionReason = 'nest_settled' | 'flight_departed' | 'flight_landed' | 'papa_departed'

export const DO_COMPLETION_LABELS: Record<DOCompletionReason, string> = {
  nest_settled: 'Papa is settled at the Nest',
  flight_departed: 'Papa has boarded and the flight has taken off',
  flight_landed: 'Papa’s flight has landed',
  papa_departed: 'Papa has left in his own transport',
}

type DutyJourney = { origin?: string | null; destination?: string | null; assigned_theatre_id?: string | null; journey_type?: string | null }

/** Papa came in his own transport, so the DO has no return escort to run. */
export function isSelfArrival(journey: { origin?: string | null; journey_type?: string | null }): boolean {
  return journey.journey_type === 'self_arrival' || /self[-\s]?driven/i.test(journey.origin || '')
}

export function isTheatreDuty(journey: { destination?: string | null; assigned_theatre_id?: string | null }): boolean {
  const destination = journey.destination?.toLowerCase() || ''
  if (/nest|hotel|eagle|airport/.test(destination)) return false
  return Boolean(journey.assigned_theatre_id || /theatre|theater|venue|church/.test(destination))
}

/** A Theatre duty needs a return escort to the Nest or Eagle Square, unless Papa came by himself. */
export function needsReturnEscort(journey: DutyJourney): boolean {
  return isTheatreDuty(journey) && !isSelfArrival(journey)
}

export function dutyCompletionReasons(journey: DutyJourney, returnDestination?: DOReturnDestination | null): DOCompletionReason[] {
  if (returnDestination === 'nest') return ['nest_settled']
  if (returnDestination === 'eagle_square') return ['flight_departed', 'flight_landed']
  // A Papa who arrived by himself but is being taken on to the Nest or Eagle
  // Square ends like any other escort there: the database asks for that
  // checkpoint, not "left in his own transport".
  if (isSelfArrival(journey) && !/nest|hotel|eagle|airport/i.test(journey.destination || '')) return ['papa_departed']
  if (isTheatreDuty(journey)) return []
  if (/nest|hotel/i.test(journey.destination || '')) return ['nest_settled']
  if (/eagle|airport/i.test(journey.destination || '')) return ['flight_departed', 'flight_landed']
  return ['nest_settled', 'flight_departed', 'flight_landed']
}

// ── Post-op report timing ────────────────────────────────────────────────────
// A DO writes the post-op report once, after the Papa's whole participation is
// over and the DO has left him: Papa flew out from Eagle Square, left in his
// own transport, or was settled back at the Nest after the Theatre and the DO
// was discharged. Earlier legs (Eagle Square to the Nest on arrival) do not
// open it, and neither does a finished leg while another journey for the same
// Papa is still planned or under way.

type PapaDutyRow = DutyJourney & {
  id: string
  papa_id?: string | null
  program_id?: string | null
  status?: string | null
  do_completion_reason?: string | null
}

/** One Papa's participation (a Papa record belongs to one programme). */
export const papaDutyKey = (journey: Pick<PapaDutyRow, 'papa_id'>) => `papa:${journey.papa_id ?? ''}`

const THEATRE_WORDS = /theatre|theater|venue|church/i

/** This completed journey is where the DO left Papa for good. */
export function endsPapaParticipation(journey: PapaDutyRow): boolean {
  const reason = journey.do_completion_reason
  // Completed before checkpoints were recorded: treat as the end, as before.
  if (!reason) return true
  if (reason === 'flight_departed' || reason === 'flight_landed' || reason === 'papa_departed') return true
  // Settled at the Nest after the Theatre, not on arrival from Eagle Square.
  if (reason === 'nest_settled') return isTheatreDuty(journey) || THEATRE_WORDS.test(journey.origin || '')
  return false
}

/** Keys (papaDutyKey) of the Papas whose participation is over: ended, and nothing left open. */
export function finishedPapaParticipations(journeys: PapaDutyRow[]): Set<string> {
  const open = new Set<string>()
  const ended = new Set<string>()
  for (const journey of journeys) {
    if (!journey.papa_id) continue
    const key = papaDutyKey(journey)
    if (journey.status === 'completed') { if (endsPapaParticipation(journey)) ended.add(key) }
    else if (journey.status !== 'cancelled') open.add(key)
  }
  return new Set(Array.from(ended).filter(key => !open.has(key)))
}

const finishedAt = (journey: { completed_at?: string | null; status_updated_at?: string | null }) => {
  const at = Date.parse(journey.completed_at ?? journey.status_updated_at ?? '')
  return Number.isFinite(at) ? at : 0
}

/**
 * Sorts the DO's completed journeys into post-op reports: exactly one per
 * Papa, filed against his last trip and due only once his participation is
 * over. A journey with no Papa is its own report.
 */
export function postOpReports<T extends { id: string; papa_id?: string | null; completed_at?: string | null; status_updated_at?: string | null }>(
  completed: T[],
  submittedIds: ReadonlySet<string>,
  finished: ReadonlySet<string>,
): { due: T[]; submitted: T[]; waiting: T[] } {
  const groups = new Map<string, T[]>()
  for (const journey of completed) {
    const key = journey.papa_id ? papaDutyKey(journey) : `journey:${journey.id}`
    const group = groups.get(key)
    if (group) group.push(journey)
    else groups.set(key, [journey])
  }
  const due: T[] = [], submitted: T[] = [], waiting: T[] = []
  groups.forEach((unsorted, key) => {
    // Last trip first: the report is written at the end of the Papa's last trip.
    const group = unsorted.slice().sort((a, b) => finishedAt(b) - finishedAt(a))
    const reported = group.find(journey => submittedIds.has(journey.id))
    if (reported) submitted.push(reported)
    else if (!group[0].papa_id || finished.has(key)) due.push(group[0])
    else waiting.push(group[0])
  })
  return { due, submitted, waiting }
}
