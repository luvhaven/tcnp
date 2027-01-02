"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNotifications, AppNotification, NotificationType, resolveNotificationRoute } from "@/hooks/useNotifications"
import { Button } from "@/components/ui/button"
import { syncAppBadge } from "@/lib/device-push"
import { createClient } from "@/lib/supabase/client"
import { motion, AnimatePresence } from "framer-motion"
import {
  Bell,
  BellOff,
  CheckCheck,
  Trash2,
  X,
  Info,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Radio,
  MessageCircle,
  Megaphone,
  CakeSlice,
  Clock3,
  ClipboardList,
  ChevronRight,
} from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { cn } from "@/lib/utils"
import { useRouter } from "next/navigation"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUndoableDismiss } from "@/hooks/useUndoableDismiss"
import { formatLagosTime } from "@/lib/lagos-date"
import { dayLabel, groupByDay } from "@/lib/notification-days"
import { canReadAuditLogs } from "@/components/layout/nav-config"
import { OPEN_NOTIFICATIONS_EVENT, UNREAD_NOTIFICATIONS_EVENT } from "@/lib/sign-out"

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_META: Record<
  NotificationType,
  { icon: React.ElementType; color: string; bg: string; border: string }
> = {
  info:              { icon: Info,          color: "text-info",        bg: "bg-info/10",        border: "border-l-info" },
  success:           { icon: CheckCircle2,  color: "text-success",     bg: "bg-success/10",     border: "border-l-success" },
  warning:           { icon: AlertTriangle, color: "text-warning",     bg: "bg-warning/10",     border: "border-l-warning" },
  error:             { icon: AlertOctagon,  color: "text-destructive", bg: "bg-destructive/10", border: "border-l-destructive" },
  broken_arrow:      { icon: AlertOctagon,  color: "text-destructive", bg: "bg-destructive/15", border: "border-l-destructive" },
  call_sign:         { icon: Radio,         color: "text-primary",     bg: "bg-primary/5",      border: "border-l-primary" },
  chat:              { icon: MessageCircle, color: "text-primary",     bg: "bg-primary/10",     border: "border-l-primary" },
  announcement:      { icon: Megaphone,     color: "text-info",        bg: "bg-info/10",        border: "border-l-info" },
  birthday_reminder: { icon: CakeSlice,     color: "text-primary",     bg: "bg-primary/5",      border: "border-l-primary" },
  alert:             { icon: AlertTriangle, color: "text-warning",     bg: "bg-warning/10",     border: "border-l-warning" },
  reminder:          { icon: Clock3,        color: "text-info",        bg: "bg-info/10",        border: "border-l-info" },
  assignment:        { icon: ClipboardList, color: "text-primary",     bg: "bg-primary/5",      border: "border-l-primary" },
}

function getTypeMeta(type: string) {
  return TYPE_META[type as NotificationType] ?? TYPE_META.info
}

// ─── Individual Notification Item ─────────────────────────────────────────────

