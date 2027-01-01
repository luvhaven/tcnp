import { formatLagosDate, todayInLagos } from '@/lib/lagos-date'

const DAY = 24 * 60 * 60 * 1000

/** "Today", "Yesterday" or "27 Dec 2026", by the Lagos calendar whatever the phone is set to. */
export function dayLabel(createdAt: string, now: Date = new Date()): string {
  const date = new Date(createdAt)
  // A row with no usable time is treated as new, as its "just now" says.
  if (Number.isNaN(date.getTime())) return 'Today'
  const day = todayInLagos(date)
  if (day === todayInLagos(now)) return 'Today'
  if (day === todayInLagos(new Date(now.getTime() - DAY))) return 'Yesterday'
  return formatLagosDate(date)
}

/** Rows already in order, split where the day changes. */
export function groupByDay<T extends { created_at: string }>(rows: T[], now: Date = new Date()): { day: string; rows: T[] }[] {
  const groups: { day: string; rows: T[] }[] = []
  for (const row of rows) {
    const day = dayLabel(row.created_at, now)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.rows.push(row)
    else groups.push({ day, rows: [row] })
  }
  return groups
}
