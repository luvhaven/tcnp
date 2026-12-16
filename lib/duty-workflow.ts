export type DOReturnDestination = 'nest' | 'eagle_square'
export type DOCompletionReason = 'nest_settled' | 'flight_departed' | 'flight_landed' | 'papa_departed'

export const DO_COMPLETION_LABELS: Record<DOCompletionReason, string> = {
  nest_settled: 'Papa is settled at the Nest',
  flight_departed: 'Papa has boarded and the flight has taken off',
  flight_landed: 'Papa’s flight has landed',
  papa_departed: 'Papa has left in his own transport',
}

type DutyJourney = { origin?: string | null; destination?: string | null; assigned_theatre_id?: string | null; journey_type?: string | null }

// ── Travelling with Papa to another city ─────────────────────────────────────
// Some Papas speak in other cities and fly out through Eagle Square with their
// duty officer. That is a stage of the same duty, not its end: the DO reports
// "travelling with Papa", then "arrived", and the duty finishes in that city
// when Papa is settled at his accommodation or has boarded his flight after
// the event (record_do_travel, 20261213140000).

/** The cities offered as one tap. Any other city can be typed. */
export const DO_TRAVEL_CITIES = ['Abuja', 'Kaduna'] as const

export interface DOTravel {
  city: string
  startedAt: string
  /** Null while the DO and Papa are still on the way. */
  arrivedAt: string | null
}
export type DOTravelStage = 'none' | 'travelling' | 'arrived'
export type DOTravelAction = 'start' | 'arrive' | 'cancel'

type TravelRow = { do_travel_city?: string | null; do_travel_started_at?: string | null; do_travel_arrived_at?: string | null }

/** The travel recorded on a journey row, or null. Safe on rows from before the columns existed. */
export function travelFromRow(row: TravelRow | null | undefined): DOTravel | null {
  if (!row?.do_travel_started_at || !row.do_travel_city) return null
  return { city: row.do_travel_city, startedAt: row.do_travel_started_at, arrivedAt: row.do_travel_arrived_at ?? null }
}

export function travelStage(travel: DOTravel | null | undefined): DOTravelStage {
  if (!travel) return 'none'
  return travel.arrivedAt ? 'arrived' : 'travelling'
}

/** A city name as the server will store it, or null when it is not usable. */
export function normaliseTravelCity(input: string | null | undefined): string | null {
  const city = (input ?? '').trim().replace(/\s+/g, ' ')
  return city.length >= 2 && city.length <= 60 ? city : null
}

/**
 * Travel leaves through Eagle Square: after the escort there, or on a journey
 * whose destination is Eagle Square. Same rule as record_do_travel.
 */
export function canStartTravel(input: {
  journey: DutyJourney
  status: string | null | undefined
  hasPapa: boolean
  returnDestination?: DOReturnDestination | null
  travel?: DOTravel | null
}): boolean {
  const status = input.status ?? ''
  if (!input.hasPapa || input.travel) return false
  if (['planned', 'scheduled', 'planning', 'completed', 'cancelled'].includes(status)) return false
  if (input.returnDestination === 'eagle_square') return true
  return !input.returnDestination && /eagle|airport/i.test(input.journey.destination || '')
}

/** The final-checkpoint wording, which names the city once the DO has travelled. */
export function completionLabel(reason: DOCompletionReason, travel?: DOTravel | null): string {
  if (travel && reason === 'nest_settled') return `Papa is settled at his accommodation in ${travel.city}`
  return DO_COMPLETION_LABELS[reason]
}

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

