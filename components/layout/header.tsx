"use client"
import { useIsClient } from "@/hooks/useIsClient"

import Link from "next/link"
import {
  LogOut,
  Sun,
  Moon,
  MonitorSmartphone,
  Palette,
  UserCircle,
  Settings,
  KeyRound,
  ChevronDown,
  ChevronRight,
  MapPin,
  ALargeSmall,
} from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { createClient } from "@/lib/supabase/client"
import { useTheme, type AppTheme } from "@/components/theme/ThemeProvider"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useTextSize } from "@/hooks/useTextSize"
import { useRouter } from "next/navigation"
import { useEffect, useState, useSyncExternalStore } from "react"
import InstallButton from "@/components/pwa/InstallButton"
import RefreshButton from "@/components/layout/RefreshButton"
import NotificationCenter from "@/components/notifications/NotificationCenter"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { officerRoleLabel } from "@/lib/officer-directory"
import { useLocationSharing } from '@/hooks/useLocationSharing'
import { signOutOfTcnp } from '@/lib/sign-out'
import { mayLogOut } from '@/components/layout/may-log-out'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Switch } from '@/components/ui/switch'

function HamburgerIcon({ isOpen }: { isOpen: boolean }) {
  return (
    <span className="relative flex h-5 w-5 flex-col items-center justify-center gap-[5px]" aria-hidden="true">
      {/* Top bar */}
      <span
        className={cn(
          "block h-[2.5px] w-5 rounded-full bg-current transition-[transform,opacity] duration-base ease-out origin-center",
          isOpen ? "translate-y-[7.5px] rotate-45" : ""
        )}
      />
      {/* Middle bar */}
      <span
        className={cn(
          "block h-[2.5px] w-5 rounded-full bg-current transition-[transform,opacity] duration-base ease-out",
          isOpen ? "scale-x-0 opacity-0" : ""
        )}
      />
      {/* Bottom bar */}
      <span
        className={cn(
          "block h-[2.5px] w-5 rounded-full bg-current transition-[transform,opacity] duration-base ease-out origin-center",
          isOpen ? "-translate-y-[7.5px] -rotate-45" : ""
        )}
      />
    </span>
  )
}

const THEME_OPTIONS: { value: AppTheme; icon: typeof Sun; label: string }[] = [
  { value: "light", icon: Sun, label: "Light" },
  { value: "dark", icon: Moon, label: "Dark" },
  { value: "auto", icon: MonitorSmartphone, label: "Auto" },
]

