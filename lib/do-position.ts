/**
 * Where the duty officer is standing: Vanguard and Arrived.
 *
 *   Vanguard  the officer is at Eagle Square, waiting for Papa's flight to land.
 *   Arrived   the officer and Papa have reached the place this trip was going
 *             to: the Nest, the Theatre (after Chapman at the gate), Eagle
 *             Square, or the journey's own destination.
 *
 * Both are call signs on the timeline, but neither is a journey status. The
 * journey keeps the status it had (planned, Cocktail, Chapman…), so nothing
 * that depends on the status changes: the return escort, the final checkpoint,
 * travel with Papa, the post-op report. A position stands until the journey
 * next moves, exactly like a traffic report, and while Arrived stands the
 * SITREP clock waits, because a parked Cheetah has nothing to report.
 *
 * Dependency-free so tests/do-position.test.cjs can load it directly.
 */

export type DOPositionKey = 'vanguard' | 'arrived'
export const POSITION_CALL_SIGNS: DOPositionKey[] = ['vanguard', 'arrived']
export const isPositionCallSign = (value: string | null | undefined): value is DOPositionKey =>
  value === 'vanguard' || value === 'arrived'

export type ArrivalPlace = 'nest' | 'theatre' | 'eagle_square' | 'destination'

/** A position the officer has reported. */
export interface DOPosition {
  key: DOPositionKey
  /** When it was reported (server time where known). */
  at: string
  /** For Arrived: the place, as it was sent ("the Nest"). */
  note?: string | null
}

type PositionJourney = { origin?: string | null; destination?: string | null; journey_type?: string | null; assigned_theatre_id?: string | null }

const NOT_STARTED = ['planned', 'scheduled', 'planning']
const MOVING = ['first_course', 'cocktail', 'chapman', 'dessert']
const at = (value: string | null | undefined, pattern: RegExp) => pattern.test(value ?? '')
const selfArrival = (journey: PositionJourney) => journey.journey_type === 'self_arrival' || at(journey.origin, /self[-\s]?driven/i)
const viaNest = (journey: PositionJourney) =>
  at(journey.origin, /eagle|airport/i) && (journey.journey_type || 'airport_to_nest_to_theatre') === 'airport_to_nest_to_theatre'

/**
 * Vanguard is for an airport pickup that has not started: the officer has
 * reached Eagle Square before Papa. Same rule as report_journey_call_sign.
 */
export function vanguardOffered(input: { journey: PositionJourney; status: string | null | undefined }): boolean {
  return NOT_STARTED.includes(input.status ?? '') && at(input.journey.origin, /eagle|airport/i) && !selfArrival(input.journey)
}

/**
 * The place the officer would be reporting arrival at, or null when Arrived
 * does not apply yet. On the way to the Theatre it is null: reaching the gate
 * is Chapman, and Arrived comes after it.
 */
export function arrivalPlace(input: {
  journey: PositionJourney
  status: string | null | undefined
  returnDestination?: string | null
  /** Travel with Papa to another city: 'travelling' (in the air) or 'arrived' (in that city). */
  travelStage?: 'none' | 'travelling' | 'arrived'
}): ArrivalPlace | null {
  const status = input.status ?? ''
  if (!MOVING.includes(status)) return null
  // In the air there is nowhere to arrive; landing has its own report.
  if (input.travelStage === 'travelling') return null
  // In another city: the venue after Chapman, otherwise Papa's accommodation.
  if (input.travelStage === 'arrived') return status === 'chapman' ? 'theatre' : status === 'first_course' ? null : 'destination'
  if (input.returnDestination === 'nest') return 'nest'
  if (input.returnDestination === 'eagle_square') return 'eagle_square'
  if (status === 'chapman') return 'theatre'
  // Dessert is the departure from the Theatre for the Nest.
  if (status === 'dessert') return 'nest'
  // An airport pickup lodges at the Nest before First Course to the Theatre.
  if (status === 'cocktail' && viaNest(input.journey)) return 'nest'
  const destination = input.journey.destination
  if (at(destination, /nest|hotel/i)) return 'nest'
  if (at(destination, /eagle|airport/i)) return 'eagle_square'
  if (input.journey.assigned_theatre_id || at(destination, /theatre|theater|venue|church/i)) return null
  return destination?.trim() ? 'destination' : null
}

/** "the Nest", "the Theatre", "Eagle Square", or the journey's own destination. */
export function arrivalPlaceName(place: ArrivalPlace, journey: { destination?: string | null }, awayCity?: string | null): string {
  if (awayCity) return place === 'theatre' ? `the venue in ${awayCity}` : `Papa’s accommodation in ${awayCity}`
  if (place === 'nest') return 'the Nest'
  if (place === 'theatre') return 'the Theatre'
  if (place === 'eagle_square') return 'Eagle Square'
  return journey.destination?.trim() || 'the destination'
}

/**
 * Whether a reported position still stands. The journey's next move ends it:
 * a call sign that changes the status, the return escort, travel with Papa.
 * All of those stamp the journey's status time, so a position stands while it
 * is not older than that stamp. (Both are server times; a few seconds' grace
 * covers a report and a status written in the same moment.)
 */
export function positionStands(position: DOPosition | null | undefined, status: string | null | undefined, statusUpdatedAt: string | null | undefined): boolean {
  if (!position) return false
  const state = status ?? ''
  if (state === 'completed' || state === 'cancelled' || state === 'broken_arrow') return false
  if (position.key === 'vanguard' && !NOT_STARTED.includes(state)) return false
  if (position.key === 'arrived' && !MOVING.includes(state)) return false
  const reported = Date.parse(position.at)
  const moved = Date.parse(statusUpdatedAt ?? '')
  if (!Number.isFinite(reported)) return false
  return !Number.isFinite(moved) || reported >= moved - 2000
}

