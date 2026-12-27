import { dbEnumToCallSignKey } from '@/lib/constants/call-signs'

/** The thirteen drawings. Everything the database can say maps to one of these, or to none. */
export type SignGlyph =
  | 'planned' | 'vanguard' | 'first_course' | 'cocktail' | 'blue_cocktail' | 'red_cocktail' | 're_order'
  | 'chapman' | 'arrived' | 'dessert' | 'broken_arrow' | 'completed' | 'cancelled'

/** Amber is only for heavy traffic, red only for an emergency. Everything else is plain text. */
export type SignTone = 'plain' | 'warning' | 'emergency'

export interface RouteSign {
  /** The value as the app stores it ("first_course"), whichever way it was written. */
  key: string
  /** Null when the value says nothing about the road. The word still shows; nothing is drawn. */
  glyph: SignGlyph | null
  word: string
  meaning: string
  tone: SignTone
}

type Entry = [glyph: SignGlyph | null, word: string, meaning: string, tone?: SignTone]

/**
 * Every value of the journey_status and call_sign types, and the app's own
 * ETA and ETD. The older statuses at the end are still allowed by the database
 * and by no screen: they keep their own word and borrow a drawing only where it
 * says the same thing. "Arriving" and "Active" do not say where he is, so they
 * have none.
 */
const SIGNS: Record<string, Entry> = {
  planned: ['planned', 'Planned', 'Not started'],
  scheduled: ['planned', 'Scheduled', 'Not started'],
  planning: ['planned', 'Planning', 'Not started'],
  vanguard: ['vanguard', 'Vanguard', 'Waiting for flight'],
  first_course: ['first_course', 'First Course', 'Left the Nest'],
  cocktail: ['cocktail', 'Cocktail', 'In transit'],
  blue_cocktail: ['blue_cocktail', 'Blue Cocktail', 'Mild traffic'],
  red_cocktail: ['red_cocktail', 'Red Cocktail', 'Heavy traffic', 'warning'],
  re_order: ['re_order', 'Re-order', 'Route change'],
  chapman: ['chapman', 'Chapman', 'At the Theatre gate'],
  arrived: ['arrived', 'Arrived', 'At the destination'],
  dessert: ['dessert', 'Dessert', 'Left the Theatre'],
  broken_arrow: ['broken_arrow', 'Broken Arrow', 'Major incident', 'emergency'],
  completed: ['completed', 'Completed', 'Finished'],
  cancelled: ['cancelled', 'Cancelled', 'Will not run'],
  eta: [null, 'ETA', 'Estimated time of arrival'],
  etd: [null, 'ETD', 'Estimated time of departure'],
  checkpoint_update: [null, 'Checkpoint update', 'A note, not a movement'],
  active: [null, 'Active', 'Under way'],
  arriving: [null, 'Arriving', 'On the way in'],
  at_nest: ['arrived', 'At the Nest', 'Reached the Nest'],
  departing_nest: ['first_course', 'Departing the Nest', 'Leaving the Nest'],
  enroute_to_theatre: ['cocktail', 'En route to Theatre', 'In transit'],
  at_theatre: ['arrived', 'At the Theatre', 'Reached the Theatre'],
  departing_theatre: ['dessert', 'Departing the Theatre', 'Leaving the Theatre'],
  distress: ['broken_arrow', 'Distress', 'Major incident', 'emergency'],
}

const readable = (value: string) => {
  const words = value.replace(/[_\s]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * The drawing, word and short meaning for a journey status, a call sign key, or
 * a call sign as journey_events stores it ("First Course"). A value this app
 * does not know keeps its own word and gets no drawing.
 */
export function routeSign(value: string | null | undefined): RouteSign {
  const text = (value ?? '').trim()
  if (!text) return { key: '', glyph: null, word: 'No status', meaning: 'Nothing reported', tone: 'plain' }
  const key = dbEnumToCallSignKey(text) ?? text
  if (!Object.prototype.hasOwnProperty.call(SIGNS, key)) return { key, glyph: null, word: readable(text), meaning: 'Not a call sign this app knows', tone: 'plain' }
  const [glyph, word, meaning, tone = 'plain'] = SIGNS[key]
  return { key, glyph, word, meaning, tone }
}

const REPORTS = ['blue_cocktail', 'red_cocktail', 're_order', 'vanguard', 'arrived']

/**
 * What to draw when a report stands beside the status: Blue Cocktail, Red
 * Cocktail, Re-order, Vanguard or Arrived. A report never covers an emergency
 * or a journey that is over. Anything else handed in as the report is ignored:
 * the last event can be older than the status, and a Broken Arrow that is over
 * must not come back as one that is not.
 */
export function standingSign(status: string | null | undefined, report?: string | null): RouteSign {
  const own = routeSign(status)
  if (!report || own.glyph === 'broken_arrow' || own.glyph === 'completed' || own.glyph === 'cancelled') return own
  const reported = routeSign(report)
  return REPORTS.includes(reported.key) ? reported : own
}
