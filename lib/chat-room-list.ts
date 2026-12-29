/**
 * The list of chats: what each room is called, which filter shows it, and the
 * order it stands in. Pure bookkeeping over data the app already has.
 */

import type { ChatRoomSummary } from '@/lib/chat-access'
import type { UnreadRooms } from '@/lib/chat-unread-rooms'

export type ChatListFilter = 'all' | 'unread' | 'program' | 'team' | 'oscar'

const groupOf = (room: ChatRoomSummary) => room.kind === 'team' || room.kind === 'oscar' ? room.kind : 'program'

/** A room's name as it stands alone in the list. */
export const chatRoomTitle = (room: ChatRoomSummary) => room.kind === 'program' ? room.programName || room.label : room.label

/** What kind of room it is, with the programme a Papa or Music Ministers room belongs to. */
export function chatRoomDetail(room: ChatRoomSummary): string {
  if (room.kind === 'program') return 'Programme chat'
  if (room.kind === 'team') return 'Team chat'
  if (room.kind === 'oscar') return 'Oscar chat'
  const kind = room.kind === 'papa' ? 'Papa' : null
  return [kind, room.programName].filter(Boolean).join(', ') || 'Programme'
}

/**
 * Rooms that received messages, newest first. A room moves to the top when
 * something arrives and stays put when it is read, so the list never jumps
 * under the finger of the officer opening it.
 */
export function bumpChatRooms(recent: readonly string[], before: UnreadRooms, after: UnreadRooms): readonly string[] {
  const risen = Object.keys(after)
    .filter(id => after[id].unread > (before[id]?.unread ?? 0))
    .sort((a, b) => Number(after[b].mentions > 0) - Number(after[a].mentions > 0) || after[b].unread - after[a].unread)
  return risen.length ? [...risen, ...recent.filter(id => !risen.includes(id))] : recent
}

/** Rooms with recent messages first, then each programme with its rooms, teams and Oscars. */
export function orderChatRooms(rooms: readonly ChatRoomSummary[], recent: readonly string[]): ChatRoomSummary[] {
  const place = new Map(recent.map((id, index) => [id, index]))
  const programs = new Map<string | null, number>()
  for (const room of rooms) if (groupOf(room) === 'program' && !programs.has(room.programId)) programs.set(room.programId, programs.size)
  const groups = { program: 0, team: 1, oscar: 2 }
  const inProgram = (room: ChatRoomSummary) => room.kind === 'program' ? 0 : room.kind === 'music' ? 1 : 2
  // Array.sort keeps the order the server sent within a group.
  return [...rooms].sort((a, b) => (place.get(a.id) ?? Infinity) === (place.get(b.id) ?? Infinity)
    ? groups[groupOf(a)] - groups[groupOf(b)]
      || (groupOf(a) === 'program' ? programs.get(a.programId)! - programs.get(b.programId)! || inProgram(a) - inProgram(b) : 0)
    : (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity))
}

/**
 * The rooms to show. The open room stays under Unread while it is being read,
 * so choosing one there does not make it vanish from the list.
 */
export function filterChatRooms(rooms: readonly ChatRoomSummary[], { filter, search, unread, openId }: { filter: ChatListFilter; search: string; unread: UnreadRooms; openId: string | null }): ChatRoomSummary[] {
  const words = search.trim().toLocaleLowerCase()
  // A search looks everywhere: nobody expects a filter to hide what they typed.
  if (words) return rooms.filter(room => `${room.label} ${room.programName || ''}`.toLocaleLowerCase().includes(words))
  if (filter === 'unread') return rooms.filter(room => unread[room.id] || room.id === openId)
  return filter === 'all' ? [...rooms] : rooms.filter(room => groupOf(room) === filter)
}

/** The filters worth offering: a kind of chat this officer has none of is left out. */
export function chatListFilters(rooms: readonly ChatRoomSummary[]): ChatListFilter[] {
  const groups = (['program', 'team', 'oscar'] as const).filter(group => rooms.some(room => groupOf(room) === group))
  return ['all', 'unread', ...(groups.length > 1 ? groups : [])]
}
