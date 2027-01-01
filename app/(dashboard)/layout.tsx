'use client'

import { useState, useRef, Suspense, useEffect } from "react"
import { usePathname } from "next/navigation"
import dynamic from "next/dynamic"
import { AnimatePresence, motion, MotionConfig } from "framer-motion"
import { X } from "lucide-react"
import { useIsIOS, useIsClient } from "@/hooks/useIsClient"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { Button } from "@/components/ui/button"
import { PresenceHeartbeat } from "@/components/utils/PresenceHeartbeat"
import { SentryUserContext } from "@/components/monitoring/SentryUserContext"
import { BrokenArrowAlert } from "@/components/operations/BrokenArrowAlert"
import { useLocationSharing } from "@/hooks/useLocationSharing"
import { LocationSharingSync } from '@/components/tracking/LocationSharingSync'
import { LocationResumePrompt } from '@/components/tracking/LocationResumePrompt'
import { NativeLocationTracker } from '@/components/tracking/NativeLocationTracker'
import { isDesktopShell, isNativeShell } from '@/lib/native-shell'
import { DevicePushBridge } from '@/components/notifications/DevicePushBridge'
import { PlatformStateBanner } from '@/components/platform/PlatformStateBanner'

import { useChatNotifications } from "@/hooks/useChatNotifications"
import { useDashboardDeletions } from "@/hooks/useDashboardDeletions"

// Core layout components - loaded normally but wrapped in error boundaries
import { Header } from "@/components/layout/header"
import { BottomNav } from '@/components/layout/BottomNav'
import { FloatingStack } from '@/components/layout/FloatingStack'

// Dynamically import ALL potentially problematic components with SSR disabled
const Sidebar = dynamic(
  () => import("@/components/layout/sidebar").then((m) => m.Sidebar),
  { ssr: false, loading: () => <div className="h-full w-[min(15.5rem,30vw)] bg-background animate-pulse" /> }
)

const LocationTracker = dynamic(
  () => import("@/components/tracking/LocationTracker").then((m) => m.LocationTracker),
  { ssr: false }
)

const NotificationReminder = dynamic(
  () => import("@/components/notifications/NotificationPermissionBanner"),
  { ssr: false }
)
/** An optional notice: if it crashes it goes, without a "Something went wrong" card. */
const NotificationPermissionBanner = () => (
  <ErrorBoundary name="NotificationPermissionBanner" fallback={null}><NotificationReminder /></ErrorBoundary>
)

const NativeAlertsNotice = dynamic(
  () => import("@/components/notifications/NativeAlertsNotice").then((m) => m.NativeAlertsNotice),
  { ssr: false }
)

const MissionNotificationHandler = dynamic(
  () => import("@/components/missions/MissionNotificationHandler"),
  { ssr: false }
)

const DevLoggerInit = dynamic(
  () => import("@/components/utils/DevLoggerInit").then((m) => m.DevLoggerInit),
  { ssr: false }
)

const OnlineStatusBanner = dynamic(
  () => import("@/components/ui/online-status-banner").then((m) => m.OnlineStatusBanner),
  { ssr: false }
)

const SyncStatusBadge = dynamic(
  () => import("@/components/ui/sync-status-badge").then((m) => m.SyncStatusBadge),
  { ssr: false }
)

const PWAInstallPrompt = dynamic(
  () => import("@/components/pwa/PWAInstallPrompt").then((m) => m.PWAInstallPrompt),
  { ssr: false }
)

const PasswordEnforcer = dynamic(
  () => import("@/components/security/PasswordEnforcer").then((m) => m.PasswordEnforcer),
  { ssr: false }
)

const ProfileCompletionEnforcer = dynamic(
  () => import("@/components/security/ProfileCompletionEnforcer").then((m) => m.ProfileCompletionEnforcer),
  { ssr: false }
)

/** Shown in place of the header if it crashes: the page below keeps working. */
const headerFallback = (
  <div role="alert" className="app-header flex h-16 shrink-0 items-center justify-between gap-3 border-b bg-background px-4">
    <p className="text-sm">The top bar stopped working.</p>
    <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>Reload</Button>
  </div>
)

/**
 * The frame around every signed-in page: header, menu, tab bar, notices.
 *
 * Everything that is not the page itself has its own ErrorBoundary. Helpers
 * pass `fallback={null}` so that a crash in one leaves the officer's page alone;
 * only the page content shows the full "Something went wrong" card.
 */
