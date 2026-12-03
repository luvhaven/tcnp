import { createClient } from '@/lib/supabase/client'

/**
 * Live "a message changed" hints for one open chat room.
 *
 * The database sends a hint to the room's private topic after a message is
 * saved, edited or deleted (supabase/migrations/20261203160000_chat_feed_hints.sql).
 * A hint holds the message id and the kind of change, nothing else: the room
 * reads the message itself through the API, under row-level security.
 *
 * Supabase checks who may join the topic once, when the app joins. Listening
 * to chat_messages through Postgres Changes instead made it check access once
 * per listening officer for every message, one after another, which delayed
 * delivery by a second or two in a busy room.
 */

export type ChatFeedHint = { messageId: string; op: 'INSERT' | 'UPDATE' | 'DELETE' }

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPERATIONS = new Set(['INSERT', 'UPDATE', 'DELETE'])

// A private topic is its own address, so it cannot carry a unique suffix.
// Leaving must finish before the same topic is joined again (room switches,
// Strict Mode's setup/cleanup/setup), or the new channel never receives.
const topicTasks = new Map<string, Promise<void>>()

/**
 * Listen for hints in the room named by `roomKey` (conversationKey()).
 * Returns a function that stops listening.
 */
export function listenForChatFeed(roomKey: string, onHint: (hint: ChatFeedHint) => void): () => void {
  const supabase = createClient()
  const topic = `chat-feed:${roomKey}`
  let stopped = false
  let channel: ReturnType<typeof supabase.channel> | null = null

  const setup = (topicTasks.get(topic) ?? Promise.resolve()).then(() => {
    if (stopped) return
    channel = supabase.channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'message' }, ({ payload }: { payload?: Record<string, unknown> }) => {
        if (stopped) return
        const messageId = payload?.message_id
        const op = payload?.op
        if (typeof messageId !== 'string' || !MESSAGE_ID.test(messageId)) return
        if (typeof op !== 'string' || !OPERATIONS.has(op)) return
        try {
          onHint({ messageId, op: op as ChatFeedHint['op'] })
        } catch (error) {
          console.warn('A chat feed listener failed (non-fatal):', error)
        }
      })
      .subscribe()
  }).catch(() => { /* The room still receives new messages through the shared listener. */ })
  topicTasks.set(topic, setup)

  return () => {
    stopped = true
    const cleanup = setup.then(async () => {
      if (channel) await supabase.removeChannel(channel)
    }).catch(() => {})
    topicTasks.set(topic, cleanup)
    void cleanup.then(() => { if (topicTasks.get(topic) === cleanup) topicTasks.delete(topic) })
  }
}
