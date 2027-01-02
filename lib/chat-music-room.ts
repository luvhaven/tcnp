import { getPapaDutyOfficerIds } from '@/lib/chat-auto-membership'

/**
 * Server helpers for a programme's Music Ministers room: one room for all its
 * music ministers, who have no Papa room of their own. Access itself is SQL
 * can_access_chat_room() (migration 20261225180000); these mirror it to list the
 * room and its members:
 *   - it exists while the programme has a music minister;
 *   - the duty officers of any of them, and every Oscar lead, join automatically;
 *   - chat_music_room_members holds who an administrator added or removed, and
 *     overrides the automatic rule.
 */

// Until the migration is on the database the room stays hidden, and a music
// minister cannot be marked. "Yes" is kept; "not yet" is asked again every 5 minutes.
let supported = false
let checkedAt = 0

export async function musicRoomSupported(db: any): Promise<boolean> {
  if (supported) return true
  if (Date.now() - checkedAt < 5 * 60_000) return false
  checkedAt = Date.now()
  const { error } = await db.from('chat_music_room_members').select('user_id').limit(1)
  supported = !error
  return supported
}

type MusicMinister = { id: string; program_id: string }

/** The music ministers of these programmes. */
export async function getMusicMinisters(db: any, programIds: string[]): Promise<MusicMinister[]> {
  if (!programIds.length) return []
  const { data, error } = await db.from('papas').select('id, program_id, is_deleted').eq('is_music_minister', true).in('program_id', programIds)
  if (error) throw error
  return ((data ?? []) as (MusicMinister & { is_deleted: boolean | null })[]).filter(papa => papa.is_deleted !== true)
}

/** What an administrator decided for one officer: added or removed, by programme. */
export async function getMusicRoomChoices(db: any, userId: string): Promise<Map<string, boolean>> {
  const { data, error } = await db.from('chat_music_room_members').select('program_id, allowed').eq('user_id', userId)
  if (error) throw error
  return new Map(((data ?? []) as { program_id: string; allowed: boolean }[]).map(row => [row.program_id, row.allowed]))
}

/** Everyone in one programme's room, apart from administrators and executives. `leadIds`: see getOscarLeadIds. */
export async function getMusicRoomMembers(db: any, programId: string, leadIds: ReadonlySet<string> = new Set()) {
  const [ministers, { data, error }] = await Promise.all([
    getMusicMinisters(db, [programId]),
    db.from('chat_music_room_members').select('user_id, allowed').eq('program_id', programId),
  ])
  if (error) throw error
  const rows = (data ?? []) as { user_id: string; allowed: boolean }[]
  const removedIds = new Set(rows.filter(row => !row.allowed).map(row => row.user_id))
  const dutyIds = ministers.length ? await getPapaDutyOfficerIds(db, ministers.map(papa => papa.id)) : new Set<string>()
  const memberIds = new Set([...rows.filter(row => row.allowed).map(row => row.user_id), ...dutyIds, ...leadIds].filter(id => !removedIds.has(id)))
  const invitedIds = new Set(rows.filter(row => row.allowed).map(row => row.user_id))
  return { dutyIds, removedIds, memberIds, invitedIds }
}
