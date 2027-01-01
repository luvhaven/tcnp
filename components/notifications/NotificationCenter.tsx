"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"
import { useNotifications, AppNotification, NotificationType, resolveNotificationRoute } from "@/hooks/useNotifications"
import { Button } from "@/components/ui/button"
import { EmptyRoad } from "@/components/route/EmptyRoad"
import { CallSignGlyph } from "@/components/route/CallSignGlyph"
import { syncAppBadge } from "@/lib/device-push"
import { createClient } from "@/lib/supabase/client"
import { motion, AnimatePresence } from "framer-motion"
import {
  Bell,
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

/** Broken Arrow has one mark everywhere: the snapped line. */
const BrokenArrowMark = () => <CallSignGlyph sign="broken_arrow" width={28} />

/** The icon says what kind it is. Red is for Broken Arrow alone, amber for what is late or needs care. */
const TYPE_META: Record<NotificationType, { icon: React.ElementType; color: string }> = {
  info:              { icon: Info,          color: "text-muted-foreground" },
  success:           { icon: CheckCircle2,  color: "text-success-text" },
  warning:           { icon: AlertTriangle, color: "text-warning-text" },
  error:             { icon: AlertOctagon,  color: "text-warning-text" },
  broken_arrow:      { icon: BrokenArrowMark, color: "text-destructive-text" },
  call_sign:         { icon: Radio,         color: "text-muted-foreground" },
  chat:              { icon: MessageCircle, color: "text-muted-foreground" },
  announcement:      { icon: Megaphone,     color: "text-muted-foreground" },
  birthday_reminder: { icon: CakeSlice,     color: "text-muted-foreground" },
  alert:             { icon: AlertTriangle, color: "text-warning-text" },
  reminder:          { icon: Clock3,        color: "text-muted-foreground" },
  assignment:        { icon: ClipboardList, color: "text-muted-foreground" },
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
    : dayLabel(notification.created_at) === "Today" ? `${clock}, ${formatDistanceToNow(new Date(notification.created_at), { addSuffix: true })}`
    : clock

  return (
    <motion.div
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, x: 40 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      className={cn(
        "group relative flex gap-3 px-4 py-3",
        // What is still unread is tinted, so the two can be told apart.
        !notification.is_read && (isBrokenArrow ? "bg-destructive-wash" : "bg-muted/60")
      )}
    >
      {/* Type Icon */}
      <div className={cn("flex h-5 w-7 flex-shrink-0 items-center justify-center", meta.color)}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>

      {/* Content */}
      <button
        type="button"
        // Clear of the buttons beside it: 44px each, 32px with a mouse.
        className={cn(
          "min-w-0 flex-1 cursor-pointer rounded-sm text-left [@media(hover:hover)_and_(min-width:640px)]:pr-16",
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
          <span className={cn("min-w-0 break-words text-body text-foreground", !notification.is_read && "font-bold")}>
            {!notification.is_read && <span className="sr-only">Unread: </span>}
            {notification.title}
          </span>
          {!notification.is_read && (
            <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-marker" />
          )}
        </span>
        <span className={cn("mt-0.5 text-caption text-muted-foreground", expanded ? "block whitespace-pre-line break-words" : "line-clamp-2")}>
          {notification.message}
        </span>
        <span className="mt-1 block text-caption text-muted-foreground">{when}</span>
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
            className="grid h-11 w-11 [@media(hover:hover)_and_(min-width:640px)]:h-8 [@media(hover:hover)_and_(min-width:640px)]:w-8 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground"
          >
            <CheckCheck className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          title="Dismiss"
          aria-label="Dismiss notification"
          onClick={(e) => { e.stopPropagation(); onDelete(notification) }}
          className="grid h-11 w-11 [@media(hover:hover)_and_(min-width:640px)]:h-8 [@media(hover:hover)_and_(min-width:640px)]:w-8 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-destructive-text"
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
    <div className="border-t px-4 py-1.5">
      {confirming ? (
        <div role="group" aria-label="Dismiss all notifications" className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-muted-foreground">
            Dismiss all your notifications, older ones too? This can&apos;t be undone.
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-11 text-caption sm:h-9" disabled={dismissing} onClick={() => setConfirming(false)}>
              Keep
            </Button>
            <Button variant="destructive" size="sm" className="h-11 text-caption sm:h-9" disabled={dismissing} onClick={() => { void dismiss() }}>
              {dismissing ? 'Dismissing…' : 'Yes, dismiss all'}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          className="h-11 w-full gap-1.5 text-caption"
        >
          <Trash2 aria-hidden="true" />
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
  const bellRef = useRef<HTMLDivElement>(null)
  // Under the bell where there is one, and else at the top of the screen. The
  // hood can be pushed down by the offline strip, so it is measured.
  const [top, setTop] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const bell = bellRef.current?.getBoundingClientRect()
      setTop(bell && bell.height > 0 ? Math.max(0, Math.round(bell.bottom)) + 8 : null)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])
  // Keep the app-icon badge equal to the true unread total, like a messaging app.
  useEffect(() => { if (!loading) void syncAppBadge(unreadCount) }, [unreadCount, loading])
  // On phone screens without a title strip, the bell is in the "More" menu: it
  // shows this count and opens this same inbox.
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
    // Closing on an outside press is done here, on the document, without a
    // backdrop over the page. The bell closes it by itself.
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target) && !bellRef.current?.contains(event.target)) setOpen(false)
    }
    // The panel is not beside the bell in the page, so the keyboard is taken to it.
    panelRef.current?.focus({ preventScroll: true })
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
  const markAllRead = async () => { await markAllAsRead(); await list.reload() }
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
    <>
      <div ref={bellRef} className="relative shrink-0">
        <button
          id="notification-bell"
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="relative grid h-11 w-11 place-items-center rounded-md text-foreground hover:bg-muted active:bg-muted"
          aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
          aria-expanded={open}
          aria-controls={open ? 'notification-panel' : undefined}
        >
          <motion.span
            key={swings}
            animate={swings > 0 ? { rotate: [0, -15, 15, -10, 10, 0] } : {}}
            transition={{ duration: 0.5 }}
          >
            <Bell className="h-6 w-6" aria-hidden="true" />
          </motion.span>
          {unreadCount > 0 && (
            <span className="absolute right-0.5 top-[3px] h-5 min-w-5 whitespace-nowrap rounded-full bg-primary px-[5px] text-center text-caption font-extrabold leading-5 text-primary-foreground shadow-[0_0_0_2px_hsl(var(--sf))]">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </div>

      {/* In a portal: it keeps the page's theme, and the hood's edges cannot clip it. */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              key="panel"
              ref={panelRef}
              id="notification-panel"
              role="region"
              aria-label="Notification inbox"
              tabIndex={-1}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              style={{ '--panel-top': top === null ? 'calc(var(--safe-top) + 8px)' : `${top}px` } as CSSProperties}
              className={cn(
                "notification-panel fixed right-2 top-[var(--panel-top)] z-50 nav:right-6",
                "w-[calc(100vw-1rem)] max-w-[400px] overflow-hidden outline-none",
                "rounded-lg bg-popover text-popover-foreground shadow-elevation-xl",
                // dvh, not vh: iOS Safari's 100vh includes the area behind its toolbar.
                // Also clear the bottom nav and the home-indicator inset.
                "flex flex-col max-h-[calc(100dvh_-_var(--panel-top)_-_var(--bottom-nav-h,0px)_-_var(--safe-bottom)_-_8px)] sm:max-h-[min(560px,calc(100dvh_-_var(--panel-top)_-_8px))]"
              )}
            >
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 pl-4 pr-1.5 pt-1.5">
                <h2 className="text-title-sm">Notifications</h2>
                <div className="ml-auto flex items-center">
                  {unreadCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => { void markAllRead() }}
                      className="h-11 gap-1.5 px-2.5 text-caption"
                    >
                      <CheckCheck aria-hidden="true" />
                      Mark all read
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11"
                    onClick={() => { setOpen(false); document.getElementById('notification-bell')?.focus() }}
                    aria-label="Close notifications"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {/* Filter Tabs */}
              <div className="relative flex gap-x-7 border-b px-4">
                {(["all", "unread", "broken_arrow"] as FilterTab[]).map((tab) => {
                  const count = tab === "unread" ? unreadCount : tab === "broken_arrow" ? emergencyCount : 0
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      aria-pressed={filter === tab}
                      className={cn(
                        // The space between the words belongs to them: "All" alone is 19px wide.
                        "relative min-h-11 whitespace-nowrap text-caption font-semibold before:absolute before:inset-y-0 before:inset-x-[-14px] focus-visible:outline-offset-[-3px]",
                        filter === tab
                          ? "font-extrabold text-foreground after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:bg-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {TAB_LABEL[tab]}
                      {count > 0 && <span className="ml-1 tabular-nums text-muted-foreground">{count}</span>}
                    </button>
                  )
                })}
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
                    <EmptyRoad state="failed" />
                    <p className="text-body text-muted-foreground">Notifications couldn&apos;t load. Check your connection.</p>
                    <button type="button" onClick={() => { void reload(); void list.reload() }} className="min-h-11 rounded-md px-4 text-row shadow-[inset_0_0_0_1.5px_hsl(var(--input))] hover:bg-muted">
                      Retry
                    </button>
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="px-6 py-10 text-center">
                    <EmptyRoad className="mx-auto" />
                    <div className="mt-4">
                      <p className="text-row">
                        {filter === "unread" ? "You're all caught up!" : filter === "broken_arrow" ? "No emergency alerts" : "No notifications"}
                      </p>
                      <p className="mt-0.5 text-caption text-muted-foreground">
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
                          <h4 className="sticky top-0 z-10 border-b bg-popover px-4 py-1.5 text-caption font-bold text-muted-foreground">{day}</h4>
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
                      <p role="alert" className="px-2 pb-1 text-center text-caption text-muted-foreground">Older notifications could not be loaded.</p>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-caption"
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
                  <div className="flex items-center justify-between gap-2 border-t bg-muted py-1 pl-4 pr-2">
                    <p className="text-body">{undoCount === 1 ? "Notification dismissed" : `${undoCount} notifications dismissed`}</p>
                    <Button variant="ghost" size="sm" className="h-11 px-4 font-bold sm:h-9" onClick={undo}>
                      Undo
                    </Button>
                  </div>
                )}
              </div>

              {/* Dismiss all */}
              {!loading && notifications.length > 0 && <DismissAll onDismissAll={dismissEvery} />}

              {/* Footer */}
              {notifications.length > 0 && showActivityLog && (
                <div className="border-t px-4">
                  <button
                    type="button"
                    onClick={() => { setOpen(false); router.push('/audit-logs') }}
                    className="flex min-h-11 w-full items-center justify-between text-row"
                  >
                    <span>View full activity log</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
