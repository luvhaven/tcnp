/** The pure rules behind Awards & Feedback. No React, no Supabase. */

/** The nominees with the most votes: more than one means a tie, for the awards lead to settle. */
export function leaders<T extends { user_id: string }>(nominees: readonly T[], tally: Record<string, number>): T[] {
  const top = Math.max(0, ...nominees.map((nominee) => tally[nominee.user_id] ?? 0))
  return nominees.filter((nominee) => (tally[nominee.user_id] ?? 0) === top)
}

type ProgrammeDates = { id: string; start_date: string | null; end_date: string | null; status?: string | null }

/**
 * The programme a caterer is being rated for: the one running, else the one
 * that started most recently. It used to be the furthest in the future.
 * Empty (general feedback) when none has started.
 */
export function programmeToReview(programmes: readonly ProgrammeDates[], today: string, defaultId: string | null = null): string {
  const byStart = programmes
    .filter((programme) => programme.start_date && programme.start_date.slice(0, 10) <= today)
    .sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? ''))
  // With two programmes running, the default programme is the one offered.
  const started = [...byStart.filter((programme) => programme.id === defaultId), ...byStart.filter((programme) => programme.id !== defaultId)]
  const running = started.find((programme) => programme.status === 'active' || (programme.end_date && programme.end_date.slice(0, 10) >= today && programme.status !== 'completed'))
  return (running ?? started[0])?.id ?? ''
}

/** The star an arrow key moves to in a 1 to 5 picker, or null for any other key. */
export function starForKey(key: string, value: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowUp') return value >= 5 ? 1 : value + 1
  if (key === 'ArrowLeft' || key === 'ArrowDown') return value <= 1 ? 5 : value - 1
  if (key === 'Home') return 1
  if (key === 'End') return 5
  return null
}
