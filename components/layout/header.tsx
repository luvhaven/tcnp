"use client"

import Link from "next/link"
import {
  LogOut,
  Sun,
  Moon,
  MonitorSmartphone,
  UserCircle,
  Settings,
  KeyRound,
  MapPin,
  ALargeSmall,
} from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useTheme, type AppTheme } from "@/components/theme/ThemeProvider"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useTextSize } from "@/hooks/useTextSize"
import { useRouter } from "next/navigation"
import { useState, useSyncExternalStore } from "react"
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

const THEME_OPTIONS: { value: AppTheme; icon: typeof Sun; label: string }[] = [
  { value: "light", icon: Sun, label: "Light" },
  { value: "dark", icon: Moon, label: "Dark" },
  { value: "auto", icon: MonitorSmartphone, label: "Auto" },
]

function ThemeSegmented() {
  // The chosen setting, not the colour it resolves to, so "Auto" can show as selected.
  const { theme: currentTheme, setTheme } = useTheme()

  return (
    <div className="px-3 py-2">
      <p className="text-caption text-muted-foreground">Theme</p>
      <div className="mt-1.5 flex w-full items-center rounded-md p-1 shadow-[inset_0_0_0_1.5px_hsl(var(--input))]">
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
                "flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-sm px-2 text-caption font-bold",
                isSelected ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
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
      className={ROW}
    >
      <ALargeSmall className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span>Text size</span>
      <span className="ml-auto text-caption font-normal tabular-nums text-muted-foreground">{size}%</span>
    </Link>
  )
}

/** `idPrefix` keeps ids unique when the account menu and the phone "More" menu both show it. */
export function MenuLocationSwitch({ idPrefix = 'profile' }: { idPrefix?: string }) {
  const { enabled, checked, pending, error, setEnabled } = useLocationSharing()
  return (
    <div className="px-3 py-2">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <label htmlFor={`${idPrefix}-location-tracking`} className="flex min-h-11 flex-1 cursor-pointer items-center gap-3 text-row font-semibold text-foreground"><MapPin className="h-5 w-5 shrink-0" aria-hidden="true" />Location tracking</label>
        <Switch id={`${idPrefix}-location-tracking`} checked={checked} onCheckedChange={setEnabled} aria-describedby={`${idPrefix}-location-description`} />
      </div>
      <p id={`${idPrefix}-location-description`} className="text-caption text-muted-foreground" role={error ? 'alert' : 'status'}>{error || (pending ? checked ? 'Enabling location sharing…' : 'Hiding your shared location…' : enabled ? 'On — this device can share your location.' : 'Off — your location pin is hidden on this device.')}</p>
      {error && <button type="button" className="min-h-11 text-caption font-semibold underline" onClick={() => setEnabled(false)}>Retry hiding location</button>}
    </div>
  )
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

function ProfileAvatar({ loading, photoUrl, fullName, email, className }: {
  loading?: boolean
  photoUrl?: string | null
  fullName?: string | null
  email?: string | null
  className?: string
}) {
  if (loading) return <span className={cn("inline-block h-9 w-9 shrink-0 rounded-full bg-muted", className)} aria-hidden />
  return (
    <Avatar className={cn("h-9 w-9 shrink-0", className)}>
      {photoUrl ? (
        <AvatarImage src={photoUrl} alt="" className="object-cover" />
      ) : (
        <AvatarFallback className="bg-muted text-caption font-bold text-foreground shadow-[inset_0_0_0_1.5px_hsl(var(--border))]">
          {getInitials(fullName, email)}
        </AvatarFallback>
      )}
    </Avatar>
  )
}

const useOnline = () => useSyncExternalStore(
  (notify) => {
    window.addEventListener("online", notify)
    window.addEventListener("offline", notify)
    return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify) }
  },
  () => navigator.onLine,
  () => true,
)

const ROW = "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-row font-semibold text-foreground hover:bg-muted active:bg-muted disabled:opacity-60"

