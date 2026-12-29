/**
 * Who hears about a journey's progress, and what they are told.
 *
 * Command and the administrators follow every journey. The other duty
 * officers on it hear every move. The unit at the other end hears the moves it
 * has to act on: Alpha when a Papa leaves or heads back to Eagle Square,
 * November (Nest) when a Papa leaves or heads back to the Nest, Victor when a
 * Papa sets off for, reaches or leaves the Theatre. Unit members hear only if
 * they are on the programme's team; unit heads always hear.
 */
export type JourneyUpdateEvent = 'call_sign' | 'broken_arrow' | 'return_started' | 'completed' | 'acknowledged' | 'declined'
  | 'travel_started' | 'travel_arrived' | 'travel_cancelled' | 'cancelled'

export type JourneyForUpdate = {
  journey_type?: string | null
  origin: string | null
  destination: string | null
  assigned_theatre_id?: string | null
  assigned_nest_id?: string | null
  assigned_eagle_square_id?: string | null
  do_return_destination: string | null
  do_completion_reason: string | null
  /** Set while (and after) the duty officer travels with the Papa to another city. */
  do_travel_city?: string | null
  do_travel_started_at?: string | null
  do_travel_arrived_at?: string | null
}

/** The DO has left with the Papa for another city: the home units have nothing more to act on. */
const outOfStation = (journey: JourneyForUpdate) => Boolean(journey.do_travel_started_at)

export type UnitMember = { userId: string; unit: string | undefined; isHead: boolean }

const SIGN_TEXT: Record<string, { label: string; meaning: string }> = {
  first_course: { label: 'First Course', meaning: 'the movement is under way' },
  cocktail: { label: 'Cocktail', meaning: 'the Papa is in transit' },
  chapman: { label: 'Chapman', meaning: 'the Papa has arrived at the Theatre gate' },
  dessert: { label: 'Dessert', meaning: 'the Papa is leaving the Theatre' },
  blue_cocktail: { label: 'Blue Cocktail', meaning: 'mild traffic' },
  red_cocktail: { label: 'Red Cocktail', meaning: 'heavy traffic' },
  re_order: { label: 'Re-order', meaning: 'route change' },
  vanguard: { label: 'Vanguard', meaning: "at Eagle Square, waiting for the Papa's flight to land" },
  arrived: { label: 'Arrived', meaning: 'the Papa has arrived' },
}

const COMPLETION_TEXT: Record<string, string> = {
  nest_settled: 'the Papa is settled at the Nest',
  flight_departed: "the Papa has boarded his flight and his sessions are over",
  flight_onward: "the Papa has boarded for another city and is still with us",
  flight_landed: "the Papa's flight has landed",
  papa_departed: 'the Papa has left in his own transport',
}

const has = (value: string | null | undefined, pattern: RegExp) => pattern.test(value ?? '')

export function journeyTouches(journey: JourneyForUpdate) {
  return {
    eagleSquare: has(journey.origin, /eagle|airport/i) || has(journey.destination, /eagle|airport/i)
      || Boolean(journey.assigned_eagle_square_id) || journey.do_return_destination === 'eagle_square',
    nest: has(journey.origin, /nest|hotel/i) || has(journey.destination, /nest|hotel/i)
      || Boolean(journey.assigned_nest_id) || journey.do_return_destination === 'nest',
    theatre: has(journey.origin, /theatre|theater|venue|church/i) || has(journey.destination, /theatre|theater|venue|church/i)
      || Boolean(journey.assigned_theatre_id),
  }
}

/** The unit waiting at the place an officer has arrived at, read from the report's note. */
export function unitAtArrival(note: string | null | undefined): 'alpha' | 'november_nest' | 'victor' | null {
  const text = note ?? ''
  // Another city's venue or lodging is no home unit's post.
  if (/\bin\s+\S/i.test(text) && /venue|accommodation/i.test(text)) return null
  if (/nest|hotel/i.test(text)) return 'november_nest'
  if (/theatre|theater|venue|church/i.test(text)) return 'victor'
  if (/eagle|airport/i.test(text)) return 'alpha'
  return null
}

