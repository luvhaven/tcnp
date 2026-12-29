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
  ShieldAlert,
  Users,
  Volume2,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { cn } from "@/lib/utils"
import { commandGroups, type CommandIcon } from "@/lib/command-destinations"
import { formatLagosTime } from "@/lib/lagos-date"
import type { ActiveJourneySummary } from "@/lib/ops-monitor"

export type CommandStats = {
  journeys: ActiveJourneySummary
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

// The same tints the dashboard's stat cards use (components/ui/stat-card.tsx).
const TINTS = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary/10 text-primary",
  info: "bg-info/10 text-info",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
} as const
type Tint = keyof typeof TINTS

const ICON_TINT: Record<CommandIcon, Tint> = {
  map: "info",
  split: "primary",
  monitor: "success",
  flights: "info",
  journeys: "primary",
  incidents: "warning",
  equipment: "neutral",
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
const HEADING = "text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground"
const CARD = "rounded-2xl border bg-card shadow-xs"
// Lift only where a pointer can hover: a tapped card on a phone would stay lifted.
const LIFT = "transition-[border-color,box-shadow,transform] duration-base ease-out [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-primary/40 [@media(hover:hover)]:hover:shadow-elevation-md active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none"

function Figure({ value, className }: { value: number | undefined; className?: string }) {
  return (
    <span className={cn("stat-figure block text-3xl font-bold text-foreground sm:text-4xl", className)}>
      {value == null ? <span className="text-muted-foreground/50" aria-hidden="true">–</span> : value.toLocaleString()}
    </span>
  )
}

function StatBody({ label, value, hint, icon: Icon, tint, tone, dot, linked }: {
  label: string
  value: number | undefined
  hint?: string
  icon: LucideIcon
  tint: Tint
  tone?: string
  dot?: boolean
  /** Shows the arrow that says the card opens something. */
  linked?: boolean
}) {
  return (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10", TINTS[tint])} aria-hidden="true">
          <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
        </span>
        {linked && (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transition-none" aria-hidden="true" />
        )}
      </span>
      <Figure value={value} className={cn("mt-3", tone)} />
      <span className="mt-1 flex items-start gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
        {dot && <span className="mt-[0.4rem] h-1.5 w-1.5 shrink-0 sm:mt-[0.45rem] rounded-full bg-success" aria-hidden="true" />}
        {label}
      </span>
      {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
    </>
  )
}

// Top-aligned so the three figures stay on one line when a label wraps on a phone.
const STAT = cn(CARD, "flex min-h-[5.5rem] min-w-0 flex-col justify-start p-3 sm:p-5")
const STAT_LINK = cn(STAT, "group", LIFT, FOCUS)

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
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="command-now" className={cn("shrink-0", HEADING)}>Right now</h2>
          <p className={cn("text-right text-xs", statsStale ? "text-warning" : "text-muted-foreground")}>
            {statsStale
              ? stats ? "Couldn't refresh. Showing the last figures." : "Couldn't load. Trying again."
              : updatedAt
                ? `Updated ${formatLagosTime(updatedAt)}`
                : "Loading…"}
          </p>
          {/* Spoken only when a refresh fails: the time above changes every minute. */}
          <span className="sr-only" role="status">{statsStale ? "These figures could not be refreshed." : ""}</span>
        </div>
        {/* A live emergency is not one of the open incidents below: it comes first. */}
        <div role="alert">
          {brokenArrow.length > 0 && (
            <Link
              href="/operations-monitor"
              className={cn("mb-3 flex min-h-14 items-center gap-3 rounded-2xl bg-destructive px-4 py-3 text-destructive-foreground", FOCUS)}
            >
              <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Broken Arrow</span>
                <span className="block break-words text-sm">{brokenArrow.join(", ")}</span>
              </span>
              <span className="flex shrink-0 items-center gap-0.5 text-sm font-medium">Open monitor<ChevronRight className="h-4 w-4" aria-hidden="true" /></span>
            </Link>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-4 large-text:grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]">
          <Link href="/journeys" className={cn(STAT_LINK, statsStale && "border-warning/40")} aria-label={`Journeys under way: ${say(stats?.journeys.underWay)}, and ${say(stats?.journeys.planned)} planned. Open Journeys`}>
            <StatBody label="Journeys under way" value={stats?.journeys.underWay} hint={planned > 0 ? `and ${planned} planned` : undefined} icon={Route} tint="primary" linked />
          </Link>
          {canOpenOfficers ? (
            <Link href="/officers?status=online" className={cn(STAT_LINK, statsStale && "border-warning/40")} aria-label={`Officers online: ${say(stats?.onlineOfficers)}. View online officers`}>
              <StatBody label="Officers online" value={stats?.onlineOfficers} icon={Users} tint="success" dot linked />
            </Link>
          ) : (
            <div className={cn(STAT, statsStale && "border-warning/40")}>
              <StatBody label="Officers online" value={stats?.onlineOfficers} icon={Users} tint="success" dot />
            </div>
          )}
          <Link href="/incidents?status=open" className={cn(STAT_LINK, statsStale && "border-warning/40")} aria-label={`Open incidents: ${say(stats?.openIncidents)}. Open Incidents`}>
            <StatBody
              label="Open incidents"
              value={stats?.openIncidents}
              icon={AlertTriangle}
              tint={openIncidents > 0 ? "warning" : "neutral"}
              tone={openIncidents > 0 ? "text-warning" : undefined}
              linked
            />
          </Link>
        </div>

        {openIncidents > 0 && (
          <Link
            href="/incidents?status=open"
            className={cn(
              "mt-3 flex min-h-12 items-center gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm transition-colors hover:bg-warning/15",
              FOCUS,
            )}
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="min-w-0 flex-1 font-medium text-foreground">
              {openIncidents === 1 ? "1 incident is open" : `${openIncidents} incidents are open`}
            </span>
            <span className="flex shrink-0 items-center gap-0.5 font-medium text-warning">
              Review<ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </Link>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {groups.map((group) => (
          <nav key={group.id} aria-labelledby={`command-${group.id}`}>
            <h2 id={`command-${group.id}`} className={cn("mb-3", HEADING)}>{group.title}</h2>
            <ul className="space-y-3">
              {group.items.map((item) => {
                const Icon = ICONS[item.icon]
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(CARD, "group flex min-h-16 items-center gap-3 p-3 sm:gap-4 sm:p-4", LIFT, FOCUS)}
                    >
                      <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", TINTS[ICON_TINT[item.icon]])} aria-hidden="true">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-foreground">{item.title}</span>
                        <span className="mt-0.5 block text-xs leading-snug text-muted-foreground sm:text-sm">{item.detail}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transition-none" aria-hidden="true" />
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
