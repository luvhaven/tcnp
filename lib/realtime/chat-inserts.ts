import { createClient } from '@/lib/supabase/client'
import { uniqueTopic } from '@/lib/realtime/topic'

/**
 * One realtime listener per open app for new chat messages from other officers.
 *
 * The chat banner and the unread badge each used to open their own listener on
 * chat_messages. Supabase checks room access once per listener for every
 * message sent, so two listeners per app doubled that work for the whole team.
 * Both now share this one.
 */

export type ChatInsert = {
  id: string
  sender_id: string
  content: string | null
  mentions: string[] | null
  is_private: boolean | null
  program_id?: string | null
  papa_id?: string | null
  team?: string | null
  reply_to_id?: string | null
  deleted_at?: string | null
  is_archived?: boolean | null
}

export type ChatInsertListener = {
  onInsert: (message: ChatInsert) => void
  /** Realtime connection status: SUBSCRIBED, CHANNEL_ERROR, TIMED_OUT or CLOSED. */
  onStatus?: (status: string) => void
}

type Client = ReturnType<typeof createClient>

const listeners = new Set<ChatInsertListener>()
let client: Client | null = null
let channel: ReturnType<Client['channel']> | null = null
let boundUserId: string | null = null
let lastStatus: string | null = null

function close() {
  if (channel && client) void client.removeChannel(channel)
  channel = null
  boundUserId = null
  lastStatus = null
}

function open(userId: string) {
  client = client ?? createClient()
  boundUserId = userId
  lastStatus = null
  const opened = client
    .channel(uniqueTopic('chat-new-messages'))
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `sender_id=neq.${userId}` },
      (payload: { new?: unknown }) => {
        if (channel !== opened) return
        const message = payload?.new as ChatInsert | undefined
        if (!message?.id) return
        for (const listener of [...listeners]) {
          try {
            listener.onInsert(message)
          } catch (error) {
            console.warn('A chat listener failed (non-fatal):', error)
          }
        }
      }
    )
  channel = opened
  opened.subscribe((status: string) => {
    if (channel !== opened) return
    lastStatus = status
    for (const listener of [...listeners]) listener.onStatus?.(status)
  })
}

/**
 * Listen for new chat messages sent by anyone except `userId`. Returns a
 * function that stops listening; the connection closes with the last listener.
 */
export function listenForChatInserts(userId: string, listener: ChatInsertListener): () => void {
  // A different officer signed in on this device: start again as them.
  if (channel && boundUserId !== userId) close()
  listeners.add(listener)
  if (!channel) open(userId)
  // A listener that joins an already-connected channel missed that news.
  else if (lastStatus) {
    const status = lastStatus
    queueMicrotask(() => { if (listeners.has(listener)) listener.onStatus?.(status) })
  }

  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) close()
  }
}
