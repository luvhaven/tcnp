"use client"

import { useMemo, useRef, useState, useSyncExternalStore } from "react"
import packageInfo from '@/package.json'
import { filterNavigation } from '@/lib/navigation-search'
import { Input } from '@/components/ui/input'
import Link from "next/link"
import Image from "next/image"
import { usePathname, useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { useUnreadChatCount } from '@/hooks/useUnreadChatCount'
import { useChatUnreadRooms } from '@/hooks/useChatUnreadRooms'
import { anyMention } from '@/lib/chat-unread-rooms'
import { useUnreadAssignments } from '@/hooks/useUnreadAssignments'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useHeadedProgrammes } from '@/hooks/useHeadedProgrammes'
import { useMyUnitMemberships } from '@/hooks/useUnitAccess'
import { memberUnitSlugs } from '@/lib/unit-access'
import {
  Bell,
  ChevronLeft,
  LogOut,
  Search,
  X,
} from "lucide-react"
import { AccountMenu, MenuLocationSwitch } from "@/components/layout/header"
import RefreshButton from "@/components/layout/RefreshButton"
import InstallButton from "@/components/pwa/InstallButton"
import { mayLogOut } from "@/components/layout/may-log-out"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { OPEN_NOTIFICATIONS_EVENT, UNREAD_NOTIFICATIONS_EVENT, signOutOfTcnp } from "@/lib/sign-out"
import { NAV_SECTIONS, getVisibleNav } from "@/components/layout/nav-config"

/** The inbox's unread total, as announced by NotificationCenter. */
function useUnreadNotifications() {
  return useSyncExternalStore(
    notify => { window.addEventListener(UNREAD_NOTIFICATIONS_EVENT, notify); return () => window.removeEventListener(UNREAD_NOTIFICATIONS_EVENT, notify) },
    () => (window as Window & { __tcnpUnreadNotifications?: number }).__tcnpUnreadNotifications ?? 0,
    () => 0,
  )
}

/**
 * Phone "More" menu only. Some phone screens have no title strip, to give the
 * page its room, or show their own buttons in place of the account picture. The
 * bell, refresh, the location switch and Log out are one tap from every screen here.
 */
function MobileAccountActions({ userId, onClose }: { userId?: string | null; onClose?: () => void }) {
  const router = useRouter()
  const unread = useUnreadNotifications()
  const confirm = useConfirm()
  const [leaving, setLeaving] = useState(false)
  const logOut = async () => {
    setLeaving(true)
    try {
      if (!await mayLogOut(confirm)) {
        onClose?.()
        router.push("/outbox")
        return
      }
      await signOutOfTcnp(userId)
      onClose?.()
      router.push("/login")
    } finally { setLeaving(false) }
  }
  const row = "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-row font-semibold text-foreground active:bg-muted disabled:opacity-60"
  return (
    <div className="border-t p-2">
      <button type="button" className={row} onClick={() => { onClose?.(); window.dispatchEvent(new Event(OPEN_NOTIFICATIONS_EVENT)) }}>
        <Bell className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span>Notifications</span>
        {unread > 0 && <span className="ml-auto tabular-nums text-muted-foreground" aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</span>}
      </button>
      <RefreshButton row />
      <InstallButton row />
      <MenuLocationSwitch idPrefix="more" />
      <button type="button" disabled={leaving} className={row} onClick={() => void logOut()}>
        <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span>{leaving ? "Logging out…" : "Log out"}</span>
      </button>
    </div>
  )
}

/** Stable DOM id for a nav section, so its heading and list can be linked. */
function sectionId(label: string) {
  return label.replace(/\s+/g, "-").toLowerCase()
}

type SidebarProps = {
  isMobile?: boolean
  onClose?: () => void
}

