"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { motion } from "framer-motion"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { createClient } from "@/lib/supabase/client"
import { CountUp } from "@/components/ui/count-up"
import PapaFlightMonitor from "@/components/aviation/PapaFlightMonitor"
import CommandFlightMap from "@/components/aviation/CommandFlightMap"
import {
  Radar,
  Route,
  MapPin,
  Activity,
  Volume2,
  ArrowRight,
  ShieldCheck,
  Radio,
  AlertTriangle,
  Plus,
  Columns2,
} from "lucide-react"

// ─── Singleton client ───
const supabase = createClient()

type CommandStats = {
  activeJourneys: number
  onlineOfficers: number
  openIncidents: number
}

const MODULES = [
  {
    name: "Journeys",
    href: "/journeys",
    icon: Route,
    tag: "Convoy Ops",
    description: "Plan and coordinate Papa movements with real-time call-sign progress.",
    accent: "from-orange-500/20 via-orange-500/10 to-transparent text-orange-500 border-orange-500/20 hover:border-orange-500/40",
    iconBg: "bg-orange-500/10 text-orange-500",
  },
  {
    name: "Live Tracking",
    href: "/tracking/live",
    icon: MapPin,
    tag: "GPS Map",
    description: "Real-time officer positions, convoy movements, and arrival telemetry.",
    accent: "from-emerald-500/20 via-emerald-500/10 to-transparent text-emerald-500 border-emerald-500/20 hover:border-emerald-500/40",
    iconBg: "bg-emerald-500/10 text-emerald-500",
  },
  {
    name: "Operations Monitor",
    href: "/operations-monitor",
    icon: Activity,
    tag: "Mission Control",
    description: "Full situational overview of active operations, convoys, and assignments.",
    accent: "from-sky-500/20 via-sky-500/10 to-transparent text-sky-500 border-sky-500/20 hover:border-sky-500/40",
    iconBg: "bg-sky-500/10 text-sky-500",
  },
  {
    name: "Echo & Equipment",
    href: "/echo",
    icon: Volume2,
    tag: "Readiness",
    description: "Equipment logistics, AV readiness briefings, and pre-op equipment checklists.",
    accent: "from-primary/20 via-primary/10 to-transparent text-primary border-primary/20 hover:border-primary/40",
    iconBg: "bg-primary/10 text-primary",
  },
]

import { canAccessCommandCentre, canViewLiveTracking, isPlatformAdministrator } from "@/lib/utils"
import { OFFICER_ONLINE_WINDOW_MS, OFFICER_PRESENCE_REFRESH_MS } from "@/lib/presence"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { ErrorState } from "@/components/ui/error-state"

const STAT_TILE = "flex min-h-[4.5rem] items-center justify-between gap-3 rounded-xl bg-background/80 backdrop-blur-sm border border-border/60 px-3 py-3 shadow-sm sm:px-4 sm:py-3.5"
const STAT_TILE_LINK = `${STAT_TILE} transition-colors hover:border-primary/40 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`

function OfficersOnlineTile({ value }: { value: number | null }) {
  return (
    <>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
          <p className="text-[11px] font-semibold uppercase leading-tight text-muted-foreground sm:tracking-wider">Officers Online</p>
        </div>
        <p className="text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400 mt-0.5">
          {value != null ? <CountUp value={value} /> : "—"}
        </p>
      </div>
      <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:flex bg-emerald-500/10 text-emerald-500">
        <ShieldCheck className="h-5 w-5" aria-hidden="true" />
      </div>
    </>
  )
}

