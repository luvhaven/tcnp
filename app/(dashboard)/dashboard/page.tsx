"use client"
import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { DASHBOARD_JOURNEY_SELECT } from '@/lib/dashboard-queries'

import { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { JourneyAlerts } from "@/components/dashboard/JourneyAlerts"
import { OfficerStatusReportButton } from "@/components/dashboard/OfficerStatusReportButton"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn, canAccessCommandCentre, canViewLiveTracking } from "@/lib/utils"
import { memberUnitSlugs } from "@/lib/unit-access"
import { useMyUnitMemberships } from "@/hooks/useUnitAccess"
import { canDownloadOfficerStatusReport } from "@/lib/officer-status-access"
import { getCallSignLabel, resolveCallSignKey, TNCP_CALL_SIGN_COLORS } from "@/lib/constants/tncpCallSigns"
import {
  Users, Car, MapPin, AlertTriangle, Download, ChevronRight, ArrowRight, Radio,
  MessageSquare, Zap, Shield, Plane, Landmark, Hotel, Home, Camera,
  UtensilsCrossed, BookOpen, LayoutDashboard, RefreshCw, Columns2,
} from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { PageHeader } from "@/components/ui/page-header"
import { toast } from "sonner"
import { usePWAInstall } from "@/hooks/usePWAInstall"
import { PWAInstallModal } from "@/components/pwa/PWAInstallModal"
import { MissionRequestPrompt } from "@/components/missions/MissionAvailability"
import MyDenWork from "@/components/den/MyDenWork"
import { OnlineNow } from "@/components/dashboard/OnlineNow"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { CountUp } from "@/components/ui/count-up"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { ErrorState } from "@/components/ui/error-state"
import { EmptyState } from "@/components/ui/empty-state"
import { reportError } from "@/lib/monitoring/report-error"
import { retryTransientRead } from "@/lib/supabase/error-utils"
import { formatLagosTime, todayInLagos } from "@/lib/lagos-date"
import { isPreDeparture, orderMissions } from "@/lib/duty-workflow"
import { isOpenProgramStatus } from "@/hooks/useMyOperations"
import { didNotTakePlace } from "@/lib/journey-not-held"
import { useOnlineStatus } from "@/hooks/useBrowserSnapshot"
import ConnectionStatusPill from "@/components/operations/ConnectionStatusPill"
import DashboardLoading from "./loading"
import { defaultFirst, fetchDefaultProgrammeId } from '@/lib/default-programme'

// ─── Lazy-loaded charts ────────────────────────────────────────────────────────

const DashboardCharts = dynamic(
  () => import("@/components/dashboard/DashboardCharts").then((m) => m.DashboardCharts),
  {
    ssr: false,
    loading: () => (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="h-56 rounded-2xl skeleton" />
        <div className="h-56 rounded-2xl skeleton" />
        <div className="h-56 rounded-2xl skeleton" />
      </div>
    ),
  }
)

// ─── Executive Stat Definitions ────────────────────────────────────────────────

const EXECUTIVE_STATS = [
  { key: "totalPapas", label: "Total Papas", sub: "Registered VIP guests", Icon: Users, tone: "primary" },
  { key: "totalCheetahs", label: "Fleet Size", sub: "Cheetahs on record", Icon: Car, tone: "success" },
  { key: "activeJourneys", label: "Active Journeys", sub: "In progress or planned", Icon: MapPin, tone: "info" },
  { key: "incidents", label: "Open Incidents", sub: "None open", Icon: AlertTriangle, tone: "warning" },
] as const

const FALLBACK_STATUS_COLORS: Record<string, string> = {
  planned: "bg-blue-500 text-white",
  in_progress: "bg-yellow-500 text-white",
  completed: "bg-green-500 text-white",
  cancelled: "bg-red-500 text-white",
  broken_arrow: "bg-red-600 text-white",
}

const FALLBACK_STATUS_LABELS: Record<string, string> = {
  planned: "Planned",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
  broken_arrow: "BROKEN ARROW",
}

type DashboardLoadStage =
  | "active_program"
  | "auth_user"
  | "officer_assignments"
  | "assigned_journeys"
  | "global_metrics"
  | "recent_journeys"

// ─── Helpers ──────────────────────────────────────────────────────────────────

const toTitleCase = (v: string) =>
  v.replace(/_/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase())

const getStatusColor = (status: string) => {
  const key = resolveCallSignKey(status)
  if (key && TNCP_CALL_SIGN_COLORS[key]) return TNCP_CALL_SIGN_COLORS[key]
  return FALLBACK_STATUS_COLORS[status] || "bg-gray-500 text-white"
}

const getStatusIndicatorClass = (status: string) =>
  getStatusColor(status).split(" ").find((c) => c.startsWith("bg-")) || "bg-gray-500"