export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  // Screens where every row of a phone counts (a conversation, a map) take
  // the whole screen above the tab bar: no date-and-profile header, no page
  // padding. The bell and profile menu stay one tap away on every other
  // screen and under "More". See [data-immersive] in globals.css.
  const pathname = usePathname() ?? ""
  const immersive = /^\/(chat|tracking\/live)(\/|$)/.test(pathname)
  // Every other page keeps the header (date, role, bell, profile) and its own
  // title. Hiding them everywhere was tried and reversed: the header is how
  // officers orient themselves. The [data-headerless] and [data-tab-page]
  // styles in globals.css remain for any page that later opts in.
  const headerless = false
  const tabPage = false
  const drawerRef = useRef<HTMLDivElement>(null)
  const drawerTriggerRef = useRef<HTMLElement | null>(null)
  const isClient = useIsClient()
  const { enabled: locationSharingEnabled } = useLocationSharing()
  const isIOS = useIsIOS()
  const [canMountExtras, setCanMountExtras] = useState(false)
  const [canMountTracker, setCanMountTracker] = useState(false)
  // Inside the native TCNP app (mobile/): the app does location and its own
  // install, so the browser-only tracker and prompts stay out of the way.
  const nativeShell = isClient && isNativeShell()
  // Inside either installed program (phone app or desktop program) there is
  // nothing to install and no browser push to switch on.
  const insideApp = nativeShell || (isClient && isDesktopShell())
  // Known from the first render on a device that has been used before, and
  // filled in whenever the answer arrives on one that has not.
  const currentUserId = useCurrentUser().data?.id ?? null

  // Mount global chat notification listener
  useChatNotifications(currentUserId)
  useDashboardDeletions(currentUserId)

  // The drawer covers the whole viewport but was pointer-only: no Escape, and
  // Tab walked straight out of it into the page underneath. Close on Escape,
  // keep Tab inside while it's open, and hand focus back to the hamburger.
  useEffect(() => {
    if (!mobileSidebarOpen) return

    drawerTriggerRef.current = document.activeElement as HTMLElement | null
    // Hides the floating notices behind the menu (globals.css).
    document.documentElement.setAttribute("data-menu-open", "")

    const focusable = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((el) => el.offsetParent !== null)

    focusable()[0]?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog opened from the menu, or a list inside it, answers first.
      if (event.defaultPrevented || document.documentElement.hasAttribute("data-dialog-open")) return
      if (event.key === "Escape") {
        setMobileSidebarOpen(false)
        return
      }
      if (event.key !== "Tab") return

      const items = focusable()
      if (items.length === 0) return

      const first = items[0]
      const last = items[items.length - 1]

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.documentElement.removeAttribute("data-menu-open")
      drawerTriggerRef.current?.focus?.()
    }
  }, [mobileSidebarOpen])

  // Notices and the tracker wait until the page itself is up.
  useEffect(() => {
    if (!isClient) return
    const extrasTimer = setTimeout(() => setCanMountExtras(true), 1000)
    const trackerTimer = setTimeout(() => setCanMountTracker(true), 2000)
    return () => {
      clearTimeout(extrasTimer)
      clearTimeout(trackerTimer)
    }
  }, [isClient])

  return (
    <ErrorBoundary>
      {/* Phones set to "reduce motion" get fades instead of slides and springs. */}
      <MotionConfig reducedMotion="user">
      <div data-immersive={immersive ? "" : undefined} data-chat-page={/^\/chat(\/|$)/.test(pathname) ? "" : undefined} data-headerless={headerless ? "" : undefined} data-tab-page={tabPage ? "" : undefined} className="flex h-dvh min-h-0 overflow-hidden">
        <a
          href="#main-content"
          className="fixed left-4 top-3 z-[70] -translate-y-20 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background shadow-elevation-lg transition-transform focus:translate-y-0"
        >
          Skip to main content
        </a>
        {/* Presence heartbeat - updates last_seen every 60s so officers show as online */}
        <ErrorBoundary name="PresenceHeartbeat" fallback={null}><PresenceHeartbeat /></ErrorBoundary>

        {/* Tags error reports with who hit them (id/email/role/unit only) */}
        <ErrorBoundary name="SentryUserContext" fallback={null}><SentryUserContext /></ErrorBoundary>

        {/* Broken Arrow Global Alert */}
        <ErrorBoundary name="BrokenArrowAlert" fallback={null}><BrokenArrowAlert /></ErrorBoundary>
        <ErrorBoundary name="LocationSharingSync" fallback={null}><LocationSharingSync /></ErrorBoundary>
        {/* Lets a closed app still honour this device's sound and vibration choices */}
        <ErrorBoundary name="DevicePushBridge" fallback={null}><DevicePushBridge /></ErrorBoundary>

        {canMountExtras && !isIOS && <ErrorBoundary name="DevLoggerInit" fallback={null}><DevLoggerInit /></ErrorBoundary>}

        {/* Desktop Sidebar — push layout from nav (860px) up */}
        <div className="relative hidden h-full min-h-0 overflow-visible nav:flex">
          <ErrorBoundary>
            <Suspense fallback={<div className="h-full w-[min(15.5rem,30vw)] bg-background animate-pulse" />}>
              <Sidebar />
            </Suspense>
          </ErrorBoundary>
        </div>

        {/* Mobile / tablet off-canvas drawer (below 860px) */}
        <AnimatePresence>
          {mobileSidebarOpen && (
            <div
              ref={drawerRef}
              id="app-sidebar-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              // Over the header and the distress bar (z-40), under dialogs (z-50).
              className="fixed inset-0 z-[45] flex overscroll-contain pointer-events-auto nav:hidden"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="absolute inset-0 bg-black/40 backdrop-blur-sm"
                aria-hidden="true"
                onClick={() => setMobileSidebarOpen(false)}
              />
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ type: "tween", duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
                className="relative z-50 h-full w-72 max-w-[85%] large-text:max-w-[calc(100%-62px)] shadow-2xl"
              >
                {/* Beside the panel, on the dimmed page: the menu covers the button that opened it. */}
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setMobileSidebarOpen(false)}
                  className="absolute left-full top-[calc(var(--safe-top)+0.5rem)] ml-0.5 grid size-11 place-items-center rounded-full border bg-background text-foreground shadow-elevation-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
                <ErrorBoundary name="Sidebar">
                  <Suspense fallback={<div className="h-full w-[248px] bg-background animate-pulse" />}>
                    <Sidebar isMobile onClose={() => setMobileSidebarOpen(false)} />
                  </Suspense>
                </ErrorBoundary>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Main Content Area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* No connection: says what still works. In the page, above the header. */}
          {canMountExtras && <ErrorBoundary name="OnlineStatusBanner" fallback={null}><OnlineStatusBanner /></ErrorBoundary>}

          <ErrorBoundary name="Header" fallback={headerFallback}>
            <Header
              sidebarOpen={mobileSidebarOpen}
              onOpenSidebar={() => setMobileSidebarOpen((o) => !o)}
            />
          </ErrorBoundary>

          {/* Super Admin: test mode on / app-wide notifications off. Renders nothing otherwise. */}
          <ErrorBoundary name="PlatformStateBanner" fallback={null}>
            <PlatformStateBanner />
          </ErrorBoundary>

          <main
            id="main-content"
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain bg-gradient-to-br from-primary/[0.04] via-background to-muted/40 px-3 py-4 sm:px-4 sm:py-6"
          >
            <div className="mx-auto max-w-6xl min-w-0 space-y-6 animate-fade-in">
              <ErrorBoundary name="Page">
                {children}
              </ErrorBoundary>
            </div>
          </main>
        </div>
        {/* Phone tab bar (hidden from the nav breakpoint up). "More" opens the
            same drawer as the header's hamburger. */}
        <ErrorBoundary name="BottomNav" fallback={null}>
          <BottomNav
            moreOpen={mobileSidebarOpen}
            onOpenMore={() => setMobileSidebarOpen((o) => !o)}
          />
        </ErrorBoundary>

        {/* Enforcers are full-screen dialogs, not floating notices */}
        {canMountTracker && (
          <>
            <ErrorBoundary name="PasswordEnforcer" fallback={null}>
              <PasswordEnforcer />
            </ErrorBoundary>
            <ErrorBoundary name="ProfileCompletionEnforcer" fallback={null}>
              <ProfileCompletionEnforcer />
            </ErrorBoundary>
          </>
        )}

        {/* Every floating notice shares one bottom column so they never
            overlap and all clear the tab bar and home indicator. Top of the
            column = most urgent. */}
        <FloatingStack>
          {canMountExtras && (
            <ErrorBoundary name="MissionNotificationHandler" fallback={null}>
              <MissionNotificationHandler />
            </ErrorBoundary>
          )}
          {canMountTracker && !insideApp && <ErrorBoundary><NotificationPermissionBanner /></ErrorBoundary>}
          {/* The Android app cannot alert while closed yet: says once what to do */}
          {canMountTracker && nativeShell && <ErrorBoundary name="NativeAlertsNotice" fallback={null}><NativeAlertsNotice /></ErrorBoundary>}
          {/* The install prompt is how iOS users learn about Add to Home Screen */}
          {canMountTracker && !insideApp && (
            <ErrorBoundary name="PWAInstallPrompt" fallback={null}>
              <PWAInstallPrompt />
            </ErrorBoundary>
          )}
          {/* Reports still on this phone, a Broken Arrow included: every device */}
          {canMountExtras && (
            <ErrorBoundary name="SyncStatusBadge" fallback={null}>
              <SyncStatusBadge />
            </ErrorBoundary>
          )}
          {/* Location tracking — enabled on ALL devices including iOS; renders
              the live-location pill while sharing is active */}
          {canMountTracker && locationSharingEnabled && (
            <ErrorBoundary name="LocationTracker" fallback={null}>
              {nativeShell ? <NativeLocationTracker /> : <LocationTracker />}
            </ErrorBoundary>
          )}
          {/* Account says "share", this phone does not (reinstalled app, cleared data) */}
          {canMountTracker && !locationSharingEnabled && (
            <ErrorBoundary name="LocationResumePrompt" fallback={null}>
              <LocationResumePrompt />
            </ErrorBoundary>
          )}
        </FloatingStack>
      </div>
      </MotionConfig>
    </ErrorBoundary>
  )
}