export function dutyCompletionReasons(journey: DutyJourney, returnDestination?: DOReturnDestination | null, travel?: DOTravel | null): DOCompletionReason[] {
  // Out of station the duty ends where Papa's stay ends.
  if (travel) return ['nest_settled', 'flight_departed']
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

// ── Where the duty stands ────────────────────────────────────────────────────
// The short line of stages on the DO's card: what is behind, where they are
// now, what is still ahead. Travel to another city is one more stage of the
// same duty.

export type DutyStageState = 'done' | 'current' | 'todo'
export interface DutyStage { key: 'transit' | 'theatre' | 'return' | 'travel' | 'finish'; label: string; state: DutyStageState }

export function dutyStages(input: {
  journey: DutyJourney
  status: string | null | undefined
  hasPapa: boolean
  returnDestination?: DOReturnDestination | null
  travel?: DOTravel | null
}): DutyStage[] {
  const { journey, returnDestination, travel } = input
  const status = input.status ?? ''
  const selfArrival = isSelfArrival(journey)
  const theatre = isTheatreDuty(journey)
  const keys: Array<{ key: DutyStage['key']; label: string }> = []
  if (!selfArrival) keys.push({ key: 'transit', label: 'On the way' })
  if (theatre) keys.push({ key: 'theatre', label: 'Theatre' })
  if (input.hasPapa && theatre && !selfArrival) {
    keys.push({ key: 'return', label: returnDestination === 'nest' ? 'Nest' : returnDestination === 'eagle_square' ? 'Eagle Square' : 'Escort' })
  }
  if (travel) keys.push({ key: 'travel', label: travel.city })
  keys.push({ key: 'finish', label: 'Duty done' })

  let current: DutyStage['key'] | null
  if (status === 'completed') current = null
  else if (['planned', 'scheduled', 'planning', 'cancelled', ''].includes(status)) current = null
  else if (travel) current = 'travel'
  else if (returnDestination && keys.some(k => k.key === 'return')) current = 'return'
  else if (theatre && (status === 'chapman' || status === 'dessert' || selfArrival)) current = 'theatre'
  else current = keys[0].key === 'finish' ? null : keys[0].key

  const done = status === 'completed'
  const at = current ? keys.findIndex(k => k.key === current) : -1
  return keys.map((k, index) => ({
    ...k,
    state: done ? 'done' : at < 0 ? 'todo' : index < at ? 'done' : index === at ? 'current' : 'todo',
  }))
}

// ── Post-op report timing ────────────────────────────────────────────────────
// A DO writes the post-op report once, after the Papa's sessions for the
// programme are over and he has gone back to Eagle Square: his flight has left.
// A day's trip that ends with him settled at the Nest, or leaving the Theatre
// in his own transport, does not open it, because he may be back for the next
// session. Neither does a finished leg while another journey for the same Papa
// is still planned or under way.
//
// A Papa who never leaves through Eagle Square (he lives in the city) would
// otherwise never be reported on, so for him the report opens once the
// programme itself is over: closed, or past its last day.

type PapaDutyRow = DutyJourney & {
  id: string
  papa_id?: string | null
  program_id?: string | null
  status?: string | null
  do_completion_reason?: string | null
  /** Where the DO escorted him after the Theatre: 'nest' or 'eagle_square'. */
  do_return_destination?: string | null
  /** The journey's programme, when the row was read with it. */
  programs?: { status?: string | null; end_date?: string | null } | null
}

/** Today's date in Lagos, as YYYY-MM-DD (the programme's own calendar). */
const lagosToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

/** The programme's sessions are over: it is closed, or its last day has passed. */
export function programmeSessionsOver(programme: { status?: string | null; end_date?: string | null } | null | undefined, today: string = lagosToday()): boolean {
  if (!programme) return false
  if (programme.status === 'completed' || programme.status === 'archived') return true
  const lastDay = (programme.end_date ?? '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && lastDay < today
}

/** One Papa's participation (a Papa record belongs to one programme). */
export const papaDutyKey = (journey: Pick<PapaDutyRow, 'papa_id'>) => `papa:${journey.papa_id ?? ''}`

const THEATRE_WORDS = /theatre|theater|venue|church/i

/**
 * This completed journey is where the DO left Papa for good.
 * `today` is the date in Lagos (YYYY-MM-DD); it is a parameter for tests.
 */
export function endsPapaParticipation(journey: PapaDutyRow, today: string = lagosToday()): boolean {
  const reason = journey.do_completion_reason
  // He went back to Eagle Square and his flight has left.
  if (reason === 'flight_departed' || reason === 'flight_landed') return true
  // The DO travelled with him to another city and the duty ended there: a
  // journey that went to Eagle Square can only end "settled" in that case.
  if (reason === 'nest_settled' && (journey.do_return_destination === 'eagle_square' || /eagle|airport/i.test(journey.destination || ''))) return true
  // Anything else (settled at the Nest, left in his own transport, closed
  // without a checkpoint) is the end only once the programme's sessions are
  // over. Until then he may be back tomorrow.
  if (journey.program_id) return programmeSessionsOver(journey.programs, today)
  // A journey that belongs to no programme has no sessions to wait for.
  if (!reason || reason === 'papa_departed') return true
  if (reason === 'nest_settled') return isTheatreDuty(journey) || THEATRE_WORDS.test(journey.origin || '')
  return false
}

/** Keys (papaDutyKey) of the Papas whose participation is over: ended, and nothing left open. */
export function finishedPapaParticipations(journeys: PapaDutyRow[], today: string = lagosToday()): Set<string> {
  const open = new Set<string>()
  const ended = new Set<string>()
  for (const journey of journeys) {
    if (!journey.papa_id) continue
    const key = papaDutyKey(journey)
    if (journey.status === 'completed') { if (endsPapaParticipation(journey, today)) ended.add(key) }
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
