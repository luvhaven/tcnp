import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { uniqueTopic } from '@/lib/realtime/topic'

/**
 * One unread-chat counter per open app, shared by every component that shows
 * the badge (the sidebar and the bottom nav are both mounted). Each counter
 * used to run its own query, poll and realtime channel, which doubled the
 * load, and the count query is one of the most expensive the app makes.
 *
 * - A new message from someone else refetches the count, spread over a few
 *   seconds so every open app does not query at the same moment.
 * - Marking messages read (ChatSystem's tcnp:chat-read) and returning to the
 *   app refetch straight away.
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
  let refetchTimer: ReturnType<typeof setTimeout> | null = null
  let channel: ReturnType<typeof supabase.channel> | null = null

  const fetchUnread = () => {
    if (stopped || !userId) return Promise.resolve()
    // Deduplicate overlapping fetches
    if (pending) return pending
    const uid = userId
    pending = (async () => {
      try {
        // Count through row-level security so only rooms this officer can open
        // are included. The old get_unread_message_count RPC counted every
        // unread message in the database (other rooms, old test chats).
        const { count: unread, error } = await (supabase as any)
          .from('chat_messages')
          .select('id', { count: 'exact', head: true })
          .neq('sender_id', uid)
          .is('deleted_at', null)
          .or('is_archived.is.null,is_archived.eq.false')
          .or(`read_by.is.null,read_by.not.cs.${JSON.stringify([uid])}`)
        if (error) throw error
        if (!stopped && userId === uid) setCount(typeof unread === 'number' ? unread : 0)
      } catch (error) {
        // Downgrade unread-count failures to a warning to avoid red error overlay
        console.warn('Error loading unread chat count (non-fatal):', error)
      } finally {
        pending = null
      }
    })()
    return pending
  }

  const scheduleRefetch = (spreadMs = 0) => {
    if (stopped) return
    if (refetchTimer) clearTimeout(refetchTimer)
    refetchTimer = setTimeout(() => void fetchUnread(), REFETCH_DELAY_MS + Math.random() * spreadMs)
  }
  const onRead = () => scheduleRefetch()
  const onVisible = () => { if (document.visibilityState === 'visible') scheduleRefetch() }

  const closeChannel = () => {
    if (channel) void supabase.removeChannel(channel)
    channel = null
  }

  const bindUser = (nextUserId: string | null) => {
    if (stopped || nextUserId === userId) return
    closeChannel()
    userId = nextUserId
    if (!userId) {
      setCount(0)
      return
    }
    void fetchUnread()
    let subscribedOnce = false
    // Only new messages from others can raise the count. Read receipts and
    // edits are UPDATEs, which are not listened to: every one of them used to
    // be sent to every open app.
    channel = supabase
      .channel(uniqueTopic(`chat-unread-${userId}`))
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_messages',
        filter: `sender_id=neq.${userId}`
      }, () => scheduleRefetch(NEW_MESSAGE_SPREAD_MS))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Catch up on anything missed while the connection was down.
          if (subscribedOnce) scheduleRefetch(NEW_MESSAGE_SPREAD_MS)
          subscribedOnce = true
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Unread count subscription interrupted:', status)
          scheduleRefetch(NEW_MESSAGE_SPREAD_MS)
        }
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