function NotificationItem({
  notification,
  onMarkRead,
  onDelete,
  onNavigate,
}: {
  notification: AppNotification
  onMarkRead: (id: string) => void
  onDelete: (notification: AppNotification) => void
  onNavigate: (url: string | null | undefined) => void
}) {
  const meta = getTypeMeta(notification.type)
  const Icon = meta.icon
  const isBrokenArrow = notification.type === 'broken_arrow'
  const route = resolveNotificationRoute(notification)
  // An alert that leads nowhere opens here instead, or its text could never be read in full.
  const [expanded, setExpanded] = useState(false)

  // The clock time stays true however long the list is left open. How long ago
  // helps only today: under an older day's heading it said the same thing twice.
  const clock = formatLagosTime(notification.created_at)
  const when = !clock ? "just now"
    : dayLabel(notification.created_at) === "Today" ? `${clock} · ${formatDistanceToNow(new Date(notification.created_at), { addSuffix: true })}`
    : clock

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
      className={cn(
        "group relative flex gap-3 border-l-[3px] px-4 py-3 transition-colors",
        meta.border,
        // Only what is still unread is tinted, so the two can be told apart.
        !notification.is_read && meta.bg,
        isBrokenArrow && !notification.is_read && "animate-pulse-once"
      )}
    >
      {/* Type Icon */}
      <div className={cn("mt-0.5 flex-shrink-0", meta.color)}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </div>

      {/* Content */}
      <button
        type="button"
        // Clear of the buttons beside it: 44px each on a phone, 32px from sm up.
        className={cn(
          "min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring sm:pr-16",
          notification.is_read ? "pr-12" : "pr-24"
        )}
        aria-expanded={route ? undefined : expanded}
        onClick={() => {
          if (!notification.is_read) onMarkRead(notification.id)
          if (route) onNavigate(route)
          else setExpanded(open => !open)
        }}
      >
        <span className="flex items-start justify-between gap-2">
          <span className={cn("min-w-0 break-words text-sm leading-snug text-foreground", !notification.is_read && "font-semibold", isBrokenArrow && "uppercase tracking-wide")}>
            {!notification.is_read && <span className="sr-only">Unread: </span>}
            {notification.title}
          </span>
          {!notification.is_read && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="mt-1 h-2 w-2 flex-shrink-0 rounded-full bg-primary"
            />
          )}
        </span>
        <span className={cn("mt-0.5 text-xs text-muted-foreground", expanded ? "block whitespace-pre-line break-words" : "line-clamp-2")}>
          {notification.message}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">{when}</span>
      </button>

      {/* Actions.
          These used to be opacity-0 until group-hover, which meant that on any
          touch device — where no hover event ever fires — they were permanently
          invisible and dismissing a notification was impossible. Reveal-on-hover
          is now scoped to pointers that actually support hovering; touch gets
          them shown outright. focus-within keeps them reachable by keyboard. */}
      <div
        className="absolute right-2 top-2 flex items-center gap-1 transition-opacity
                   [@media(hover:hover)]:opacity-0
                   [@media(hover:hover)]:group-hover:opacity-100
                   [@media(hover:hover)]:group-focus-within:opacity-100"
      >
        {!notification.is_read && (
          <button
            type="button"
            title="Mark as read"
            aria-label="Mark notification as read"
            onClick={(e) => { e.stopPropagation(); onMarkRead(notification.id) }}
            className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-primary"
          >
            <CheckCheck className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          title="Dismiss"
          aria-label="Dismiss notification"
          onClick={(e) => { e.stopPropagation(); onDelete(notification) }}
          className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </motion.div>
  )
}

// ─── Filter Tab ──────────────────────────────────────────────────────────────

type FilterTab = "all" | "unread" | "broken_arrow"
const TAB_LABEL: Record<FilterTab, string> = { all: "All", unread: "Unread", broken_arrow: "Emergency" }
const inTab = (tab: FilterTab, n: AppNotification) =>
  tab === "unread" ? !n.is_read : tab === "broken_arrow" ? n.type === "broken_arrow" : true

/** What useNotifications keeps up to date. */
const NEWEST_HELD = 10
const ROWS_PER_LOAD = 20

/**
 * The rows of one tab, read when it is looked at.
 *
 * useNotifications holds only the newest 10, which is enough for "All" until
 * the officer asks for older ones. Filtering those 10 for the other two tabs
 * said "You're all caught up!" beside a badge of 34, and lost a Broken Arrow
 * under ten newer call signs.
 */
function useTabRows(tab: FilterTab, open: boolean, userId: string | null, newest: AppNotification[]) {
  const [limits, setLimits] = useState<Record<FilterTab, number>>({ all: 0, unread: ROWS_PER_LOAD, broken_arrow: ROWS_PER_LOAD })
  const [loaded, setLoaded] = useState<Partial<Record<FilterTab, { rows: AppNotification[]; limit: number }>>>({})
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle")
  const request = useRef(0)
  const limit = limits[tab]

  const load = useCallback(async () => {
    const mine = ++request.current
    if (!userId || limit === 0) { setStatus("idle"); return }
    setStatus("loading")
    let query = createClient().from("notifications").select("*").eq("user_id", userId)
    if (tab === "unread") query = query.eq("is_read", false)
    if (tab === "broken_arrow") query = query.eq("type", "broken_arrow")
    const { data, error } = await query.order("created_at", { ascending: false }).limit(limit)
      .then(answer => answer, (failure: unknown) => ({ data: null, error: failure }))
    // The officer has moved to another tab, or asked again, since.
    if (mine !== request.current) return
    if (error || !data) { setStatus("failed"); return }
    setLoaded(current => ({ ...current, [tab]: { rows: data as unknown as AppNotification[], limit } }))
    setStatus("idle")
  }, [tab, limit, userId])

  useEffect(() => { if (open) void Promise.resolve().then(load) }, [open, load])
  // A save can finish after the officer has moved to another tab. It must read
  // the tab they are on: reading the old one cancelled the read of the new one,
  // which then showed its loading rows for ever.
  const current = useRef(load)
  useEffect(() => { current.current = load }, [load])

  const held = loaded[tab]
  const rows = useMemo(() => {
    // The live rows win: they already know what was read or has just arrived.
    const byId = new Map([...(held?.rows ?? []), ...newest].map(n => [n.id, n] as const))
    return [...byId.values()].filter(n => inTab(tab, n)).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))
  }, [held, newest, tab])

  return {
    rows,
    status,
    reload: () => current.current(),
    /** The rows have not been read yet, so an empty tab means nothing. */
    unread: limit > 0 && !held,
    /** A full page came back, so there may be more. */
    hasOlder: held ? held.rows.length >= held.limit : tab === "all" && newest.length >= NEWEST_HELD,
    loadOlder: () => setLimits(current => ({ ...current, [tab]: (current[tab] || NEWEST_HELD) + ROWS_PER_LOAD })),
    /** Takes dismissed rows (or all of them) off every tab at once. */
    drop: (ids?: string[]) => setLoaded(current => Object.fromEntries(
      Object.entries(current).map(([key, value]) => [key, { ...value, rows: ids ? value.rows.filter(n => !ids.includes(n.id)) : [] }]))),
  }
}

