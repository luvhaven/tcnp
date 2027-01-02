"use client"

import { useState } from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Loader2, MessageSquare, Phone, PhoneOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { OFFICER_PRESENCE_REFRESH_MS } from "@/lib/presence"

type OnlineOfficer = {
  id: string
  full_name: string | null
  photo_url: string | null
  oscar: string | null
  team: string | null
}

// Shown before "Show all"; keeps the card short on a phone.
const COLLAPSED_COUNT = 12

function initials(name?: string | null) {
  if (!name?.trim()) return "??"
  const parts = name.trim().split(/\s+/)
  return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
}

function teamLabel(team: string | null) {
  return team ? `Team ${team.charAt(0).toUpperCase()}${team.slice(1)}` : null
}

const CHIP = "flex min-h-11 max-w-full items-center gap-2 rounded-full border bg-background py-1 pl-1 pr-3"
const ACTION = "flex min-h-14 min-w-[4.5rem] flex-col items-center justify-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium"
const ACTION_LIVE = "transition-colors hover:border-primary/50 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"

/**
 * One officer as a button that offers Message and Call.
 *
 * The list carries no phone numbers. This officer's number is asked for when
 * they are tapped, so Call is a plain phone link by the time it is pressed: a
 * phone may refuse a call that only starts after a wait.
 */
function OfficerActions({ officer, name, children }: { officer: OnlineOfficer; name: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const { data: phone, isPending, error } = useQuery({
    queryKey: ["online-officer-phone", officer.id],
    queryFn: async () => {
      const res = await fetch(`/api/officers/online/${officer.id}/phone`, { cache: "no-store" })
      if (res.status === 404) throw new Error(`${name} is no longer online.`)
      if (!res.ok) throw new Error("The number could not be loaded. Close this and tap again.")
      const body = await res.json()
      return (typeof body.phone === "string" && body.phone) || null
    },
    enabled: open,
    staleTime: 5 * 60_000,
    retry: 1,
  })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Message or call ${name}`} className={`${CHIP} text-left ${ACTION_LIVE}`}>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-44 p-3">
        <p className="mb-2 truncate text-xs font-semibold">{name}</p>
        <div className="flex gap-2">
          <Link href={`/chat?mention=${officer.id}`} aria-label={`Message ${name} in the programme chat`} className={`${ACTION} ${ACTION_LIVE}`}>
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
            Message
          </Link>
          {phone ? (
            <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${name}`} onClick={() => setOpen(false)} className={`${ACTION} ${ACTION_LIVE}`}>
              <Phone className="h-5 w-5" aria-hidden="true" />
              Call
            </a>
          ) : (
            <span aria-disabled="true" className={`${ACTION} text-muted-foreground opacity-60`}>
              {isPending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <PhoneOff className="h-5 w-5" aria-hidden="true" />}
              Call
            </span>
          )}
        </div>
        {!phone && !isPending && (
          <p role="status" className="mt-2 max-w-44 text-xs text-muted-foreground">
            {error ? error.message : "No phone number on record."}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Who has the app open right now, for every officer's dashboard.
 *
 * One small request when the dashboard opens, then once a minute only while
 * the tab is on screen (React Query pauses the interval in the background),
 * so it adds no always-on polling. `refreshKey` ties it to the page's
 * Refresh button.
 *
 * Tapping anyone else offers Message and Call. Message opens the programme
 * chat with them mentioned, ready to be written to; only their id goes in the
 * address, never a name. Call dials their number.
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
  const hidden = list.length - visible.length

  return (
    <section className="rounded-2xl border bg-card overflow-hidden" aria-labelledby="online-now-heading">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
        <div>
          <h2 id="online-now-heading" className="flex items-center gap-2 text-sm font-semibold">
            <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
            Online now
            {officers && (
              <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                {list.length}
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Officers with the app open in the last few minutes. Tap a name to message or call them.</p>
        </div>
        {(hidden > 0 || expanded) && list.length > COLLAPSED_COUNT && (
          <Button variant="ghost" size="sm" className="min-h-11 shrink-0 text-xs text-muted-foreground hover:text-foreground" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}>
            {expanded ? "Show fewer" : `Show all ${list.length}`}
          </Button>
        )}
      </div>

      <div className="px-5 py-4">
        {!officers && !isError ? (
          <div className="flex flex-wrap gap-2" aria-hidden="true">
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-11 w-36 rounded-full skeleton" />)}
          </div>
        ) : !officers ? (
          <p className="text-sm text-muted-foreground">Could not load who is online. It will try again shortly.</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody else is online right now.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {visible.map(officer => {
              const isMe = officer.id === currentUserId
              const detail = [officer.oscar, teamLabel(officer.team)].filter(Boolean).join(" · ")
              const chip = (
                <>
                  <span className="relative shrink-0">
                    <Avatar className="h-8 w-8">
                      {officer.photo_url && <AvatarImage src={officer.photo_url} alt="" />}
                      <AvatarFallback className="text-[11px]">{initials(officer.full_name)}</AvatarFallback>
                    </Avatar>
                    <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-success" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium leading-tight">
                      {officer.full_name || "Officer"}{isMe && <span className="text-muted-foreground"> (you)</span>}
                    </span>
                    {detail && <span className="block truncate text-[11px] leading-tight text-muted-foreground">{detail}</span>}
                  </span>
                </>
              )
              return (
                <li key={officer.id} className="max-w-full">
                  {isMe || !officer.full_name ? <div className={CHIP}>{chip}</div> : (
                    <OfficerActions officer={officer} name={officer.full_name}>{chip}</OfficerActions>
                  )}
                </li>
              )
            })}
            {hidden > 0 && (
              <li>
                <button type="button" onClick={() => setExpanded(true)} className="flex min-h-11 items-center rounded-full border border-dashed px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
                  +{hidden} more
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </section>
  )
}
