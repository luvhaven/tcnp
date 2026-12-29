/**
 * Today's calendar date (YYYY-MM-DD) in Lagos, the operating timezone.
 * `new Date().toISOString().slice(0, 10)` is the UTC date: between midnight
 * and 01:00 WAT it is still yesterday, so "today's menu", default dates and
 * day counts were a day behind for the first hour of every day.
 */
export function todayInLagos(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

const lagosFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', ...options })
  return (value: string | number | Date | null | undefined, blank = ''): string => {
    if (value === null || value === undefined || value === '') return blank
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? blank : format.format(date)
  }
}

/**
 * Stored times as officers read them: Lagos time whatever the phone is set to,
 * so two people looking at one arrival see the same hour. A missing or broken
 * value gives `blank`, never "Invalid Date".
 */
/** "27 Dec 2026" */
export const formatLagosDate = lagosFormat({ day: 'numeric', month: 'short', year: 'numeric' })
/** "14:05" */
export const formatLagosTime = lagosFormat({ hour: '2-digit', minute: '2-digit', hour12: false })
/** "27 Dec 2026, 14:05" */
export const formatLagosDateTime = lagosFormat({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
