/**
 * Today's calendar date (YYYY-MM-DD) in Lagos, the operating timezone.
 * `new Date().toISOString().slice(0, 10)` is the UTC date: between midnight
 * and 01:00 WAT it is still yesterday, so "today's menu", default dates and
 * day counts were a day behind for the first hour of every day.
 */
export function todayInLagos(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
