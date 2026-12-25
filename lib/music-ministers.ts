import { PAPA_DIRECTORY_COLUMNS } from '@/lib/papa-privacy'

/**
 * A music minister is a Papa with papas.is_music_minister set (migration
 * 20261225180000_music_minister_papas). He is added, moved and looked after like
 * any other Papa; the difference is the chat. All the music ministers of a
 * programme share its one Music Ministers room (lib/chat-music-room.ts).
 */
const COLUMN = 'is_music_minister'

/** The Papas directory columns, with the music minister mark where the database has it. */
export const papaColumns = (hasMark: boolean) => hasMark ? `${PAPA_DIRECTORY_COLUMNS}, ${COLUMN}` : PAPA_DIRECTORY_COLUMNS

/** The database refused a request because it does not have the column yet. */
export function lacksMusicMinisterMark(error: { code?: string; message?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === '42703' || error.code === 'PGRST204') && String(error.message ?? '').includes(COLUMN))
}

/**
 * Runs a papas request with the mark, and once more without it when the
 * database has not had that migration yet: the Papas page keeps working, only
 * the mark is missing. A refused request writes nothing, so repeating a save
 * cannot save twice.
 */
export async function withMusicMinisterMark<T extends { error: any }>(run: (hasMark: boolean) => PromiseLike<T>): Promise<T> {
  const result = await run(true)
  return lacksMusicMinisterMark(result.error) ? run(false) : result
}
