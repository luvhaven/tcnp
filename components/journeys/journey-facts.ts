import { formatLagosDate, formatLagosTime } from '@/lib/lagos-date'
import { journeyTime } from '@/lib/journey-time'
import { FINISHED_STATUSES } from '@/components/journeys/journey-query'

/** What the Journeys list and its panel say about one journey, kept apart so it can be tested. */

export type LivePhase = 'all' | 'moving' | 'planned' | 'broken_arrow'
export const phaseOf = (status: string): Exclude<LivePhase, 'all'> =>
  status === 'broken_arrow' ? 'broken_arrow' : ['planned', 'planning', 'scheduled'].includes(status) ? 'planned' : 'moving'

/** The groups of the live list, in the order byUrgency puts them. */
export const PHASE_GROUPS = [
  { phase: 'broken_arrow', title: 'Broken Arrow' },
  { phase: 'moving', title: 'On the road' },
  { phase: 'planned', title: 'Planned' },
] as const

type NamedJourney = { papas?: { title?: string | null; full_name?: string | null } | null }
export const papaNameOf = (journey: NamedJourney | null | undefined) =>
  [journey?.papas?.title, journey?.papas?.full_name].filter(Boolean).join(' ') || 'this Papa'

const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' })

/** "19:20", and the day when it is not today. */
export function dayAndTime(value: string | null | undefined, now: Date = new Date()): { time: string; day: string } | null {
  const ms = value ? new Date(value).getTime() : NaN
  if (Number.isNaN(ms)) return null
  const date = formatLagosDate(ms)
  const day = date === formatLagosDate(now) ? '' : date === formatLagosDate(now.getTime() + 86_400_000) ? 'Tomorrow' : DAY.format(ms).replace(/^(\w+),/, '$1')
  return { time: formatLagosTime(ms), day }
}
export const inWords = (when: { time: string; day: string } | null) => when ? [when.day, when.time].filter(Boolean).join(', ') : ''

export interface PlannedTime {
  time: string
  /**
   * "Leaves in 25 min", "Arrives in 25 min", "Due 12 min ago", "Late by 40 min", or the day when it is not today.
   * "Planned to leave" once he moves with no time to arrive, and for an incident only "Planned".
   */
  detail: string
  /** The time to leave has passed and no call sign has come: amber. */
  late: boolean
}

/** The one planned time that matters now: when he leaves, or once he is moving, when he arrives. */
export function plannedTimeOf(journey: { status: string; etd: string | null; eta: string | null }, now: Date = new Date()): PlannedTime | null {
  if ((FINISHED_STATUSES as readonly string[]).includes(journey.status)) return null
  const waiting = phaseOf(journey.status) === 'planned'
  const leaves = waiting ? Boolean(journey.etd) || !journey.eta : !journey.eta
  const value = leaves ? journey.etd : journey.eta
  const when = dayAndTime(value, now)
  if (!when || !value) return null
  const past = new Date(value).getTime() < now.getTime()
  const incident = journey.status === 'broken_arrow'
  const verb = incident ? 'Planned' : leaves ? waiting ? 'Leaves' : 'Planned to leave' : past ? 'Due' : 'Arrives'
  const late = waiting && leaves && past
  const countdown = journeyTime(value, now.getTime(), waiting && leaves)?.countdown
  if (late) return { time: when.time, detail: [countdown?.startsWith('late') ? `L${countdown.slice(1)}` : 'Not left yet', when.day].filter(Boolean).join(', '), late }
  // Counted only for a time still to be met: not for an incident, nor a departure already behind him.
  const counted = !when.day && !incident && (waiting || !leaves) ? countdown : null
  return { time: when.time, detail: [verb, when.day === 'Tomorrow' ? 'tomorrow' : when.day || counted].filter(Boolean).join(' '), late }
}
