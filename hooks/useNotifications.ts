import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { uniqueTopic } from '@/lib/realtime/topic'
import { useRouter } from 'next/navigation'
import { presentNotification } from '@/lib/notification-presentation'
import { describeNotificationForDevice, resolveNotificationRoute, type AppNotification } from '@/lib/notification-route'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { isChatMessageOnScreen } from '@/hooks/useChatUnreadRooms'
import { roomIdOfMessage } from '@/lib/chat-unread-rooms'
import { closeDeviceNotifications, takeOpenedNotification } from '@/lib/device-push'
import { isDesktopShell } from '@/lib/native-shell'
import { showSystemNotification } from '@/lib/services/system-notification'

export type { NotificationType, AppNotification } from '@/lib/notification-route'
export { resolveNotificationRoute } from '@/lib/notification-route'


// The bell shows the last 10 notifications
const NOTIFICATION_PAGE_SIZE = 10

/**
 * Sound identity comes from the event kind first (food_ready, mission_request,
 * mention), then falls back to the notification type — so the Welfare dinner
 * bell never sounds like a Broken Arrow.
 */
function resolveChimeKey(n: AppNotification): string {
  const kind = n.metadata?.kind
  if (kind === 'password_reset_request') return 'warning'
  if (kind === 'reply') return 'mention'
  if (kind === 'food_ready' || kind === 'mission_request' || kind === 'mention') return kind
  // A duty waiting for an answer sounds like a request, not like any other update.
  if (kind === 'do_assignment' || n.type === 'assignment') return 'mission_request'
  if (kind === 'birthday_0700' || n.type === 'birthday_reminder') return 'success'
  if (n.type === 'announcement' || n.type === 'reminder') return 'info'
  if (n.type === 'alert') return 'warning'
  return n.type
}

/** An alert about one chat message: a mention, or an answer to this officer. */
function isChatMessageAlert(n: AppNotification): boolean {
  return n.metadata?.kind === 'mention' || n.metadata?.kind === 'reply'
}

/** Its chat is open at the newest message in front of the officer, not in a window behind another one. */
const isBeingRead = (n: AppNotification) => isChatMessageAlert(n) && document.hasFocus() && isChatMessageOnScreen(n.metadata ?? {})

/** The names this alert may have in the phone's tray: the push, and the one useChatNotifications raises. */
function trayTags(n: AppNotification): string[] {
  const messageId = n.metadata?.message_id
  return [`tcnp-${n.id}`, ...(typeof messageId === 'string' ? [`chat-${messageId}`] : [])]
}

