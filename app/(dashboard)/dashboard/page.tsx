"use client"
import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { DASHBOARD_JOURNEY_SELECT } from '@/lib/dashboard-queries'

import { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { AlsoNeedsYou, circuitJourneys, journeyHref, JourneysNotChecked, PlannedArrivals, roadCounts, useLiveJourneys, withoutDutyOfficer } from "@/components/dashboard/JourneyAlerts"
import { OfficerStatusReportButton } from "@/components/dashboard/OfficerStatusReportButton"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { cn, canAccessCommandCentre, canViewLiveTracking } from "@/lib/utils"
import { memberUnitSlugs } from "@/lib/unit-access"
import { useMyUnitMemberships } from "@/hooks/useUnitAccess"
import { canDownloadOfficerStatusReport } from "@/lib/officer-status-access"
import { ChevronRight, CircleAlert, Clock, Columns2, RefreshCw } from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { toast } from "sonner"
import { usePWAInstall } from "@/hooks/usePWAInstall"
import { PWAInstallModal } from "@/components/pwa/PWAInstallModal"
import { MissionRequestPrompt } from "@/components/missions/MissionAvailability"
import MyDenWork from "@/components/den/MyDenWork"
import { OnlineNow } from "@/components/dashboard/OnlineNow"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { ErrorState } from "@/components/ui/error-state"
import { Card } from "@/components/ui/card"
import { ActionSign, RouteLink } from "@/components/route/ActionSign"
import { CallSignLabel } from "@/components/route/CallSignGlyph"
import { Circuit } from "@/components/route/Circuit"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { Hood } from "@/components/route/Hood"
import { useMedia, useNavWide } from "@/components/route/shell"
import { Fact, Facts, Row, Rows, Section } from "@/components/route/PageParts"
import { Skeleton } from "@/components/ui/skeleton"
import { reportError } from "@/lib/monitoring/report-error"
import { retryTransientRead } from "@/lib/supabase/error-utils"
import { formatLagosTime, todayInLagos } from "@/lib/lagos-date"
import { departureWords } from "@/lib/departure-words"
import { isPreDeparture, orderMissions } from "@/lib/duty-workflow"
import { isOpenProgramStatus } from "@/hooks/useMyOperations"
import { didNotTakePlace } from "@/lib/journey-not-held"
import { useOnlineStatus } from "@/hooks/useBrowserSnapshot"
import ConnectionStatusPill from "@/components/operations/ConnectionStatusPill"
import DashboardLoading from "./loading"

// ─── Lazy-loaded charts ────────────────────────────────────────────────────────

const DashboardCharts = dynamic(
  () => import("@/components/dashboard/DashboardCharts").then((m) => m.DashboardCharts),
  {
    ssr: false,
    loading: () => <Skeleton className="h-56 w-full rounded-xl" />,
  }
)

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

/** "Today 14:30", "Tomorrow 09:00", "Sat 28 Nov 09:00". A bare time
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

/** The same inside a sentence: "today 14:30". */
const etdInLine = (etd: string | null | undefined) => formatEtd(etd)?.replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase())

/** Older than this, the page is read again when the officer comes back to it. */
const STALE_AFTER_MS = 2 * 60_000

/**
 * Unit quick actions, in the order the dashboard prefers when an officer
 * belongs to several units. Keyed by unit slug: the shortcut comes from active
 * unit membership (the same rule as the nav), never from role or Oscar text.
 */
const UNIT_QUICK_ACTIONS = [
  { slug: "alpha", href: "/alpha", label: "Alpha Aviation Hub", sub: "Eagle Squares & Flights" },
  { slug: "tango", href: "/tango", label: "Tango Fleet", sub: "Cheetah vehicle management" },
  { slug: "victor", href: "/victor", label: "Victor Venues", sub: "Theatres & seat layouts" },
  { slug: "november_nest", href: "/nests", label: "November Nest", sub: "Hotel accommodations & rooms" },
  { slug: "november_den", href: "/den", label: "November Den", sub: "VIP Lounges & Menus" },
  { slug: "serial", href: "/serial", label: "Serial Media", sub: "Social media and press" },
  { slug: "training", href: "/training", label: "Training Hub", sub: "Courses, resources & attendance" },
  { slug: "compliance", href: "/compliance", label: "Compliance", sub: "Dress code & team standards" },
  { slug: "welfare", href: "/welfare", label: "Welfare Portal", sub: "Officer welfare & meals" },
] as const