const getStatusLabel = (status: string) =>
  getCallSignLabel(status) || FALLBACK_STATUS_LABELS[status] || toTitleCase(status)

/** "ETD Today 14:30", "ETD Tomorrow 09:00", "ETD Sat 28 Nov 09:00". A bare time
 *  was ambiguous for anything not departing today. */
function formatEtd(etd: string | null | undefined): string | null {
  if (!etd) return null
  const date = new Date(etd)
  if (Number.isNaN(date.getTime())) return null
  const time = formatLagosTime(date)
  // Lagos days, whatever the phone's clock is set to. Lagos has no summer time.
  const day = todayInLagos(date)
  const daysAway = Math.round((Date.parse(day) - Date.parse(todayInLagos())) / 86_400_000)
  if (daysAway === 0) return `Today ${time}`
  if (daysAway === 1) return `Tomorrow ${time}`
  if (daysAway === -1) return `Yesterday ${time}`
  const thisYear = day.slice(0, 4) === todayInLagos().slice(0, 4)
  return `${date.toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", ...(thisYear ? {} : { year: "numeric" }) }).replace(",", "")} ${time}`
}

/** Older than this, the page is read again when the officer comes back to it. */
const STALE_AFTER_MS = 2 * 60_000

/**
 * Unit quick actions, in the order the dashboard prefers when an officer
 * belongs to several units. Keyed by unit slug: the shortcut comes from active
 * unit membership (the same rule as the nav), never from role or Oscar text.
 */
const UNIT_QUICK_ACTIONS = [
  { slug: "alpha", href: "/alpha", label: "Alpha Aviation Hub", sub: "Eagle Squares & Flights", Icon: Plane, color: "text-primary", bg: "bg-primary/10" },
  { slug: "tango", href: "/tango", label: "Tango Fleet", sub: "Cheetah vehicle management", Icon: Car, color: "text-emerald-500", bg: "bg-emerald-500/10" },
  { slug: "victor", href: "/victor", label: "Victor Venues", sub: "Theatres & seat layouts", Icon: Landmark, color: "text-amber-500", bg: "bg-amber-500/10" },
  { slug: "november_nest", href: "/nests", label: "November Nest", sub: "Hotel accommodations & rooms", Icon: Hotel, color: "text-primary", bg: "bg-primary/10" },
  { slug: "november_den", href: "/den", label: "November Den", sub: "VIP Lounges & Menus", Icon: Home, color: "text-primary", bg: "bg-primary/10" },
  { slug: "serial", href: "/serial", label: "Serial Media", sub: "Social media & press coverage", Icon: Camera, color: "text-pink-500", bg: "bg-pink-500/10" },
  { slug: "training", href: "/training", label: "Training Hub", sub: "Courses, resources & attendance", Icon: BookOpen, color: "text-blue-500", bg: "bg-blue-500/10" },
  { slug: "compliance", href: "/compliance", label: "Compliance", sub: "Dress code & team standards", Icon: Shield, color: "text-primary", bg: "bg-primary/10" },
  { slug: "welfare", href: "/welfare", label: "Welfare Portal", sub: "Officer welfare & meals", Icon: UtensilsCrossed, color: "text-emerald-500", bg: "bg-emerald-500/10" },
] as const

function getUnitActionForUnits(unitSlugs: readonly string[]) {
  const match = UNIT_QUICK_ACTIONS.find(action => unitSlugs.includes(action.slug))
  if (!match) return null
  const { slug: _slug, ...action } = match
  return action
}

/** Compact on phones (where it used to be hidden, leaving only a colour dot). */
function JourneyStatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={status === "broken_arrow" ? "destructive" : "secondary"}
      className="max-w-[7.5rem] px-1.5 py-0 text-[10px] uppercase tracking-wide sm:max-w-none sm:px-2 sm:text-xs"
    >
      <span className="min-w-0 truncate">{getStatusLabel(status)}</span>
    </Badge>
  )
}

// ─── Page Component ───────────────────────────────────────────────────────────

