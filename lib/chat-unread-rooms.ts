/**
 * Which rooms hold unread chat messages, and which of those mention this
 * officer. Pure bookkeeping: the figures are read once from the database
 * (get_unread_chat_rooms) and then kept current from events the app already
 * has, so marking rooms costs no repeated query.
 */

import { getChatRoomId, isChatTeamValue, parseChatRoomScope, CHAT_UUID_PATTERN, MUSIC_CHAT_TEAM } from '@/lib/chat-access'

export type RoomUnread = { unread: number; mentions: number }
export type UnreadRooms = Readonly<Record<string, RoomUnread>>

export const NO_UNREAD_ROOMS: UnreadRooms = Object.freeze({})

type RoomColumns = { program_id?: unknown; papa_id?: unknown; team?: unknown }

/** The room a chat_messages row belongs to, as the room list names it. */
export function roomIdOfMessage(row: RoomColumns): string | null {
  if (row.team === MUSIC_CHAT_TEAM) {
    const scope = parseChatRoomScope({ programId: row.program_id, papaId: row.papa_id, team: row.team })
    return scope && getChatRoomId(scope)
  }
  if (row.team != null && row.team !== '') {
    return isChatTeamValue(row.team) ? getChatRoomId({ programId: null, papaId: null, team: row.team }) : null
  }
  if (typeof row.program_id !== 'string' || !CHAT_UUID_PATTERN.test(row.program_id)) return null
  const papaId = typeof row.papa_id === 'string' && CHAT_UUID_PATTERN.test(row.papa_id) ? row.papa_id : null
  return getChatRoomId({ programId: row.program_id, papaId, team: null })
}

const whole = (value: unknown) => {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

/** The answer of get_unread_chat_rooms, keyed by room id. Anything odd is dropped. */
export function parseUnreadRooms(data: unknown): UnreadRooms {
  if (!Array.isArray(data)) return NO_UNREAD_ROOMS
  const rooms: Record<string, RoomUnread> = {}
  for (const row of data) {
    if (!row || typeof row !== 'object') continue
    const id = roomIdOfMessage(row as RoomColumns)
    const unread = whole((row as any).unread)
    if (!id || unread === 0) continue
    rooms[id] = { unread, mentions: Math.min(unread, whole((row as any).mentions)) }
  }
  return rooms
}

type Incoming = RoomColumns & {
  sender_id?: string | null
  mentions?: unknown
  is_private?: boolean | null
  deleted_at?: string | null
  is_archived?: boolean | null
}

/** One more unread message in its room; a mention of this officer is noted. */
export function withIncomingMessage(rooms: UnreadRooms, message: Incoming, userId: string): UnreadRooms {
  if (message.sender_id === userId || message.deleted_at || message.is_archived) return rooms
  const mentioned = Array.isArray(message.mentions) && message.mentions.includes(userId)
  if (message.is_private && !mentioned) return rooms
  const id = roomIdOfMessage(message)
  if (!id) return rooms
  const current = rooms[id] ?? { unread: 0, mentions: 0 }
  return { ...rooms, [id]: { unread: current.unread + 1, mentions: current.mentions + (mentioned ? 1 : 0) } }
}

/** Opening a room reads all of it. */
export function withRoomRead(rooms: UnreadRooms, roomId: string): UnreadRooms {
  if (!rooms[roomId]) return rooms
  const next = { ...rooms }
  delete next[roomId]
  return next
}

/**
 * A fresh read of the rooms from the database, corrected for rooms this
 * officer read while that read was on its way: its answer may still count
 * them. Those rooms keep what the app holds now (usually nothing); every
 * other room takes the database's figure.
 */
export function withLocalReads(loaded: UnreadRooms, current: UnreadRooms, readSince: (roomId: string) => boolean): UnreadRooms {
  let next: Record<string, RoomUnread> | null = null
  for (const id of new Set([...Object.keys(loaded), ...Object.keys(current)])) {
    if (!readSince(id) || loaded[id] === current[id]) continue
    next ??= { ...loaded }
    if (current[id]) next[id] = current[id]
    else delete next[id]
  }
  return next ?? loaded
}

/** Unread over a set of rooms, e.g. everything under the Teams tab. */
export function unreadAcross(rooms: UnreadRooms, roomIds: Iterable<string>): RoomUnread {
  let unread = 0, mentions = 0
  for (const id of roomIds) {
    unread += rooms[id]?.unread ?? 0
    mentions += rooms[id]?.mentions ?? 0
  }
  return { unread, mentions }
}

export const anyMention = (rooms: UnreadRooms) => Object.values(rooms).some(room => room.mentions > 0)

/** "3", "99+" or "" for none. */
export const unreadLabel = (count: number) => count <= 0 ? '' : count > 99 ? '99+' : String(count)

/** Text after a room's name in a picker: " (3 new)" or " (@ 3 new)". */
export function unreadSuffix(room: RoomUnread | undefined): string {
  if (!room || room.unread <= 0) return ''
  return ` (${room.mentions > 0 ? '@ ' : ''}${unreadLabel(room.unread)} new)`
}

/**
 * Where the "unread messages" line goes in an open room: the index of the
 * oldest of the last `unread` messages from other officers, or -1 when it
 * cannot be placed (none unread, or they are older than what is loaded).
 */
export function firstUnreadIndex(messages: readonly { sender_id: string; deleted_at?: string | null }[], unread: number, userId: string | undefined): number {
  if (!userId || unread <= 0) return -1
  let remaining = unread
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.sender_id === userId || message.deleted_at) continue
    remaining -= 1
    if (remaining === 0) return index
  }
  return -1
}

