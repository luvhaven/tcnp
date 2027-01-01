import { useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  NO_UNREAD_ROOMS, parseUnreadRooms, roomIdOfMessage, withIncomingMessage, withLocalReads, withRoomRead, type UnreadRooms,
} from '@/lib/chat-unread-rooms'

/**
 * Unread messages per room, shared by the chat page and the Chat badge.
 *
 * One read when the app opens (and again only after a long time away or a
 * dropped connection). In between, new messages and opened rooms are applied
 * here, from events the unread counter already receives: no timer, no
 * listener of its own.
 *
 * A room read here stays read: a read of the figures that was already on its
 * way when the officer opened a room cannot bring that room's marker back.
 * A message that arrives in the room the officer is looking at is not counted
 * at all.
 *
 * Fails open: before the database has get_unread_chat_rooms, or when the
 * read fails, no room is marked and everything else works as before.
 */

const STALE_MS = 5 * 60_000

let rooms: UnreadRooms = NO_UNREAD_ROOMS
let loadedAt = 0
let loadedFor: string | null = null
let unsupported = false
let reading: Promise<void> | null = null
const listeners = new Set<() => void>()
// Order of events, so a read of the figures can tell which rooms were read
// here after it set off. A counter, not a clock: two events never tie.
let moment = 0
const readAt = new Map<string, number>()
// The room on screen, scrolled to its newest message (set by ChatSystem).
let roomOnScreen: string | null = null

function publish(next: UnreadRooms) {
  if (next === rooms) return
  rooms = next
  listeners.forEach(listener => listener())
}

/** Read the figures for this officer. `force` skips the five-minute rest. */
export function loadChatUnreadRooms(userId: string | null, force = false): Promise<void> {
  if (!userId) {
    loadedFor = null
    loadedAt = 0
    publish(NO_UNREAD_ROOMS)
    return Promise.resolve()
  }
  if (unsupported) return Promise.resolve()
  if (loadedFor !== userId) { publish(NO_UNREAD_ROOMS); loadedAt = 0; readAt.clear() }
  loadedFor = userId
  if (!force && loadedAt && Date.now() - loadedAt < STALE_MS) return Promise.resolve()
  if (reading) return reading
  reading = (async () => {
    const setOff = moment
    try {
      const { data, error } = await (createClient() as any).rpc('get_unread_chat_rooms')
      if (error) {
        // The database does not have the function yet: stop asking.
        if (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')) unsupported = true
        return
      }
      if (loadedFor !== userId) return
      loadedAt = Date.now()
      // The answer may predate a room read here in the meantime.
      publish(withLocalReads(parseUnreadRooms(data), rooms, roomId => (readAt.get(roomId) ?? 0) > setOff))
    } catch {
      // Markers are a convenience; the total badge has its own count.
    } finally {
      reading = null
    }
  })()
  return reading
}

/** Any read of the figures still on its way (settles on success and on failure). */
export const chatUnreadRoomsSettled = (): Promise<void> => reading ?? Promise.resolve()

/**
 * The room the officer has open, in view and scrolled to its newest message;
 * null when there is none. A message arriving there is read as it arrives.
 */
export function setChatRoomOnScreen(roomId: string | null) { roomOnScreen = roomId }
export function clearChatRoomOnScreen(roomId: string) { if (roomOnScreen === roomId) roomOnScreen = null }

/** True when a new message in this room is being read as it arrives. */
export function isChatMessageOnScreen(message: Parameters<typeof roomIdOfMessage>[0]): boolean {
  if (!roomOnScreen || typeof document === 'undefined' || document.visibilityState !== 'visible') return false
  return roomIdOfMessage(message) === roomOnScreen
}

/** A message from another officer just arrived. */
export function noteIncomingChatMessage(message: Parameters<typeof withIncomingMessage>[1]) {
  if (!loadedFor || unsupported) return
  publish(withIncomingMessage(rooms, message, loadedFor))
}

/**
 * The officer opened this room (or read what just arrived in it). Returns how
 * many unread messages that cleared.
 */
export function noteChatRoomRead(roomId: string): number {
  moment += 1
  readAt.set(roomId, moment)
  const cleared = rooms[roomId]?.unread ?? 0
  publish(withRoomRead(rooms, roomId))
  return cleared
}

/**
 * Clears a room's marker and tells the Chat badge, which takes the cleared
 * messages off its number at once. `settled` is false while the receipts are
 * still on their way to the database, and true once they are saved (or the
 * attempt is over): only then does the badge count again. `left`: the officer
 * has already left the room, so its alerts in the inbox may not have been seen.
 */
export function announceChatRoomRead(roomId: string, settled: boolean, left = false): number {
  const cleared = noteChatRoomRead(roomId)
  tellBadge(cleared, settled, left ? undefined : roomId)
  return cleared
}

/**
 * The receipts for a room did not reach the database, so it is still unread
 * there: read the true figures again and have the badge count again.
 */
export function restoreChatUnread(userId: string, roomId: string) {
  readAt.delete(roomId)
  void loadChatUnreadRooms(userId, true)
  tellBadge(0, true)
}

// `roomId` only when the room was read: the inbox then marks that room's
// mentions and replies read too (hooks/useNotifications).
function tellBadge(cleared: number, settled: boolean, roomId?: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tcnp:chat-read', { detail: { cleared, settled, roomId } }))
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getSnapshot = () => rooms
const getServerSnapshot = () => NO_UNREAD_ROOMS

export function useChatUnreadRooms(): UnreadRooms {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
