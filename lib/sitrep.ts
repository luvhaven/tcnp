/**
 * The one rule for SITREP timing, shared by the duty officer's timer and the
 * Operations Monitor so both always agree (SOP § SITREP: every 3 minutes in
 * transit).
 *
 * Any report counts: a call sign or an "All normal" check-in. The clock runs
 * only in transit. It pauses at the Theatre and starts again on Dessert or
 * when the return escort begins. It also waits while the officer has reported
 * Arrived (lib/do-position.ts): a parked Cheetah has nothing to report.
 */

export const SITREP_INTERVAL_MS = 3 * 60 * 1000
/** Allowed lateness before a SITREP counts as missed: taps and the network take time. */
export const SITREP_GRACE_MS = 30 * 1000

const IN_TRANSIT = new Set(['first_course', 'cocktail', 'dessert', 'broken_arrow'])

export type SitrepState =
  /** Not started, finished, or a status with no SITREP duty. */
  | 'off'
  /** At the Theatre, or travelling to another city: no SITREPs until the next leg. */
  | 'paused'
  | 'on_time'
  /** One SITREP missed. */
  | 'late'
  /** Two or more missed. */
  | 'overdue'

export interface SitrepHealth {
  state: SitrepState
  /** Since the last report; null when none is known. */
  ageMs: number | null
  missed: number
}

export function sitrepPaused(status: string | null | undefined, returning: boolean): boolean {
  return status === 'chapman' && !returning
}

/**
 * Whether the journey counts as "on the return leg" for the SITREP clock.
 * Once the DO has arrived in another city with the Papa, a new set of
 * movements starts there: Chapman at that venue pauses the clock again.
 */
export function sitrepReturning(returnDestination: string | null | undefined, travelArrived: boolean): boolean {
  return Boolean(returnDestination) && !travelArrived
}

/**
 * On the way to another city with the Papa: a phone in flight mode cannot
 * report, so the clock waits for the arrival report. An emergency is never paused.
 */
export function sitrepTravelling(status: string | null | undefined, travelling: boolean): boolean {
  return travelling && status !== 'broken_arrow'
}

/** `returning` is true once the return escort has been recorded (do_return_destination). */
export function sitrepHealth(input: {
  status: string | null | undefined
  returning?: boolean
  /** Travel with the Papa to another city has started and arrival is not yet reported. */
  travelling?: boolean
  /** The officer has reported Arrived and has not moved since. An emergency is never paused. */
  arrived?: boolean
  lastReportAt: string | number | null | undefined
  now: number
}): SitrepHealth {
  const status = input.status ?? ''
  if (sitrepTravelling(status, Boolean(input.travelling))) return { state: 'paused', ageMs: null, missed: 0 }
  if (sitrepPaused(status, Boolean(input.returning))) return { state: 'paused', ageMs: null, missed: 0 }
  if (input.arrived && status !== 'broken_arrow' && (IN_TRANSIT.has(status) || status === 'chapman')) return { state: 'paused', ageMs: null, missed: 0 }
  if (!IN_TRANSIT.has(status) && status !== 'chapman') return { state: 'off', ageMs: null, missed: 0 }
  const last = typeof input.lastReportAt === 'number' ? input.lastReportAt : input.lastReportAt ? Date.parse(input.lastReportAt) : NaN
  // In transit with no report on record: treat as one missed, never as fine.
  if (!Number.isFinite(last)) return { state: 'late', ageMs: null, missed: 1 }
  const ageMs = Math.max(0, input.now - last)
  const missed = Math.max(0, Math.floor((ageMs - SITREP_GRACE_MS) / SITREP_INTERVAL_MS))
  return { state: missed === 0 ? 'on_time' : missed === 1 ? 'late' : 'overdue', ageMs, missed }
}

/** "just now", "2m ago", "1h 05m ago". */
export function sitrepAge(ageMs: number | null): string {
  if (ageMs === null) return 'no report yet'
  const minutes = Math.floor(ageMs / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m ago`
}
