import type { QueryClient } from '@tanstack/react-query'
import { chatIds, compareChatMessages, conversationKey, type ConversationScope } from '@/lib/chat-conversation'
import type { Message } from '@/components/chat/MessageBubble'

export type WireMessage = Message & { program_id: string | null; papa_id: string | null; team: string | null }

/** How many messages one read brings, and how many of a room are held. */
export const CHAT_PAGE_SIZE = 50
export const SELECT_MESSAGE = '*, users:sender_id(full_name, oscar, role)'
/** Chats made ready before they are opened. Each is one small read. */
const WARM_ROOMS = 3
const HELD_FOR_MS = 60 * 60_000

/**
 * The newest messages of rooms seen since the app opened, so a room opens with
 * them at once while they are read again. Held in the app's memory only,
 * never on the device's storage, and dropped with every other query at sign-out.
 */
export const chatHistoryKey = (userId: string | undefined, roomKey: string) => ['chat-history', userId, roomKey] as const

export function holdChatHistory(queryClient: QueryClient, key: ReturnType<typeof chatHistoryKey>, messages: WireMessage[]) {
  queryClient.setQueryDefaults(['chat-history'], { gcTime: HELD_FOR_MS })
  queryClient.setQueryData<WireMessage[]>(key, messages.filter(message => !message.pending).slice(-CHAT_PAGE_SIZE))
}

export function normalizeMessage(row: any): WireMessage {
  return {
    ...row,
    created_at: row.created_at || new Date().toISOString(),
    mentions: chatIds(row.mentions), read_by: chatIds(row.read_by),
    users: {
      full_name: row.users?.full_name || 'Officer',
      oscar: row.users?.oscar || '', role: row.users?.role || '',
    },
  }
}

export function inChatRoom(query: any, { programId, papaId, team }: ConversationScope) {
  // A program with a team value is its Music Ministers room.
  if (team && programId) return query.eq('team', team).eq('program_id', programId).is('papa_id', null)
  if (team) return query.eq('team', team).is('program_id', null).is('papa_id', null)
  query = query.eq('program_id', programId).is('team', null)
  return papaId ? query.eq('papa_id', papaId) : query.is('papa_id', null)
}

/** The newest messages of a room, oldest first. The database returns only those this officer may read. */
export async function readNewestMessages(supabase: any, scope: ConversationScope, limit = CHAT_PAGE_SIZE): Promise<WireMessage[]> {
  const { data, error } = await inChatRoom(supabase.from('chat_messages').select(SELECT_MESSAGE), scope)
    .or('is_archived.is.null,is_archived.eq.false')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error) throw error
  return (data || []).map(normalizeMessage).sort(compareChatMessages)
}

/**
 * Reads the chats most likely to be opened next, one after the other, and only
 * those not held already. Any failure ends it: opening a room reads it anyway.
 */
export async function warmChatHistory(queryClient: QueryClient, supabase: any, userId: string, rooms: readonly ConversationScope[], wanted: () => boolean = () => true) {
  for (const room of rooms.slice(0, WARM_ROOMS)) {
    const key = chatHistoryKey(userId, conversationKey(room))
    if (queryClient.getQueryData(key)) continue
    if (!wanted()) return
    try {
      const messages = await readNewestMessages(supabase, room)
      // Signed out, left the page, or the room was opened meanwhile: what it holds is newer.
      if (!wanted()) return
      if (!queryClient.getQueryData(key)) holdChatHistory(queryClient, key, messages)
    } catch { return }
  }
}