// --- Hook ---
export function useNotifications() {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(true)
  // The shared identity, not a question of our own: asked once on opening, a
  // slow answer left the bell empty and deaf until the page was reloaded.
  const { data: currentUser, isError: identityFailed, refetch: refetchIdentity } = useCurrentUser()
  const userId = currentUser?.id ?? null
  const [loadError, setLoadError] = useState(false)
  // The list holds only the newest page; the badge needs the true unread total.
  const [unreadTotal, setUnreadTotal] = useState(0)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)

  const refreshUnreadTotal = useCallback(async (uid: string) => {
    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('is_read', false)
    if (!error && typeof count === 'number') setUnreadTotal(count)
  }, [supabase])

  // What the list holds now, for events that arrive between renders.
  const held = useRef<AppNotification[]>([])
  useEffect(() => { held.current = notifications }, [notifications])

  /** Saves these alerts as read, and takes them out of the phone's tray. */
  const saveRead = useCallback(async (ids: string[], uid: string | null) => {
    const { error } = await (supabase.from('notifications') as any)
      .update({ is_read: true })
      .in('id', ids)
    if (error) throw error
    setNotifications((prev) =>
      prev.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n))
    )
    void closeDeviceNotifications([...ids.map((id) => `tcnp-${id}`), ...held.current.filter((n) => ids.includes(n.id)).flatMap(trayTags)])
    if (uid) void refreshUnreadTotal(uid)
  }, [supabase, refreshUnreadTotal])

  // The officer has dealt with an alert without touching the bell: opened it
  // from the phone's tray or a banner, or read the chat it is about. Quiet,
  // because nobody asked for it: one that fails stays in the bell as unread.
  const settling = useRef(new Set<string>())
  const settle = useCallback(async (ids: string[], uid: string) => {
    const due = ids.filter((id) => !settling.current.has(id))
    if (!due.length) return
    for (const id of due) settling.current.add(id)
    try { await saveRead(due, uid) } catch { /* Still unread in the bell. */ } finally { for (const id of due) settling.current.delete(id) }
  }, [saveRead])

  const receiveNotification = useCallback((incoming: AppNotification, uid: string) => {
    if (incoming.user_id !== uid) return
    setNotifications(prev => prev.some(n => n.id === incoming.id) ? prev : [incoming, ...prev.slice(0, NOTIFICATION_PAGE_SIZE - 1)])
    if (incoming.is_read) { void closeDeviceNotifications(trayTags(incoming)); return }
    // The chat is open at its newest message: this one is being read there.
    if (isBeingRead(incoming)) {
      void settle([incoming.id], uid)
      // An answer in a chat the officer is looking at needs no banner over it.
      if (incoming.metadata?.kind === 'reply') return
    }
    const messageId = incoming.metadata?.message_id
    const open = () => {
      void settle([incoming.id], uid)
      const url = resolveNotificationRoute(incoming)
      if (url) router.push(url)
      else document.getElementById('notification-bell')?.click()
    }
    presentNotification({
      id: typeof messageId === 'string' ? `chat:${messageId}` : incoming.id,
      title: incoming.title, message: incoming.message, kind: resolveChimeKey(incoming),
      category: incoming.type === 'broken_arrow' ? 'emergency' : incoming.type === 'chat' ? 'chat' : 'update',
      onOpen: open,
    })
    // The desktop program has no push, so while its window is minimised or
    // behind another one the computer's own alert is raised here. A mention or
    // a reply is left to useChatNotifications, which already raises it. In the
    // words a phone gets: a locked computer shows its alerts too.
    if (isDesktopShell() && (document.hidden || !document.hasFocus()) && typeof messageId !== 'string') {
      const { title, body } = describeNotificationForDevice(incoming)
      void showSystemNotification(title, {
        body, tag: `tcnp-${incoming.id}`, requireInteraction: incoming.type === 'broken_arrow', onClick: open,
      })
    }
  }, [router, settle])

  const loadNotifications = useCallback(async (uid: string) => {
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false })
        .limit(NOTIFICATION_PAGE_SIZE)

      if (error) throw error

      const notifs = (data || []) as unknown as AppNotification[]
      setNotifications(notifs)
      setLoadError(false)
      // Read here or on another device since: nothing left to alert about.
      void closeDeviceNotifications(notifs.filter((n) => n.is_read).flatMap(trayTags))
      void settle(notifs.filter((n) => !n.is_read && isBeingRead(n)).map((n) => n.id), uid)
      void refreshUnreadTotal(uid)
    } catch (err) {
      console.warn('[useNotifications] load failed:', err)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [supabase, refreshUnreadTotal, settle])

  // Bootstrap
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    let subscribedOnce = false

    const init = async () => {
      try {
        await loadNotifications(userId)
        // Unmounted while loading: creating the channel now would leak it.
        if (cancelled) return

        // Real-time subscription
        const channel = supabase
          .channel(uniqueTopic(`notifications:${userId}`))
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'notifications',
              filter: `user_id=eq.${userId}`,
            },
            (payload) => {
              if (cancelled) return
              const incoming = payload.new as AppNotification
              receiveNotification(incoming, userId)
              void refreshUnreadTotal(userId)
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'notifications',
              filter: `user_id=eq.${userId}`,
            },
            (payload) => {
              if (cancelled) return
              const updated = payload.new as AppNotification
              setNotifications((prev) =>
                prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n))
              )
              if (updated.is_read) void closeDeviceNotifications(trayTags(updated))
              void refreshUnreadTotal(userId)
            }
          )
          .subscribe((status) => {
            // Catch up on anything missed while the socket was down.
            if (status === 'SUBSCRIBED') {
              if (subscribedOnce && !cancelled) void loadNotifications(userId)
              subscribedOnce = true
            }
          })

        if (cancelled) {
          void supabase.removeChannel(channel)
          return
        }
        channelRef.current = channel
      } catch (err) {
        console.warn('[useNotifications] init error (non-fatal):', err)
        setLoading(false)
      }
    }

    init()

    return () => {
      cancelled = true
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current)
        channelRef.current = null
      }
    }
  }, [supabase, userId, loadNotifications, receiveNotification, refreshUnreadTotal])

  // A push can arrive while realtime reconnects. Read the row with this user's
  // session rather than putting private message text in the push payload.
  useEffect(() => {
    if (!userId) return
    let live = true
    const onPush = async (event: MessageEvent) => {
      // DevicePushBridge opens the page; an older worker sends no id.
      if (event.data?.type === 'TCNP_OPEN' && typeof event.data.notificationId === 'string') { void settle([event.data.notificationId], userId); return }
      if (event.data?.type !== 'TCNP_NOTIFICATION' || typeof event.data.notificationId !== 'string') return
      try {
        const { data, error } = await supabase.from('notifications').select('*').eq('id', event.data.notificationId).eq('user_id', userId).maybeSingle()
        if (!live || error || !data) return
        // Realtime missed it, so the true total has not been counted again either.
        if (!held.current.some((n) => n.id === event.data.notificationId)) void refreshUnreadTotal(userId)
        receiveNotification(data as unknown as AppNotification, userId)
      } catch { /* Realtime and the next inbox refresh can recover. */ }
    }
    navigator.serviceWorker?.addEventListener('message', onPush)
    const refresh = () => { if (!document.hidden) void loadNotifications(userId) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    // A tapped alert that had to open TCNP first could not tell this page.
    void takeOpenedNotification().then((id) => { if (live && id) void settle([id], userId) })
    // A chat was read: its mentions and replies are dealt with too. Looks only
    // at the alerts already held, so reading a chat normally costs nothing.
    const onChatRead = (event: Event) => {
      const detail = (event as CustomEvent<{ settled?: boolean; roomId?: string } | null>).detail
      if (!detail?.roomId || !detail.settled || !document.hasFocus()) return
      void settle(held.current.filter((n) => !n.is_read && isChatMessageAlert(n) && roomIdOfMessage(n.metadata ?? {}) === detail.roomId).map((n) => n.id), userId)
    }
    window.addEventListener('tcnp:chat-read', onChatRead)
    const onFocus = () => { void settle(held.current.filter((n) => !n.is_read && isBeingRead(n)).map((n) => n.id), userId) }
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      navigator.serviceWorker?.removeEventListener('message', onPush)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('tcnp:chat-read', onChatRead)
      window.removeEventListener('focus', onFocus)
    }
  }, [userId, supabase, receiveNotification, loadNotifications, refreshUnreadTotal, settle])

  const markAsRead = useCallback(async (id: string) => {
    try {
      await saveRead([id], userId)
    } catch (err) {
      console.error('[useNotifications] markAsRead failed:', err)
      toast.error('Could not mark notification as read. Please retry.')
    }
  }, [userId, saveRead])

  const markAllAsRead = useCallback(async () => {
    if (!userId) return
    try {
      const { error } = await (supabase.from('notifications') as any)
        .update({ is_read: true })
        .eq('user_id', userId)
        .eq('is_read', false)
      if (error) throw error
      void closeDeviceNotifications(held.current.flatMap(trayTags))
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
      setUnreadTotal(0)
    } catch (err) {
      console.error('[useNotifications] markAllAsRead failed:', err)
      toast.error('Failed to mark notifications as read')
    }
  }, [supabase, userId])

  const deleteNotifications = useCallback(async (ids: string[]): Promise<boolean> => {
    if (!userId || ids.length === 0) return false
    try {
      const { data, error } = await (supabase.from('notifications') as any)
        .delete()
        .eq('user_id', userId)
        .in('id', ids)
        .select('is_read')
      if (error) throw error
      void closeDeviceNotifications(ids.map((id) => `tcnp-${id}`))
      const unreadGone = ((data ?? []) as { is_read: boolean }[]).filter((n) => !n.is_read).length
      setNotifications((prev) => prev.filter((n) => !ids.includes(n.id)))
      setUnreadTotal((total) => Math.max(0, total - unreadGone))
      // Older ones move up into the space, and the unread total is counted again.
      void loadNotifications(userId)
      // Realtime can't filter DELETEs by user, so tell the sidebar badge directly.
      window.dispatchEvent(new Event('tcnp:notifications-changed'))
      return true
    } catch (err) {
      console.error('[useNotifications] delete failed:', err)
      toast.error(ids.length === 1 ? 'Could not dismiss that notification. It is back in your list.' : 'Could not dismiss those notifications. They are back in your list.')
      return false
    }
  }, [supabase, userId, loadNotifications])

  /**
   * Deletes every notification up to the newest one on screen, older ones the
   * list does not show included. One that arrives while this runs is newer
   * than the cut-off, so it is kept: nobody has seen it yet.
   */
  const dismissAll = useCallback(async (): Promise<boolean> => {
    if (!userId || notifications.length === 0) return false
    const newest = notifications.reduce((latest, n) =>
      new Date(n.created_at).getTime() > new Date(latest.created_at).getTime() ? n : latest).created_at
    try {
      const { error } = await (supabase.from('notifications') as any)
        .delete()
        .eq('user_id', userId)
        .lte('created_at', newest)
      if (error) throw error
      void closeDeviceNotifications(notifications.flatMap(trayTags))
      const cutOff = new Date(newest).getTime()
      setNotifications((prev) => prev.filter((n) => new Date(n.created_at).getTime() > cutOff))
      setUnreadTotal(0)
      void loadNotifications(userId)
      window.dispatchEvent(new Event('tcnp:notifications-changed'))
      return true
    } catch (err) {
      console.error('[useNotifications] dismissAll failed:', err)
      toast.error('Could not dismiss your notifications. Please retry.')
      return false
    }
  }, [supabase, userId, notifications, loadNotifications])

  // The loaded page can only under-count; the server total covers older unread
  // rows. Taking the max also covers an insert that arrives before the recount.
  const unreadInPage = useMemo(() => notifications.filter((n) => !n.is_read).length, [notifications])
  const unreadCount = Math.max(unreadTotal, unreadInPage)

  return {
    notifications,
    unreadCount,
    // Not knowing who this is counts as "could not load", never as "no
    // notifications". A signed-out answer (null) has nothing to wait for.
    loading: userId ? loading : currentUser === undefined && !identityFailed,
    error: userId ? loadError : identityFailed,
    userId,
    markAsRead,
    markAllAsRead,
    deleteNotifications,
    dismissAll,
    reload: () => userId ? loadNotifications(userId) : void refetchIdentity(),
  }
}