/** What the account control opens. Mounted while it is open, so the date is today's. */
function AccountPanel({ leaving, onLogout, onClose }: { leaving: boolean; onLogout: () => void; onClose: () => void }) {
  const { data: profile } = useCurrentUser()
  const online = useOnline()
  const [today] = useState(() => formatHeaderDate(new Date()))
  return (
    <>
      <div className="flex items-center gap-3 px-3 pb-3 pt-2">
        <ProfileAvatar photoUrl={profile?.photo_url} fullName={profile?.full_name} email={profile?.email} className="h-11 w-11" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-row">{profile?.full_name || profile?.email?.split("@")[0] || "User"}</p>
          {profile?.role && <p className="break-words text-caption text-muted-foreground">{[formatRole(profile.role), profile.oscar && profile.oscar !== formatRole(profile.role) ? profile.oscar : null].filter(Boolean).join(", ")}</p>}
          <p className="truncate text-caption text-muted-foreground">{profile?.email}</p>
        </div>
      </div>
      <p className="border-t px-3 py-2 text-caption text-muted-foreground">
        {today}{!online && <span className="font-semibold text-warning-text">. This device is offline</span>}
      </p>
      <nav aria-label="Account" className="border-t py-1.5">
        <Link href="/profile" onClick={onClose} className={ROW}><UserCircle className="h-5 w-5 shrink-0" aria-hidden="true" />My Profile</Link>
        <Link href="/settings" onClick={onClose} className={ROW}><Settings className="h-5 w-5 shrink-0" aria-hidden="true" />Settings</Link>
        <Link href="/change-password" onClick={onClose} className={ROW}><KeyRound className="h-5 w-5 shrink-0" aria-hidden="true" />Change Password</Link>
      </nav>
      {/* On desktop these two stand in the title strip. */}
      <div className="border-t py-1.5 nav:hidden">
        <RefreshButton row />
        <InstallButton row />
      </div>
      <div className="border-t py-1.5">
        <MenuLocationSwitch />
        <ThemeSegmented />
        <TextSizeLink onOpen={onClose} />
      </div>
      <div className="border-t pt-1.5">
        <button type="button" onClick={onLogout} disabled={leaving} className={ROW}>
          <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
          {leaving ? "Logging out…" : "Log out"}
        </button>
      </div>
    </>
  )
}

/**
 * The officer's own account: profile, settings, theme, location sharing and
 * log out. A round picture in the hood on a phone, the foot of the sidebar on
 * desktop (`block`), or the picture alone in a collapsed sidebar.
 */
export function AccountMenu({ look = "round" }: { look?: "round" | "block" }) {
  const router = useRouter()
  const { data: currentUser, isPending: userLoading } = useCurrentUser()
  const online = useOnline()
  const [menuOpen, setMenuOpen] = useState(false)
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
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={userLoading ? "Loading profile" : "Open user menu"}
          aria-busy={userLoading}
          aria-expanded={menuOpen}
          disabled={userLoading}
          className={cn(
            "flex min-h-11 items-center rounded-md hover:bg-muted active:bg-muted",
            look === "block" ? "w-full gap-2.5 px-1.5 text-left" : "w-11 shrink-0 justify-center",
          )}
        >
          <span className="relative shrink-0">
            <ProfileAvatar loading={userLoading} photoUrl={currentUser?.photo_url} fullName={currentUser?.full_name} email={currentUser?.email} />
            {/* This device's connection: marked only when there is none. The menu and the strip above the page say it in words. */}
            {!online && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background bg-warning" aria-hidden="true" />}
          </span>
          {look === "block" && !userLoading && (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-row text-foreground">{currentUser?.full_name || currentUser?.email?.split("@")[0] || "User"}</span>
              <span className="block truncate text-caption text-muted-foreground">{currentUser?.oscar || (currentUser?.role ? formatRole(currentUser.role) : "Officer")}</span>
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side={look === "block" ? "top" : "bottom"}
        sideOffset={8}
        collisionPadding={8}
        className="w-[min(20rem,calc(100vw-1rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain p-1.5"
      >
        <AccountPanel leaving={leaving} onLogout={() => void handleLogout()} onClose={() => setMenuOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

/**
 * What the app adds to the right end of every page's hood (components/route/
 * shell.tsx): refresh and install, the bell, and on a phone the account. On
 * desktop the account is at the foot of the sidebar. It is mounted once, by the
 * dashboard layout, and moves from hood to hood with its state.
 */
export function Header() {
  return (
    <>
      <div className="hidden items-center gap-1 nav:flex">
        <InstallButton />
        <RefreshButton />
      </div>
      <NotificationCenter />
      <div data-account="" className="nav:hidden"><AccountMenu /></div>
    </>
  )
}
