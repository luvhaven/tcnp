import { differenceInDays, addDays, isPast } from 'date-fns'

export const PASSWORD_EXPIRES_AFTER_DAYS = 180
const WARN_FROM_DAYS = 150
const WARN_EVERY_DAYS = 3
/** A journey not yet under way counts as duty this long before it leaves. */
const LEAVING_SOON_MS = 12 * 60 * 60 * 1000

export type PasswordAge = { state: 'fine' } | { state: 'warn'; daysLeft: number } | { state: 'expired' }

export function passwordAge(lastChanged: string | null, lastNotified: string | null, now = new Date()): PasswordAge {
  const days = differenceInDays(now, lastChanged ? new Date(lastChanged) : new Date(0))
  if (days >= PASSWORD_EXPIRES_AFTER_DAYS) return { state: 'expired' }
  if (days < WARN_FROM_DAYS) return { state: 'fine' }
  if (lastNotified && !isPast(addDays(new Date(lastNotified), WARN_EVERY_DAYS))) return { state: 'fine' }
  return { state: 'warn', daysLeft: PASSWORD_EXPIRES_AFTER_DAYS - days }
}

export type DutyJourney = { status: string | null; etd: string | null; scheduled_departure: string | null }

/**
 * Is the officer looking after a Papa now, or about to? Their call signs and the
 * distress button come before a password. A journey that has not left counts from
 * 12 hours before, and also when its time is not known.
 */
export function onDutyNow(journeys: (DutyJourney | null)[], now = Date.now()): boolean {
  return journeys.some(journey => {
    if (!journey || ['completed', 'cancelled'].includes(journey.status ?? '')) return false
    if (!['planned', 'planning', 'scheduled'].includes(journey.status ?? '')) return true
    const leaves = Date.parse(journey.etd ?? journey.scheduled_departure ?? '')
    return Number.isNaN(leaves) || leaves - now < LEAVING_SOON_MS
  })
}
