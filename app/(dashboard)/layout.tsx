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
import { keepTabIn } from "@/components/ui/dialog"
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
import { ALL_NAV } from "@/components/layout/nav-config"
import { AppShell } from "@/components/route/AppShell"
import { BottomNav } from '@/components/layout/BottomNav'
import { FloatingStack } from '@/components/layout/FloatingStack'

// Dynamically import ALL potentially problematic components with SSR disabled
const Sidebar = dynamic(
  () => import("@/components/layout/sidebar").then((m) => m.Sidebar),
  { ssr: false, loading: () => <div className="h-full w-56 bg-hood" /> }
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

/** Shown in place of the bell and account control if they crash: the page keeps working. */
const headerFallback = (
  <div role="alert" className="flex items-center gap-2">
    <p className="sr-only nav:not-sr-only nav:text-caption">The top bar stopped working.</p>
    <Button type="button" variant="outline" onClick={() => window.location.reload()}>Reload</Button>
  </div>
)

/** Pages the menu does not list, for the title strip of a page that has no hood of its own. */
const OTHER_TITLES: Record<string, string> = { "/tracking": "Live map", "/operations-monitor": "Ops Monitor", "/my-assignments": "My Ops" }
function pageTitle(pathname: string) {
  const inMenu = ALL_NAV.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`))?.name
  return inMenu ?? Object.entries(OTHER_TITLES).find(([href]) => pathname.startsWith(href))?.[1] ?? "TCN Protocol"
}

/**
 * The frame around every signed-in page: menu, hood, sheet, tab bar, notices.
 * AppShell (components/route) holds the hood and the sheet; the bell, the
 * account control and Broken Arrow are mounted here once and drawn in it.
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
  // the whole screen above the tab bar, without page padding. What the title
  // strip offers is also under "More". See [data-immersive] in globals.css.
  const pathname = usePathname() ?? ""
  const immersive = /^\/(chat|tracking\/live)(\/|$)/.test(pathname)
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
  // keep Tab inside while it's open, and hand focus back to the button.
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
      if (event.key === "Tab") keepTabIn(event, focusable())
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
      <div data-immersive={immersive ? "" : undefined} data-chat-page={/^\/chat(\/|$)/.test(pathname) ? "" : undefined} className="flex h-dvh min-h-0 overflow-hidden bg-hood">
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

        <ErrorBoundary name="LocationSharingSync" fallback={null}><LocationSharingSync /></ErrorBoundary>
        {/* Lets a closed app still honour this device's sound and vibration choices */}
        <ErrorBoundary name="DevicePushBridge" fallback={null}><DevicePushBridge /></ErrorBoundary>

        {canMountExtras && !isIOS && <ErrorBoundary name="DevLoggerInit" fallback={null}><DevLoggerInit /></ErrorBoundary>}

        {/* Desktop Sidebar — push layout from nav (860px) up */}
        <div className="relative hidden h-full min-h-0 nav:flex">
          <ErrorBoundary>
            <Suspense fallback={<div className="h-full w-56 bg-hood" />}>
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
              // Over the title strip and the distress bar (z-40), under dialogs (z-50).
              className="fixed inset-0 z-[45] flex overscroll-contain pointer-events-auto nav:hidden"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="absolute inset-0 bg-hood/70"
                aria-hidden="true"
                onClick={() => setMobileSidebarOpen(false)}
              />
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ type: "tween", duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
                className="relative z-50 h-full w-72 max-w-[85%] large-text:max-w-[calc(100%-62px)]"
              >
                {/* Beside the panel, on the dimmed page: the menu covers the button that opened it. */}
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setMobileSidebarOpen(false)}
                  className="absolute left-full top-[calc(var(--safe-top)+0.5rem)] ml-0.5 grid size-11 place-items-center rounded-full bg-card text-foreground shadow-elevation-lg"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
                <ErrorBoundary name="Sidebar">
                  <Suspense fallback={<div className="h-full w-full bg-hood" />}>
                    <Sidebar isMobile onClose={() => setMobileSidebarOpen(false)} />
                  </Suspense>
                </ErrorBoundary>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Main Content Area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* No connection: says what still works. In the page, above the hood. */}
          {canMountExtras && <ErrorBoundary name="OnlineStatusBanner" fallback={null}><OnlineStatusBanner /></ErrorBoundary>}

          <AppShell
            pathname={pathname}
            title={pageTitle(pathname)}
            immersive={immersive}
            controls={<ErrorBoundary name="Header" fallback={headerFallback}><Header /></ErrorBoundary>}
            bands={<ErrorBoundary name="BrokenArrowAlert" fallback={null}><BrokenArrowAlert /></ErrorBoundary>}
            // Super Admin: test mode on / app-wide notifications off. Renders nothing otherwise.
            notice={<ErrorBoundary name="PlatformStateBanner" fallback={null}><PlatformStateBanner /></ErrorBoundary>}
          >
            <ErrorBoundary name="Page">
              {children}
            </ErrorBoundary>
          </AppShell>
        </div>
        {/* Phone tab bar (hidden from the nav breakpoint up). "More" opens the
            sidebar as a drawer. */}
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
