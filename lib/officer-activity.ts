/**
 * Officer activity for the year, the evidence behind award nominations.
 *
 * Every metric is a count of something the app already records, so the
 * ranking can be checked and explained rather than argued. The weights are
 * shown on screen next to the counts.
 */
export const ACTIVITY_METRICS = [
  { key: 'duties_completed', label: 'Duties completed', weight: 10, hint: 'Journeys the officer escorted to the final checkpoint' },
  { key: 'recognitions', label: 'Recognitions', weight: 8, hint: 'Compliance recognitions awarded' },
  { key: 'programmes', label: 'Programmes served', weight: 5, hint: 'Programmes the officer was assigned to' },
  { key: 'post_op_reports', label: 'Post-op reports', weight: 4, hint: 'After-operation reports submitted' },
  { key: 'tasks_done', label: 'Unit tasks done', weight: 3, hint: 'Unit tasks completed' },
  { key: 'training_attended', label: 'Trainings attended', weight: 3, hint: 'Training sessions attended (present or late)' },
  { key: 'duties_assigned', label: 'Duties accepted', weight: 2, hint: 'Journey assignments not rejected' },
  { key: 'availability_yes', label: 'Said yes to missions', weight: 2, hint: 'Mission availability requests answered yes' },
  { key: 'call_signs', label: 'Call signs sent', weight: 1, hint: 'Journey call signs reported (counted up to 100)' },
] as const

export type ActivityMetricKey = (typeof ACTIVITY_METRICS)[number]['key']
export type ActivityCounts = Record<ActivityMetricKey, number>

/** Call signs are frequent and cheap to send; capping them keeps the score about service, not taps. */
export const CALL_SIGN_CAP = 100

export function emptyCounts(): ActivityCounts {
  return Object.fromEntries(ACTIVITY_METRICS.map(m => [m.key, 0])) as ActivityCounts
}

export function activityScore(counts: Partial<ActivityCounts>): number {
  let score = 0
  for (const metric of ACTIVITY_METRICS) {
    const raw = Math.max(0, counts[metric.key] ?? 0)
    score += metric.weight * (metric.key === 'call_signs' ? Math.min(raw, CALL_SIGN_CAP) : raw)
  }
  return score
}

/** Highest score first; ties broken by duties completed, then name. */
export function rankOfficers<T extends { full_name: string | null; counts: ActivityCounts; score: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    b.score - a.score
    || b.counts.duties_completed - a.counts.duties_completed
    || (a.full_name ?? '').localeCompare(b.full_name ?? ''))
}

/** The year's bounds in Lagos time (UTC+1), as ISO strings. */
export function yearRange(year: number) {
  return { from: `${year}-01-01T00:00:00+01:00`, to: `${year + 1}-01-01T00:00:00+01:00`, fromDate: `${year}-01-01`, toDate: `${year + 1}-01-01` }
}
