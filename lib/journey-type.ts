/**
 * The journey type saved with a route. A leg with "Self-Driven" at either end
 * is a self-arrival duty: Papa uses his own transport, so there is no return
 * escort and the duty ends when he has left. The database reads the same from
 * journey_type = 'self_arrival', which is what lets "Papa has left in his own
 * transport" close a Theatre to Self-Driven leg.
 */
export const SELF_ARRIVAL = 'self_arrival'

const selfDriven = (place: string | null | undefined) => /self[-\s]?driven/i.test(place ?? '')

export function journeyTypeForRoute(origin: string | null | undefined, destination: string | null | undefined, chosen: string | null | undefined): string {
  if (selfDriven(origin) || selfDriven(destination)) return SELF_ARRIVAL
  return chosen || 'airport_to_nest_to_theatre'
}
