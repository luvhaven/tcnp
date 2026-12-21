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

/**
 * The journey type saved when a journey is edited. Edit Journey no longer
 * offers a type to pick, so the route decides: Self-Driven at either end makes
 * it a self-arrival, and a journey whose route is changed away from
 * Self-Driven stops being one. A journey whose route is left as it was keeps
 * the type it was saved with.
 */
export function journeyTypeForEditedRoute(
  before: { origin?: string | null; destination?: string | null },
  origin: string | null | undefined,
  destination: string | null | undefined,
  stored: string | null | undefined,
): string {
  const routeChanged = (before.origin ?? '') !== (origin ?? '') || (before.destination ?? '') !== (destination ?? '')
  const kept = routeChanged && stored === SELF_ARRIVAL ? null : stored
  return journeyTypeForRoute(origin, destination, kept)
}
