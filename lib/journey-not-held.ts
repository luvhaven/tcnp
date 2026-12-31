import { isPreDeparture } from '@/lib/duty-workflow'

const DAY = 24 * 60 * 60 * 1000

export const NOT_HELD_LABEL = 'Did not take place'

type PlannedJourney = {
  status?: string | null
  etd?: string | null
  scheduled_departure?: string | null
  created_at?: string | null
}
type JourneyProgramme = { status?: string | null; end_date?: string | null } | null | undefined

/**
 * A trip that was planned and never ran: its programme has been closed, and a
 * day after its time nobody had started it. It is worked out, not stored, so no
 * one is alerted, nothing says an officer cancelled it, and reopening the
 * programme brings it back.
 *
 * Only a journey that never set off counts. One left on the road, or in Broken
 * Arrow, stays on the live lists until somebody closes it, and so does a
 * departure still to come after the programme was closed.
 */
export function didNotTakePlace(journey: PlannedJourney, programme: JourneyProgramme, now: number): boolean {
  if (!isPreDeparture(journey.status)) return false
  if (programme?.status !== 'completed' && programme?.status !== 'archived') return false
  let due = Date.parse(journey.etd ?? journey.scheduled_departure ?? '')
  if (Number.isNaN(due)) {
    // No time was set: the end of the programme's last day, or when it was planned if that is later.
    const lastDay = Date.parse(`${(programme.end_date ?? '').slice(0, 10)}T23:59:59+01:00`)
    due = Math.max(lastDay || 0, Date.parse(journey.created_at ?? '') || 0)
  }
  return now - due >= DAY
}
