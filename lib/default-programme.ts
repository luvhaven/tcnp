/**
 * The default programme: the one every programme picker opens on.
 *
 * With two programmes running at once, each screen used to open on whichever
 * came first in its own list. An admin now chooses the default (Programmes
 * page), and a screen that has to pick a programme for the officer looks at
 * its list with the default moved to the front. Each screen's own rule (the
 * running one, the first one…) then lands on it whenever it qualifies, and
 * works exactly as before when no default is set, it has ended, or it could
 * not be read.
 */

/** Under ['programs'], so whatever refreshes programmes refreshes this too. */
export const DEFAULT_PROGRAMME_KEY = ['programs', 'default'] as const

/** Reads the default programme's id with any Supabase client; null when none is set or it cannot be read. */
export async function fetchDefaultProgrammeId(supabase: { from: (table: string) => any }): Promise<string | null> {
  try {
    const { data, error } = await supabase.from('default_programme').select('program_id').maybeSingle()
    return error ? null : (data?.program_id as string | null | undefined) ?? null
  } catch {
    return null
  }
}

/** The same list with the default programme first. The list itself is not changed. */
export function defaultFirst<T extends { id: string }>(programmes: readonly T[] | null | undefined, defaultId: string | null | undefined): T[] {
  const list = [...(programmes ?? [])]
  const at = defaultId ? list.findIndex(programme => programme.id === defaultId) : -1
  if (at > 0) list.unshift(...list.splice(at, 1))
  return list
}

/** The only programme in the list, or the default when it is one of several; otherwise none. */
export function onlyOrDefault<T extends { id: string }>(programmes: readonly T[] | null | undefined, defaultId: string | null | undefined): T | undefined {
  const list = programmes ?? []
  return list.length === 1 ? list[0] : list.find(programme => programme.id === defaultId)
}

/** Rows that belong to the default programme first (venues, rooms…), the rest in their own order. */
export function defaultProgrammeFirst<T>(rows: readonly T[] | null | undefined, defaultId: string | null | undefined, programmeOf: (row: T) => string | null | undefined): T[] {
  const list = [...(rows ?? [])]
  if (!defaultId) return list
  return [...list.filter(row => programmeOf(row) === defaultId), ...list.filter(row => programmeOf(row) !== defaultId)]
}