export default function DashboardPage() {
  const router = useRouter()
  const supabase = createClient()
  const [stats, setStats] = useState({ totalPapas: 0, totalCheetahs: 0, activeJourneys: 0, incidents: 0 })
  const [recentJourneys, setRecentJourneys] = useState<any[]>([])
  const [myScheduledJourneys, setMyScheduledJourneys] = useState<any[]>([])
  const [activeProgram, setActiveProgram] = useState<{ id: string; name: string } | null>(null)
  const [programmeUnknown, setProgrammeUnknown] = useState(false)
  const online = useOnlineStatus()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const { isInstalled, install, platform: pwaplatform } = usePWAInstall()
  const [showInstallModal, setShowInstallModal] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // The background retry below outlives a render, so it reads this and not the state.
  const refreshingNow = useRef(false)
  const showRefreshing = (busy: boolean) => { refreshingNow.current = busy; setRefreshing(busy) }
  // Bumped by the Refresh button so the alerts and charts (which load their
  // own data) reload together with the rest of the page.
  const [refreshKey, setRefreshKey] = useState(0)
  // Re-render once a minute so "Updated X ago" stays true while the page is open.
  const [, setClockTick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((tick) => tick + 1), 60_000)
    return () => window.clearInterval(id)
  }, [])
  const { data: currentUser, isLoading: userLoading, refetch: refetchCurrentUser } = useCurrentUser()
  const { memberships: unitMemberships } = useMyUnitMemberships()

  // Global operational summaries contain sensitive journey, Papa, fleet and
  // incident information. Keep them strictly within Command/Admin scope.
  const canViewGlobalDashboard = useMemo(() => {
    if (!currentUser) return false
    return canAccessCommandCentre(currentUser.role, null, currentUser.has_admin_access)
  }, [currentUser])

  const handleInstallClick = async () => {
    const result = await install()
    if (result === "show-instructions") setShowInstallModal(true)
    else if (result === "accepted") toast.success("TCNP is now installed. Check your home screen.")
  }

  const loadSequence = useRef(0)
  const loadDashboardData = useCallback(async (background = false) => {
    const sequence = ++loadSequence.current
    // A retry behind a page or an error keeps it on screen until it is answered.
    if (!background) {
      setLoading(true)
      setLoadError(false)
      setUpdatedAt(null)
    }
    let stage: DashboardLoadStage = "active_program"

    // The session comes from the shared useCurrentUser cache instead of a
    // fresh auth.getUser() round trip on every dashboard load. The cache is
    // also empty when nobody is signed in, so separate the two before
    // treating an absent user as something that went wrong.
    if (!currentUser?.id) {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        .catch(() => ({ data: { session: null }, error: null }))

      if (sequence !== loadSequence.current) return
      // A session that could not be renewed just now (a weak connection) is
      // reported as no session plus an error. That officer is still signed
      // in: they get the retry below, not the sign-in page.
      if (!session && !sessionError) {
        // Signed out, or the token expired while this page was open. That is
        // a state, not a failure: nothing is broken and nobody is on the
        // dashboard any more. Send them to /login and leave the skeleton up
        // instead of painting an error and filing an issue for it.
        router.replace("/login")
        return
      }

      // A session exists but the profile never arrived. useCurrentUser has
      // already reported whatever went wrong, so offer the recoverable error
      // state without filing a second issue that blames the session.
      setLoadError(true)
      setLoading(false)
      return
    }

    try {
      // Plain-effect loader: React Query never sees these reads, so without
      // this a single dropped packet becomes a visible error for something
      // that would have succeeded a second later. Transport failures only —
      // an answered failure is rethrown on the first attempt.
      await retryTransientRead(async () => {
        stage = "auth_user"
        const userId = currentUser.id

        // Each read below is independent, so they run together. `track`
        // records which one failed so the Sentry stage tag stays accurate.
        const track = async <T,>(name: DashboardLoadStage, run: () => Promise<T>): Promise<T> => {
          try {
            return await run()
          } catch (err) {
            stage = name
            throw err
          }
        }

        const loadActiveProgram = async () => {
          // The program name is contextual. A failure here must not suppress a
          // user's independently verified assignments or the rest of the page.
          // Several programmes can run at once: the default programme is the one shown.
          const [{ data: programData, error: programError }, defaultId] = await Promise.all([
            supabase
              .from("programs")
              .select(canViewGlobalDashboard ? "id, name" : "id")
              .eq("status", "active")
              .order("created_at", { ascending: false })
              .limit(20),
            fetchDefaultProgrammeId(supabase as any),
          ])

          if (programError) {
            reportError(programError, {
              level: "warning",
              tags: { feature: "dashboard", dashboard_stage: "active_program" },
            })
            return undefined
          }
          return defaultFirst((programData ?? []) as any[], defaultId)[0] ?? null
        }

        // Officer-specific assigned duties: the duty-officer rows decide which
        // journeys to read, so these two stay sequential with each other.
        const loadMyJourneys = async () => {
          const { data: myDORows, error: assignmentError } = await track<any>("officer_assignments", async () => (supabase as any)
            .from("journey_duty_officers")
            .select("journey_id, status")
            .eq("user_id", userId))

          if (assignmentError) { stage = "officer_assignments"; throw assignmentError }
          const activeDutyRows = (myDORows || []).filter((row: any) =>
            row.status == null || ["pending", "acknowledged"].includes(row.status),
          )
          const doIds: string[] = activeDutyRows.map((row: any) => row.journey_id).filter(Boolean)
          const rejectedJourneyIds: string[] = (myDORows || [])
            .filter((row: any) => row.status === "rejected")
            .map((row: any) => row.journey_id)
            .filter(Boolean)
          const orParts = [`assigned_duty_officer_id.eq.${userId}`, `assigned_do_id.eq.${userId}`]
          if (doIds.length > 0) orParts.push(`id.in.(${doIds.join(",")})`)

          let myJourneysQuery = (supabase as any)
            .from("journeys")
            .select(DASHBOARD_JOURNEY_SELECT + ", programs:programs!program_id(status)")
            .not("status", "in", "(completed,cancelled)")
            .or("is_deleted.is.null,is_deleted.eq.false")
            .or(orParts.join(","))
          if (rejectedJourneyIds.length > 0) {
            myJourneysQuery = myJourneysQuery.not("id", "in", `(${rejectedJourneyIds.join(",")})`)
          }
          // Far more than anyone holds: the most pressing one is picked from
          // all of them, and a journey under way can have a late or empty ETD.
          const { data: myJourneysList, error: journeyError } = await track<any>("assigned_journeys", () => myJourneysQuery
            .order("etd", { ascending: true, nullsFirst: false })
            .limit(50))

          if (journeyError) { stage = "assigned_journeys"; throw journeyError }
          // The papas table is closed to most officers, so the embedded Papa is
          // null for the duty officer escorting them. papas_basic (name and
          // title, readable by every officer) fills it in.
          const answers = new Map<string, string | null>(activeDutyRows.map((row: any) => [row.journey_id, row.status]))
          const list = orderMissions(
            // A journey left open in a programme that has ended goes with it,
            // as in My Operations.
            ((myJourneysList || []) as any[])
              .filter(journey => isOpenProgramStatus(journey.programs?.status))
              .map(journey => ({ ...journey, awaitsAnswer: answers.get(journey.id) === "pending" })),
            journey => journey.awaitsAnswer,
          )
          const nameless = Array.from(new Set(list.filter(j => j.papa_id && !j.papas).map(j => j.papa_id as string)))
          if (nameless.length) {
            const { data: basic } = await (supabase as any).from("papas_basic").select("id, full_name, title").in("id", nameless)
            const byId = new Map<string, any>((basic || []).map((row: any) => [row.id, row]))
            for (const journey of list) if (journey.papa_id && !journey.papas) journey.papas = byId.get(journey.papa_id) ?? null
          }
          return list
        }

        // Only Command/Admin receive cross-program metrics or journey details.
        const loadGlobalMetrics = async () => {
          if (!canViewGlobalDashboard) return null
          const [papasRes, cheetahsRes, journeysRes, incidentsRes] = await track("global_metrics", () => Promise.all([
            supabase.from("papas").select("id", { count: "exact", head: true }),
            supabase.from("cheetahs").select("id", { count: "exact", head: true }),
            // Read as rows, not a count: a trip that never ran before its programme ended is not active.
            (supabase as any).from("journeys").select("id, status, etd, scheduled_departure, created_at, programs:programs!program_id(status, end_date)")
              .not("status", "in", "(completed,cancelled)")
              .or("is_deleted.is.null,is_deleted.eq.false"),
            supabase.from("incidents").select("id", { count: "exact", head: true })
              // The same rule as the Command page, so both show one number.
              .not("status", "in", "(resolved,closed)"),
          ]))

          if (journeysRes.error) { stage = "global_metrics"; throw journeysRes.error }
          for (const result of [papasRes, cheetahsRes, incidentsRes]) {
            if (result.error) { stage = "global_metrics"; throw result.error }
            if (result.count === null) { stage = "global_metrics"; throw new Error("Metric unavailable") }
          }
          return {
            totalPapas: papasRes.count || 0,
            totalCheetahs: cheetahsRes.count || 0,
            activeJourneys: ((journeysRes.data ?? []) as any[]).filter(journey => !didNotTakePlace(journey, journey.programs, Date.now())).length,
            incidents: incidentsRes.count || 0,
          }
        }

        const loadRecentJourneys = async () => {
          if (!canViewGlobalDashboard) return null
          const { data: journeys, error: recentError } = await track<any>("recent_journeys", async () => (supabase as any)
            .from("journeys")
            .select(DASHBOARD_JOURNEY_SELECT)
            .or("is_deleted.is.null,is_deleted.eq.false")
            .order("created_at", { ascending: false })
            .limit(5))

          if (recentError) { stage = "recent_journeys"; throw recentError }
          return (journeys || []) as any[]
        }

        stage = "active_program"
        const [program, mine, metrics, recent] = await Promise.all([
          loadActiveProgram(),
          loadMyJourneys(),
          loadGlobalMetrics(),
          loadRecentJourneys(),
        ])

        if (sequence !== loadSequence.current) return
        // State is applied only once every required read has succeeded, so a
        // partial failure never paints a half-updated dashboard.
        // A programme read that failed says nothing about the programme.
        if (program !== undefined) setActiveProgram(program)
        setProgrammeUnknown(program === undefined)
        setMyScheduledJourneys(mine)
        // Only Command/Admin ever receive cross-program metrics or journeys.
        if (canViewGlobalDashboard) {
          if (metrics) setStats(metrics)
          if (recent) setRecentJourneys(recent)
        }
        setUpdatedAt(new Date())
        setLoadError(false)
      })
    } catch (err) {
      if (sequence !== loadSequence.current) return
      setLoadError(true)
      console.error("Dashboard load failed at stage:", stage, err)
      reportError(err, {
        tags: { feature: "dashboard", dashboard_stage: stage },
      })
    } finally {
      if (sequence === loadSequence.current) setLoading(false)
    }
  }, [supabase, router, canViewGlobalDashboard, currentUser?.id])

  const handleDashboardRetry = async () => {
    if (refreshingNow.current) return
    showRefreshing(true)
    try {
      const { data: user } = await refetchCurrentUser()
      // A profile that has only now arrived starts its own load (the effect below).
      if (user?.id && user.id !== currentUser?.id) return
      await loadDashboardData(true)
    } finally {
      showRefreshing(false)
    }
  }

  // If a load fails (for example the database was briefly busy), keep
  // trying in the background so the screen recovers without anyone tapping.
  useEffect(() => {
    if (!loadError) return
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void handleDashboardRetry()
    }, 15_000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadError])

  // A quiet reload: the page stays on screen and only the button shows progress.
  const handleRefresh = async () => {
    if (refreshingNow.current) return
    showRefreshing(true)
    setRefreshKey((key) => key + 1)
    try {
      await loadDashboardData(true)
    } finally {
      showRefreshing(false)
    }
  }

  useEffect(() => {
    if (!userLoading) {
      void loadDashboardData()
    }
  }, [loadDashboardData, userLoading])

  // Phones keep this page open behind others for hours. Coming back to it reads
  // it again once, quietly, when what it shows is no longer recent.
  useEffect(() => {
    if (!updatedAt) return
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - updatedAt.getTime() > STALE_AFTER_MS) void loadDashboardData(true)
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [updatedAt, loadDashboardData])

  useReloadOnDeletion(['programs', 'journeys', 'papas', 'cheetahs', 'incidents'], () => {
    if (currentUser?.id) void loadDashboardData(true)
  })

  // ── Leadership quick actions — must be a useMemo BEFORE any early return ──
  const leadershipQuickActions = useMemo(() => {
    const canCmd = Boolean(currentUser && canAccessCommandCentre(currentUser.role, null, currentUser.has_admin_access))
    const actions: Array<{ href: string; label: string; sub: string; Icon: any; color: string; bg: string }> = [
      { href: "/journeys", label: "Create Journey", sub: "Plan a new Papa movement", Icon: MapPin, color: "text-primary", bg: "bg-primary/10" },
      { href: "/papas", label: "Add Papa", sub: "Register a new guest", Icon: Users, color: "text-emerald-500", bg: "bg-emerald-500/10" },
    ]
    if (canCmd) {
      actions.push({ href: "/command", label: "Command Centre", sub: "Live ops & tracking", Icon: Radio, color: "text-sky-500", bg: "bg-sky-500/10" })
    } else {
      actions.push({ href: "/chat", label: "Chat", sub: "Programme rooms & team channel", Icon: MessageSquare, color: "text-sky-500", bg: "bg-sky-500/10" })
    }
    return actions
  }, [currentUser])

  if (loading || userLoading) return <DashboardLoading />

  if (loadError && !updatedAt) {
    return (
      <ErrorState
        className="mx-auto max-w-xl rounded-xl border"
        title={<span className="text-xl font-semibold">Dashboard data unavailable</span>}
        description="We could not verify the latest operational data. Counts and assignments are hidden to avoid showing incomplete information."
        onRetry={() => void handleDashboardRetry()}
        retrying={refreshing}
      />
    )
  }

  const myAssignment = myScheduledJourneys[0] ?? null
  const waitingForAnswer = myScheduledJourneys.filter((journey) => journey.awaitsAnswer && journey !== myAssignment).length

  const firstName = currentUser?.full_name?.split(" ")[0]
  const officerUnit = currentUser?.oscar || (currentUser?.role ? toTitleCase(currentUser.role) : "General Duty")
  const officerTeam = currentUser?.team ? `Team ${toTitleCase(currentUser.team)}` : "Unassigned Team"

  // Dynamic quick actions for officers (plain const — no hooks needed)
  const officerUnitAction = getUnitActionForUnits(memberUnitSlugs(unitMemberships))
  const officerQuickActions = [
    { href: "/my-operations", label: "My Operations", sub: "Your assignments & call-sign", Icon: Zap, color: "text-orange-500", bg: "bg-orange-500/10" },
    { href: "/chat", label: "Chat", sub: "Programme rooms & team channel", Icon: MessageSquare, color: "text-sky-500", bg: "bg-sky-500/10" },
    ...(officerUnitAction ? [officerUnitAction] : []),
  ]

  const quickActions = canViewGlobalDashboard ? leadershipQuickActions : officerQuickActions

  return (
    <div className="space-y-6 page-enter">

      {/* ── Page header ──────────────────────────────────────────────────── */}
      {/* Up to three actions here (updated time, Refresh, the report button)
          are ~500px wide and PageHeader never shrinks them, so a side-by-side
          row squeezed the greeting into the buttons below ~1000px. Keep them
          under the title until xl, where the title column has room. */}
      <PageHeader
        className="sm:flex-col sm:items-start sm:justify-start xl:flex-row xl:items-center xl:justify-between"
        icon={LayoutDashboard}
        title={firstName ? `Welcome back, ${firstName}` : canViewGlobalDashboard ? "Command Dashboard" : "Operations Dashboard"}
        badge={
          <>
            <span className="inline-flex items-center whitespace-nowrap rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-overline uppercase text-primary">
              {canViewGlobalDashboard ? "Command Overview" : `${officerUnit} Portal`}
            </span>
            {activeProgram && (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-success/20 bg-success/10 px-2.5 py-0.5 text-xs font-semibold text-success">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
                <span className="truncate">
                  {canViewGlobalDashboard && activeProgram.name ? `Latest active programme: ${activeProgram.name}` : "Active programme"}
                </span>
              </span>
            )}
          </>
        }
        description={
          canViewGlobalDashboard ? (
            activeProgram ? (
              <><span className="font-semibold text-foreground">{activeProgram.name}</span> is the active programme.</>
            ) : programmeUnknown ? (
              "The active programme could not be checked."
            ) : (
              "No programme is active."
            )
          ) : (
            <>Assigned to <span className="font-semibold text-foreground">{officerUnit}</span> • <span className="font-semibold text-foreground">{officerTeam}</span>.</>
          )
        }
        actions={
          <>
            {/* Not a live page, so it says nothing while all is well. It still
                says "Offline", and what this phone has not sent yet. */}
            <ConnectionStatusPill state={!online ? "offline" : loadError ? "stale" : null} />
            {updatedAt && (
              // No aria-live: the text ticks every minute without new data.
              <span className="text-xs text-muted-foreground">
                Updated {formatDistanceToNow(updatedAt, { addSuffix: true })}
              </span>
            )}
            <Button
              variant="outline"
              className="min-h-11 gap-1.5"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              aria-label="Refresh dashboard"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden="true" />
              {refreshing ? "Refreshing" : "Refresh"}
            </Button>
            {currentUser && canViewLiveTracking(
              currentUser.role,
              null,
              "has_admin_access" in currentUser && currentUser.has_admin_access === true,
            ) && (
              <Button
                variant="outline"
                className="min-h-11 gap-1.5"
                onClick={() => router.push("/command/watch?from=dashboard")}
              >
                <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                Monitor + Map
              </Button>
            )}
            {currentUser?.is_active && canDownloadOfficerStatusReport(
              currentUser.role,
              "has_admin_access" in currentUser && currentUser.has_admin_access === true,
            ) && (
              <OfficerStatusReportButton />
            )}
            {/* Install lives in the app header on every page and in the quick
                actions below; a third copy here crowded the report button. */}
          </>
        }
      />

      {showInstallModal && (
        <PWAInstallModal platform={pwaplatform} onClose={() => setShowInstallModal(false)} />
      )}

      {loadError && updatedAt && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm">
          <p className="min-w-0 flex-1">Could not refresh. Showing what was loaded at {formatLagosTime(updatedAt)}.</p>
          <Button variant="outline" className="min-h-11" pending={refreshing} onClick={() => void handleRefresh()}>Try again</Button>
        </div>
      )}

      {/* ── Mission prompt ────────────────────────────────────────────────── */}
      <MissionRequestPrompt currentUserId={currentUser?.id ?? null} />

      {/* ── The officer's own unit tasks and shifts (renders nothing if none) ── */}
      <MyDenWork currentUserId={currentUser?.id ?? null} />

      {/* ── My active assignment banner ──────────────────────────────────── */}
      {myAssignment && (
        <button
          onClick={() => router.push("/my-operations")}
          className={cn(
            "group w-full rounded-2xl border p-4 text-left transition-all hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
            myAssignment.awaitsAnswer
              ? "border-2 border-warning bg-warning/10"
              : "border-primary/30 bg-gradient-to-r from-primary/8 via-primary/4 to-transparent hover:border-primary/60 hover:from-primary/12",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <MapPin className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className={cn("text-sm font-bold", myAssignment.awaitsAnswer ? "text-warning" : "text-primary")}>
                  {myAssignment.awaitsAnswer ? "Answer needed: accept or decline" : isPreDeparture(myAssignment.status) ? "Next assignment" : "Current mission"}
                </p>
                <p className="line-clamp-2 font-semibold text-sm mt-0.5">
                  {myAssignment.papas?.title} {myAssignment.papas?.full_name ?? "Papa"} · {myAssignment.origin || "Origin"} → {myAssignment.destination || "Destination"}
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <Badge className={`${getStatusColor(myAssignment.status)} text-xs uppercase px-2 py-0`}>
                    {getStatusLabel(myAssignment.status)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatEtd(myAssignment.etd) ? `ETD ${formatEtd(myAssignment.etd)}` : "No ETD set"}
                  </span>
                </div>
                {waitingForAnswer > 0 && (
                  <p className="mt-1 text-sm font-medium text-warning">
                    {waitingForAnswer === 1 ? "1 more assignment needs your answer" : `${waitingForAnswer} more assignments need your answer`}
                  </p>
                )}
              </div>
            </div>
            <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary transition-gap group-hover:gap-1.5">
              {myAssignment.awaitsAnswer ? "Answer now" : "Open My Operations"}
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </div>
        </button>
      )}

      {/* ── Leadership Only: Live alerts ─────────────────────────────────── */}
      {canViewGlobalDashboard && <JourneyAlerts refreshKey={refreshKey} />}

      {/* ── Stat cards ────────────────────────────────────────────────────── */}
      {canViewGlobalDashboard ? (
        <StatGrid>
          {EXECUTIVE_STATS.map(({ key, label, sub, Icon, tone }) => (
            <StatCard
              key={key}
              label={label}
              hint={key === "incidents" && stats.incidents > 0 ? "Requires attention" : sub}
              icon={Icon}
              tone={key === "incidents" && stats.incidents === 0 ? "neutral" : tone}
              valueClassName="text-foreground"
              value={<CountUp value={stats[key]} />}
            />
          ))}
        </StatGrid>
      ) : (
        /* Regular Officer Stat Cards */
        <StatGrid>
          <StatCard
            label="My Assignments"
            hint="Active & planned journeys"
            icon={MapPin}
            tone="info"
            value={<CountUp value={myScheduledJourneys.length} />}
          />
          <StatCard
            label="Protocol Unit"
            hint="Operational assignment"
            icon={Shield}
            tone="primary"
            valueClassName="truncate text-lg text-foreground sm:text-xl"
            value={officerUnit}
          />
          <StatCard
            label="Protocol Team"
            hint={currentUser?.is_team_head ? "Team Lead" : "Team Member"}
            icon={Users}
            tone="success"
            valueClassName="truncate text-lg text-foreground sm:text-xl"
            value={currentUser?.team ? `Team ${toTitleCase(currentUser.team)}` : "Unassigned"}
          />
          <StatCard
            label="Active Programme"
            hint={activeProgram ? "Under way" : programmeUnknown ? "Refresh to try again" : "None active now"}
            icon={Radio}
            tone="warning"
            valueClassName="truncate text-lg text-foreground sm:text-xl"
            value={activeProgram?.name || (activeProgram ? "Active" : programmeUnknown ? "Not checked" : "Standby")}
          />
        </StatGrid>
      )}

      {/* ── Who is online, for every officer ──────────────────────────────── */}
      <ErrorBoundary>
        <OnlineNow currentUserId={currentUser?.id ?? null} refreshKey={refreshKey} />
      </ErrorBoundary>

      {/* ── Leadership Only: Analytics Charts ─────────────────────────────── */}
      {canViewGlobalDashboard && (
        <ErrorBoundary>
          <DashboardCharts refreshKey={refreshKey} />
        </ErrorBoundary>
      )}

      {/* ── Journeys Section ──────────────────────────────────────────────── */}
      <div className="rounded-2xl border bg-card overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div>
            <h2 className="text-sm font-semibold">
              {canViewGlobalDashboard ? "Recent VIP Journeys" : "My Scheduled Journeys"}
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {canViewGlobalDashboard ? "The last five created, in every programme" : "Your assigned missions and schedule"}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => router.push(canViewGlobalDashboard ? "/journeys" : "/my-operations")}
          >
            {canViewGlobalDashboard ? "View all" : "My Operations"} <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        {canViewGlobalDashboard ? (
          // Leadership View: Global Journeys
          recentJourneys.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No journeys yet"
              description="Create your first journey to see it here"
              action={
                <Button variant="outline" size="sm" className="gap-2" onClick={() => router.push("/journeys")}>
                  <ArrowRight className="h-3.5 w-3.5" /> Create Journey
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-border/60">
              {recentJourneys.map((journey) => {
                const createdDate = journey.created_at ? new Date(journey.created_at) : null
                const isValidDate = createdDate && !isNaN(createdDate.getTime())

                return (
                  <li key={journey.id}>
                    <button
                      className="w-full flex items-center gap-4 large-text:flex-wrap large-text:gap-y-1 px-5 py-3.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:bg-accent/50"
                      // Journeys scrolls to and highlights this journey.
                      onClick={() => router.push(`/journeys?highlight=${journey.id}`)}
                    >
                      <div
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${getStatusIndicatorClass(journey.status)}`}
                        aria-hidden="true"
                      />
                      <div className="flex-1 min-w-0 large-text:basis-28">
                        <p className="font-medium text-sm truncate">
                          {journey.papas?.title} {journey.papas?.full_name}
                        </p>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">
                          {[journey.cheetahs?.call_sign, journey.cheetahs?.registration_number].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <div className="flex shrink-0 large-text:ml-auto items-center gap-2 sm:gap-3">
                        {/* Phones stack the status over the time so the label
                            is never reduced to a colour dot. */}
                        <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                          <JourneyStatusBadge status={journey.status} />
                          <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                            {isValidDate ? formatDistanceToNow(createdDate!, { addSuffix: true }) : "Just now"}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground/40" aria-hidden="true" />
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        ) : (
          // Officer View: Assigned Journeys Only
          myScheduledJourneys.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No duty assignments yet"
              description="You currently have no scheduled journeys assigned. When Command assigns you to a convoy, it will appear here and in My Operations."
              action={
                <Button variant="outline" size="sm" className="gap-2" onClick={() => router.push("/my-operations")}>
                  <Zap className="h-3.5 w-3.5 text-orange-500" /> Open My Operations
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-border/60">
              {myScheduledJourneys.slice(0, 5).map((journey) => {
                return (
                  <li key={journey.id}>
                    <button
                      className="w-full flex items-center gap-4 large-text:flex-wrap large-text:gap-y-1 px-5 py-3.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:bg-accent/50"
                      onClick={() => router.push("/my-operations")}
                    >
                      <div
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${getStatusIndicatorClass(journey.status)}`}
                        aria-hidden="true"
                      />
                      <div className="flex-1 min-w-0 large-text:basis-28">
                        <p className="font-medium text-sm truncate">
                          {journey.papas?.title} {journey.papas?.full_name ?? "Papa"} · {journey.origin || "Origin"} → {journey.destination || "Destination"}
                        </p>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">
                          {[journey.cheetahs?.call_sign, journey.cheetahs?.registration_number].filter(Boolean).join(" · ") || "No Cheetah yet"}
                        </p>
                      </div>
                      <div className="flex shrink-0 large-text:ml-auto items-center gap-2 sm:gap-3">
                        <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                          <JourneyStatusBadge status={journey.status} />
                          <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                            {formatEtd(journey.etd) ? `ETD ${formatEtd(journey.etd)}` : "No ETD"}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground/40" aria-hidden="true" />
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        )}
      </div>

      {/* ── Quick Actions ─────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-[0.1em] mb-3">
          {canViewGlobalDashboard ? "Command Actions" : `${officerUnit} Quick Actions`}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {quickActions.map(({ href, label, sub, Icon, color, bg }) => (
            <button
              key={href}
              onClick={() => router.push(href)}
              className="group flex items-center gap-4 rounded-2xl border bg-card p-4 text-left transition-all duration-200 hover:shadow-elevation-md hover:-translate-y-0.5 hover:border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <div className={`shrink-0 rounded-xl ${bg} p-2.5 transition-transform group-hover:scale-110`}>
                <Icon className={`h-4 w-4 ${color}`} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm">{label}</p>
                <p className="text-xs text-muted-foreground mt-0.5 truncate">{sub}</p>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground/30 transition-transform group-hover:translate-x-0.5 shrink-0" aria-hidden="true" />
            </button>
          ))}

          {/* PWA install quick action */}
          {!isInstalled && (
            <button
              onClick={handleInstallClick}
              className="group flex items-center gap-4 rounded-2xl border border-dashed border-border bg-card/50 p-4 text-left transition-all duration-200 hover:bg-card hover:shadow-elevation-sm hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <div className="shrink-0 rounded-xl bg-primary/10 p-2.5 transition-transform group-hover:scale-110">
                <Download className="h-4 w-4 text-primary" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm">Install App</p>
                <p className="text-xs text-muted-foreground mt-0.5">Faster access on this device</p>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground/30 transition-transform group-hover:translate-x-0.5 shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
