/**
 * The value side of the date pickers. No imports, so tests can run it alone.
 */

/**
 * The date in a picker's value, or undefined when there is none or it cannot be
 * read. A plain "YYYY-MM-DD" is that day on this device: `new Date` reads it as
 * midnight in London, which is the day before anywhere west of it.
 */
export function parsePickerDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** "HH:mm" as numbers, or null while the officer is still typing it. */
export function parseTime(time: string): { hours: number; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(time)
  if (!match) return null
  const hours = Number(match[1]), minutes = Number(match[2])
  return hours < 24 && minutes < 60 ? { hours, minutes } : null
}

/** A copy of `day` at `time`; null when the time is not complete. */
export function atTime(day: Date, time: string): Date | null {
  const parsed = parseTime(time)
  if (!parsed) return null
  const date = new Date(day)
  date.setHours(parsed.hours, parsed.minutes, 0, 0)
  return Number.isNaN(date.getTime()) ? null : date
}
