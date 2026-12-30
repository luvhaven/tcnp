import { byDeparture } from '@/lib/duty-workflow'
import { formatLagosTime, todayInLagos } from '@/lib/lagos-date'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' })

/** "Today", "Tomorrow", "Yesterday" or "Fri 2 Jan", by the Lagos calendar. */
export function journeyDay(at: number, now: number): string {
  const day = todayInLagos(new Date(at))
  if (day === todayInLagos(new Date(now))) return 'Today'
  if (day === todayInLagos(new Date(now + DAY))) return 'Tomorrow'
  if (day === todayInLagos(new Date(now - DAY))) return 'Yesterday'
  return dayFormat.format(at).replace(',', '')
}

/** "25 min", "2 h", "2 h 05 min". */
export function span(ms: number): string {
  const minutes = Math.floor(ms / MINUTE), hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes} min`
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
}

export type JourneyTime = {
  /** "14:05", for where the day is already said. */
  clock: string
  /** "14:05", or "Tomorrow 14:05" when it is not today. */
  when: string
  /** "in 2 h 05 min", "now", "late by 12 min" or "12 min ago". Null a day or more away, where the date says it. */
  countdown: string | null
  late: boolean
}

/**
 * A departure or arrival as an officer needs it: the clock time, the day when
 * it is not today, and an exact countdown. "In about 2 hours" can be 25 minutes
 * out, and "09:00 in 2 days" leaves the officer to work out the date.
 *
 * `waiting` says it has not happened yet, so a time gone by is late, not "ago".
 */
export function journeyTime(iso: string | null | undefined, now: number, waiting: boolean): JourneyTime | null {
  const at = Date.parse(iso ?? '')
  if (Number.isNaN(at)) return null
  const day = journeyDay(at, now), clock = formatLagosTime(at)
  const away = at - now
  return {
    clock,
    when: day === 'Today' ? clock : `${day} ${clock}`,
    countdown: Math.abs(away) >= DAY ? null
      : Math.abs(away) < MINUTE ? 'now'
      : away > 0 ? `in ${span(away)}`
      : waiting ? `late by ${span(-away)}`
      : `${span(-away)} ago`,
    late: waiting && away <= -MINUTE,
  }
}

type Departing = { etd?: string | null; scheduled_departure?: string | null }

/**
 * Journeys that have not left: the late ones first, then by the day they leave.
 * One still waiting a day after its time was never closed (the Dashboard's rule
 * too), so it goes last instead of standing above today's work.
 */
export function groupUpcoming<T extends Departing>(journeys: readonly T[], now: number): { title: string; namesDay: boolean; journeys: T[] }[] {
  const groups = new Map<string, T[]>([['Late', []]])
  const last = new Map<string, T[]>([['No time set', []], ['More than a day past their time', []]])
  for (const journey of [...journeys].sort(byDeparture)) {
    const at = Date.parse(journey.etd ?? journey.scheduled_departure ?? '')
    if (Number.isNaN(at)) last.get('No time set')!.push(journey)
    else if (now - at >= DAY) last.get('More than a day past their time')!.push(journey)
    else {
      const title = now - at >= MINUTE ? 'Late' : journeyDay(at, now)
      groups.set(title, [...(groups.get(title) ?? []), journey])
    }
  }
  return [...groups, ...last].filter(([, rows]) => rows.length > 0)
    .map(([title, rows]) => ({ title, namesDay: title !== 'Late' && !last.has(title), journeys: rows }))
}