function getUnitActionForUnits(unitSlugs: readonly string[]) {
  const match = UNIT_QUICK_ACTIONS.find(action => unitSlugs.includes(action.slug))
  if (!match) return null
  const { slug: _slug, ...action } = match
  return action
}

/** "Day 2 of 3", counted in Lagos days. Nothing outside its dates, or without them. */
function programmeDay(program: { start_date?: string | null; end_date?: string | null } | null): string | null {
  const day = (value: string) => Date.parse(value.slice(0, 10))
  if (!program?.start_date) return null
  const first = day(program.start_date), last = day(program.end_date ?? program.start_date), today = Date.parse(todayInLagos())
  if ([first, last].some(Number.isNaN) || today < first || today > last) return null
  return `Day ${Math.round((today - first) / 86_400_000) + 1} of ${Math.round((last - first) / 86_400_000) + 1}`
}

const papaOf = (journey: any) => [journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(" ") || "Papa"
const cheetahOf = (journey: any) => [journey.cheetahs?.call_sign, journey.cheetahs?.registration_number].filter(Boolean).join(", ")
const ROW_END = <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" />

// ─── Page Component ───────────────────────────────────────────────────────────

export default function DashboardPage() {
  const router = useRouter()
  const supabase = createClient()
  const [stats, setStats] = useState({ totalPapas: 0, totalCheetahs: 0, activeJourneys: 0, incidents: 0 })
  const [recentJourneys, setRecentJourneys] = useState<any[]>([])
  const [myScheduledJourneys, setMyScheduledJourneys] = useState<any[]>([])
  const [activeProgram, setActiveProgram] = useState<{ id: string; name: string; start_date?: string | null; end_date?: string | null } | null>(null)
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

  const { journeys: liveJourneys, failed: liveFailed, checkedAt } = useLiveJourneys({ enabled: canViewGlobalDashboard, refreshKey })
  const circuit = useMemo(() => circuitJourneys(liveJourneys ?? [], checkedAt), [liveJourneys, checkedAt])

  const handleInstallClick = async () => {
    const result = await install()
    if (result === "show-instructions") setShowInstallModal(true)
    else if (result === "accepted") toast.success("TCNP is now installed. Check your home screen.")
  }

  // On a phone the picture of the operation comes first; Monitor and map is under Shortcuts.
  const wide = useNavWide()
  // From here the officers online stand beside the lists. Drawn once, in one place or the other.
  const besideLists = useMedia("(min-width: 1280px)")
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
          const { data: programData, error: programError } = await supabase
            .from("programs")
            .select(canViewGlobalDashboard ? "id, name, start_date, end_date" : "id")
            .eq("status", "active")
            .order("created_at", { ascending: false })
            .limit(1)

          if (programError) {
            reportError(programError, {
              level: "warning",
              tags: { feature: "dashboard", dashboard_stage: "active_program" },
            })
            return undefined
          }
          return (programData?.[0] as any) ?? null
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
    const actions: Array<{ href: string; label: string; sub: string }> = [
      { href: "/journeys", label: "Create a journey", sub: "Plan a new Papa movement" },
      { href: "/papas", label: "Add a Papa", sub: "Register a new guest" },
    ]
    if (canCmd) actions.push({ href: "/command", label: "Command Centre", sub: "Live ops and tracking" })
    else actions.push({ href: "/chat", label: "Chat", sub: "Programme rooms and team channel" })
    return actions
  }, [currentUser])

  if (loading || userLoading) return <DashboardLoading />

  if (loadError && !updatedAt) {
    return (
      <>
        <Hood title="Dashboard" size="tall" status={<ConnectionStatusPill state={online ? "stale" : "offline"} />} />
        <Card className="p-0">
          <ErrorState
            title="Dashboard data unavailable"
            description="We could not verify the latest operational data. Counts and assignments are hidden to avoid showing incomplete information."
            onRetry={() => void handleDashboardRetry()}
            retrying={refreshing}
          />
        </Card>
      </>
    )
  }

  const myAssignment = myScheduledJourneys[0] ?? null
  const waitingForAnswer = myScheduledJourneys.filter((journey) => journey.awaitsAnswer && journey !== myAssignment).length

  const firstName = currentUser?.full_name?.split(" ")[0]
  const officerUnit = currentUser?.oscar || (currentUser?.role ? toTitleCase(currentUser.role) : "General Duty")
  const officerTeam = currentUser?.team ? `Team ${toTitleCase(currentUser.team)}` : "Unassigned Team"
  const hasAdminAccess = Boolean(currentUser && "has_admin_access" in currentUser && currentUser.has_admin_access === true)
  const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, hasAdminAccess))
  const canDownloadReport = Boolean(currentUser?.is_active && canDownloadOfficerStatusReport(currentUser.role, hasAdminAccess))

  // Shortcuts for officers (plain const — no hooks needed)
  const officerUnitAction = getUnitActionForUnits(memberUnitSlugs(unitMemberships))
  const officerQuickActions = [
    { href: "/my-operations", label: "My Ops", sub: "Your assignments and call signs" },
    { href: "/chat", label: "Chat", sub: "Programme rooms and team channel" },
    ...(officerUnitAction ? [officerUnitAction] : []),
  ]
  const quickActions = canViewGlobalDashboard ? leadershipQuickActions : officerQuickActions

  const live = liveJourneys ?? []
  const counts = roadCounts(live, checkedAt)
  // Red has the screen while a Broken Arrow stands, so the orange action gives way to it.
  const emergency = counts.broken > 0
  const unassigned = canViewGlobalDashboard ? withoutDutyOfficer(live, checkedAt)[0] ?? null : null
  const under = counts.moving + counts.theatre + counts.broken

  const assignmentSituation = myAssignment && (
    myAssignment.awaitsAnswer ? "Answer needed: accept or decline" : isPreDeparture(myAssignment.status) ? "Next assignment" : "Current mission"
  )
  const assignmentRow = myAssignment && emergency && (
    <Row
      href="/my-operations"
      leading={<Clock className="h-6 w-6 shrink-0" aria-hidden="true" />}
      title={assignmentSituation}
      detail={`${papaOf(myAssignment)}, ${myAssignment.origin || "Origin"} to ${myAssignment.destination || "Destination"}`}
      trailing={ROW_END}
    />
  )
  const answerRow = waitingForAnswer > 0 && (
    <Row
      href="/my-operations"
      leading={<CircleAlert className="h-6 w-6 shrink-0 text-warning-text" aria-hidden="true" />}
      title={waitingForAnswer === 1 ? "1 more assignment needs your answer" : `${waitingForAnswer} more assignments need your answer`}
      detail="Accept or decline in My Ops"
      trailing={ROW_END}
    />
  )
  const ownRows = assignmentRow || answerRow ? <>{assignmentRow}{answerRow}</> : null

  const signFor = !emergency && (
    myAssignment ? (
      <ActionSign
        situation={`${assignmentSituation}, ${papaOf(myAssignment)}`}
        label={myAssignment.awaitsAnswer ? "Answer now" : "Open My Ops"}
        onClick={() => router.push("/my-operations")}
      />
    ) : unassigned ? (
      <ActionSign
        situation={`${papaOf(unassigned)} ${departureWords(unassigned, checkedAt)}`}
        label="Assign a duty officer"
        href={journeyHref(unassigned)}
      />
    ) : null
  )

  const whoIsOnline = (
    <ErrorBoundary>
      <OnlineNow currentUserId={currentUser?.id ?? null} refreshKey={refreshKey} />
    </ErrorBoundary>
  )

  return (
    <div className="space-y-6">
      <Hood
        size="tall"
        title={canViewGlobalDashboard ? activeProgram?.name || "Dashboard" : firstName ? `Welcome back, ${firstName}` : "Dashboard"}
        // Not a live page, so it says nothing while all is well. It still
        // says "Offline", and what this phone has not sent yet.
        status={<ConnectionStatusPill state={!online ? "offline" : loadError ? "stale" : null} />}
        description={
          canViewGlobalDashboard
            ? [
                activeProgram ? programmeDay(activeProgram) ?? "Active programme" : programmeUnknown ? "The active programme could not be checked" : "No programme is active",
                under > 0 && `${under} ${under === 1 ? "journey" : "journeys"} under way`,
              ].filter(Boolean).join(", ")
            : `${officerUnit}, ${officerTeam}`
        }
        actions={wide && canOpenLiveMap && (
          <Button variant="outline" onClick={() => router.push("/command/watch?from=dashboard")}>
            <Columns2 aria-hidden="true" />
            Monitor and map
          </Button>
        )}
      >
        {canViewGlobalDashboard ? (
          <div className="xl:grid xl:grid-cols-[minmax(0,1.9fr)_minmax(19rem,1fr)] xl:items-center xl:gap-x-8 xl:pr-7">
            {!liveJourneys && !liveFailed
              ? <div role="status" className="px-5 nav:px-7"><Skeleton className="h-[134px] w-full rounded-xl" /><span className="sr-only">Loading live journeys</span></div>
              : circuit.length === 0
                ? <p className="px-5 pb-1 text-body text-muted-foreground nav:px-7">{liveJourneys ? "No journeys under way, and none leaving in the next hours." : "Live journeys could not be loaded. Trying again every minute."}</p>
                : <Circuit journeys={circuit} groupHref="/operations-monitor" className="xl:pl-5" />}
            <div className="min-w-0">
              {signFor && <div className="px-3 pt-3 nav:px-7 xl:px-0 xl:pt-0">{signFor}</div>}
              {liveJourneys && circuit.length > 0 && (
                <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-5 pt-2.5 text-body text-muted-foreground nav:px-7 xl:justify-between xl:px-1 xl:pt-4">
                  {([["moving", counts.moving], ["at the Theatre", counts.theatre], ["to start", counts.planned]] as const).map(([words, count]) => (
                    <span key={words} className="whitespace-nowrap"><strong className="text-title tabular-nums text-foreground">{count}</strong> {words}</span>
                  ))}
                </p>
              )}
            </div>
          </div>
        ) : signFor && (
          <div className="px-3 pt-1 nav:max-w-2xl nav:px-7">
            {signFor}
            {!emergency && myAssignment && (
              <p className="px-2 pt-2.5 text-body tabular-nums text-muted-foreground">
                {myAssignment.origin || "Origin"} to {myAssignment.destination || "Destination"}, {etdInLine(myAssignment.etd) ? `departure ${etdInLine(myAssignment.etd)}` : "no departure time"}
              </p>
            )}
          </div>
        )}
      </Hood>

      {showInstallModal && (
        <PWAInstallModal platform={pwaplatform} onClose={() => setShowInstallModal(false)} />
      )}

      {loadError && updatedAt && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
          <Clock className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <p className="min-w-0 flex-[1_1_12rem]">Could not refresh. Showing what was loaded at {formatLagosTime(updatedAt)}.</p>
          <Button variant="outline" pending={refreshing} onClick={() => void handleRefresh()}>Try again</Button>
        </div>
      )}
      {canViewGlobalDashboard && liveFailed && <JourneysNotChecked />}

      {/* A question for this officer comes before anything he only reads. */}
      <MissionRequestPrompt currentUserId={currentUser?.id ?? null} />

      {canViewGlobalDashboard ? (
        <div className="space-y-6 xl:grid xl:grid-cols-[minmax(0,1.9fr)_minmax(19rem,1fr)] xl:items-start xl:gap-x-6 xl:space-y-0">
          <div className="min-w-0 space-y-6 xl:order-2">
            <AlsoNeedsYou journeys={live} checkedAt={checkedAt} incidents={stats.incidents} inHood={!emergency && !myAssignment ? unassigned?.id : null} orange={emergency}>
              {ownRows}
            </AlsoNeedsYou>
            <MyDenWork currentUserId={currentUser?.id ?? null} />
            {besideLists && whoIsOnline}
          </div>
          <div className="min-w-0 space-y-6">
            <PlannedArrivals journeys={liveJourneys ?? (liveFailed ? [] : null)} checkedAt={checkedAt} canOpenMonitor />
            <Section
              title="Newest journeys"
              actions={<RouteLink href="/journeys" className="-my-1.5 inline-flex min-h-11 items-center text-row text-primary-text">All journeys</RouteLink>}
            >
              {recentJourneys.length === 0 ? (
                <Card className="p-0">
                  <RoadMessage title="No journeys yet" action={<Button variant="outline" onClick={() => router.push("/journeys")}>Create a journey</Button>}>
                    Create the first journey to see it here.
                  </RoadMessage>
                </Card>
              ) : (
                <Rows>
                  {recentJourneys.map((journey) => {
                    const created = Date.parse(journey.created_at ?? "")
                    return (
                      <Row
                        key={journey.id}
                        // Journeys scrolls to and highlights this journey.
                        href={`/journeys?highlight=${journey.id}`}
                        title={papaOf(journey)}
                        detail={[cheetahOf(journey) || "No Cheetah yet", `added ${Number.isNaN(created) ? "just now" : formatDistanceToNow(created, { addSuffix: true })}`].join(", ")}
                        trailing={<CallSignLabel sign={journey.status} width={36} />}
                      />
                    )
                  })}
                </Rows>
              )}
            </Section>
          </div>
        </div>
      ) : (
        <>
          {ownRows && <Rows>{ownRows}</Rows>}
          {/* The officer's own unit tasks and shifts (renders nothing if none). */}
          <MyDenWork currentUserId={currentUser?.id ?? null} />
          <Section
            title="My journeys"
            count={myScheduledJourneys.length}
            actions={myScheduledJourneys.length > 0 && <RouteLink href="/my-operations" className="-my-1.5 inline-flex min-h-11 items-center text-row text-primary-text">Open My Ops</RouteLink>}
          >
            {myScheduledJourneys.length === 0 ? (
              <Card className="p-0">
                <RoadMessage title="No duty assignments yet" action={<Button variant="outline" onClick={() => router.push("/my-operations")}>Open My Ops</Button>}>
                  You have no scheduled journeys. When Command assigns you to a convoy, it will appear here and in My Ops.
                </RoadMessage>
              </Card>
            ) : (
              <Rows>
                {myScheduledJourneys.slice(0, 5).map((journey) => (
                  <Row
                    key={journey.id}
                    href="/my-operations"
                    title={papaOf(journey)}
                    detail={<>
                      {journey.origin || "Origin"} to {journey.destination || "Destination"}
                      <span className="block tabular-nums">{etdInLine(journey.etd) ? `Departure ${etdInLine(journey.etd)}` : "No departure time"}, {cheetahOf(journey) || "no Cheetah yet"}</span>
                    </>}
                    trailing={<CallSignLabel sign={journey.status} width={36} />}
                  />
                ))}
              </Rows>
            )}
          </Section>
        </>
      )}

      {/* Who is online, for every officer. Beside the lists on Command's wide screen. */}
      {!(canViewGlobalDashboard && besideLists) && whoIsOnline}

      <div className="space-y-6 xl:grid xl:grid-cols-2 xl:items-start xl:gap-6 xl:space-y-0">
        <Section title={canViewGlobalDashboard ? "In numbers" : "Your post"}>
          <div className="rounded-xl bg-card px-4 text-card-foreground">
            {canViewGlobalDashboard ? (
              <Facts>
                <Fact name="Papas" detail="On record">{stats.totalPapas}</Fact>
                <Fact name="Cheetahs" detail="On record">{stats.totalCheetahs}</Fact>
                <Fact name="Journeys" detail="Planned or under way">{stats.activeJourneys}</Fact>
                <Fact name="Incidents" detail={stats.incidents > 0 ? "Open, need attention" : "None open"}>{stats.incidents}</Fact>
              </Facts>
            ) : (
              <Facts>
                <Fact name="Unit">{officerUnit}</Fact>
                <Fact name="Team" detail={currentUser?.is_team_head ? "Team Lead" : "Team Member"}>{currentUser?.team ? `Team ${toTitleCase(currentUser.team)}` : "Unassigned"}</Fact>
                <Fact name="Programme" detail={programmeUnknown ? "Refresh to try again" : null}>{activeProgram ? "Active now" : programmeUnknown ? "Not checked" : "None active now"}</Fact>
              </Facts>
            )}
          </div>
        </Section>

        <Section title="Shortcuts">
          <Rows>
            {quickActions.map(({ href, label, sub }) => <Row key={href} href={href} title={label} detail={sub} trailing={ROW_END} />)}
            {canOpenLiveMap && <Row title="Monitor and map" detail="Both on one screen" trailing={ROW_END} onOpen={() => router.push("/command/watch?from=dashboard")} />}
            {!isInstalled && <Row title="Install the app" detail="Faster access on this device" trailing={ROW_END} onOpen={() => void handleInstallClick()} />}
          </Rows>
        </Section>
      </div>

      {canViewGlobalDashboard && (
        <ErrorBoundary>
          <DashboardCharts refreshKey={refreshKey} />
        </ErrorBoundary>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 px-2 nav:px-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="outline" onClick={() => void handleRefresh()} disabled={refreshing} aria-label="Refresh dashboard">
            <RefreshCw className={cn(refreshing && "animate-spin")} aria-hidden="true" />
            {refreshing ? "Refreshing" : "Refresh"}
          </Button>
          {updatedAt && (
            // No aria-live: the text ticks every minute without new data.
            <p className="text-caption text-muted-foreground">Updated {formatDistanceToNow(updatedAt, { addSuffix: true })}</p>
          )}
        </div>
        {canDownloadReport && <OfficerStatusReportButton />}
      </div>
    </div>
  )
}
