/**
 * Check-in and check-out on the senior ministers' access list.
 *
 * Every check-in and check-out is one row in theatre_vip_attendance, kept for
 * good. Whether someone is in right now is their last row for today, by the
 * date in Lagos: a new day starts with everyone out, and the earlier days stay
 * on record.
 */

export type VipOperation = {
  id: string
  vip_id: string | null
  vip_name: string
  action: 'in' | 'out'
  day: string
  done_at: string
  done_by_name?: string | null
}

export type VipPresence = { state: 'in' | 'out'; at: string; by: string | null }

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' })
const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hour12: false })
const DAY_LABEL = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** Today's date in Lagos, as 2027-01-02. */
export const lagosDay = (now: Date = new Date()) => DAY.format(now)

/** 14:05, Lagos time. */
export const lagosTime = (iso: string | null | undefined) => {
  const date = new Date(iso ?? '')
  return Number.isNaN(date.getTime()) ? '' : TIME.format(date)
}

/** "Sat 2 Jan 2027" for 2027-01-02. */
export const dayLabel = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? day : DAY_LABEL.format(date).replace(',', '')
}

/** Only rows that really are operations, whatever order they came in, newest first. */
export function operations(rows: unknown): VipOperation[] {
  if (!Array.isArray(rows)) return []
  return (rows as VipOperation[])
    .filter(row => row && (row.action === 'in' || row.action === 'out') && typeof row.done_at === 'string')
    .sort((a, b) => b.done_at.localeCompare(a.done_at))
}

/** Where each person stands: their last operation of the day. Nobody listed = not checked in today. */
export function presence(rows: unknown, day: string): Record<string, VipPresence> {
  const latest: Record<string, VipPresence> = {}
  for (const row of operations(rows)) {
    if (!row.vip_id || row.day !== day || latest[row.vip_id]) continue
    latest[row.vip_id] = { state: row.action, at: row.done_at, by: row.done_by_name ?? null }
  }
  return latest
}

/** The label on a card: "Checked in 14:05", "Checked out 16:30" or "Not checked in". */
export const presenceLabel = (where: VipPresence | undefined) =>
  !where ? 'Not checked in' : `${where.state === 'in' ? 'Checked in' : 'Checked out'} ${lagosTime(where.at)}`.trim()

/** One day in numbers. */
export function daySummary(rows: unknown, day: string) {
  const ops = operations(rows).filter(row => row.day === day)
  const people = new Set(ops.filter(row => row.action === 'in').map(row => row.vip_id || row.vip_name))
  const where = presence(ops, day)
  return {
    checkIns: ops.filter(row => row.action === 'in').length,
    checkOuts: ops.filter(row => row.action === 'out').length,
    people: people.size,
    stillIn: Object.values(where).filter(one => one.state === 'in').length,
  }
}

/** A person's record, one entry per day, newest day first. */
export function byDay(rows: unknown): { day: string; operations: VipOperation[] }[] {
  const days: { day: string; operations: VipOperation[] }[] = []
  for (const row of operations(rows)) {
    const last = days[days.length - 1]
    if (last && last.day === row.day) last.operations.push(row)
    else days.push({ day: row.day, operations: [row] })
  }
  return days.sort((a, b) => b.day.localeCompare(a.day))
}

const cell = (value: unknown) => {
  const text = String(value ?? '')
  // A leading = + - @ would run as a formula when the file is opened in Excel.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The day's record as a CSV file, oldest first, for keeping outside the app. */
export function recordCsv(rows: unknown): string {
  const lines = [...operations(rows)].reverse().map(row =>
    [row.day, lagosTime(row.done_at), row.vip_name, row.action === 'in' ? 'Checked in' : 'Checked out', row.done_by_name ?? ''].map(cell).join(','))
  return ['Date,Time (Lagos),Name,Operation,Officer', ...lines].join('\r\n')
}
