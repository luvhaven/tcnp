import { isAirportViaNest } from '@/lib/constants/call-signs'
import { routeSign } from '@/lib/route/signs'

/** The three stops the circuit and the monitor's columns are made of, in order going out. */
export const STOPS = ['eagle_square', 'nest', 'theatre'] as const
export type StopKey = (typeof STOPS)[number]
export const STOP_NAMES: Record<StopKey, string> = { eagle_square: 'Eagle Square', nest: 'The Nest', theatre: 'Theatre' }

export interface RoadPlace {
  /** Null for a place that is none of the three stops: another city, an address. */
  stop: StopKey | null
  name: string
}

/** The stretch a journey is on, as far as the journey's own record says. */
export interface Road {
  from: RoadPlace | null
  to: RoadPlace | null
  /** Stops already behind him on this journey, oldest first. */
  before: RoadPlace[]
}

export interface RoadJourney {
  status: string | null | undefined
  origin?: string | null
  destination?: string | null
  journey_type?: string | null
  assigned_theatre_id?: string | null
  do_return_destination?: string | null
  /** Travel with Papa to another city, from travelFromRow. */
  travel?: { city: string; arrivedAt: string | null } | null
  /** For Broken Arrow: the movement call sign before it. Without it the whole journey is drawn. */
  statusBefore?: string | null
}

const at = (stop: StopKey): RoadPlace => ({ stop, name: STOP_NAMES[stop] })

/** A place as it was written on the journey, matched to a stop the way the rest of the app does it. */
export function placeFrom(text: string | null | undefined, isTheatre = false): RoadPlace | null {
  const name = (text ?? '').trim()
  if (/self[-\s]?driven/i.test(name)) return null
  const stop: StopKey | null = /nest|hotel/i.test(name) ? 'nest'
    : /eagle|airport/i.test(name) ? 'eagle_square'
    : isTheatre || /theatre|theater|venue|church/i.test(name) ? 'theatre'
    : null
  if (!name) return stop ? at(stop) : null
  const generic = /^(the )?(nest|theatre|theater|eagle square)$/i.test(name)
  return { stop, name: generic && stop ? STOP_NAMES[stop] : name }
}

/**
 * Which stretch of road to draw. It follows the rules the officer's own card
 * uses (nextCallSignFor, arrivalPlace): an airport pickup lodges at the Nest,
 * First Course leaves the Nest, Dessert leaves the Theatre, and a recorded
 * return escort is a road of its own. A place the journey does not name stays
 * null and is not drawn.
 */
export function roadFor(journey: RoadJourney): Road {
  const sign = routeSign(journey.status)
  const movement = sign.glyph === 'broken_arrow' && journey.statusBefore ? routeSign(journey.statusBefore) : sign
  const leaving = movement.key === 'dessert' || movement.key === 'departing_theatre'
  const origin = placeFrom(journey.origin)
  const destination = placeFrom(journey.destination, Boolean(journey.assigned_theatre_id))
  const theatre = destination?.stop === 'theatre' ? destination : origin?.stop === 'theatre' ? origin : at('theatre')
  const viaNest = isAirportViaNest(journey.origin, journey.journey_type) && destination?.stop !== 'nest'

  if (journey.travel) {
    if (!journey.travel.arrivedAt) return { from: at('eagle_square'), to: { stop: null, name: journey.travel.city }, before: [] }
    // There, the movements start again: to the venue, then away from it to a place nobody records.
    const venue: RoadPlace = { stop: null, name: `the venue in ${journey.travel.city}` }
    return leaving ? { from: venue, to: null, before: [] } : { from: null, to: venue, before: [] }
  }

  const outward = [origin, viaNest ? at('nest') : null].filter((place): place is RoadPlace => place !== null && place.stop !== 'theatre')

  const back = journey.do_return_destination
  if ((back === 'nest' || back === 'eagle_square') && sign.glyph !== 'planned') return { from: theatre, to: at(back), before: outward.slice(-1) }

  // Home has a name of its own only when the journey ends there: "Sheraton Hotel".
  if (leaving) return { from: theatre, to: destination?.stop === 'nest' ? destination : at('nest'), before: outward.slice(-1) }
  if (movement.key === 'at_nest') return { from: origin?.stop === 'nest' ? null : origin, to: at('nest'), before: [] }
  if (movement.glyph === 'chapman' || movement.key === 'at_theatre' || movement.key === 'enroute_to_theatre') {
    return { from: outward[outward.length - 1] ?? null, to: theatre, before: outward.slice(0, -1) }
  }
  if (viaNest) {
    if (movement.key === 'first_course' || movement.key === 'departing_nest') return { from: at('nest'), to: destination, before: outward.slice(0, 1) }
    if (movement.glyph === 'broken_arrow' || movement.glyph === 'completed' || movement.glyph === 'cancelled') return { from: origin, to: destination, before: [] }
    return { from: origin, to: at('nest'), before: [] }
  }
  return { from: origin, to: destination, before: [] }
}

/** The road in words, for a table cell with no columns to draw it in and for screen readers. */
export function roadWords(road: Road | null | undefined): string {
  if (road?.from && road.to) return `${road.from.name} to ${road.to.name}`
  if (road?.to) return `To ${road.to.name}`
  if (road?.from) return `From ${road.from.name}`
  return 'No route recorded'
}