export default function CommandPage() {
  const { data: currentUser, isLoading: userLoading, isError: clearanceUnknown, refetch: refetchCurrentUser, isFetching: refetchingUser } = useCurrentUser()
  const hasAccess = Boolean(currentUser && canAccessCommandCentre(currentUser.role, null, currentUser.has_admin_access))
  const canOpenOfficers = isPlatformAdministrator(currentUser?.role, currentUser?.has_admin_access)
  // Same check /tracking/live applies, so no tile or button here bounces.
  const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
  const modules = MODULES.filter((mod) => mod.href !== "/tracking/live" || canOpenLiveMap)
  // null = not loaded yet; a failed refresh keeps the last good numbers and flags them.
  const [stats, setStats] = useState<CommandStats | null>(null)
  const [statsStale, setStatsStale] = useState(false)

  useEffect(() => {
    if (!hasAccess) return
    const load = async () => {
      try {
        const onlineSince = new Date(Date.now() - OFFICER_ONLINE_WINDOW_MS).toISOString()
        const [journeys, officers, incidents] = await Promise.all([
          supabase.from("journeys").select("id", { count: "exact", head: true }).not("status", "in", "(completed,cancelled)").or("is_deleted.is.null,is_deleted.eq.false"),
          supabase.from("users").select("id", { count: "exact", head: true }).gte("last_seen", onlineSince).eq("is_online", true).eq("is_active", true).eq("activation_status", "active").eq("is_directory_hidden", false),
          supabase.from("incidents").select("id", { count: "exact", head: true }).not("status", "in", "(resolved,closed)"),
        ])
        const failed = journeys.error || officers.error || incidents.error
        if (failed) throw failed
        setStats({
          activeJourneys: journeys.count ?? 0,
          onlineOfficers: officers.count ?? 0,
          openIncidents: incidents.count ?? 0,
        })
        setStatsStale(false)
      } catch (err) {
        console.warn("Command stats load failed:", err)
        setStatsStale(true)
      }
    }
    void load()
    const timer = setInterval(() => void load(), OFFICER_PRESENCE_REFRESH_MS)
    return () => clearInterval(timer)
  }, [hasAccess])

  if (userLoading) {
    return (
      <div className="space-y-6 page-enter">
        <div className="h-44 rounded-2xl skeleton" />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="h-40 rounded-2xl skeleton" />
          <div className="h-40 rounded-2xl skeleton" />
        </div>
      </div>
    )
  }

  // Same reasoning as Live Tracking: a profile read that never answered is
  // not a clearance decision, so do not render one.
  if (clearanceUnknown) {
    return (
      <ErrorState
        className="h-[60vh]"
        title="We couldn't confirm your clearance"
        description="The Command Centre needs your profile, and it did not load. Check your connection and try again."
        onRetry={() => { void refetchCurrentUser() }}
        retrying={refetchingUser}
      />
    )
  }

  if (!hasAccess) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center p-8 text-center animate-in fade-in zoom-in-95 duration-500">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/10 text-red-500">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-bold tracking-tight">Command Clearance Required</h2>
        <p className="mt-2 max-w-md text-muted-foreground text-sm">
          Access to the Command Centre is restricted exclusively to Admin and Command roles.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6 page-enter">
      {/* Header with Glassmorphism & Live Pulse */}
      <div className="relative overflow-hidden rounded-2xl border bg-gradient-to-br from-card via-card/95 to-background p-6 shadow-sm">
        <div className="absolute -right-12 -top-12 h-56 w-56 rounded-full bg-orange-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -left-12 -bottom-12 h-56 w-56 rounded-full bg-sky-500/10 blur-3xl pointer-events-none" />

        {/* asChild keeps each action a single link. A <button> nested inside an
            <a> is invalid HTML and gave keyboard users two stops per action. */}
        <PageHeader
          className="relative z-10"
          icon={Radar}
          title="Command Centre"
          badge={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-overline uppercase text-emerald-600 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" aria-hidden="true" />
              Live ops
            </span>
          }
          description="Central mission control for convoys, telemetry, operational monitoring, and field safety."
          actions={
            <>
              <Button asChild>
                <Link href="/journeys"><Plus aria-hidden="true" />Plan Journey</Link>
              </Button>
              {canOpenLiveMap && (
                <Button asChild variant="outline">
                  <Link href="/command/watch?from=command"><Columns2 aria-hidden="true" />Monitor + Map</Link>
                </Button>
              )}
              {canOpenLiveMap && (
                <Button asChild variant="outline">
                  <Link href="/tracking/live"><Radio className="text-emerald-500" aria-hidden="true" />Live Map</Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href="/incidents"><AlertTriangle aria-hidden="true" />Incidents</Link>
              </Button>
            </>
          }
        />

        {statsStale && (
          <p role="status" className="relative z-10 mt-4 text-xs text-amber-600 dark:text-amber-400">
            Live figures couldn&apos;t refresh{stats ? ' — showing the last known values' : ''}. Retrying automatically.
          </p>
        )}
        {/* Live telemetry stat cards — each opens the list behind its number */}
        {/* Three across on phones too: stacked, they pushed the map a screen down. */}
        <div className="relative z-10 mt-6 grid grid-cols-3 gap-2 sm:gap-3">
          <Link
            href="/journeys"
            aria-label={`Active journeys: ${stats ? stats.activeJourneys : "loading"}. Open Journeys`}
            className={STAT_TILE_LINK}
          >
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase leading-tight text-muted-foreground sm:tracking-wider">Active Journeys</p>
              <p className="text-2xl font-bold tracking-tight text-foreground mt-0.5">
                {stats ? <CountUp value={stats.activeJourneys} /> : "—"}
              </p>
            </div>
            <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:flex bg-orange-500/10 text-orange-500">
              <Route className="h-5 w-5" aria-hidden="true" />
            </div>
          </Link>

          {/* The officer directory is limited to platform administrators
              (officers/page.tsx), so only they get a link; Command still sees the count. */}
          {canOpenOfficers ? (
            <Link
              href="/officers?status=online"
              aria-label={`Officers online: ${stats ? stats.onlineOfficers : "loading"}. View online officers`}
              className={STAT_TILE_LINK}
            >
              <OfficersOnlineTile value={stats?.onlineOfficers ?? null} />
            </Link>
          ) : (
            <div className={STAT_TILE}>
              <OfficersOnlineTile value={stats?.onlineOfficers ?? null} />
            </div>
          )}

          <Link
            href="/incidents?status=open"
            aria-label={`Open incidents: ${stats ? stats.openIncidents : "loading"}. Open Incidents`}
            className={STAT_TILE_LINK}
          >
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase leading-tight text-muted-foreground sm:tracking-wider">Open Incidents</p>
              <p className={`text-2xl font-bold tracking-tight mt-0.5 ${(stats?.openIncidents ?? 0) > 0 ? "text-amber-500" : "text-foreground"}`}>
                {stats ? <CountUp value={stats.openIncidents} /> : "—"}
              </p>
            </div>
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${(stats?.openIncidents ?? 0) > 0 ? "bg-amber-500/15 text-amber-500" : "bg-muted text-muted-foreground"}`}>
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
          </Link>
        </div>
      </div>

      <CommandFlightMap />

      <PapaFlightMonitor
        title="Papa aviation watch"
        description="All active Papa itineraries in one place, with exact OpenSky matches separated from schedule-only information."
      />

      {/* Module grid */}
      <div className="grid gap-4 sm:grid-cols-2">
        {modules.map((mod, i) => (
          <motion.div
            key={mod.href}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05, duration: 0.25, ease: "easeOut" }}
          >
            <Link href={mod.href} className="block h-full group focus-visible:outline-none">
              <Card className={`h-full overflow-hidden border transition-all duration-200 hover:shadow-elevation-md hover:-translate-y-0.5 ${mod.accent}`}>
                <div className="relative flex h-full flex-col justify-between gap-4 p-5 sm:p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3.5">
                      <div className={`flex h-11 w-11 items-center justify-center rounded-xl shadow-xs ${mod.iconBg}`}>
                        <mod.icon className="h-5 w-5" />
                      </div>
                      <Badge variant="outline" className="text-xs font-semibold uppercase tracking-wider bg-background/80">
                        {mod.tag}
                      </Badge>
                    </div>
                    <h2 className="text-base font-semibold text-foreground group-hover:text-primary transition-colors">
                      {mod.name}
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                      {mod.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-border/40 text-xs font-semibold text-muted-foreground group-hover:text-foreground transition-colors">
                    <span>Open Module</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                </div>
              </Card>
            </Link>
          </motion.div>
        ))}
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground rounded-xl bg-muted/40 p-3 border border-border/40">
        <Badge variant="outline" className="text-xs uppercase tracking-wide bg-background">Note</Badge>
        <span>Echo is integrated under Command for pre-op equipment logistics and AV readiness checklists.</span>
      </div>
    </div>
  )
}
