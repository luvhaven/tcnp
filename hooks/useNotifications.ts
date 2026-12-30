import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { uniqueTopic } from '@/lib/realtime/topic'
import { useRouter } from 'next/navigation'
import { presentNotification } from '@/lib/notification-presentation'
import { resolveNotificationRoute, type AppNotification } from '@/lib/notification-route'
import { useCurrentUser } from '@/hooks/useCurrentUser'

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
  if (kind === 'food_ready' || kind === 'mission_request' || kind === 'mention') return kind
  // A duty waiting for an answer sounds like a request, not like any other update.
  if (kind === 'do_assignment' || n.type === 'assignment') return 'mission_request'
  if (kind === 'birthday_0700' || n.type === 'birthday_reminder') return 'success'
  if (n.type === 'announcement' || n.type === 'reminder') return 'info'
  if (n.type === 'alert') return 'warning'
  return n.type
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

  const receiveNotification = useCallback((incoming: AppNotification, uid: string) => {
    if (incoming.user_id !== uid) return
    setNotifications(prev => prev.some(n => n.id === incoming.id) ? prev : [incoming, ...prev.slice(0, NOTIFICATION_PAGE_SIZE - 1)])
    if (incoming.is_read) return
    const messageId = incoming.metadata?.message_id
    presentNotification({
      id: typeof messageId === 'string' ? `chat:${messageId}` : incoming.id,
      title: incoming.title, message: incoming.message, kind: resolveChimeKey(incoming),
      category: incoming.type === 'broken_arrow' ? 'emergency' : incoming.type === 'chat' ? 'chat' : 'update',
      onOpen: () => {
        const url = resolveNotificationRoute(incoming)
        if (url) router.push(url)
        else document.getElementById('notification-bell')?.click()
      },
    })
  }, [router])

  const refreshUnreadTotal = useCallback(async (uid: string) => {
    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('is_read', false)
    if (!error && typeof count === 'number') setUnreadTotal(count)
  }, [supabase])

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
      void refreshUnreadTotal(uid)
    } catch (err) {
      console.warn('[useNotifications] load failed:', err)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [supabase, refreshUnreadTotal])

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
      if (event.data?.type !== 'TCNP_NOTIFICATION' || typeof event.data.notificationId !== 'string') return
      try {
        const { data, error } = await supabase.from('notifications').select('*').eq('id', event.data.notificationId).eq('user_id', userId).maybeSingle()
        if (live && !error && data) receiveNotification(data as unknown as AppNotification, userId)
      } catch { /* Realtime and the next inbox refresh can recover. */ }
    }
    navigator.serviceWorker?.addEventListener('message', onPush)
    const refresh = () => { if (!document.hidden) void loadNotifications(userId) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => {
      live = false
      navigator.serviceWorker?.removeEventListener('message', onPush)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [userId, supabase, receiveNotification, loadNotifications])

  const markAsRead = useCallback(async (id: string) => {
    try {
      const { error } = await (supabase.from('notifications') as any)
        .update({ is_read: true })
        .eq('id', id)
      if (error) throw error
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
      )
      if (userId) void refreshUnreadTotal(userId)
    } catch (err) {
      console.error('[useNotifications] markAsRead failed:', err)
      toast.error('Could not mark notification as read. Please retry.')
    }
  }, [supabase, userId, refreshUnreadTotal])

  const markAllAsRead = useCallback(async () => {
    if (!userId) return
    try {
      const { error } = await (supabase.from('notifications') as any)
        .update({ is_read: true })
        .eq('user_id', userId)
        .eq('is_read', false)
      if (error) throw error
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
