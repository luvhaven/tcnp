/**
 * Which Program chat opens when an officer is picked from "Online now".
 *
 * With one open programme there is nothing to choose. With several, it is the
 * chat that officer is in, so the mention can reach them; if they are in more
 * than one (or in none), the chat with the most members, which is the main
 * programme and not a smaller one running beside it. Equal still: the one that
 * stands first in the list of chats.
 *
 * Dependency-free so tests can load it directly.
 */
export type RoomMembers = readonly string[] | null | undefined

/**
 * `members[i]` holds who is in `rooms[i]`: their ids, `null` when that could
 * not be read, `undefined` while it is still being read.
 * Returns the room, `undefined` when there is none, `null` to wait.
 */
export function programChatFor<T>(officerId: string, rooms: readonly T[], members: readonly RoomMembers[]): T | undefined | null {
  if (rooms.length <= 1) return rooms[0]
  if (rooms.some((_, index) => members[index] === undefined)) return null
  let best = 0
  const has = (index: number) => Number(members[index]?.includes(officerId) ?? false)
  const size = (index: number) => members[index]?.length ?? 0
  for (let index = 1; index < rooms.length; index++) {
    if ((has(index) - has(best) || size(index) - size(best)) > 0) best = index
  }
  return rooms[best]
}
