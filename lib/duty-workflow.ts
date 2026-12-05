export type DOReturnDestination = 'nest' | 'eagle_square'
export type DOCompletionReason = 'nest_settled' | 'flight_departed' | 'flight_landed' | 'papa_departed' | 'arrived_at_destination'

export const DO_COMPLETION_LABELS: Record<DOCompletionReason, string> = {
  arrived_at_destination: 'Papa has arrived safely at the destination',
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

/**
 * The checkpoints that end this journey. A Papa's stay is planned as one
 * journey per leg (Eagle Square → Nest, Nest → Theatre, Theatre → Nest or
 * Eagle Square), so a leg ends when Papa arrives at its destination. A journey
 * that already recorded a return escort (the old single-journey flow) keeps
 * that escort's checkpoint.
 */
export function dutyCompletionReasons(journey: DutyJourney, returnDestination?: DOReturnDestination | null): DOCompletionReason[] {
  if (returnDestination === 'nest') return ['nest_settled']
  if (returnDestination === 'eagle_square') return ['flight_departed', 'flight_landed']
  if (/nest|hotel/i.test(journey.destination || '')) return ['nest_settled']
  if (/eagle|airport/i.test(journey.destination || '')) return ['arrived_at_destination', 'flight_departed', 'flight_landed']
  if (isSelfArrival(journey)) return ['arrived_at_destination', 'papa_departed']
  return ['arrived_at_destination']
}

/**
 * Papa has reached this leg's destination, so the next step is to complete the
 * journey. A Theatre leg arrives with Chapman (at the Theatre gate); a leg to
 * the Nest or Eagle Square has no arrival call sign, so it is due as soon as
 * it is under way.
 */
export function legArrivalDue(journey: DutyJourney, status: string | null | undefined): boolean {
  if (!status || ['planned', 'scheduled', 'completed', 'cancelled', 'broken_arrow'].includes(status)) return false
  if (isTheatreDuty(journey) && !isSelfArrival(journey)) return status === 'chapman' || status === 'dessert'
  return true
}
