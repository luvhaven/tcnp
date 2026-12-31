export type DOReturnDestination = 'nest' | 'eagle_square'
/**
 * How a duty ended. A Papa has one journey per trip, so ending a journey is not
 * always the end of his time with us:
 *   flight_departed  he boarded and his sessions are over (the plane need not
 *                    have taken off)
 *   flight_onward    he boarded for another city and is still with us
 *   flight_landed    no longer offered, since boarding is enough; kept because
 *                    earlier journeys ended with it
 */
export type DOCompletionReason = 'nest_settled' | 'flight_departed' | 'flight_onward' | 'flight_landed' | 'papa_departed'

export const DO_COMPLETION_LABELS: Record<DOCompletionReason, string> = {
  nest_settled: 'Papa is settled at the Nest',
  flight_departed: 'Papa has boarded his flight and his sessions are over',
  flight_onward: 'Papa has boarded for another city and is still with us',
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

/**
 * Eagle Square means one of two things: his sessions are over, or he is off to
 * another city for the next one. The DO says which, because only the first
 * opens the post-op report.
 */
const BOARDED: readonly DOCompletionReason[] = ['flight_departed', 'flight_onward']

/** What closing the journey this way leads to, told before the DO confirms. */
export function completionOutcome(reason: DOCompletionReason): string {
  if (reason === 'flight_departed' || reason === 'flight_landed') return 'The plane does not have to take off first. This ends his operation: you rate the driver, then write the post-op report. If another journey for him is still open, the report waits for it.'
  if (reason === 'papa_departed') return 'You rate the driver now. The post-op report opens when all his sessions are over.'
  return 'You rate the driver now. He is still with us, so the post-op report waits until his sessions are over and he has boarded his last flight.'
}

export function dutyCompletionReasons(journey: DutyJourney, returnDestination?: DOReturnDestination | null, travel?: DOTravel | null): DOCompletionReason[] {
  // Out of station the duty ends where Papa's stay ends.
  if (travel) return ['nest_settled', ...BOARDED]
  if (returnDestination === 'nest') return ['nest_settled']
  if (returnDestination === 'eagle_square') return [...BOARDED]
  // A Papa who arrived by himself but is being taken on to the Nest or Eagle
  // Square ends like any other escort there: the database asks for that
  // checkpoint, not "left in his own transport".
  if (isSelfArrival(journey) && !/nest|hotel|eagle|airport/i.test(journey.destination || '')) return ['papa_departed']
  if (isTheatreDuty(journey)) return []
  if (/nest|hotel/i.test(journey.destination || '')) return ['nest_settled']
  if (/eagle|airport/i.test(journey.destination || '')) return [...BOARDED]
  return ['nest_settled', ...BOARDED]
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
// A Papa has as many journeys as he has trips. The driver is rated after every
// one of them; the post-op report is written once, when the whole operation for
// that Papa is over: his sessions are done and he has boarded his flight (the
// plane need not have taken off). A trip that ends with him settled at the Nest
// or in another city, leaving the Theatre in his own transport, or boarding for
// another city's session does not open it, because he is still with us. Neither
// does a finished leg while another journey for the same Papa is still planned
// or under way.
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
  created_at?: string | null
  completed_at?: string | null
  status_updated_at?: string | null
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
  // His sessions are over and he has boarded.
  if (reason === 'flight_departed' || reason === 'flight_landed') return true
  // Anything else (settled at the Nest or in another city, boarded for another
  // city's session, left in his own transport, closed without a checkpoint) is
  // the end only once the programme's sessions are over. Until then he is still
  // with us and another journey may follow.
  if (journey.program_id) return programmeSessionsOver(journey.programs, today)
  // A journey that belongs to no programme has no sessions to wait for.
  if (!reason || reason === 'papa_departed') return true
  // Settled in the city the DO travelled to with him: a journey that went to
  // Eagle Square can only end "settled" in that case.
  if (reason === 'nest_settled') return journey.do_return_destination === 'eagle_square' || /eagle|airport/i.test(journey.destination || '') || isTheatreDuty(journey) || THEATRE_WORDS.test(journey.origin || '')
  return false
}

const timeOf = (value: string | null | undefined) => {
  const at = Date.parse(value ?? '')
  return Number.isFinite(at) ? at : 0
}
const finishedAt = (journey: { completed_at?: string | null; status_updated_at?: string | null }) => timeOf(journey.completed_at ?? journey.status_updated_at)

/**
 * Keys (papaDutyKey) of the Papas whose whole operation is over: ended, nothing
 * left open, and no later trip that says he came back.
 *
 * A trip counts as later when it was *created* after he was seen off. Going by
 * the time it was closed instead would let an old leg that Command tidies up a
 * day late withhold a report that is due.
 *
 * `neverRan` picks out the trips that did not take place: they are not still open.
 */
export function finishedPapaParticipations<T extends PapaDutyRow>(journeys: T[], today: string = lagosToday(), neverRan: (journey: T) => boolean = () => false): Set<string> {
  const open = new Set<string>()
  const endedAt = new Map<string, number>()
  const stillWithUs: PapaDutyRow[] = []
  for (const journey of journeys) {
    if (!journey.papa_id || neverRan(journey)) continue
    const key = papaDutyKey(journey)
    if (journey.status === 'completed') {
      if (endsPapaParticipation(journey, today)) endedAt.set(key, Math.max(endedAt.get(key) ?? 0, finishedAt(journey)))
      else stillWithUs.push(journey)
    } else if (journey.status !== 'cancelled') open.add(key)
  }
  for (const journey of stillWithUs) {
    const key = papaDutyKey(journey)
    const ended = endedAt.get(key)
    if (ended && timeOf(journey.created_at) > ended) endedAt.delete(key)
  }
  return new Set(Array.from(endedAt.keys()).filter(key => !open.has(key)))
}

/**
 * Sorts the DO's finished journeys into post-op reports: exactly one per
 * Papa, filed against his last trip and due only once his participation is
 * over. A trip that never took place is reported on too, but the report goes
 * with one that did when there is one. A journey with no Papa is its own report.
 */
export function postOpReports<T extends { id: string; status?: string | null; papa_id?: string | null; completed_at?: string | null; status_updated_at?: string | null }>(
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
    const group = unsorted.slice().sort((a, b) => Number(b.status === 'completed') - Number(a.status === 'completed') || finishedAt(b) - finishedAt(a))
    const reported = group.find(journey => submittedIds.has(journey.id))
    if (reported) submitted.push(reported)
    else if (!group[0].papa_id || finished.has(key)) due.push(group[0])
    else waiting.push(group[0])
  })
  return { due, submitted, waiting }
}

