import { papaDutyKey } from '@/lib/duty-workflow'

/** The written parts of the post-op report, by their column in do_feedback_forms. */
export const REPORT_FIELDS = [
  'principal_wellbeing', 'what_went_well', 'what_didnt_go_as_plan', 'team_feedback', 'finance_expenses', 'improvements', 'incidents',
] as const
export const MAX_FIELD_LENGTH = 10_000

export type ReportContent = { rating: number | null; fields: Record<(typeof REPORT_FIELDS)[number], string> }
export type SavedReport = ReportContent & { saved_at: string }

/** What was sent to us as a report, with anything that is not part of one left out. Null when it cannot be one. */
export function readReportContent(value: unknown): ReportContent | null {
  if (!value || typeof value !== 'object') return null
  const { rating, fields } = value as { rating?: unknown; fields?: unknown }
  if (rating != null && !(Number.isInteger(rating) && (rating as number) >= 1 && (rating as number) <= 5)) return null
  if (!fields || typeof fields !== 'object') return null
  const clean = {} as ReportContent['fields']
  for (const key of REPORT_FIELDS) {
    const text = (fields as Record<string, unknown>)[key] ?? ''
    if (typeof text !== 'string' || text.length > MAX_FIELD_LENGTH) return null
    clean[key] = text
  }
  return { rating: (rating as number | null | undefined) ?? null, fields: clean }
}

/** One report for each Papa; a journey with no Papa has its own. */
export const reportKey = (journey: { id: string; papa_id?: string | null }) => journey.papa_id ? papaDutyKey(journey) : `journey:${journey.id}`