/** `more`: some of the unread messages are older than what is loaded, so the line sits at the top of it. */
export type UnreadLine = { id: string; count: number; more?: boolean }
export type ReadThrough = { created_at: string; id: string }
type LineMessage = { id: string; sender_id: string; created_at: string; deleted_at?: string | null; pending?: boolean }

const comesAfter = (message: ReadThrough, mark: ReadThrough) =>
  (message.created_at.localeCompare(mark.created_at) || message.id.localeCompare(mark.id)) > 0

/** The newest saved message: everything up to it has been read. */
export function newestSaved<T extends LineMessage>(messages: readonly T[]): ReadThrough | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    // A message still being sent carries this phone's clock, not the server's.
    if (!message.pending) return { created_at: message.created_at, id: message.id }
  }
  return null
}

/**
 * The "unread messages" line for one viewing of an open room, as on WhatsApp:
 * worked out once when the viewing starts, then left alone.
 *
 * The first viewing (nothing read here yet) uses the room's unread count from
 * when it was opened. A later viewing (the officer came back to the app with
 * the room still open) only counts messages from other officers newer than
 * the last one read here, so a line never returns for messages already read.
 */
export function unreadLineFor(
  messages: readonly LineMessage[], userId: string | undefined,
  seen: { readThrough: ReadThrough | null; unreadAtOpen: number; hasMore?: boolean },
): UnreadLine | null {
  if (!userId) return null
  if (!seen.readThrough) {
    const at = firstUnreadIndex(messages, seen.unreadAtOpen, userId)
    if (at >= 0) return { id: messages[at].id, count: seen.unreadAtOpen }
    // More unread than are loaded: say so at the top instead of saying nothing.
    return seen.unreadAtOpen > 0 && seen.hasMore && messages.length ? { id: messages[0].id, count: seen.unreadAtOpen, more: true } : null
  }
  const mark = seen.readThrough
  const unread = messages.filter(message => message.sender_id !== userId && !message.deleted_at && !message.pending && comesAfter(message, mark))
  return unread.length ? { id: unread[0].id, count: unread.length } : null
}

/**
 * A line that said "more above" once an earlier page is loaded: it moves up to
 * the first unread message, or to the new top. Counted over the messages that
 * were there when the room opened (`openedThrough`), not those that came since.
 */
export function movedUpLine(
  line: UnreadLine, messages: readonly LineMessage[], userId: string | undefined, openedThrough: ReadThrough, hasMore: boolean,
): UnreadLine | null {
  const then = messages.filter(message => !message.pending && !comesAfter(message, openedThrough))
  if (!then.length) return null
  return unreadLineFor(then, userId, { readThrough: null, unreadAtOpen: line.count, hasMore }) ?? { id: then[0].id, count: line.count }
}
