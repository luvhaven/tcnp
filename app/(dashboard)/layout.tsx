'use client'

import { useState, useRef, Suspense, useEffect } from "react"
import { usePathname } from "next/navigation"
import dynamic from "next/dynamic"
import { AnimatePresence, motion } from "framer-motion"
import { useIsIOS, useIsClient } from "@/hooks/useIsClient"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { PresenceHeartbeat } from "@/components/utils/PresenceHeartbeat"
import { SentryUserContext } from "@/components/monitoring/SentryUserContext"
import { BrokenArrowAlert } from "@/components/operations/BrokenArrowAlert"
import { createClient } from "@/lib/supabase/client"
import { useLocationSharing } from "@/hooks/useLocationSharing"
import { LocationSharingSync } from '@/components/tracking/LocationSharingSync'
import { LocationResumePrompt } from '@/components/tracking/LocationResumePrompt'
import { NativeLocationTracker } from '@/components/tracking/NativeLocationTracker'
import { isDesktopShell, isNativeShell } from '@/lib/native-shell'
import { DevicePushBridge } from '@/components/notifications/DevicePushBridge'
import { PlatformStateBanner } from '@/components/platform/PlatformStateBanner'

// ─── Singleton client — always the same instance, safe to use in effects ───
const supabase = createClient()

import { useChatNotifications } from "@/hooks/useChatNotifications"
import { useDashboardDeletions } from "@/hooks/useDashboardDeletions"

// Core layout components - loaded normally but wrapped in error boundaries
import { Header } from "@/components/layout/header"
import { BottomNav } from '@/components/layout/BottomNav'
import { FloatingStack } from '@/components/layout/FloatingStack'

// Dynamically import ALL potentially problematic components with SSR disabled
const Sidebar = dynamic(
  () => import("@/components/layout/sidebar").then((m) => m.Sidebar),
  { ssr: false, loading: () => <div className="h-full w-[248px] bg-background animate-pulse" /> }
)

// These components are COMPLETELY DISABLED on iOS - they cause crashes
const LocationTracker = dynamic(
  () => import("@/components/tracking/LocationTracker").then((m) => m.LocationTracker),
  { ssr: false }
)

