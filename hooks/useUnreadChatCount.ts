import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { listenForChatInserts } from '@/lib/realtime/chat-inserts'
import { isChatMessageOnScreen, loadChatUnreadRooms, noteIncomingChatMessage } from '@/hooks/useChatUnreadRooms'

/**
 * One unread-chat counter per open app, shared by every component that shows
 * the badge (the sidebar and the bottom nav are both mounted). Each counter
 * used to run its own query, poll and realtime channel, which doubled the
 * load, and the count query is one of the most expensive the app makes.
 *
 * - A new message from someone else adds one locally; no query. One that
 *   arrives in the room the officer is looking at is read there and then,
 *   and is not counted.
 * - Reading a room (tcnp:chat-read) takes its messages off the number at
 *   once. When the receipts are saved, and on returning to the app, the
 *   number is counted again (get_unread_message_count, which checks room
 *   access once per room).
 * - A slow poll, only while the app is visible, catches anything missed,
 *   including deleted or archived messages, which no longer trigger a
 *   refetch on every open app as they happen.
 */

const POLL_MS = 60_000
const REFETCH_DELAY_MS = 800
const NEW_MESSAGE_SPREAD_MS = 4_000

let count = 0
const listeners = new Set<() => void>()
let subscribers = 0
let stopCounter: (() => void) | null = null

function updateTitle() {
  if (typeof document === 'undefined') return
  const base = 'TCNP'
  document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base
}

function setCount(next: number) {
  if (next === count) return
  count = next
  updateTitle()
  listeners.forEach(listener => listener())
}

function startCounter(): () => void {
  const supabase = createClient()
  let userId: string | null = null
  let stopped = false
  let pending: Promise<void> | null = null
  // Goes up with every read. A count that set off before a read may still
  // include what was just read, so its answer is dropped and asked again.
  let reads = 0
  let refetchTimer: ReturnType<typeof setTimeout> | null = null
  let stopListening: (() => void) | null = null

  const fetchUnread = () => {
    if (stopped || !userId) return Promise.resolve()
    // Deduplicate overlapping fetches
    if (pending) return pending
    const uid = userId
    const readsBefore = reads
    pending = (async () => {
      let outdated = false
      try {
        // Counts only rooms this officer can open, checking access once per
        // room. Counting through row-level security checked it once per
        // message, which grew slower with every message sent.
        const { data: unread, error } = await (supabase as any)
          .rpc('get_unread_message_count', { user_uuid: uid })
        if (error) throw error
        outdated = reads !== readsBefore
        if (!stopped && userId === uid && !outdated) setCount(typeof unread === 'number' ? unread : 0)
      } catch (error) {
        // Downgrade unread-count failures to a warning to avoid red error overlay
        console.warn('Error loading unread chat count (non-fatal):', error)
      } finally {
        pending = null
        if (outdated) scheduleRefetch()
      }
    })()
    return pending
  }

  const scheduleRefetch = (spreadMs = 0) => {
    if (stopped) return
    if (refetchTimer) clearTimeout(refetchTimer)
    refetchTimer = setTimeout(() => void fetchUnread(), REFETCH_DELAY_MS + Math.random() * spreadMs)
  }
  const onRead = (event: Event) => {
    const detail = (event as CustomEvent<{ cleared?: number; settled?: boolean } | null>).detail
    reads += 1
    // What was just read comes off the number now, without waiting to count.
    if (detail?.cleared && detail.cleared > 0) setCount(Math.max(0, count - detail.cleared))
    // Count again once the receipts are in the database, not before.
    if (detail?.settled !== false) scheduleRefetch()
  }
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    scheduleRefetch()
    // Rests for five minutes between reads, so switching apps costs nothing.
    void loadChatUnreadRooms(userId)
  }

  const closeChannel = () => {
    stopListening?.()
    stopListening = null
  }

  const bindUser = (nextUserId: string | null) => {
    if (stopped || nextUserId === userId) return
    closeChannel()
    userId = nextUserId
    // Which rooms the unread messages are in, read once; kept current below.
    void loadChatUnreadRooms(userId, true)
    if (!userId) {
      setCount(0)
      return
    }
    void fetchUnread()
    let subscribedOnce = false
    // Only new messages from others can raise the count. Read receipts and
    // edits are UPDATEs, which are not listened to: every one of them used to
    // be sent to every open app. The listener is shared with the chat banner
    // (lib/realtime/chat-inserts), so each app holds one, not two.
    stopListening = listenForChatInserts(userId, {
      onInsert: (message) => {
        if (message.deleted_at || message.is_archived) return
        // Open, in view and at its newest message: read as it arrives.
        if (isChatMessageOnScreen(message)) return
        noteIncomingChatMessage(message)
        // Realtime only delivers messages this officer may read, so a new
        // one is simply one more unread: no count query per message on every
        // open app. A count already in flight might miss it, so re-count then.
        if (pending) scheduleRefetch(NEW_MESSAGE_SPREAD_MS)
        else setCount(count + 1)
      },
      onStatus: (status) => {
        if (status === 'SUBSCRIBED') {
          // Catch up on anything missed while the connection was down.
          if (subscribedOnce) scheduleRefetch(NEW_MESSAGE_SPREAD_MS)
          subscribedOnce = true
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Unread count subscription interrupted:', status)
          scheduleRefetch(NEW_MESSAGE_SPREAD_MS)
        }
      },
    })
  }

  // The stored session is enough to know who is signed in; getUser() would
  // ask the auth server (and its database) on every page load.
  void supabase.auth.getSession().then(({ data: { session } }) => bindUser(session?.user?.id ?? null))
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    bindUser(session?.user?.id ?? null)
  })

  // ChatSystem announces when it has marked messages read.
  window.addEventListener('tcnp:chat-read', onRead)
  document.addEventListener('visibilitychange', onVisible)
  // Safety net in case a realtime event is missed; skipped while hidden.
  const interval = setInterval(() => {
    if (document.visibilityState === 'visible') void fetchUnread()
  }, POLL_MS)

  updateTitle()

  return () => {
    stopped = true
    if (refetchTimer) clearTimeout(refetchTimer)
    clearInterval(interval)
    window.removeEventListener('tcnp:chat-read', onRead)
    document.removeEventListener('visibilitychange', onVisible)
    subscription.unsubscribe()
    closeChannel()
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const getSnapshot = () => count
const getServerSnapshot = () => 0

export function useUnreadChatCount() {
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  useEffect(() => {
    subscribers += 1
    if (subscribers === 1) stopCounter = startCounter()
    return () => {
      subscribers -= 1
      if (subscribers === 0 && stopCounter) {
        stopCounter()
        stopCounter = null
      }
    }
  }, [])

  const markRead = useCallback(() => {
    setCount(0)
  }, [])

  return { count: value, markRead }
}
