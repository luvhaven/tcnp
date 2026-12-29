import { databaseRefusal, UserFacingError } from '@/lib/notify'

type SaveAnswer<T> = { data: T | T[] | null; error: unknown }

export const NOTHING_SAVED =
  'Nothing was saved. This record may have been removed, or you may not have permission to change it.'

/**
 * Awaits an update or delete and makes sure it changed something.
 *
 * When the access rules hide a row, Supabase answers "no error" to a save that
 * changed nothing, and the page then said "Saved". The request must end in
 * `.select('id')`: that is how the changed rows come back.
 *
 *   await mustSave(supabase.from('nests').update(values).eq('id', id).select('id'))
 */
export async function mustSave<T>(request: PromiseLike<SaveAnswer<T>>, nothingSaved: string = NOTHING_SAVED): Promise<T[]> {
  const { data, error } = await request
  if (error) throw databaseRefusal(error) ?? error
  if (data == null) throw new Error("mustSave: end the request in .select('id') so the changed rows come back")
  const rows = Array.isArray(data) ? data : [data]
  if (rows.length === 0) throw new UserFacingError(nothingSaved)
  return rows
}
