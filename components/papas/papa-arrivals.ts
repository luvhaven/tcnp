import { formatLagosDate, formatLagosTime } from '@/lib/lagos-date'

/** What the Papa list says about flights, kept apart so it can be tested. */
export type ArrivingPapa = {
  full_name: string
  flight_number?: string | null
  flight_arrival_time?: string | null
  arrival_city?: string | null
}

const DAY_AND_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

const arrivalMs = (papa: ArrivingPapa) => {
  const time = papa.flight_arrival_time ? new Date(papa.flight_arrival_time).getTime() : NaN
  return Number.isNaN(time) ? null : time
}

/** "Arrives Sat 27 Dec, 15:40, Lagos" ("Due" once it has passed), or blank when no time is recorded. */
export function arrivalLine(papa: ArrivingPapa, now: Date = new Date()): string {
  const time = arrivalMs(papa)
  if (time === null) return ''
  // Newer browsers write "Sat 27 Dec", older ones "Sat, 27 Dec".
  const when = DAY_AND_TIME.format(time).replace(/^(\w+),/, '$1')
  return [`${time < now.getTime() ? 'Due' : 'Arrives'} ${when}`, papa.arrival_city?.trim()].filter(Boolean).join(', ')
}

export type ArrivalFilter = 'today' | '24h' | 'none'
export const isArrivalFilter = (value: string | null): value is ArrivalFilter => value === 'today' || value === '24h' || value === 'none'

export function matchesArrival(papa: ArrivingPapa, filter: ArrivalFilter, now: Date = new Date()): boolean {
  const time = arrivalMs(papa)
  // "No flight details": Alpha has neither a number nor a time to work from.
  if (filter === 'none') return time === null && !papa.flight_number?.trim()
  if (time === null) return false
  if (filter === 'today') return formatLagosDate(time) === formatLagosDate(now)
  return time >= now.getTime() && time <= now.getTime() + 24 * 60 * 60 * 1000
}

/** The next to land first; those with no time after them, by name. */
export function byArrival(a: ArrivingPapa, b: ArrivingPapa): number {
  const first = arrivalMs(a), second = arrivalMs(b)
  if (first === null || second === null) return first !== null ? -1 : second !== null ? 1 : a.full_name.localeCompare(b.full_name)
  return first - second || a.full_name.localeCompare(b.full_name)
}

const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' })
const HOURS_24 = 24 * 60 * 60 * 1000

/**
 * The planned arrival in parts: "19:20", and the day when it is neither today
 * nor tomorrow. Only the plan is known here, never that he has landed, so a
 * time that has passed is `due`.
 */
export function arrivalParts(papa: ArrivingPapa, now: Date = new Date()): { time: string; day: string; due: boolean } | null {
  const time = arrivalMs(papa)
  if (time === null) return null
  const date = formatLagosDate(time)
  const day = date === formatLagosDate(now) ? 'Today'
    : date === formatLagosDate(now.getTime() + HOURS_24) ? 'Tomorrow'
    : DAY.format(time).replace(/^(\w+),/, '$1')
  return { time: formatLagosTime(time), day, due: time < now.getTime() }
}

export type ArrivalGroup<Papa> = { key: 'today' | 'tomorrow' | 'later' | 'passed' | 'untimed'; title: string; papas: Papa[] }

/** The next to arrive first, then those whose time has passed (the latest first), then those with no time. */
export function groupByArrival<Papa extends ArrivingPapa>(papas: readonly Papa[], now: Date = new Date()): ArrivalGroup<Papa>[] {
  const groups: ArrivalGroup<Papa>[] = [
    { key: 'today', title: 'Arriving today', papas: [] },
    { key: 'tomorrow', title: 'Arriving tomorrow', papas: [] },
    { key: 'later', title: 'Arriving later', papas: [] },
    { key: 'passed', title: 'Planned arrival has passed', papas: [] },
    { key: 'untimed', title: 'No arrival time yet', papas: [] },
  ]
  const [today, tomorrow, later, passed, untimed] = groups
  for (const papa of [...papas].sort(byArrival)) {
    const when = arrivalParts(papa, now)
    const group = !when ? untimed : when.due ? passed : when.day === 'Today' ? today : when.day === 'Tomorrow' ? tomorrow : later
    group.papas.push(papa)
  }
  passed.papas.reverse()
  return groups.filter(group => group.papas.length > 0)
}
