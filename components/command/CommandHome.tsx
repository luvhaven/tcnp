"use client"

import Link from "next/link"
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  Columns2,
  MapPin,
  Plane,
  Plus,
  Radar,
  Route,
  Volume2,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { cn } from "@/lib/utils"
import { commandGroups, type CommandIcon } from "@/lib/command-destinations"

export type CommandStats = {
  activeJourneys: number
  onlineOfficers: number
  openIncidents: number
}

const ICONS: Record<CommandIcon, LucideIcon> = {
  map: MapPin,
  split: Columns2,
  monitor: Activity,
  flights: Plane,
  journeys: Route,
  incidents: AlertTriangle,
  equipment: Volume2,
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

function Figure({ value, className }: { value: number | undefined; className?: string }) {
  return (
    <span className={cn("block text-3xl font-semibold tabular-nums tracking-tight text-foreground sm:text-4xl", className)}>
      {value == null ? <span className="text-muted-foreground/50" aria-hidden="true">–</span> : value.toLocaleString()}
    </span>
  )
}

function StatBody({ label, value, tone, dot }: { label: string; value: number | undefined; tone?: string; dot?: boolean }) {
  return (
    <>
      <Figure value={value} className={tone} />
      <span className="mt-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
        {dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />}
        {label}
      </span>
    </>
  )
}

// Top-aligned so the three figures stay on one line when a label wraps on a phone.
const STAT = "flex min-h-[5.5rem] flex-col justify-start px-3 py-4 sm:px-5"
const STAT_LINK = cn(STAT, "transition-colors hover:bg-muted/50", FOCUS, "focus-visible:ring-inset focus-visible:ring-offset-0")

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
  const openIncidents = stats?.openIncidents ?? 0
  const say = (value: number | undefined) => (value == null ? "loading" : String(value))

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 page-enter">
      {/* asChild keeps the action a single link: a <button> inside an <a> is
          invalid HTML and gives keyboard users two stops. */}
      <PageHeader
        icon={Radar}
        title="Command Centre"
        description="What is happening now, and where to go next."
        actions={
          <Button asChild className="min-h-11 w-full sm:w-auto">
            <Link href="/journeys"><Plus aria-hidden="true" />Plan journey</Link>
          </Button>
        }
      />

      <section aria-labelledby="command-now">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 id="command-now" className="shrink-0 text-sm font-semibold text-foreground">Right now</h2>
          <p className={cn("text-right text-xs", statsStale ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")} role="status">
            {statsStale
              ? stats ? "Couldn't refresh. Showing the last figures." : "Couldn't load. Trying again."
              : updatedAt
                ? `Updated ${updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                : "Loading…"}
          </p>
        </div>
        <div className={cn(
          "grid grid-cols-3 divide-x divide-border overflow-hidden rounded-xl border bg-card",
          statsStale && "border-amber-500/40",
        )}>
          <Link href="/journeys" className={STAT_LINK} aria-label={`Active journeys: ${say(stats?.activeJourneys)}. Open Journeys`}>
            <StatBody label="Active journeys" value={stats?.activeJourneys} />
          </Link>
          {canOpenOfficers ? (
            <Link href="/officers?status=online" className={STAT_LINK} aria-label={`Officers online: ${say(stats?.onlineOfficers)}. View online officers`}>
              <StatBody label="Officers online" value={stats?.onlineOfficers} dot />
            </Link>
          ) : (
            <div className={STAT}>
              <StatBody label="Officers online" value={stats?.onlineOfficers} dot />
            </div>
          )}
          <Link href="/incidents?status=open" className={STAT_LINK} aria-label={`Open incidents: ${say(stats?.openIncidents)}. Open Incidents`}>
            <StatBody label="Open incidents" value={stats?.openIncidents} tone={openIncidents > 0 ? "text-amber-600 dark:text-amber-400" : undefined} />
          </Link>
        </div>

        {openIncidents > 0 && (
          <Link
            href="/incidents?status=open"
            className={cn(
              "mt-3 flex min-h-12 items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm transition-colors hover:bg-amber-500/15",
              FOCUS,
            )}
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span className="min-w-0 flex-1 font-medium text-foreground">
              {openIncidents === 1 ? "1 incident is open" : `${openIncidents} incidents are open`}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 font-medium text-amber-700 dark:text-amber-300">
              Review<ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </Link>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {groups.map((group) => (
          <nav key={group.id} aria-labelledby={`command-${group.id}`}>
            <h2 id={`command-${group.id}`} className="mb-2 text-sm font-semibold text-foreground">{group.title}</h2>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border bg-card">
              {group.items.map((item) => {
                const Icon = ICONS[item.icon]
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn("group flex min-h-16 items-center gap-3 px-3 py-3 transition-colors hover:bg-muted/50 sm:px-4", FOCUS, "focus-visible:ring-inset focus-visible:ring-offset-0")}
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground/70 transition-colors group-hover:bg-primary/10 group-hover:text-primary" aria-hidden="true">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">{item.title}</span>
                        <span className="block text-xs leading-snug text-muted-foreground sm:text-sm">{item.detail}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        ))}
      </div>
    </div>
  )
}
