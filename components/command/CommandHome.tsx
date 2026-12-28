"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { AlertTriangle, ChevronRight, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CallSignGlyph } from "@/components/route/CallSignGlyph"
import { PageHood } from "@/components/route/PageHood"
import { cn } from "@/lib/utils"
import { commandGroups } from "@/lib/command-destinations"
import { formatLagosTime } from "@/lib/lagos-date"
import type { ActiveJourneySummary } from "@/lib/ops-monitor"

export type CommandStats = {
  journeys: ActiveJourneySummary
  onlineOfficers: number
  openIncidents: number
}

const HEADING = "min-w-0 text-[1.0625rem] font-extrabold leading-[1.375rem]"
const SECOND = "block break-words text-[0.875rem] leading-[1.125rem] text-muted-foreground"
const PANEL = "min-w-0 overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]"
const OPENS = "hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]"

/** One of the three figures: the number, then what it counts. A row on a phone, a column on a wide screen. */
const FACT = "flex min-h-[60px] min-w-0 items-center gap-3 px-3.5 py-2.5 sm:px-5 sm:py-4"

function FactBody({ label, value, hint, linked }: { label: string; value: number | undefined; hint?: string; linked?: boolean }) {
  return (
    <>
      <span className="min-w-[2.5rem] shrink-0 text-[1.5rem] font-extrabold leading-[1.875rem] tabular-nums">
        {value == null ? <span className="text-muted-foreground" aria-hidden="true">–</span> : value.toLocaleString()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-row">{label}</span>
        {hint && <span className={SECOND}>{hint}</span>}
      </span>
      {linked && <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
    </>
  )
}

/** The title strip, the same while the page loads, fails or refuses. */
export function CommandHood({ description, actions }: { description?: ReactNode; actions?: ReactNode }) {
  return <PageHood title="Command Centre" description={description} actions={actions} />
}

/**
 * The Command Centre screen, without its data or its access check
 * (app/(dashboard)/command/page.tsx owns both). Three things, in the order an
 * officer needs them: what is happening now, what needs attention, where to go.
 */
export default function CommandHome({
  stats,
  statsStale,
  updatedAt,
  canOpenLiveMap,
  canOpenOfficers,
}: {
  /** null until the first read answers. */
  stats: CommandStats | null
  /** The last refresh failed; `stats` holds the last good figures, if any. */
  statsStale: boolean
  updatedAt: Date | null
  canOpenLiveMap: boolean
  /** The officer directory is for platform administrators only. */
  canOpenOfficers: boolean
}) {
  const groups = commandGroups(canOpenLiveMap)
  const brokenArrow = stats?.journeys.brokenArrow ?? []
  const planned = stats?.journeys.planned ?? 0
  const say = (value: number | undefined) => (value == null ? "loading" : String(value))

  return (
    <>
      {/* asChild keeps the action a single link: a <button> inside an <a> is
          invalid HTML and gives keyboard users two stops. */}
      <CommandHood
        actions={
          <Button asChild>
            <Link href="/journeys"><Plus aria-hidden="true" />Plan journey</Link>
          </Button>
        }
      />

      <section aria-labelledby="command-now">
        <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 nav:px-0">
          <h2 id="command-now" className={HEADING}>Right now</h2>
          <p className={cn("flex items-center gap-2 text-caption", statsStale ? "font-semibold text-warning-text" : "text-muted-foreground")}>
            {statsStale && <AlertTriangle className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
            {statsStale
              ? stats ? "Couldn't refresh. Showing the last figures." : "Couldn't load. Trying again."
              : updatedAt
                ? `Updated ${formatLagosTime(updatedAt)}`
                : "Loading…"}
          </p>
          {/* Spoken only when a refresh fails: the time above changes every minute. */}
          <span className="sr-only" role="status">{statsStale ? "These figures could not be refreshed." : ""}</span>
        </div>
        {/* A live emergency is not one of the open incidents below: it comes
            first. While the red band at the top is up, it says this already,
            unless there is more than one: the band may be about another. */}
        <div role="alert">
          {brokenArrow.length > 0 && (
            <Link
              href="/operations-monitor"
              className={cn(
                "mb-3 flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-destructive px-3.5 py-2.5 text-destructive-foreground sm:px-5",
                brokenArrow.length === 1 && "[html[data-emergency]_&]:hidden",
              )}
            >
              <CallSignGlyph sign="broken_arrow" white width={52} />
              <span className="min-w-0 flex-[1_1_9rem]">
                <span className="block text-[1.0625rem] font-extrabold leading-[1.375rem]">Broken Arrow</span>
                <span className="block break-words text-row font-normal">{brokenArrow.join(", ")}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-row">Open monitor<ChevronRight className="h-5 w-5" aria-hidden="true" /></span>
            </Link>
          )}
        </div>
        <div className={cn(PANEL, "divide-y divide-border sm:grid sm:grid-cols-3 sm:divide-x sm:divide-y-0")}>
          <Link href="/journeys" className={cn(FACT, OPENS)} aria-label={`Journeys under way: ${say(stats?.journeys.underWay)}, and ${say(stats?.journeys.planned)} planned. Open Journeys`}>
            <FactBody label="Journeys under way" value={stats?.journeys.underWay} hint={planned > 0 ? `and ${planned} planned` : undefined} linked />
          </Link>
          {canOpenOfficers ? (
            <Link href="/officers?status=online" className={cn(FACT, OPENS)} aria-label={`Officers online: ${say(stats?.onlineOfficers)}. View online officers`}>
              <FactBody label="Officers online" value={stats?.onlineOfficers} linked />
            </Link>
          ) : (
            <div className={FACT}>
              <FactBody label="Officers online" value={stats?.onlineOfficers} />
            </div>
          )}
          <Link href="/incidents?status=open" className={cn(FACT, OPENS)} aria-label={`Open incidents: ${say(stats?.openIncidents)}. Open Incidents`}>
            <FactBody label="Open incidents" value={stats?.openIncidents} hint={stats && stats.openIncidents > 0 ? "Review them" : undefined} linked />
          </Link>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2 lg:gap-4">
        {groups.map((group) => (
          <nav key={group.id} aria-labelledby={`command-${group.id}`}>
            <h2 id={`command-${group.id}`} className={cn("mb-2 px-2 nav:px-0", HEADING)}>{group.title}</h2>
            <ul className={PANEL}>
              {group.items.map((item) => (
                <li key={item.href} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                  <Link href={item.href} className={cn("flex min-h-16 items-center gap-3 px-3.5 py-2.5", OPENS)}>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-row">{item.title}</span>
                      <span className={cn("mt-0.5", SECOND)}>{item.detail}</span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </>
  )
}