function ThemeSegmented() {
  // The chosen setting, not the colour it resolves to, so "Auto" can show as selected.
  const { theme: currentTheme, setTheme } = useTheme()

  return (
    // Label sits above the control so three labelled options fit the 270px menu.
    <div className="flex flex-col gap-1.5 px-1 py-1.5">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Palette className="h-4 w-4 text-primary" aria-hidden="true" />
        <span>Theme</span>
      </div>
      <div className="flex w-full items-center gap-1 rounded-lg bg-muted/80 p-0.5 border border-border/50">
        {THEME_OPTIONS.map(({ value, icon: Icon, label }) => {
          const isSelected = currentTheme === value
          return (
            <button
              key={value}
              type="button"
              aria-label={value === "auto" ? "Follow device theme" : `${label} mode`}
              aria-pressed={isSelected}
              title={value === "auto" ? "Follow device theme" : `${label} mode`}
              onClick={() => setTheme(value)}
              className={cn(
                "flex flex-1 min-w-0 min-h-11 items-center justify-center gap-1.5 px-2 py-1 rounded-md sm:min-h-7 text-xs font-medium transition-[background-color,color,box-shadow] duration-fast ease-out",
                isSelected
                  ? "bg-background text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/40"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Opens the control in Settings. The control itself is not here: this menu
 *  grows with the text, so a second tap would land on something else. */
function TextSizeLink({ onOpen }: { onOpen: () => void }) {
  const size = useTextSize()
  return (
    <Link
      href="/settings#text-size"
      onClick={onOpen}
      className="flex min-h-11 items-center gap-2 rounded-lg px-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-9"
    >
      <ALargeSmall className="h-4 w-4 text-primary" aria-hidden="true" />
      <span>Text size</span>
      <span className="ml-auto">{size}%</span>
      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
    </Link>
  )
}

/** `idPrefix` keeps ids unique when the header menu and the phone "More" menu both show it. */
export function MenuLocationSwitch({ idPrefix = 'profile' }: { idPrefix?: string }) {
  const { enabled, checked, pending, error, setEnabled } = useLocationSharing()
  return <div className="px-1 py-2"><div className="flex items-center justify-between gap-3"><label htmlFor={`${idPrefix}-location-tracking`} className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground"><MapPin className="h-4 w-4 text-primary" aria-hidden="true" />Location tracking</label><Switch id={`${idPrefix}-location-tracking`} checked={checked} onCheckedChange={setEnabled} aria-describedby={`${idPrefix}-location-description`} /></div><p id={`${idPrefix}-location-description`} className="mt-1.5 text-xs leading-relaxed text-muted-foreground" role={error ? 'alert' : 'status'}>{error || (pending ? checked ? 'Enabling location sharing…' : 'Hiding your shared location…' : enabled ? 'On — this device can share your location.' : 'Off — your location pin is hidden on this device.')}</p>{error && <button type="button" className="mt-1 text-xs underline" onClick={() => setEnabled(false)}>Retry hiding location</button>}</div>
}

function getInitials(name?: string | null, email?: string | null) {
  if (name) {
    const parts = name.trim().split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    }
    return parts[0].substring(0, 2).toUpperCase()
  }
  return (email || "??").substring(0, 2).toUpperCase()
}

/** The same friendly role names the Officers and Profile pages use ("Head, November (Den)"). */
function formatRole(role: string) {
  return officerRoleLabel(role)
}

function formatHeaderDate(date: Date) {
  return date.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

function formatHeaderDateShort(date: Date) {
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

function ProfileAvatar({
  loading,
  photoUrl,
  fullName,
  email,
  size = "md",
}: {
  loading?: boolean
  photoUrl?: string | null
  fullName?: string | null
  email?: string | null
  size?: "md" | "lg"
}) {
  const sizeClass = size === "lg" ? "h-11 w-11" : "h-9 w-9"

  if (loading) {
    return (
      <span
        className={cn("inline-block shrink-0 animate-pulse rounded-full bg-muted", sizeClass)}
        aria-hidden
      />
    )
  }

  const initials = getInitials(fullName, email)

  return (
    <Avatar className={cn(sizeClass, "shadow-xs border border-border/60")}>
      {photoUrl ? (
        <AvatarImage src={photoUrl} alt="" className="object-cover" />
      ) : (
        <AvatarFallback className="bg-primary-text text-xs font-bold text-white">
          {initials}
        </AvatarFallback>
      )}
    </Avatar>
  )
}

export function Header({ onOpenSidebar, sidebarOpen = false }: { onOpenSidebar?: () => void; sidebarOpen?: boolean }) {
  const router = useRouter()
  const supabase = createClient()
  const { data: currentUser, isPending: userLoading } = useCurrentUser()
  const user = currentUser ? { email: currentUser.email } : null
  const profile = currentUser
  const [menuOpen, setMenuOpen] = useState(false)
  const online = useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify)
      window.addEventListener("offline", notify)
      return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify) }
    },
    () => navigator.onLine,
    () => true,
  )
  const [now] = useState(() => new Date())
  const dateReady = useIsClient()
  const headerDate = dateReady ? formatHeaderDate(now) : ""
  const headerDateShort = dateReady ? formatHeaderDateShort(now) : ""

  const displayName = profile?.full_name || user?.email?.split("@")[0] || "User"
  const firstName = profile?.full_name ? profile.full_name.split(" ")[0] : displayName

  const confirm = useConfirm()
  const [leaving, setLeaving] = useState(false)
  // The menu stays open while reports are being sent, so the officer can see
  // that Log out is working.
  const handleLogout = async () => {
    setLeaving(true)
    try {
      // The question must not open under the menu.
      const leave = await mayLogOut(options => { setMenuOpen(false); return confirm(options) })
      setMenuOpen(false)
      if (!leave) {
        router.push("/outbox")
        return
      }
      await signOutOfTcnp(currentUser?.id)
      router.push("/login")
    } finally { setLeaving(false) }
  }

  return (
    <header className="app-header sticky top-0 z-40 flex h-16 min-w-0 items-center justify-between gap-2 border-b bg-background/80 px-4 shadow-xs backdrop-blur-md nav:px-8">
      {/* Left: hamburger + date & role */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          aria-label={sidebarOpen ? "Close navigation sidebar" : "Open navigation sidebar"}
          onClick={onOpenSidebar}
          aria-expanded={sidebarOpen}
          aria-controls="app-sidebar-drawer"
          className="hidden"
        >
          <HamburgerIcon isOpen={sidebarOpen} />
        </button>
        <div className="flex min-w-0 flex-col gap-1">
          <p
            className="truncate text-sm font-semibold tracking-tight text-foreground sm:text-base md:text-lg"
            suppressHydrationWarning
          >
            <span className="sm:hidden">{headerDateShort || "\u00a0"}</span>
            <span className="hidden sm:inline">{headerDate || "\u00a0"}</span>
          </p>
          {profile?.role && (
            <span
              title={formatRole(profile.role)}
              // A block, not inline-flex: only then is a long role cut with "…"
              // instead of running on under the icons.
              className="block w-fit max-w-[min(100%,10.5rem)] truncate rounded-lg bg-primary/10 px-2 py-0.5 text-overline uppercase text-primary"
            >
              {formatRole(profile.role)}
            </span>
          )}
        </div>
      </div>

      {/* Right: Install → Refresh → Notifications → Profile Pill Trigger */}
      <div className="flex shrink-0 items-center gap-1.5 md:gap-2.5">
        <InstallButton />
        <RefreshButton />
        <NotificationCenter />

        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={userLoading ? "Loading profile" : "Open user menu"}
              aria-busy={userLoading}
              aria-expanded={menuOpen}
              disabled={userLoading}
              className={cn(
                "group flex shrink-0 items-center gap-2 rounded-full border border-border/70 bg-card/70 p-1 pl-1 pr-2.5 shadow-2xs transition-[border-color,background-color,box-shadow] duration-base ease-out",
                "hover:border-primary/40 hover:bg-muted/80 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                menuOpen && "border-primary/50 bg-muted/90 ring-2 ring-primary/20 shadow-xs"
              )}
            >
              <div className="relative">
                <ProfileAvatar
                  loading={userLoading}
                  photoUrl={profile?.photo_url}
                  fullName={profile?.full_name}
                  email={user?.email}
                />
                {/* Reflects this device's connection, not a fixed decoration. */}
                <span
                  className={cn("absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background", online ? "bg-emerald-500" : "bg-muted-foreground")}
                  aria-hidden="true"
                />
              </div>

              {/* While the profile loads, hold the space with bars rather than
                  flashing a placeholder "User / Officer" identity. */}
              <div className={cn("hidden flex-col gap-1.5 nav:flex", !userLoading && "nav:hidden")} aria-hidden="true">
                <span className="h-2.5 w-14 animate-pulse rounded-full bg-muted" />
                <span className="h-2 w-10 animate-pulse rounded-full bg-muted" />
              </div>
              <div className={cn("hidden flex-col text-left nav:flex", userLoading && "nav:hidden")}>
                <span className="max-w-[95px] truncate text-xs font-semibold leading-tight text-foreground group-hover:text-primary transition-colors">
                  {firstName}
                </span>
                <span className="max-w-[95px] truncate text-xs text-muted-foreground leading-tight">
                  {profile?.oscar || (profile?.role ? formatRole(profile.role) : "Officer")}
                </span>
              </div>

              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 large-text:max-[399px]:hidden group-hover:text-foreground",
                  menuOpen && "rotate-180 text-primary"
                )}
                aria-hidden="true"
              />
            </button>
          </PopoverTrigger>

          <PopoverContent
            align="end"
            side="bottom"
            sideOffset={8}
            className="max-h-[var(--radix-popover-content-available-height)] w-[min(16.875rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border/70 bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
          >
            {/* Identity card — display only, not a navigation link */}
            <div className="-m-1 mb-2 flex items-center gap-3 rounded-xl p-2.5 bg-muted/40">
              <ProfileAvatar
                loading={userLoading}
                photoUrl={profile?.photo_url}
                fullName={profile?.full_name}
                email={user?.email}
                size="md"
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate text-sm font-bold leading-tight">{displayName}</p>
                <p className="truncate text-xs text-muted-foreground mt-0.5">{user?.email}</p>
                {profile?.role && (
                  <span
                    title={formatRole(profile.role)}
                    className="mt-1 block w-fit max-w-full truncate rounded-md bg-primary/10 px-1.5 py-0.5 text-overline uppercase text-primary-text"
                  >
                    {formatRole(profile.role)}
                  </span>
                )}
              </div>
            </div>

            <hr className="my-1.5 border-border/60" />

            {/* Navigation links */}
            <div className="space-y-0.5 py-1">
              <Link
                href="/profile"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <UserCircle className="h-4 w-4 text-primary" />
                <span>My Profile</span>
              </Link>
              <Link
                href="/settings"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Settings className="h-4 w-4" />
                <span>Settings</span>
              </Link>
              <Link
                href="/change-password"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <KeyRound className="h-4 w-4" />
                <span>Change Password</span>
              </Link>
            </div>

            <hr className="my-1.5 border-border/60" />

            <MenuLocationSwitch />
            <hr className="my-1.5 border-border/60" />
            <ThemeSegmented />
            <TextSizeLink onOpen={() => setMenuOpen(false)} />

            <hr className="my-1.5 border-border/60" />

            {/* Logout button */}
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={leaving}
              className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-foreground transition-colors duration-fast ease-out hover:bg-muted disabled:opacity-60 sm:min-h-9"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {leaving ? "Logging out…" : "Log out"}
            </button>
          </PopoverContent>
        </Popover>
      </div>
    </header>
  )
}
