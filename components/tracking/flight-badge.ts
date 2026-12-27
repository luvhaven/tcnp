import { isWithinFlightTrackingWindow, normalizeFlightId, type OpenSkyVector } from '@/lib/flight-tracking'
import { formatLagosDateTime, formatLagosTime, todayInLagos } from '@/lib/lagos-date'

/**
 * What the Operations Monitor says about a Papa's flight.
 *
 * Flight numbers are reused every day, so an aircraft in the air under that
 * number is only the Papa's inside the flight's own window. Outside it nothing
 * is asked and only the schedule is shown. A schedule is worded as a schedule:
 * "Due to land 14:20" is never written as "In the air" or "Landed".
 */

const MINUTE = 60_000
/** A position older than this is no longer live (the Papa flight watch uses the same). */
const LIVE_CONTACT_MS = 5 * MINUTE
/** An aircraft does not leave this long before its time, so it is another flight. */
const EARLY_DEPARTURE_MS = 30 * MINUTE

export type FlightTimes = { departureTime?: string | null; arrivalTime?: string | null }
export type FlightSignal = { airborne: boolean; speedMps: number | null; altitudeM: number | null; lastContactMs: number }
export type FlightBadge = {
  tone: 'live' | 'schedule'
  /** Empty when nothing is known but the number. */
  label: string
  /** Set only while the signal behind the label is live. */
  signal: FlightSignal | null
}

/** One cache entry per flight, however many badges show it. */
export const flightSignalKey = (flightNumber: string | null | undefined) =>
  ['flight-signal', normalizeFlightId(flightNumber)] as const

/** Whether a live aircraft under this number could be this flight at all. */
export function shouldAskForFlight({ departureTime, arrivalTime }: FlightTimes, now: number): boolean {
  // 'scheduled': a flight with no times on record cannot be matched to a day.
  return isWithinFlightTrackingWindow(departureTime ?? null, arrivalTime ?? null, 'scheduled', now)
}

export function flightSignalFrom(vector: OpenSkyVector | null | undefined): FlightSignal | null {
  if (!vector) return null
  return { airborne: !vector[8], speedMps: vector[9], altitudeM: vector[7], lastContactMs: vector[4] * 1000 }
}

const timeOf = (value: string | null | undefined) => {
  const time = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(time) ? time : null
}

/** "14:20" today, "28 Dec, 14:20" on another day; Lagos time. */
function whenLabel(time: number, now: number): string {
  return todayInLagos(new Date(time)) === todayInLagos(new Date(now))
    ? formatLagosTime(time)
    : formatLagosDateTime(time).replace(/ \d{4},/, ',')
}

/** `checked` is true once the live feed has answered (or failed) for this flight. */
export function flightBadge(times: FlightTimes, signal: FlightSignal | null, checked: boolean, now: number): FlightBadge {
  const departure = timeOf(times.departureTime)
  const arrival = timeOf(times.arrivalTime)

  if (signal && now - signal.lastContactMs <= LIVE_CONTACT_MS && shouldAskForFlight(times, now)) {
    if (signal.airborne && !(departure !== null && now < departure - EARLY_DEPARTURE_MS)) {
      return { tone: 'live', label: 'In the air', signal }
    }
    if (!signal.airborne) {
      // Not "Landed": a late departure is on the ground too, so the times stand beside it.
      const due = departure !== null && now < departure ? `, leaves ${whenLabel(departure, now)}`
        : arrival === null ? ''
          : now < arrival ? `, due to land ${whenLabel(arrival, now)}` : `, was due to land ${whenLabel(arrival, now)}`
      return { tone: 'live', label: `On the ground${due}`, signal }
    }
  }

  const unconfirmed = checked && shouldAskForFlight(times, now) ? ', no live signal' : ''
  const schedule = (label: string): FlightBadge => ({ tone: 'schedule', label, signal: null })
  if (departure !== null && now < departure) return schedule(`Due to leave ${whenLabel(departure, now)}`)
  if (arrival !== null) {
    return now < arrival
      ? schedule(`Due to land ${whenLabel(arrival, now)}${unconfirmed}`)
      : schedule(`Was due to land ${whenLabel(arrival, now)}, not confirmed`)
  }
  if (departure !== null) return schedule(`Was due to leave ${whenLabel(departure, now)}${unconfirmed}`)
  return schedule('')
}
