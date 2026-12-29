/** The rules behind the Create and Edit Journey forms, kept apart so they can be tested. */

export const JOURNEY_PLACES = ['Eagle Square', 'Nest', 'Theatre', 'Self-Driven'] as const

export type JourneyForm = {
  papa_id: string
  assigned_cheetah_id: string
  program_id: string
  journey_type: string
  assigned_theatre_id: string
  origin: string
  destination: string
  etd: string
  eta: string
  notes: string
}

export const BLANK_JOURNEY_FORM: JourneyForm = {
  papa_id: '', assigned_cheetah_id: '', program_id: '',
  journey_type: 'airport_to_nest_to_theatre', assigned_theatre_id: '',
  origin: '', destination: '', etd: '', eta: '', notes: '',
}

type StoredJourney = { [K in keyof JourneyForm]?: string | null }

export function journeyFormFrom(journey: StoredJourney): JourneyForm {
  const form = { ...BLANK_JOURNEY_FORM }
  for (const key of Object.keys(form) as (keyof JourneyForm)[]) form[key] = journey[key] || form[key]
  return form
}

const sameForm = (a: JourneyForm, b: JourneyForm) =>
  (Object.keys(a) as (keyof JourneyForm)[]).every(key => a[key] === b[key])
export const journeyFormChanged = (before: JourneyForm, after: JourneyForm) => !sameForm(before, after)

/**
 * Only what the planner changed. Sending the whole row back undid whatever
 * happened while the form was open: an ETA the Ops Monitor had just corrected
 * went back to the old one. The times are left out because Edit Journey does
 * not show them.
 */
export function changedJourneyFields(before: JourneyForm, after: JourneyForm): Record<string, string | null> {
  const changes: Record<string, string | null> = {}
  for (const key of ['papa_id', 'program_id', 'assigned_cheetah_id', 'assigned_theatre_id', 'journey_type', 'origin', 'destination', 'notes'] as const) {
    if (before[key] !== after[key]) changes[key] = after[key] || null
  }
  return changes
}

const atTheatre = (place: string) => /theatre|theater/i.test(place)

/**
 * A leg to or from the Theatre is tied to the programme's own venue, so Victor
 * and the duty rules see it without the planner choosing it again. A journey
 * that no longer touches the Theatre lets go of it.
 */
export function theatreForRoute(
  form: Pick<JourneyForm, 'origin' | 'destination' | 'program_id' | 'assigned_theatre_id'>,
  programmes: readonly { id: string; theatre_id?: string | null }[],
  before?: Pick<JourneyForm, 'origin' | 'destination' | 'program_id'>,
): string {
  const venue = programmes.find(programme => programme.id === form.program_id)?.theatre_id ?? ''
  const touchesTheatre = atTheatre(form.origin) || atTheatre(form.destination)
  const routeKept = before && before.origin === form.origin && before.destination === form.destination
  if (!touchesTheatre) return routeKept ? form.assigned_theatre_id : ''
  if (before && before.program_id === form.program_id && form.assigned_theatre_id) return form.assigned_theatre_id
  return venue || form.assigned_theatre_id
}

export type JourneyFormErrors = { destination?: string; eta?: string }

export function journeyFormErrors(form: Pick<JourneyForm, 'origin' | 'destination' | 'etd' | 'eta'>): JourneyFormErrors {
  const errors: JourneyFormErrors = {}
  if (form.origin && form.origin === form.destination) errors.destination = 'Choose a destination that is different from the origin.'
  if (form.etd && form.eta && new Date(form.eta) < new Date(form.etd)) errors.eta = 'The arrival is before the departure. Change one of them.'
  return errors
}

type BusyJourney = {
  id: string
  status: string
  papa_id?: string | null
  assigned_cheetah_id?: string | null
  assigned_do_id?: string | null
  assigned_duty_officer_id?: string | null
  journey_duty_officers?: { user_id: string; status: string }[] | null
}

/** Another unfinished journey this Papa, Cheetah or officer is already on. */
export function otherJourneyFor<T extends BusyJourney>(
  journeys: readonly T[], kind: 'papa' | 'cheetah' | 'officer', id: string, exceptJourneyId?: string | null,
): T | undefined {
  if (!id) return undefined
  return journeys.find(journey => {
    if (journey.id === exceptJourneyId || ['completed', 'cancelled'].includes(journey.status)) return false
    if (kind === 'papa') return journey.papa_id === id
    if (kind === 'cheetah') return journey.assigned_cheetah_id === id
    return journey.assigned_do_id === id || journey.assigned_duty_officer_id === id
      || Boolean(journey.journey_duty_officers?.some(row => row.user_id === id && row.status !== 'rejected'))
  })
}

const etdTime = (etd: string | null) => {
  const time = etd ? new Date(etd).getTime() : NaN
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time
}
const urgency = (status: string) => status === 'broken_arrow' ? 0 : ['planned', 'planning', 'scheduled'].includes(status) ? 2 : 1

/** Emergencies first, then journeys on the road, then planned ones; the soonest departure first in each. */
export function byUrgency(a: { status: string; etd: string | null; created_at: string }, b: { status: string; etd: string | null; created_at: string }): number {
  const rank = urgency(a.status) - urgency(b.status)
  if (rank) return rank
  const first = etdTime(a.etd), second = etdTime(b.etd)
  return first !== second ? first - second : new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
}
