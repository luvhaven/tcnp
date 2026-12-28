"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { Skeleton } from "@/components/ui/skeleton"
import { OFFICER_PRESENCE_REFRESH_MS } from "@/lib/presence"

type OnlineOfficer = {
  id: string
  full_name: string | null
  photo_url: string | null
  oscar: string | null
  team: string | null
}

// Shown before "Show all"; keeps the card short on a phone.
const COLLAPSED_COUNT = 3

function initials(name?: string | null) {
  if (!name?.trim()) return "??"
  const parts = name.trim().split(/\s+/)
  return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
}

function teamLabel(team: string | null) {
  return team ? `Team ${team.charAt(0).toUpperCase()}${team.slice(1)}` : null
}

/**
 * Who has the app open right now, for every officer's dashboard.
 *
 * One small request when the dashboard opens, then once a minute only while
 * the tab is on screen (React Query pauses the interval in the background),
 * so it adds no always-on polling. `refreshKey` ties it to the page's
 * Refresh button.
 */
export function OnlineNow({ currentUserId, refreshKey = 0 }: { currentUserId: string | null; refreshKey?: number }) {
  const [expanded, setExpanded] = useState(false)

  const { data: officers, isError } = useQuery({
    queryKey: ["online-now", refreshKey],
    queryFn: async () => {
      const res = await fetch("/api/officers/online", { cache: "no-store" })
      if (!res.ok) throw new Error("Could not load who is online")
      const body = await res.json()
      return (body.officers ?? []) as OnlineOfficer[]
    },
    enabled: !!currentUserId,
    refetchInterval: OFFICER_PRESENCE_REFRESH_MS,
    refetchIntervalInBackground: false,
    staleTime: OFFICER_PRESENCE_REFRESH_MS / 2,
    placeholderData: previous => previous,
    retry: 1,
  })

  if (!currentUserId) return null

  // The viewer is online by definition; list them first as "You".
  const list = officers
    ? [...officers].sort((a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId))
    : []
  const visible = expanded ? list : list.slice(0, COLLAPSED_COUNT)

  return (
    <Section
      title="Officers online"
      count={officers ? list.length : null}
      actions={list.length > COLLAPSED_COUNT && (
        <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded} className="-my-1.5 inline-flex min-h-11 min-w-11 items-center justify-end text-row text-primary-text">
          {expanded ? "Show fewer" : `All ${list.length}`}
        </button>
      )}
    >
      {!officers && !isError ? (
        <div role="status" className="space-y-2">
          <Skeleton className="h-[60px] w-full rounded-xl" />
          <span className="sr-only">Loading who is online</span>
        </div>
      ) : !officers ? (
        <p className="rounded-xl bg-card px-4 py-3 text-body text-card-foreground">Could not load who is online. It will try again shortly.</p>
      ) : list.length === 0 ? (
        <p className="rounded-xl bg-card px-4 py-3 text-body text-card-foreground">Nobody else is online right now.</p>
      ) : (
        <Rows aria-label="Officers with the app open in the last few minutes">
          {visible.map(officer => (
            <Row
              key={officer.id}
              leading={(
                <Avatar className="h-10 w-10 shrink-0">
                  {officer.photo_url && <AvatarImage src={officer.photo_url} alt="" />}
                  <AvatarFallback className="text-caption font-bold">{initials(officer.full_name)}</AvatarFallback>
                </Avatar>
              )}
              title={<>{officer.full_name || "Officer"}{officer.id === currentUserId && <span className="font-normal text-muted-foreground"> (you)</span>}</>}
              detail={[officer.oscar, teamLabel(officer.team)].filter(Boolean).join(", ") || null}
            />
          ))}
        </Rows>
      )}
    </Section>
  )
}