export function Sidebar({ isMobile = false, onClose }: SidebarProps) {
  const pathname = usePathname()
  const [collapsed, setCollapsedState] = useState(() => {
    if (typeof window === 'undefined') return false
    try { return window.localStorage.getItem('sidebar-collapsed') === 'true' } catch { return false }
  })
  const [searchState, setSearchState] = useState({ pathname, value: '' })
  const search = searchState.pathname === pathname ? searchState.value : ''
  const setSearch = (value: string) => setSearchState({ pathname, value })
  const searchInput = useRef<HTMLInputElement>(null)
  const setCollapsed = (value: boolean) => {
    setCollapsedState(value)
    try { window.localStorage.setItem('sidebar-collapsed', String(value)) } catch (_) { }
  }
  const { count: unreadChat } = useUnreadChatCount()
  const chatMention = anyMention(useChatUnreadRooms())
  const { count: unreadAssignments } = useUnreadAssignments()
  // Shared with BottomNav and every unit page: one cached memberships query.
  const { data: currentUser } = useCurrentUser()
  const { memberships, isLoading: membershipsLoading, loadFailed: membershipsFailed } = useMyUnitMemberships()
  const headsProgramme = useHeadedProgrammes().size > 0
  const unitSlugs = useMemo(() => memberUnitSlugs(memberships), [memberships])
  // Approvals follows head MEMBERSHIP (approvals/page.tsx). Until the rows are
  // read (or if the read failed) pass none, so headship falls back to the
  // head role exactly as that page does, instead of hiding the link.
  const navMemberships = membershipsLoading || membershipsFailed ? undefined : memberships

  const visibleSections = useMemo(() => {
    const allowed = new Set(getVisibleNav(currentUser?.role ?? null, null, unitSlugs, currentUser?.has_admin_access ?? undefined, navMemberships, headsProgramme).map(i => i.href))
    return NAV_SECTIONS
      .map(section => ({ ...section, items: section.items.filter(i => allowed.has(i.href)) }))
      .filter(section => section.items.length > 0)
  }, [currentUser?.role, currentUser?.has_admin_access, unitSlugs, navMemberships, headsProgramme])
  const filteredSections = filterNavigation(visibleSections, collapsed && !isMobile ? '' : search)
  const resultCount = filteredSections.reduce((count, section) => count + section.items.length, 0)

  const closed = collapsed && !isMobile

  return (
    <div
      className={cn(
        "hood dark relative flex h-full flex-col bg-hood pt-[var(--safe-top)] text-hood-foreground",
        // On a short phone it scrolls as one: the lower block stood still and left room for five pages.
        isMobile ? "w-full large-text:overflow-y-auto [@media(max-height:740px)]:overflow-y-auto" : closed ? "w-[4.75rem]" : "w-[min(14rem,30vw)]"
      )}
    >
      {/* The row beside the page's title strip */}
      <div className={cn("flex h-[68px] shrink-0 items-center", closed ? "justify-center" : "pl-3.5 pr-3")}>
        <Link
          href="/dashboard"
          aria-label={closed ? "TCN Protocol, Dashboard" : undefined}
          className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-md"
          onClick={isMobile ? onClose : undefined}
        >
          <span className="relative h-[46px] w-[46px] shrink-0">
            <Image src="/tcnp_logo.png" alt="" fill sizes="46px" className="crest object-contain" priority />
          </span>
          {!closed && (
            <span className="min-w-0">
              <span className="block truncate text-row">TCN Protocol</span>
              <span className="block truncate text-caption text-muted-foreground">Central Application</span>
            </span>
          )}
        </Link>
      </div>

      {!closed && <div className="shrink-0 px-4 pb-3 pt-1">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={searchInput} type="search" aria-label="Find a page" placeholder="Find a page" value={search}
            onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && search) { event.stopPropagation(); setSearch('') } }}
            className="h-11 bg-transparent pl-9 pr-11 [&::-webkit-search-cancel-button]:appearance-none" />
          {search && <button type="button" aria-label="Clear page search" onClick={() => { setSearch(''); searchInput.current?.focus() }} className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"><X aria-hidden="true" className="h-4 w-4" /></button>}
        </div>
        {search.trim() && <p role="status" className="px-1 pt-2 text-caption text-muted-foreground">{resultCount} {resultCount === 1 ? 'page' : 'pages'} found</p>}
      </div>}

      <nav aria-label="Main navigation" className={cn("sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 pl-5 pr-2 pt-1", isMobile && "large-text:flex-none large-text:overflow-visible [@media(max-height:740px)]:flex-none [@media(max-height:740px)]:overflow-visible")}>
        {filteredSections.length === 0 && <div className="py-6 text-body"><p className="font-bold">No matching pages</p><p className="mt-1 text-muted-foreground">Try a page or unit name, such as Training.</p><button type="button" className="mt-1 min-h-11 text-left text-primary-text underline underline-offset-4" onClick={() => { setSearch(''); searchInput.current?.focus() }}>Show all available pages</button></div>}
        {/* The route: one line past every page, with the marker at this one. */}
        <div className={cn("relative", filteredSections.length > 0 && "before:absolute before:bottom-3 before:left-1 before:top-2 before:w-0.5 before:bg-border")}>
          {filteredSections.map((section, sectionIndex) => (
            <div key={section.label}>
              {/* Out of sight when collapsed, but the group keeps its name. */}
              {closed && sectionIndex > 0 && <div className="h-3" aria-hidden="true" />}
              <h2
                id={`nav-section-${sectionId(section.label)}`}
                className={closed ? "sr-only" : cn("select-none pb-1 pl-[22px] text-caption text-muted-foreground", sectionIndex > 0 && "pt-3")}
              >
                {section.label}
              </h2>
              <ul aria-labelledby={`nav-section-${sectionId(section.label)}`}>
                {section.items.map(item => {
                  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
                  const isChat = item.href === "/chat"
                  const count = isChat ? unreadChat : item.name === "My Ops" ? unreadAssignments : 0
                  const mentioned = isChat && chatMention
                  const shown = isChat ? (count > 99 ? "99+" : count) : count > 9 ? "9+" : count
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={isActive ? 'page' : undefined}
                        aria-label={closed ? item.name : undefined}
                        onClick={isMobile ? onClose : undefined}
                        className={cn(
                          "relative flex items-center gap-2.5 rounded-lg py-1 pl-[22px] pr-2 text-row",
                          isMobile ? "min-h-11" : "min-h-[34px] [@media(pointer:coarse)]:min-h-11",
                          isActive
                            ? "font-extrabold text-hood-foreground before:absolute before:left-[-2px] before:top-1/2 before:mt-[-7px] before:h-3.5 before:w-3.5 before:rounded-full before:bg-marker before:shadow-[0_0_0_4px_hsl(var(--hood))]"
                            : "font-semibold text-hood-foreground/85 hover:text-hood-foreground active:bg-muted"
                        )}
                        title={closed ? item.name : undefined}
                      >
                        <span className="relative shrink-0">
                          <item.icon className="h-5 w-5" />
                          {closed && count > 0 && <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full border-2 border-hood bg-hood-foreground" aria-hidden="true" />}
                        </span>
                        {!closed && <span className="min-w-0 flex-1 truncate">{item.name}</span>}
                        {count > 0 && (
                          <span className={cn("shrink-0 text-caption font-bold tabular-nums text-muted-foreground", closed && "sr-only")}>
                            {mentioned && <span aria-label="You were mentioned" className="mr-0.5 text-hood-foreground">@</span>}
                            {shown}<span className="sr-only"> unread</span>
                          </span>
                        )}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
        {!closed && <p className="pl-[22px] pt-4 text-caption text-muted-foreground">Version {packageInfo.version}<br />&copy; {new Date().getFullYear()} TCNP</p>}
      </nav>

      {isMobile
        ? <div className="max-h-[50%] shrink-0 overflow-y-auto overscroll-contain pb-[var(--safe-bottom)] [@media(max-height:740px)]:max-h-none [@media(max-height:740px)]:overflow-visible"><MobileAccountActions userId={currentUser?.id} onClose={onClose} /></div>
        : (
          <div className={cn("shrink-0 border-t px-2.5 py-2", closed && "flex flex-col items-center")}>
            <button
              type="button"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
              className={cn("flex min-h-[34px] items-center gap-2.5 rounded-lg text-caption font-semibold text-muted-foreground hover:text-hood-foreground [@media(pointer:coarse)]:min-h-11", closed ? "w-11 justify-center" : "w-full px-3")}
            >
              <ChevronLeft className={cn("h-5 w-5 shrink-0", collapsed && "rotate-180")} aria-hidden="true" />
              {!collapsed && <span>Collapse menu</span>}
            </button>
            <AccountMenu look={closed ? "round" : "block"} />
          </div>
        )}
    </div>
  )
}
