"use client"

import { useEffect, useRef, useState } from "react"
import { useNotifications, AppNotification, NotificationType, resolveNotificationRoute } from "@/hooks/useNotifications"
import { Button } from "@/components/ui/button"
import { syncAppBadge } from "@/lib/device-push"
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
import { canReadAuditLogs } from "@/components/layout/nav-config"
import { OPEN_NOTIFICATIONS_EVENT, UNREAD_NOTIFICATIONS_EVENT } from "@/lib/sign-out"

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_META: Record<
  NotificationType,
  { icon: React.ElementType; color: string; bg: string; border: string; label: string }
> = {
  info:         { icon: Info,          color: "text-blue-500",  bg: "bg-blue-50 dark:bg-blue-950/40",  border: "border-l-blue-500",  label: "Info"        },
  success:      { icon: CheckCircle2,  color: "text-green-500", bg: "bg-green-50 dark:bg-green-950/40",border: "border-l-green-500", label: "Success"     },
  warning:      { icon: AlertTriangle, color: "text-amber-500", bg: "bg-amber-50 dark:bg-amber-950/40",border: "border-l-amber-500", label: "Warning"     },
  error:        { icon: AlertOctagon,  color: "text-red-500",   bg: "bg-red-50 dark:bg-red-950/40",    border: "border-l-red-500",   label: "Error"       },
  broken_arrow: { icon: AlertOctagon,  color: "text-red-600",   bg: "bg-red-100 dark:bg-red-950/60",   border: "border-l-red-600",   label: "BROKEN ARROW"},
  call_sign:    { icon: Radio,         color: "text-primary",   bg: "bg-primary/5",                    border: "border-l-primary",   label: "Call-Sign"   },
  chat:         { icon: MessageCircle, color: "text-primary", bg: "bg-primary/10", border: "border-l-primary", label: "Chat" },
  announcement: { icon: Megaphone, color: "text-sky-700 dark:text-sky-300", bg: "bg-sky-50 dark:bg-sky-950/40", border: "border-l-sky-600", label: "Announcement" },
  birthday_reminder: { icon: CakeSlice,color: "text-pink-500",  bg: "bg-pink-50 dark:bg-pink-950/40", border: "border-l-pink-500",  label: "Birthday"    },
  alert:        { icon: AlertTriangle, color: "text-amber-500", bg: "bg-amber-50 dark:bg-amber-950/40",border: "border-l-amber-500", label: "Alert"       },
  reminder:     { icon: Clock3,        color: "text-sky-500",   bg: "bg-sky-50 dark:bg-sky-950/40",  border: "border-l-sky-500",   label: "Reminder"    },
  assignment:   { icon: ClipboardList, color: "text-primary",   bg: "bg-primary/5",                    border: "border-l-primary",   label: "Assignment"  },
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
  onDelete: (id: string) => void
  onNavigate: (url: string | null | undefined) => void
}) {
  const meta = getTypeMeta(notification.type)
  const Icon = meta.icon
  const isBrokenArrow = notification.type === 'broken_arrow'

  const timeAgo = notification.created_at && !isNaN(new Date(notification.created_at).getTime())
    ? formatDistanceToNow(new Date(notification.created_at), { addSuffix: true })
    : "just now"

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
      className={cn(
        "group relative flex gap-3 border-l-[3px] px-4 py-3 transition-colors",
        meta.bg,
        meta.border,
        !notification.is_read && "font-medium",
        isBrokenArrow && "animate-pulse-once"
      )}
    >
      {/* Type Icon */}
      <div className={cn("mt-0.5 flex-shrink-0", meta.color)}>
        <Icon className={cn("h-4 w-4", isBrokenArrow && "animate-ping-slow")} />
      </div>

      {/* Content */}
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer rounded-md pr-16 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => {
          if (!notification.is_read) onMarkRead(notification.id)
          onNavigate(resolveNotificationRoute(notification))
        }}
      >
        <span className="flex items-start justify-between gap-2">
          <span className={cn("text-sm leading-snug", meta.color, isBrokenArrow && "font-bold uppercase tracking-wide")}>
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
        <span className="mt-0.5 block text-xs text-muted-foreground line-clamp-2">
          {notification.message}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground/70">{timeAgo}</span>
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
          onClick={(e) => { e.stopPropagation(); onDelete(notification.id) }}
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
  const { notifications, unreadCount, loading, error, reload, markAsRead, markAllAsRead, deleteNotification, dismissAll } = useNotifications()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<FilterTab>("all")
  const panelRef = useRef<HTMLDivElement>(null)
  // Keep the app-icon badge equal to the true unread total, like a messaging app.
  useEffect(() => { if (!loading) void syncAppBadge(unreadCount) }, [unreadCount, loading])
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

  const filtered = notifications.filter((n) => {
    if (filter === "unread") return !n.is_read
    if (filter === "broken_arrow") return n.type === "broken_arrow"
    return true
  })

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
          animate={unreadCount > 0 ? { rotate: [0, -15, 15, -10, 10, 0] } : {}}
          transition={{ duration: 0.5, repeat: Infinity, repeatDelay: 4 }}
        >
          <Bell className="h-5 w-5" />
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
                emergencyCount > 0 && "bg-red-600 animate-pulse"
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
                // Mobile: fixed to viewport so it never overflows
                "notification-panel fixed right-2 top-[68px] z-50",
                // sm+: back to absolute anchored to the bell button
                "sm:absolute sm:right-0 sm:top-[calc(100%+8px)]",
                // Responsive width: fills the screen on mobile, capped at 380px on desktop
                "w-[calc(100vw-1rem)] max-w-[380px] sm:w-[380px] overflow-hidden",
                "rounded-xl border bg-popover shadow-2xl shadow-black/15 ring-1 ring-border/50",
                // dvh, not vh: iOS Safari's 100vh includes the area behind its toolbar.
                // Also clear the bottom nav and the home-indicator inset.
                "flex flex-col max-h-[calc(100dvh_-_80px_-_var(--bottom-nav-h,0px)_-_var(--safe-bottom))] sm:max-h-[520px]"
              )}
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b bg-card/80 px-4 py-3 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">
                      {unreadCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {unreadCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={markAllAsRead}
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
                      "relative px-3 py-2 text-xs font-medium capitalize transition-colors",
                      filter === tab
                        ? "text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {tab === "broken_arrow" ? "🚨 Emergency" : tab.charAt(0).toUpperCase() + tab.slice(1)}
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
                      <span className="ml-1 rounded-full bg-red-500/20 px-1.5 py-0.5 text-xs font-semibold text-red-500">
                        {emergencyCount}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Notification List */}
              <div className="flex-1 overflow-y-auto overscroll-contain">
                {loading ? (
                  <div className="space-y-0.5 p-2">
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
                ) : error && notifications.length === 0 ? (
                  <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
                    <p className="text-sm text-muted-foreground">Notifications couldn&apos;t load. Check your connection.</p>
                    <button type="button" onClick={() => { void reload() }} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted">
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
                        {filter === "unread" ? "You're all caught up!" : "No notifications"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground/70">
                        {filter === "unread"
                          ? "No unread notifications."
                          : "New notifications will appear here."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <AnimatePresence mode="popLayout">
                    <div className="divide-y divide-border/50">
                      {filtered.map((n) => (
                        <NotificationItem
                          key={n.id}
                          notification={n}
                          onMarkRead={markAsRead}
                          onDelete={deleteNotification}
                          onNavigate={handleNavigate}
                        />
                      ))}
                    </div>
                  </AnimatePresence>
                )}
              </div>

              {/* Dismiss all */}
              {!loading && notifications.length > 0 && <DismissAll onDismissAll={dismissAll} />}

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