// ─── Main NotificationCenter ─────────────────────────────────────────────────

/**
 * Dismissing everything cannot be undone, so it asks once, inside the panel.
 * Closing the panel unmounts this, which forgets an unanswered question.
 */
function DismissAll({ onDismissAll }: { onDismissAll: () => Promise<boolean> }) {
  const [confirming, setConfirming] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const dismiss = async () => {
    if (dismissing) return
    setDismissing(true)
    const done = await onDismissAll()
    setDismissing(false)
    if (done) setConfirming(false)
  }
  return (
    <div className="border-t bg-card/80 px-4 py-2">
      {confirming ? (
        <div role="group" aria-label="Dismiss all notifications" className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Dismiss all your notifications, older ones too? This can&apos;t be undone.
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-9 text-xs" disabled={dismissing} onClick={() => setConfirming(false)}>
              Keep
            </Button>
            <Button variant="destructive" size="sm" className="h-9 text-xs" disabled={dismissing} onClick={() => { void dismiss() }}>
              {dismissing ? 'Dismissing…' : 'Yes, dismiss all'}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          className="h-9 w-full gap-1.5 text-xs text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Dismiss all
        </Button>
      )}
    </div>
  )
}

export default function NotificationCenter() {
  const router = useRouter()
  // The activity log is leadership-only; offering it to everyone sent most
  // officers to a "no permission" screen.
  const { data: currentUser } = useCurrentUser()
  const showActivityLog = canReadAuditLogs(currentUser?.role, currentUser?.has_admin_access)
  const { notifications: newest, unreadCount: storedUnread, loading, error, reload, userId, markAsRead, markAllAsRead, deleteNotifications, dismissAll } = useNotifications()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<FilterTab>("all")
  const list = useTabRows(filter, open, userId, newest)
  // One that could not be deleted comes back when the tab is read again, which
  // a closed inbox does the next time it opens.
  const removeRows = async (ids: string[]) => {
    await deleteNotifications(ids)
    list.drop(ids)
    if (open) void list.reload()
  }
  const { hidden, undoCount, dismiss, undo } = useUndoableDismiss<AppNotification>(removeRows, open)
  const notifications = useMemo(() => newest.filter(n => !hidden.some(h => h.id === n.id)), [newest, hidden])
  // A dismissed alert stops counting at once, though it is deleted a little later.
  const unreadCount = Math.max(0, storedUnread - hidden.filter(h => !(newest.find(n => n.id === h.id) ?? h).is_read).length)
  const panelRef = useRef<HTMLDivElement>(null)
  // Keep the app-icon badge equal to the true unread total, like a messaging app.
  // Written again on coming back: while TCNP was in the background the push
  // worker counted on the same number, and it may have counted one twice. A
  // desktop window behind another one is never hidden, hence focus as well.
  useEffect(() => {
    if (loading) return
    const sync = () => { if (!document.hidden) void syncAppBadge(unreadCount) }
    void syncAppBadge(unreadCount)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => { document.removeEventListener('visibilitychange', sync); window.removeEventListener('focus', sync) }
  }, [unreadCount, loading])
  // On phone screens that hide the header, the bell lives in the "More" menu:
  // it shows this count and opens this same inbox.
  useEffect(() => {
    ;(window as Window & { __tcnpUnreadNotifications?: number }).__tcnpUnreadNotifications = unreadCount
    window.dispatchEvent(new Event(UNREAD_NOTIFICATIONS_EVENT))
  }, [unreadCount])
  useEffect(() => {
    // Wait a moment so the press that asked for it is not read as an outside press.
    const openInbox = () => { window.setTimeout(() => setOpen(true), 80) }
    window.addEventListener(OPEN_NOTIFICATIONS_EVENT, openInbox)
    return () => window.removeEventListener(OPEN_NOTIFICATIONS_EVENT, openInbox)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); document.getElementById('notification-bell')?.focus() }
    }
    // Closing on an outside press is done here, on the document. A full-screen
    // backdrop cannot do it: the header has a backdrop filter, which confines
    // any fixed-position child to the header's own 64px box, so presses on the
    // page below never reached it.
    const onPress = (event: PointerEvent) => {
      if (panelRef.current && event.target instanceof Node && !panelRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
    }
  }, [open])

  const filtered = list.rows.filter(n => !hidden.some(h => h.id === n.id))
  const days = groupByDay(filtered)
  // Afterwards the tab is read again: a change that failed leaves the row as it was.
  const markRead = async (id: string) => { await markAsRead(id); await list.reload() }
  const markAllRead = async () => { await markAllAsRead(list.rows); await list.reload() }
  const dismissEvery = async () => {
    const done = await dismissAll()
    if (done) { undo(); list.drop(); await list.reload() }
    return done
  }

  // One swing when something new arrives. Swinging for as long as anything was
  // unread meant it never stopped, for anyone.
  const [swings, setSwings] = useState(0)
  const countBefore = useRef<number | null>(null)
  useEffect(() => {
    if (loading) return
    // The stored count: an alert brought back by Undo is not a new one.
    if (countBefore.current !== null && storedUnread > countBefore.current) setSwings(n => n + 1)
    countBefore.current = storedUnread
  }, [storedUnread, loading])

  const emergencyCount = notifications.filter((n) => n.type === "broken_arrow" && !n.is_read).length

  const handleNavigate = (url: string | null | undefined) => {
    setOpen(false)
    if (url) router.push(url)
  }

  return (
    <div className="relative" ref={panelRef}>
      {/* ─── Bell Button ─── */}
      <Button
        id="notification-bell"
        variant="ghost"
        size="icon"
        onClick={() => setOpen((o) => !o)}
        className="relative"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        aria-controls={open ? 'notification-panel' : undefined}
      >
        <motion.div
          key={swings}
          animate={swings > 0 ? { rotate: [0, -15, 15, -10, 10, 0] } : {}}
          transition={{ duration: 0.5 }}
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
        </motion.div>

        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              key="badge"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              className={cn(
                "notification-badge badge-pop",
                // Only an unread emergency keeps moving.
                emergencyCount > 0 && "motion-safe:!animate-pulse"
              )}
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </Button>

      {/* ─── Notification Panel ─── */}
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="panel"
              id="notification-panel"
              role="region"
              aria-label="Notification inbox"
              initial={{ opacity: 0, y: -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              className={cn(
                // Mobile: fixed so it never overflows. Fixed to the header, whose
                // backdrop filter confines it, and which is taller by the notch
                // in the installed app; without that the panel covered the bell.
                "notification-panel fixed right-2 top-[calc(var(--safe-top)+4.25rem)] z-50",
                // sm+: back to absolute anchored to the bell button
                "sm:absolute sm:right-0 sm:top-[calc(100%+8px)]",
                // Responsive width: fills the screen on mobile, capped at 380px on desktop
                "w-[calc(100vw-1rem)] max-w-[23.75rem] sm:w-[min(23.75rem,calc(100vw-2rem))] overflow-hidden",
                "rounded-xl border bg-popover shadow-2xl shadow-black/15 ring-1 ring-border/50",
                // dvh, not vh: iOS Safari's 100vh includes the area behind its toolbar.
                // Also clear the bottom nav and the home-indicator inset.
                "flex flex-col max-h-[calc(100dvh_-_5rem_-_var(--safe-top)_-_var(--bottom-nav-h,0px)_-_var(--safe-bottom))] sm:max-h-[520px]",
                // The offline strip pushes the header down, and this panel with it.
                "max-sm:[.offline-strip~*_&]:max-h-[calc(100dvh_-_11.25rem_-_var(--bottom-nav-h,0px)_-_var(--safe-bottom))]"
              )}
            >
              {/* Header */}
              <div className="flex items-center justify-between large-text:flex-wrap large-text:gap-y-1 border-b bg-card/80 px-4 py-3 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">
                      {unreadCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 large-text:ml-auto">
                  {unreadCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => { void markAllRead() }}
                      className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-primary"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      Mark all read
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setOpen(false)}
                    aria-label="Close notifications"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {/* Filter Tabs */}
              <div className="flex border-b bg-muted/30 px-2 pt-1">
                {(["all", "unread", "broken_arrow"] as FilterTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    aria-pressed={filter === tab}
                    className={cn(
                      "relative min-h-11 px-3 py-2 text-xs font-medium transition-colors sm:min-h-0",
                      filter === tab
                        ? "text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {TAB_LABEL[tab]}
                    {filter === tab && (
                      <motion.div
                        layoutId="tab-indicator"
                        className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-primary"
                      />
                    )}
                    {tab === "unread" && unreadCount > 0 && (
                      <span className="ml-1 rounded-full bg-primary/20 px-1.5 py-0.5 text-xs font-semibold text-primary">
                        {unreadCount}
                      </span>
                    )}
                    {tab === "broken_arrow" && emergencyCount > 0 && (
                      <span className="ml-1 rounded-full bg-destructive/15 px-1.5 py-0.5 text-xs font-semibold text-destructive">
                        {emergencyCount}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Notification List */}
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {loading || (filtered.length === 0 && list.unread && list.status !== "failed") ? (
                  <div className="space-y-0.5 p-2" role="status">
                    <span className="sr-only">Loading</span>
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="flex gap-3 rounded-lg p-3">
                        <div className="h-4 w-4 rounded-full skeleton flex-shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3.5 w-3/4 rounded skeleton" />
                          <div className="h-3 w-full rounded skeleton" />
                          <div className="h-2.5 w-1/3 rounded skeleton" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : filtered.length === 0 && (list.status === "failed" || (error && filter === "all")) ? (
                  <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
                    <p className="text-sm text-muted-foreground">Notifications couldn&apos;t load just now.</p>
                    <button type="button" onClick={() => { void reload(); void list.reload() }} className="min-h-11 rounded-md border px-4 text-xs font-medium hover:bg-muted sm:min-h-8">
                      Retry
                    </button>
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                    <div className="rounded-full bg-muted p-4">
                      <BellOff className="h-6 w-6 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">
                        {filter === "unread" ? "You're all caught up!" : filter === "broken_arrow" ? "No emergency alerts" : "No notifications"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {filter === "unread"
                          ? "No unread notifications."
                          : filter === "broken_arrow"
                            ? "Broken Arrow alerts sent to you appear here."
                            : "New notifications will appear here."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <AnimatePresence mode="popLayout">
                    <div>
                      {days.map(({ day, rows }) => (
                        <section key={day} aria-label={day}>
                          <h4 className="sticky top-0 z-10 border-b border-border/50 bg-popover px-4 py-1.5 text-xs font-semibold text-muted-foreground">{day}</h4>
                          {/* No divide colour: it also painted over the type colour on each row's left edge. */}
                          <div className="divide-y">
                            {rows.map((n) => (
                              <NotificationItem
                                key={n.id}
                                notification={n}
                                onMarkRead={(id) => { void markRead(id) }}
                                onDelete={dismiss}
                                onNavigate={handleNavigate}
                              />
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                  </AnimatePresence>
                )}
                {!loading && filtered.length > 0 && (list.hasOlder || list.status === "failed") && (
                  <div className="border-t p-2">
                    {list.status === "failed" && (
                      <p role="alert" className="px-2 pb-1 text-center text-xs text-muted-foreground">Older notifications could not be loaded.</p>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-xs"
                      pending={list.status === "loading"}
                      onClick={() => { if (list.status === "failed") void list.reload(); else list.loadOlder() }}
                    >
                      {list.status === "failed" ? "Try again" : "Load older"}
                    </Button>
                  </div>
                )}
              </div>

              {/* Undo. The region is always here, so a screen reader hears it fill. */}
              <div role="status">
                {undoCount > 0 && (
                  <div className="flex items-center justify-between gap-2 border-t bg-muted/50 py-1 pl-4 pr-2">
                    <p className="text-sm">{undoCount === 1 ? "Notification dismissed" : `${undoCount} notifications dismissed`}</p>
                    <Button variant="ghost" size="sm" className="h-11 px-4 font-semibold text-primary sm:h-9" onClick={undo}>
                      Undo
                    </Button>
                  </div>
                )}
              </div>

              {/* Dismiss all */}
              {!loading && notifications.length > 0 && <DismissAll onDismissAll={dismissEvery} />}

              {/* Footer */}
              {notifications.length > 0 && showActivityLog && (
                <div className="border-t bg-card/80 px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => { setOpen(false); router.push('/audit-logs') }}
                    className="flex min-h-11 w-full items-center justify-between text-sm text-muted-foreground transition-colors hover:text-primary sm:min-h-0 sm:text-xs"
                  >
                    <span>View full activity log</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}