const NotificationPermissionBanner = dynamic(
  () => import("@/components/notifications/NotificationPermissionBanner"),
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

/**
 * iOS-Safe Dashboard Layout - NUCLEAR OPTION
 * 
 * On iOS, we completely disable:
 * - Location tracking (crashes after mount)
 * - Notification banner (crashes in private mode)
 * - Sync status badge (uses IndexedDB which fails on iOS)
 * - Dev logger (not critical)
 * 
 * These features work on desktop/Android but CRASH iOS Safari.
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
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)

  // Mount global chat notification listener (supabase singleton defined at module level)
  useChatNotifications(currentUserId)
  useDashboardDeletions(currentUserId)

  // The drawer covers the whole viewport but was pointer-only: no Escape, and
  // Tab walked straight out of it into the page underneath. Close on Escape,
  // keep Tab inside while it's open, and hand focus back to the hamburger.
  useEffect(() => {
    if (!mobileSidebarOpen) return

    drawerTriggerRef.current = document.activeElement as HTMLElement | null

    const focusable = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((el) => el.offsetParent !== null)

    focusable()[0]?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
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
      drawerTriggerRef.current?.focus?.()
    }
  }, [mobileSidebarOpen])

  // Detect iOS on client side only
  useEffect(() => {
    if (isClient && typeof navigator !== 'undefined') {
      const ua = navigator.userAgent
      const isIOSDevice = /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

      // LocationTracker uses native geolocation + has try/catch for every iOS-risky API
      const trackerTimer = setTimeout(() => setCanMountTracker(true), 2000)

      if (!isIOSDevice) {
        const extrasTimer = setTimeout(() => setCanMountExtras(true), 1000)
        return () => {
          clearTimeout(extrasTimer)
          clearTimeout(trackerTimer)
        }
      }
      return () => clearTimeout(trackerTimer)
    }
  }, [isClient])

  // Load current user id for chat notifications (supabase is a stable module singleton)
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setCurrentUserId(user?.id ?? null)
    })
  }, []) // empty deps — supabase singleton never changes


  return (
    <ErrorBoundary>
      <div data-immersive={immersive ? "" : undefined} data-chat-page={/^\/chat(\/|$)/.test(pathname) ? "" : undefined} data-headerless={headerless ? "" : undefined} data-tab-page={tabPage ? "" : undefined} className="flex h-dvh min-h-0 overflow-hidden">
        <a
          href="#main-content"
          className="fixed left-4 top-3 z-[70] -translate-y-20 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background shadow-elevation-lg transition-transform focus:translate-y-0"
        >
          Skip to main content
        </a>
        {/* Presence heartbeat - updates last_seen every 60s so officers show as online */}
        <PresenceHeartbeat />

        {/* Tags error reports with who hit them (id/email/role/unit only) */}
        <SentryUserContext />

        {/* Broken Arrow Global Alert */}
        <BrokenArrowAlert />
        <LocationSharingSync />
        {/* Lets a closed app still honour this device's sound and vibration choices */}
        <DevicePushBridge />

        {/* Dev tools - DISABLED on iOS */}
        {canMountExtras && !isIOS && <DevLoggerInit />}

        {/* Online status - DISABLED on iOS */}
        {canMountExtras && !isIOS && (
          <ErrorBoundary>
            <OnlineStatusBanner />
          </ErrorBoundary>
        )}

        {/* Desktop Sidebar — push layout from nav (860px) up */}
        <div className="relative hidden h-full min-h-0 overflow-visible nav:flex">
          <ErrorBoundary>
            <Suspense fallback={<div className="h-full w-[248px] bg-background animate-pulse" />}>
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
              className="fixed inset-0 z-40 flex overscroll-contain pointer-events-auto nav:hidden"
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
                className="relative z-50 h-full w-72 max-w-[85%] shadow-2xl"
              >
                <ErrorBoundary>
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
          <ErrorBoundary>
            <Header
              sidebarOpen={mobileSidebarOpen}
              onOpenSidebar={() => setMobileSidebarOpen((o) => !o)}
            />
          </ErrorBoundary>

          {/* Super Admin: test mode on / app-wide notifications off. Renders nothing otherwise. */}
          <ErrorBoundary>
            <PlatformStateBanner />
          </ErrorBoundary>

          <main
            id="main-content"
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain bg-gradient-to-br from-primary/[0.04] via-background to-muted/40 px-3 py-4 sm:px-4 sm:py-6"
          >
            <div className="mx-auto max-w-6xl min-w-0 space-y-6 animate-fade-in">
              <ErrorBoundary>
                {children}
              </ErrorBoundary>
            </div>
          </main>
        </div>
        {/* Phone tab bar (hidden from the nav breakpoint up). "More" opens the
            same drawer as the header's hamburger. */}
        <ErrorBoundary>
          <BottomNav
            moreOpen={mobileSidebarOpen}
            onOpenMore={() => setMobileSidebarOpen((o) => !o)}
          />
        </ErrorBoundary>

        {/* Enforcers are full-screen dialogs, not floating notices */}
        {canMountTracker && (
          <>
            <ErrorBoundary>
              <PasswordEnforcer />
            </ErrorBoundary>
            <ErrorBoundary>
              <ProfileCompletionEnforcer />
            </ErrorBoundary>
          </>
        )}

        {/* Every floating notice shares one bottom column so they never
            overlap and all clear the tab bar and home indicator. Top of the
            column = most urgent. */}
        <FloatingStack>
          {/* Notification API / IndexedDB limits keep these off iOS */}
          {canMountExtras && !isIOS && (
            <>
              <ErrorBoundary>
                <MissionNotificationHandler />
              </ErrorBoundary>
            </>
          )}
          {canMountTracker && !insideApp && <ErrorBoundary><NotificationPermissionBanner /></ErrorBoundary>}
          {/* The install prompt is how iOS users learn about Add to Home Screen */}
          {canMountTracker && !insideApp && (
            <ErrorBoundary>
              <PWAInstallPrompt />
            </ErrorBoundary>
          )}
          {canMountExtras && !isIOS && (
            <ErrorBoundary>
              <SyncStatusBadge />
            </ErrorBoundary>
          )}
          {/* Location tracking — enabled on ALL devices including iOS; renders
              the live-location pill while sharing is active */}
          {canMountTracker && locationSharingEnabled && (
            <ErrorBoundary>
              {nativeShell ? <NativeLocationTracker /> : <LocationTracker />}
            </ErrorBoundary>
          )}
          {/* Account says "share", this phone does not (reinstalled app, cleared data) */}
          {canMountTracker && !locationSharingEnabled && (
            <ErrorBoundary>
              <LocationResumePrompt />
            </ErrorBoundary>
          )}
        </FloatingStack>
      </div>
    </ErrorBoundary>
  )
}