/** Which units need to hear this move. */
export function unitsForJourneyUpdate(event: JourneyUpdateEvent, callSign: string, journey: JourneyForUpdate, note?: string | null) {
  const touches = journeyTouches(journey)
  const units = new Set<string>()
  if (event === 'acknowledged' || event === 'declined') return units
  // Alpha sees the Papa off at Eagle Square, and hears if he is not leaving after all.
  if (event === 'travel_started' || event === 'travel_cancelled') { units.add('alpha'); return units }
  if (event === 'travel_arrived') return units
  // In another city the Nest, the Theatre gate and Eagle Square at home are
  // not involved: Command and the duty team follow the journey.
  if (outOfStation(journey)) return units
  // Every unit that was going to receive him can stand down.
  if (event === 'broken_arrow' || event === 'cancelled') {
    if (touches.eagleSquare) units.add('alpha')
    if (touches.nest) units.add('november_nest')
    if (touches.theatre) units.add('victor')
    return units
  }
  if (event === 'return_started') {
    units.add(journey.do_return_destination === 'eagle_square' ? 'alpha' : 'november_nest')
    if (touches.theatre) units.add('victor')
    return units
  }
  if (event === 'completed') {
    if (journey.do_completion_reason === 'nest_settled') units.add('november_nest')
    if (['flight_departed', 'flight_onward', 'flight_landed'].includes(journey.do_completion_reason ?? '')) units.add('alpha')
    return units
  }
  // Where the officer is standing. Alpha runs Eagle Square, so it hears that
  // an officer is in position for a landing; the unit at the place an officer
  // arrives at hears the arrival.
  if (callSign === 'vanguard') { units.add('alpha'); return units }
  if (callSign === 'arrived') {
    const unit = unitAtArrival(note)
    if (unit) units.add(unit)
    return units
  }
  // Call signs: only the moves a unit acts on, not traffic reports. An
  // airport pickup opens with Cocktail (in transit from Eagle Square); First
  // Course is the departure from the Nest for the Theatre.
  const fromEagle = has(journey.origin, /eagle|airport/i)
  const viaNest = fromEagle && (journey.journey_type || 'airport_to_nest_to_theatre') === 'airport_to_nest_to_theatre'
  if (callSign === 'cocktail' && fromEagle) {
    units.add('alpha')
    if (viaNest) units.add('november_nest')
  }
  if (callSign === 'first_course') {
    if (touches.nest) units.add('november_nest')
    if (touches.theatre) units.add('victor')
  }
  if (callSign === 'chapman' && touches.theatre) units.add('victor')
  if (callSign === 'dessert') {
    if (touches.theatre) units.add('victor')
    if (touches.nest) units.add('november_nest')
  }
  return units
}

const UNIT_ROUTE: Record<string, string> = { alpha: '/alpha', november_nest: '/nests', victor: '/victor' }

export function journeyUpdateAudience(input: {
  event: JourneyUpdateEvent
  callSign: string
  journey: JourneyForUpdate
  actorId: string
  leaderIds: string[]
  dutyOfficerIds: string[]
  programmeTeamIds: string[]
  unitMembers: UnitMember[]
  /** What was sent with the report: for Arrived, the place. */
  note?: string | null
}) {
  const out = new Map<string, string>()
  const add = (userId: string, url: string) => {
    if (userId && userId !== input.actorId && !out.has(userId)) out.set(userId, url)
  }
  // A declined duty is for whoever assigns officers: Command, on the page
  // where they can assign another. The rest of the team is not disturbed.
  if (input.event === 'declined') {
    for (const id of input.leaderIds) add(id, '/journeys')
    return [...out].map(([userId, url]) => ({ userId, url }))
  }
  for (const id of input.dutyOfficerIds) add(id, '/my-operations')
  for (const id of input.leaderIds) add(id, input.event === 'broken_arrow' ? '/incidents' : '/operations-monitor')
  const units = unitsForJourneyUpdate(input.event, input.callSign, input.journey, input.note)
  const team = new Set(input.programmeTeamIds)
  for (const member of input.unitMembers) {
    if (!member.unit || !units.has(member.unit)) continue
    if (member.isHead || team.has(member.userId)) add(member.userId, UNIT_ROUTE[member.unit])
  }
  return [...out].map(([userId, url]) => ({ userId, url }))
}