// ── Which mission comes first ────────────────────────────────────────────────
// An officer can hold several journeys at once. My Operations and the Dashboard
// both open on the first of this list, so they always name the same one.

/** Every status before the convoy leaves, not only 'planned'. */
const NOT_LEFT_YET = ['planned', 'planning', 'scheduled']
export const isPreDeparture = (status?: string | null) => Boolean(status) && NOT_LEFT_YET.includes(status as string)

type MissionRow = { status?: string | null; etd?: string | null; scheduled_departure?: string | null }

/** Soonest departure first. A journey with no time is not the next one: it goes last. */
export function byDeparture(a: MissionRow, b: MissionRow): number {
  const at = (row: MissionRow) => timeOf(row.etd ?? row.scheduled_departure) || Number.POSITIVE_INFINITY
  const first = at(a), second = at(b)
  return first === second ? 0 : first - second
}

/**
 * The officer's missions, most pressing first: an emergency, then a journey
 * under way, then one waiting for his answer, then the next to leave. A new
 * assignment must never take the place of the mission he is driving.
 */
export function orderMissions<T extends MissionRow>(missions: readonly T[], awaitsAnswer: (mission: T) => boolean): T[] {
  const rank = (mission: T) => {
    if (mission.status === 'broken_arrow') return 0
    // Command can start a journey for an officer who has not accepted it yet:
    // it is under way, but the one he accepted and is driving is still first.
    if (!isPreDeparture(mission.status)) return awaitsAnswer(mission) ? 2 : 1
    return awaitsAnswer(mission) ? 3 : 4
  }
  return missions
    .map((mission, index) => ({ mission, index, rank: rank(mission) }))
    .sort((a, b) => a.rank - b.rank || byDeparture(a.mission, b.mission) || a.index - b.index)
    .map(row => row.mission)
}
