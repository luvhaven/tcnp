"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/error-state"
import CommandHome, { type CommandStats } from "@/components/command/CommandHome"
import UnitTeam from "@/components/units/UnitTeam"
import { createClient } from "@/lib/supabase/client"
import { canAccessCommandCentre, canViewLiveTracking, isPlatformAdministrator } from "@/lib/utils"
import { OFFICER_ONLINE_WINDOW_MS, OFFICER_PRESENCE_REFRESH_MS } from "@/lib/presence"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { summariseActiveJourneys } from "@/lib/ops-monitor"
import { didNotTakePlace } from "@/lib/journey-not-held"

// ─── Singleton client ───
const supabase = createClient()

/**
 * Command Centre: the access check and the three live figures. What it looks
 * like is components/command/CommandHome.tsx. The Papa flight map is no
 * longer drawn here; the page links to it (lib/command-destinations.ts).
 */
export default function CommandPage() {
  const { data: currentUser, isLoading: userLoading, isError: clearanceUnknown, refetch: refetchCurrentUser, isFetching: refetchingUser } = useCurrentUser()
  const hasAccess = Boolean(currentUser && canAccessCommandCentre(currentUser.role, null, currentUser.has_admin_access))
  const canOpenOfficers = isPlatformAdministrator(currentUser?.role, currentUser?.has_admin_access)
  // Same check /tracking/live applies, so no link here bounces.
  const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
  // null = not loaded yet; a failed refresh keeps the last good numbers and flags them.
  const [stats, setStats] = useState<CommandStats | null>(null)
  const [statsStale, setStatsStale] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)

  useEffect(() => {
    if (!hasAccess) return
    const load = async () => {
      try {
        const onlineSince = new Date(Date.now() - OFFICER_ONLINE_WINDOW_MS).toISOString()
        const [journeys, officers, incidents] = await Promise.all([
          supabase.from("journeys").select("id, status, etd, scheduled_departure, created_at, papas:papa_id(full_name), programs:programs!program_id(status, end_date)").not("status", "in", "(completed,cancelled)").or("is_deleted.is.null,is_deleted.eq.false"),
          supabase.from("users").select("id", { count: "exact", head: true }).gte("last_seen", onlineSince).eq("is_online", true).eq("is_active", true).eq("activation_status", "active").eq("is_directory_hidden", false),
          supabase.from("incidents").select("id", { count: "exact", head: true }).not("status", "in", "(resolved,closed)"),
        ])
        const failed = journeys.error || officers.error || incidents.error
        if (failed) throw failed
        setStats({
          journeys: summariseActiveJourneys(((journeys.data ?? []) as any[]).filter(journey => !didNotTakePlace(journey, journey.programs, Date.now()))),
          onlineOfficers: officers.count ?? 0,
          openIncidents: incidents.count ?? 0,
        })
        setUpdatedAt(new Date())
        setStatsStale(false)
      } catch (err) {
        console.warn("Command stats load failed:", err)
        setStatsStale(true)
      }
    }
    void load()
    // A tab nobody is looking at does not need fresh figures.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load()
    }, OFFICER_PRESENCE_REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") void load()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [hasAccess])

  if (userLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-6 page-enter" role="status" aria-label="Loading Command Centre">
        <div className="h-12 w-64 max-w-full rounded-xl skeleton" />
        <div className="h-24 rounded-xl skeleton" />
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="h-64 rounded-xl skeleton" />
          <div className="h-64 rounded-xl skeleton" />
        </div>
      </div>
    )
  }

  // Same reasoning as Live Tracking: a profile read that never answered is
  // not a clearance decision, so do not render one. A failed refresh keeps the
  // profile already held, and the page with it.
  if (clearanceUnknown && !currentUser) {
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
      <div className="flex h-[60vh] flex-col items-center justify-center p-8 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <ShieldAlert className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">The Command Centre is for Admin and Command</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          Your account does not have that access. If it should, ask an administrator.
        </p>
        <Button asChild variant="outline" className="mt-5 min-h-11">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </div>
    )
  }

  return (
    <>
      <CommandHome
        stats={stats}
        statsStale={statsStale}
        updatedAt={updatedAt}
        canOpenLiveMap={canOpenLiveMap}
        canOpenOfficers={canOpenOfficers}
      />
      <UnitTeam unitSlug="command" className="mx-auto mt-6 w-full max-w-5xl" />
    </>
  )
}