export function journeyUpdateMessage(input: {
  event: JourneyUpdateEvent
  callSign: string
  journey: JourneyForUpdate
  papaName: string
  actorName: string
  /** What was sent with the report: for Arrived, the place. */
  note?: string | null
}) {
  const { event, callSign, journey, papaName, actorName } = input
  if (event === 'broken_arrow') {
    return {
      type: 'broken_arrow', kind: 'journey_broken_arrow',
      title: `BROKEN ARROW: ${papaName}`,
      message: `${actorName} declared Broken Arrow (distress) on ${papaName}'s journey. Respond now.`,
    }
  }
  if (event === 'return_started') {
    const toEagle = journey.do_return_destination === 'eagle_square'
    return {
      type: 'call_sign', kind: 'journey_return',
      title: toEagle ? `To Eagle Square: ${papaName}` : `Back to the Nest: ${papaName}`,
      message: toEagle
        ? `${actorName} is escorting ${papaName} to Eagle Square for departure.`
        : `${actorName} is escorting ${papaName} back to the Nest.`,
    }
  }
  if (event === 'travel_started' || event === 'travel_arrived' || event === 'travel_cancelled') {
    const city = journey.do_travel_city || 'another city'
    if (event === 'travel_started') {
      return {
        type: 'call_sign', kind: 'journey_travel',
        title: `Travelling to ${city}: ${papaName}`,
        message: `${actorName} is travelling with ${papaName} to ${city}. The duty stays open; SITREPs resume on arrival.`,
      }
    }
    if (event === 'travel_arrived') {
      return {
        type: 'call_sign', kind: 'journey_travel',
        title: `Arrived in ${city}: ${papaName}`,
        message: `${actorName} has arrived in ${city} with ${papaName}. The duty continues there.`,
      }
    }
    return {
      type: 'call_sign', kind: 'journey_travel',
      title: `Not travelling: ${papaName}`,
      message: `${actorName} is not travelling with ${papaName} after all. The duty continues at Eagle Square.`,
    }
  }
  if (event === 'completed') {
    const settledAway = outOfStation(journey) && journey.do_completion_reason === 'nest_settled'
    const reason = settledAway
      ? `the Papa is settled at his accommodation in ${journey.do_travel_city || 'the city'}`
      : COMPLETION_TEXT[journey.do_completion_reason ?? ''] ?? 'the duty is complete'
    return {
      type: 'call_sign', kind: 'journey_completed',
      title: `Duty complete: ${papaName}`,
      message: `${actorName} closed the duty: ${reason}. This journey is accomplished.`,
    }
  }
  if (event === 'cancelled') {
    const route = [journey.origin, journey.destination].filter(Boolean).join(' to ')
    return {
      type: 'call_sign', kind: 'journey_cancelled',
      title: `Journey cancelled: ${papaName}`,
      message: `${actorName} cancelled ${papaName}'s journey${route ? `, ${route}` : ''}. Stand down unless Command tells you otherwise.`,
    }
  }
  if (event === 'declined') {
    return {
      type: 'call_sign', kind: 'journey_declined',
      title: `Duty declined: ${papaName}`,
      message: `${actorName} declined the duty for ${papaName}. Assign another duty officer.`,
    }
  }
  if (event === 'acknowledged') {
    return {
      type: 'call_sign', kind: 'journey_accepted',
      title: `Duty accepted: ${papaName}`,
      message: `${actorName} accepted the duty for ${papaName}.`,
    }
  }
  if (callSign === 'vanguard') {
    return {
      type: 'call_sign', kind: 'journey_position',
      title: `Vanguard: ${papaName}`,
      message: `${actorName} is at Eagle Square, waiting for ${papaName}'s flight to land.`,
    }
  }
  if (callSign === 'arrived') {
    const place = (input.note ?? '').trim().replace(/[.\s]+$/, '').slice(0, 80)
    return {
      type: 'call_sign', kind: 'journey_position',
      title: place ? `Arrived at ${place}: ${papaName}` : `Arrived: ${papaName}`,
      message: place
        ? `${actorName} has arrived at ${place} with ${papaName}.`
        : `${actorName} has arrived with ${papaName}.`,
    }
  }
  const sign = SIGN_TEXT[callSign] ?? { label: callSign, meaning: 'new status' }
  // Out of station "the Theatre" is the venue in that city.
  const away = outOfStation(journey) && journey.do_travel_city
  const meaning = away && callSign === 'chapman' ? `the Papa has arrived at the venue in ${journey.do_travel_city}`
    : away && callSign === 'dessert' ? `the Papa is leaving the venue in ${journey.do_travel_city}`
    : sign.meaning
  return {
    type: 'call_sign', kind: 'journey_call_sign',
    title: `${sign.label}: ${papaName}`,
    message: `${actorName} reported ${sign.label}: ${meaning} (${papaName}).`,
  }
}

/** Waits before asking again: a dropped connection, a busy server or a burst of taps. */
const ALERT_RETRY_MS = [4_000, 15_000, 45_000]

/**
 * Sends the alert for a change the screen has just saved. It never throws and
 * never blocks the officer: the change itself is already recorded.
 *
 * Resolves true once the server confirms the alert, false when it could not be
 * sent, so a screen says "Command has been alerted" only when that is known.
 */
export async function broadcastJourneyUpdate(journeyId: string | null | undefined, event: JourneyUpdateEvent, callSign?: string | null): Promise<boolean> {
  if (!journeyId || typeof fetch === 'undefined') return false
  const send = () => fetch('/api/journeys/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ journey_id: journeyId, event, call_sign: callSign ?? undefined }),
    keepalive: true,
  }).then(response => response.status, () => 0)
  for (let attempt = 0; ; attempt++) {
    const status = await send()
    if (status >= 200 && status < 300) return true
    // Any other answer stands: the journey is no longer in the announced state.
    const worthRepeating = status === 0 || status === 429 || status >= 500
    if (!worthRepeating || attempt >= ALERT_RETRY_MS.length) return false
    // The server ignores a repeat of an alert it already sent.
    await new Promise(resolve => setTimeout(resolve, ALERT_RETRY_MS[attempt]))
  }
}
