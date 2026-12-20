import { useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  NO_UNREAD_ROOMS, parseUnreadRooms, withIncomingMessage, withRoomRead, type UnreadRooms,
} from '@/lib/chat-unread-rooms'

/**
 * Unread messages per room, shared by the chat page and the Chat badge.
 *
 * One read when the app opens (and again only after a long time away or a
 * dropped connection). In between, new messages and opened rooms are applied
 * here, from events the unread counter already receives: no timer, no
 * listener of its own.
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
  if (loadedFor !== userId) { publish(NO_UNREAD_ROOMS); loadedAt = 0 }
  loadedFor = userId
  if (!force && loadedAt && Date.now() - loadedAt < STALE_MS) return Promise.resolve()
  if (reading) return reading
  reading = (async () => {
    try {
      const { data, error } = await (createClient() as any).rpc('get_unread_chat_rooms')
      if (error) {
        // The database does not have the function yet: stop asking.
        if (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')) unsupported = true
        return
      }
      if (loadedFor !== userId) return
      loadedAt = Date.now()
      publish(parseUnreadRooms(data))
    } catch {
      // Markers are a convenience; the total badge has its own count.
    } finally {
      reading = null
    }
  })()
  return reading
}

/** A message from another officer just arrived. */
export function noteIncomingChatMessage(message: Parameters<typeof withIncomingMessage>[1]) {
  if (!loadedFor || unsupported) return
  publish(withIncomingMessage(rooms, message, loadedFor))
}

/** The officer opened this room (or read what just arrived in it). */
export function noteChatRoomRead(roomId: string) {
  publish(withRoomRead(rooms, roomId))
}

/** The figure for one room right now, for code that is not a component. */
export const currentRoomUnread = (roomId: string) => rooms[roomId]

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getSnapshot = () => rooms
const getServerSnapshot = () => NO_UNREAD_ROOMS

export function useChatUnreadRooms(): UnreadRooms {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
