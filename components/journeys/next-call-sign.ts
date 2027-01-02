import { firstCallSignFor, nextCallSignFor, type CallSignKey } from '@/lib/constants/call-signs'
import { isSelfArrival, needsReturnEscort } from '@/lib/duty-workflow'

export type CallSignJourney = {
  status: string
  papa_id?: string | null
  origin?: string | null
  destination?: string | null
  journey_type?: string | null
  assigned_theatre_id?: string | null
  do_return_destination?: string | null
  do_travel_started_at?: string | null
  do_travel_arrived_at?: string | null
}

const NOT_STARTED = ['planned', 'planning', 'scheduled']

/**
 * The next movement for a journey, by the same rules as the mission card in My
 * Operations. 'complete' means the final checkpoint is next. Null means there
 * is no call sign to press: the officer records the escort or the arrival.
 */
export function nextMovement(journey: CallSignJourney): CallSignKey | 'complete' | null {
  const { status } = journey
  const planned = NOT_STARTED.includes(status)
  const brokenArrow = status === 'broken_arrow'
  const hasPapa = Boolean(journey.papa_id)
  const selfArrival = isSelfArrival(journey)

  if (journey.do_travel_started_at && !brokenArrow) {
    // On the way to the other city the only step is to report arrival. Once
    // there the movements start again: to the venue, away from it, then done.
    if (!journey.do_travel_arrived_at) return null
    return status === 'chapman' ? 'dessert' : status === 'dessert' ? 'complete' : 'chapman'
  }
  // A Papa in his own transport is met at the Theatre gate.
  if (planned) return selfArrival ? 'chapman' : firstCallSignFor(journey.origin, journey.destination)
  if (!brokenArrow && (journey.do_return_destination || (selfArrival && hasPapa))) return 'complete'
  if (hasPapa && ['chapman', 'dessert'].includes(status) && needsReturnEscort(journey)) return null
  return nextCallSignFor(status, journey.origin, journey.journey_type, journey.destination)
}

/** What the call-sign dialog offers: the next movement, then the two exceptions. */
export function availableCallSigns(journey: CallSignJourney): string[] {
  const { status } = journey
  if (['completed', 'cancelled'].includes(status)) return []
  const signs: string[] = []
  const next = nextMovement(journey)
  // A duty with a Papa ends with its final checkpoint, never with a bare status.
  if (next === 'complete') { if (!journey.papa_id) signs.push('completed') }
  else if (next) signs.push(next)
  // Leaving the Theatre can be reported whether or not the escort is recorded yet.
  const stillAway = journey.do_travel_started_at && !journey.do_travel_arrived_at
  if (status === 'chapman' && !journey.do_return_destination && !stillAway && !signs.includes('dessert')) signs.push('dessert')
  if (status !== 'broken_arrow') signs.push('broken_arrow')
  signs.push('cancelled')
  return signs
}

/** The movements: where the Papa is. Only the journey's duty officer reports them. */
export const MOVEMENT_CALL_SIGNS = ['first_course', 'cocktail', 'chapman', 'dessert']

/**
 * The dialog's list for this person. Anyone else who may open it (Command, a
 * Head of Programme) keeps the exceptions: Broken Arrow for an officer who
 * cannot send it, Cancel, and closing a journey that has no Papa.
 */
export function callSignsFor(journey: CallSignJourney, isDutyOfficer: boolean): string[] {
  const signs = availableCallSigns(journey)
  return isDutyOfficer ? signs : signs.filter(sign => !MOVEMENT_CALL_SIGNS.includes(sign))
}
