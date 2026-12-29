"use client"

import { useMemo } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu } from "lucide-react"
import { cn } from "@/lib/utils"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useHeadedProgrammes } from "@/hooks/useHeadedProgrammes"
import { useMyUnitMemberships } from "@/hooks/useUnitAccess"
import { memberUnitSlugs } from "@/lib/unit-access"
import { useUnreadChatCount } from "@/hooks/useUnreadChatCount"
import { useChatUnreadRooms } from "@/hooks/useChatUnreadRooms"
import { anyMention } from "@/lib/chat-unread-rooms"
import { useUnreadAssignments } from "@/hooks/useUnreadAssignments"
import { ALL_NAV, getVisibleNav } from "@/components/layout/nav-config"

/** The destinations worth a thumb-reach slot, in tab order. Everything else lives under "More". */
const TAB_HREFS = ["/dashboard", "/my-operations", "/chat", "/incidents"] as const

const SHORT_LABELS: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/my-operations": "My Ops",
  "/chat": "Chat",
  "/incidents": "Incidents",
}

// Equal shares, except on the narrowest phones: there a fifth of the screen is
// less than "Dashboard" needs, so each tab takes what its word asks for.
const CELL = "flex min-w-0 flex-1 [@media(max-width:359px)]:flex-auto"
// Five words share the width of a phone: with large text they grow only as far as they fit whole.
const TAB = "relative flex min-w-0 flex-1 flex-col items-center justify-end gap-1 pb-1.5 text-caption large-text:text-[length:min(0.875rem,max(14px,3.9vw))] font-semibold tracking-[-0.02em] text-muted-foreground active:bg-muted focus-visible:outline-offset-[-3px]"
/** A piece of the route along the top edge, with the marker over this tab. */
const CHOSEN = "font-extrabold text-foreground before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-foreground after:absolute after:left-1/2 after:top-[-5px] after:ml-[-6px] after:h-3 after:w-3 after:rounded-full after:bg-marker after:shadow-[0_0_0_3px_hsl(var(--card))]"

type BottomNavProps = {
  /** Opens the existing sidebar drawer. */
  onOpenMore: () => void
  moreOpen: boolean
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * Phone-only tab bar (hidden from the `nav` breakpoint up, where the sidebar
 * is always visible). Tabs are filtered with the sidebar's own getVisibleNav and
 * the same memberships, so a user never sees a tab here that their sidebar hides.
 *
 * Its height is `--bottom-nav-h` (globals.css), which main's bottom padding
 * and the FloatingStack offset both read, so nothing hides behind it.
 */
export function BottomNav({ onOpenMore, moreOpen }: BottomNavProps) {
  const pathname = usePathname() ?? ""
  // The sidebar's own memberships query (shared cache), so both navs agree.
  const { data: currentUser } = useCurrentUser()
  const { memberships, isLoading: membershipsLoading, loadFailed: membershipsFailed } = useMyUnitMemberships()
  const headsProgramme = useHeadedProgrammes().size > 0
  const unitSlugs = useMemo(() => memberUnitSlugs(memberships), [memberships])
  // Approvals follows head MEMBERSHIP (approvals/page.tsx). Until the rows are
  // read (or if the read failed) pass none, so headship falls back to the
  // head role exactly as that page does, instead of hiding the link.
  const navMemberships = membershipsLoading || membershipsFailed ? undefined : memberships
  const { count: unreadChat } = useUnreadChatCount()
  const mentioned = anyMention(useChatUnreadRooms())
  const { count: unreadAssignments } = useUnreadAssignments()

  const tabs = useMemo(() => {
    const allowed = new Set(
      getVisibleNav(currentUser?.role ?? null, null, unitSlugs, currentUser?.has_admin_access ?? undefined, navMemberships, headsProgramme).map((item) => item.href)
    )
    return TAB_HREFS.filter((href) => allowed.has(href))
      .map((href) => ALL_NAV.find((item) => item.href === href))
      .filter((item): item is (typeof ALL_NAV)[number] => Boolean(item))
  }, [currentUser?.role, currentUser?.has_admin_access, unitSlugs, navMemberships, headsProgramme])

  const badgeFor = (href: string) => {
    if (href === "/chat" && unreadChat > 0) return `${mentioned ? "@" : ""}${unreadChat > 99 ? "99+" : unreadChat}`
    if (href === "/my-operations" && unreadAssignments > 0) return unreadAssignments > 9 ? "9+" : String(unreadAssignments)
    return null
  }

  // A page that is not one of the tabs was reached through More.
  const elsewhere = tabs.length > 0 && !tabs.some(({ href }) => isActive(pathname, href))

  return (
    <nav
      aria-label="Primary"
      className="bottom-nav fixed inset-x-0 bottom-0 z-30 bg-card shadow-[inset_0_2px_0_hsl(var(--border))] [--sf:var(--card)] nav:hidden"
    >
      <ul className="mx-auto flex h-16 max-w-lg items-stretch px-1">
        {tabs.map(({ href, name, icon: Icon }) => {
          const active = !moreOpen && isActive(pathname, href)
          const badge = badgeFor(href)
          return (
            <li key={href} className={CELL}>
              <Link
                href={href}
                aria-current={isActive(pathname, href) ? "page" : undefined}
                aria-label={badge ? `${name}, ${badge.replace("@", "")} unread${badge.startsWith("@") ? ", you were mentioned" : ""}` : undefined}
                className={cn(TAB, active && CHOSEN)}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {badge && (
                  <span
                    aria-hidden="true"
                    // Starts right of the icon's middle and grows outwards on one
                    // line, above the word, so "@15" never covers either. On the
                    // chosen tab it also stands clear of the marker.
                    className={cn("absolute left-1/2 top-1 h-5 whitespace-nowrap rounded-full bg-foreground px-1.5 text-caption font-extrabold leading-5 text-card shadow-[0_0_0_2px_hsl(var(--card))]", active ? "ml-[9px]" : "ml-[3px]")}
                  >
                    {badge}
                  </span>
                )}
                <span className="max-w-full truncate">{SHORT_LABELS[href] ?? name}</span>
              </Link>
            </li>
          )
        })}
        <li className={CELL}>
          <button
            type="button"
            onClick={onOpenMore}
            aria-expanded={moreOpen}
            aria-controls="app-sidebar-drawer"
            className={cn(TAB, (moreOpen || elsewhere) && CHOSEN)}
          >
            <Menu className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>More</span>
          </button>
        </li>
      </ul>
    </nav>
  )
}
