"use client"

import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Edit3,
  IdCard,
  Info,
  Loader2,
  MessageSquareText,
  Phone,
  Plane,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave, NOTHING_SAVED } from "@/lib/save-check"
import { formatLagosTime } from "@/lib/lagos-date"
import { didNotTakePlace } from "@/lib/journey-not-held"
import { cheetahName } from "@/lib/cheetah-name"
import { getCallSignLabel } from "@/lib/constants/call-signs"
import { CallSignChip } from "@/components/ui/call-sign-chip"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import StarInput from "@/components/recognition/StarInput"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import DriversPanel, {
  driverOptionLabel,
  driverShortBlocker,
  journeyNeededDate,
  lagosDate,
  rethrowDriverError,
  useTangoDriverRoster,
} from "@/components/tango/DriversPanel"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork } from "@/components/units/unit-work-tabs"

type TangoOperationsProps = {
  /** Every Cheetah, so past allocations and drivers can name theirs. */
  cheetahs: any[]
  /** The ones the fleet list shows: every one, unless those from finished programmes were hidden. */
  listed?: any[]
  programs: any[]
}

export const TANGO_TABS = ["board", "allocations", "drivers", "partners", "feedback", "flights", "tasks", "team"] as const
export type TangoTab = (typeof TANGO_TABS)[number]

/** The tab named by ?tab=, or the call-sign board. */
export function resolveTangoTab(value: string | null | undefined): TangoTab {
  return (TANGO_TABS as readonly string[]).includes(value ?? "") ? (value as TangoTab) : "board"
}

/**
 * Who may allocate a Cheetah to this journey (mirrors the journey_cheetahs
 * policies): Command, Tango head / sub-leads, or a member doing programme work
 * on the journey's programme (can_work_unit_programme).
 */
export function canAllocateForJourney(
  access: { isCommand: boolean; canCoordinate: boolean },
  workProgramIds: ReadonlySet<string>,
  journey: { program_id?: string | null } | null | undefined,
): boolean {
  if (access.isCommand || access.canCoordinate) return true
  return Boolean(journey?.program_id && workProgramIds.has(journey.program_id))
}

type PartnerForm = {
  name: string
  partner_type: "internal" | "external"
  contact_name: string
  phone: string
  email: string
  notes: string
}

const emptyPartner: PartnerForm = {
  name: "",
  partner_type: "internal",
  contact_name: "",
  phone: "",
  email: "",
  notes: "",
}

const formatDateTime = (value?: string | null) => {
  if (!value) return "Time pending"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

/** Journeys that are over: nothing on them can be allocated, changed or removed. */
const CLOSED_JOURNEY_STATUSES = ["completed", "cancelled"]
const NOT_STARTED_STATUSES = ["planned", "scheduled", "planning"]

export function isClosedJourney(journey: { status?: string | null } | null | undefined): boolean {
  return CLOSED_JOURNEY_STATUSES.includes(journey?.status ?? "")
}

/**
 * Trips still to run or on the road. One that never ran ("Did not take place"
 * on Journeys) leaves Tango too, by the same rule.
 */
export function stillToRun<T extends { status?: string | null; programs?: { status?: string | null; end_date?: string | null } | null }>(journeys: T[], now: number): T[] {
  return journeys.filter((journey) => !didNotTakePlace(journey, journey.programs, now))
}

/** On the road now: started and not over. */
export function isMovingJourney(journey: { status?: string | null; current_status?: string | null }): boolean {
  const status = journey.status || journey.current_status || "planned"
  return !NOT_STARTED_STATUSES.includes(status) && !CLOSED_JOURNEY_STATUSES.includes(status)
}

type BoardJourney = { status?: string | null; current_status?: string | null; etd?: string | null; scheduled_departure?: string | null }

/** The call-sign board: trips on the road first, then the soonest to leave; no time set goes last. */
export function sortBoardJourneys<T extends BoardJourney>(journeys: T[]): T[] {
  const leaves = (journey: T) => {
    const time = new Date(journey.etd || journey.scheduled_departure || "").getTime()
    return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time
  }
  return [...journeys].sort((a, b) => {
    const moving = Number(isMovingJourney(b)) - Number(isMovingJourney(a))
    if (moving) return moving
    const [first, second] = [leaves(a), leaves(b)]
    return first === second ? 0 : first - second
  })
}

const LIFECYCLE_LABELS: Record<string, string> = {
  planned: "Planned",
  scheduled: "Planned",
  planning: "Planned",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
}

/** A journey status in words: "First Course", never "first_course". */
export function journeyStatusLabel(status: string | null | undefined): string {
  return statusWords(LIFECYCLE_LABELS[status || "planned"] ?? getCallSignLabel(status as string))
}

/**
 * Who is on duty for a journey, lead first. The officer named on the journey
 * itself stands in only when they have not declined or been taken off.
 */
export function dutyNames(journey: any, dutyOfficers: any[]): string[] {
  const team = dutyOfficers.filter((assignment: any) => assignment.journey_id === journey.id)
  const off = (assignment: any) => ["removed", "rejected"].includes(assignment.status)
  const names: string[] = team
    .filter((assignment: any) => !off(assignment))
    .sort((a: any, b: any) => Number(b.is_lead) - Number(a.is_lead))
    .map((assignment: any) => assignment.users?.full_name)
    .filter(Boolean)
  if (names.length) return names
  const stillOn = (id?: string | null) => !team.some((assignment: any) => off(assignment) && assignment.user_id === id)
  const fallback = (stillOn(journey.assigned_do_id) && journey.assigned_do?.full_name)
    || (stillOn(journey.assigned_duty_officer_id) && journey.assigned_duty_officer?.full_name)
  return fallback ? [fallback] : []
}

/** Any stored status as words: "en_route" becomes "En route". */
export function statusWords(status: string): string {
  const spaced = status.replace(/_/g, " ")
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const BOARD_MOVING_REFRESH_MS = 30_000
const BOARD_IDLE_REFRESH_MS = 60_000

/**
 * How often the open call-sign board re-reads its journeys: sooner while a trip
 * is on the road. React Query pauses this while the page is hidden, and it is
 * off on every other tab.
 */
export function boardRefreshInterval(boardOpen: boolean, journeys: BoardJourney[] | undefined, failed = false): number | false {
  if (!boardOpen) return false
  return !failed && journeys?.some(isMovingJourney) ? BOARD_MOVING_REFRESH_MS : BOARD_IDLE_REFRESH_MS
}

/** Papas with a flight still to come, soonest first; past flights never lead the list. */
export function nextPapaMovement(papa: { arrival_date?: string | null; departure_date?: string | null }, today: string): string | null {
  const upcoming = [papa.arrival_date, papa.departure_date]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.slice(0, 10))
    .filter((day) => day >= today)
  return upcoming.sort()[0] ?? null
}

export type FeedbackForm = {
  journey_id: string
  cheetah_id: string
  /** 0 = not rated yet. */
  rating: number
  safety_rating: number
  punctuality_rating: number
  cleanliness_rating: number
  notes: string
}

export const emptyFeedback: FeedbackForm = { journey_id: "", cheetah_id: "", rating: 0, safety_rating: 0, punctuality_rating: 0, cleanliness_rating: 0, notes: "" }

/** The scores to store: a detail nobody tapped is left empty, not sent as a mark. */
export function feedbackScores(form: FeedbackForm) {
  return {
    rating: form.rating,
    safety_rating: form.safety_rating || null,
    punctuality_rating: form.punctuality_rating || null,
    cleanliness_rating: form.cleanliness_rating || null,
  }
}

/** Cheetah `status` values that cannot take a new journey (see the vehicle form in CheetahsClient). */
const UNAVAILABLE_VEHICLE_STATUSES = ["maintenance", "retired"]
/** journey_cheetahs rows in these states no longer hold the vehicle. */
const RELEASED_ALLOCATION_STATUSES = ["completed", "cancelled"]
/** Allocation form: the officer chose "no driver" on purpose (not the vehicle's default). */
export const NO_DRIVER = "__no_driver__"

/** Allocation row picker: an older free-text driver that is not on the driver list. */
export const LEGACY_DRIVER = "__legacy_driver__"

/**
 * The driver part of a new journey_cheetahs row. "" leaves it to the database
 * (the vehicle's default driver, when that driver may work). NO_DRIVER sends
 * driver_name '': tango_journey_cheetah_driver() then skips the default and
 * stores the blank as NULL.
 */
export function allocationDriverFields(driverChoice: string): { driver_id?: string; driver_name?: string } {
  if (!driverChoice) return {}
  if (driverChoice === NO_DRIVER) return { driver_name: "" }
  return { driver_id: driverChoice }
}

type AllocationDriver = { driver_id?: string | null; driver_name?: string | null }

/** The value the allocation row's driver picker shows. */
export function allocationDriverValue(allocation: AllocationDriver): string {
  if (allocation.driver_id) return allocation.driver_id
  return allocation.driver_name ? LEGACY_DRIVER : NO_DRIVER
}

/**
 * What choosing `value` in an allocation row's driver picker changes, or null
 * when nothing does. "No driver" also clears an older free-text driver.
 */
export function allocationDriverChange(allocation: AllocationDriver, value: string): { driverId: string | null } | null {
  if (value === LEGACY_DRIVER) return null
  const driverId = value === NO_DRIVER ? null : value
  if (driverId === (allocation.driver_id ?? null) && (driverId !== null || !allocation.driver_name)) return null
  return { driverId }
}

/**
 * The allocation form after the officer picks a Cheetah. A driver the officer
 * chose stays; a driver filled in from the previous vehicle's default is
 * replaced by the new vehicle's default (when that driver may work).
 */
export function allocationFormForCheetah<T extends { cheetah_id: string; driver_id: string; driver_auto: boolean }>(
  current: T,
  cheetahId: string,
  usableDefault: string | null,
): T {
  if (current.driver_id && !current.driver_auto) return { ...current, cheetah_id: cheetahId }
  return { ...current, cheetah_id: cheetahId, driver_id: usableDefault ?? "", driver_auto: Boolean(usableDefault) }
}

const journeyLabel = (journey: any) =>
  journey?.name || [journey?.origin, journey?.destination].filter(Boolean).join(" → ") || "Unnamed journey"

const statusVariant = (status?: string | null): "success" | "warning" | "secondary" | "destructive" | "outline" => {
  if (["active", "in_progress", "arrived", "completed", "submitted"].includes(status || "")) return "success"
  if (["delayed", "attention", "pending", "planned"].includes(status || "")) return "warning"
  if (["cancelled", "failed", "rejected"].includes(status || "")) return "destructive"
  return "secondary"
}

function QueryNotice({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-warning/25 bg-warning/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">The rest of Tango remains available while this data reconnects.</p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} className="gap-2">
        <RefreshCw className="h-3.5 w-3.5" /> Retry
      </Button>
    </div>
  )
}

export default function TangoOperations({ cheetahs, listed = cheetahs, programs }: TangoOperationsProps) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const searchParams = useSearchParams()
  const tango = useUnitAccess("tango")
  // ?tab= wins whenever it changes (a notification link to ?tab=drivers);
  // a tab the officer picks holds until then.
  const tabParam = searchParams.get("tab")
  const [pickedTab, setPickedTab] = useState<{ tab: TangoTab; param: string | null } | null>(null)
  // Tasks and Programme team: Tango members and Command (the components decide who edits).
  const canSeeWork = canSeeUnitWork(tango)
  const shownTab = pickedTab && pickedTab.param === tabParam ? pickedTab.tab : resolveTangoTab(tabParam)
  // A programme's HOP who is not in Tango comes here to add Cheetahs and
  // drivers. The other tabs read Tango's own records, which the database keeps
  // from them, so those would look empty when they are not.
  const hopOnly = tango.isProgrammeHop
  const activeTab: TangoTab = hopOnly ? "drivers" : (shownTab === "tasks" || shownTab === "team") && !canSeeWork ? "board" : shownTab
  const changeTab = (value: string) => {
    const tab = resolveTangoTab(value)
    setPickedTab({ tab, param: tabParam })
    try {
      const url = new URL(window.location.href)
      url.searchParams.set("tab", tab)
      window.history.replaceState(window.history.state, "", url)
    } catch {
      // The tab still changes; only the shareable URL is skipped.
    }
  }

  const [partnerForm, setPartnerForm] = useState<PartnerForm>(emptyPartner)
  const [editingPartnerId, setEditingPartnerId] = useState<string | null>(null)
  const [allocationForm, setAllocationForm] = useState({
    journey_id: "",
    cheetah_id: "",
    assignment_role: "support",
    driver_id: "",
    /** driver_id came from the vehicle's default, not from the officer. */
    driver_auto: false,
  })
  const [feedbackForm, setFeedbackForm] = useState<FeedbackForm>(emptyFeedback)
  const [showPastAllocations, setShowPastAllocations] = useState(false)

  // Each tab reads only what it shows, when it is opened.
  const boardOpen = activeTab === "board"
  const needsJourneys = boardOpen || activeTab === "allocations" || activeTab === "feedback"

  // The tab strip scrolls sideways on a phone, so a tab opened by a link can
  // start out of sight. Scrolls the strip only, never the page.
  const tabStrip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = tabStrip.current
    const active = strip?.querySelector<HTMLElement>('[data-state="active"]')
    if (strip && active) strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.clientWidth) / 2
  }, [activeTab, canSeeWork])

  const partnersQuery = useQuery({
    queryKey: ["fleet-partners"],
    enabled: activeTab === "partners" || activeTab === "drivers",
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("fleet_partners").select("*").order("name")
      if (error) throw error
      return data || []
    },
  })

  const journeysQuery = useQuery({
    queryKey: ["tango-journeys-board"],
    enabled: needsJourneys,
    refetchInterval: (query): number | false => boardRefreshInterval(boardOpen, query.state.data as any[] | undefined, query.state.status === "error"),
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any)
        .from("journeys")
        .select("id,name,origin,destination,status,current_status,current_call_sign,program_id,papa_id,assigned_cheetah_id,assigned_do_id,assigned_duty_officer_id,scheduled_departure,scheduled_arrival,etd,eta,created_at,is_deleted,programs:programs!program_id(status,end_date),assigned_do:users!journeys_assigned_do_id_fkey(full_name),assigned_duty_officer:users!journeys_assigned_duty_officer_id_fkey(full_name)")
        .or("is_deleted.is.null,is_deleted.eq.false")
        .or("status.is.null,status.not.in.(completed,cancelled)")
        .order("scheduled_departure", { ascending: false, nullsFirst: false })
        .limit(250)
      if (error) throw error
      return stillToRun<any>(data || [], Date.now())
    },
  })

  // Allocations and duty officers of open journeys only. They used to be "the
  // newest 250" and "any 500" rows of all time, so a live trip could lose its
  // Cheetah or Duty Officer, and finished trips had no name.
  const allocationsQuery = useQuery({
    queryKey: ["journey-cheetahs", "open"],
    enabled: needsJourneys,
    refetchInterval: boardOpen ? BOARD_IDLE_REFRESH_MS : false,
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any)
        .from("journey_cheetahs")
        .select("*,journeys!inner(id,name,origin,destination,status,program_id,is_deleted,etd,scheduled_departure,created_at,programs:programs!program_id(status,end_date))")
        .eq("journeys.is_deleted", false)
        .or("status.is.null,status.not.in.(completed,cancelled)", { referencedTable: "journeys" })
        .order("created_at", { ascending: false })
        .limit(500)
      if (error) throw error
      return ((data || []) as any[]).filter((allocation) => stillToRun([allocation.journeys], Date.now()).length > 0)
    },
  })

  const pastAllocationsQuery = useQuery({
    queryKey: ["journey-cheetahs", "past"],
    enabled: activeTab === "allocations" && showPastAllocations,
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any)
        .from("journey_cheetahs")
        .select("*,journeys!inner(id,name,origin,destination,status,program_id)")
        .in("journeys.status", CLOSED_JOURNEY_STATUSES)
        .order("created_at", { ascending: false })
        .limit(100)
      if (error) throw error
      return data || []
    },
  })

  const dutyOfficersQuery = useQuery({
    queryKey: ["tango-duty-officers"],
    enabled: boardOpen || activeTab === "feedback",
    refetchInterval: boardOpen ? BOARD_IDLE_REFRESH_MS : false,
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any)
        .from("journey_duty_officers")
        .select("journey_id,user_id,is_lead,status,users(full_name),journeys!inner(status,is_deleted)")
        .eq("journeys.is_deleted", false)
        .or("status.is.null,status.not.in.(completed,cancelled)", { referencedTable: "journeys" })
        .order("created_at", { ascending: true })
        .limit(1000)
      if (error) throw error
      return data || []
    },
  })

  const feedbackQuery = useQuery({
    queryKey: ["driver-feedback"],
    enabled: activeTab === "feedback",
    // Its live updates run only while the tab is open, so read again on opening.
    staleTime: 0,
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any)
        .from("driver_feedback")
        .select("*,journeys(name,origin,destination),reviewer:users!driver_feedback_reviewer_id_fkey(full_name)")
        .order("created_at", { ascending: false })
        .limit(80)
      if (error) throw error
      return data || []
    },
  })

  const flightsQuery = useQuery({
    queryKey: ["tango-papa-itineraries"],
    enabled: activeTab === "flights",
    queryFn: async (): Promise<any[]> => {
      const today = lagosDate(new Date()) as string
      // Papas on open programmes with a flight today or later (or no date yet).
      // The legs come with them, so legs that could not be read are an error
      // with a retry, not a Papa who seems to have no flight.
      const { data, error } = await (supabase as any)
        .from("papas")
        .select("id,program_id,title,full_name,airline,flight_provider,flight_number,arrival_date,departure_date,flight_arrival_time,flight_departure_time,arrival_city,arrival_country,programs!inner(status),flight_itineraries(id,status,flight_legs(*))")
        .or("is_deleted.is.null,is_deleted.eq.false")
        .in("programs.status", ["planning", "active"])
        .or(`arrival_date.gte.${today},departure_date.gte.${today},arrival_date.is.null`)
        .order("arrival_date", { ascending: true, nullsFirst: false })
        .limit(200)
      if (error) throw error
      return data || []
    },
  })

  const feedbackOpen = activeTab === "feedback"
  useEffect(() => {
    if (!feedbackOpen) return
    const channel = supabase
      .channel("tango-driver-feedback-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "driver_feedback" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["driver-feedback"] })
      })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [feedbackOpen, queryClient, supabase])

  const userId = tango.currentUser?.id ?? null
  // fleet_partners writes: Tango head (can_manage_unit). cheetahs writes: head or Command.
  const canManagePartners = tango.canManage
  const canManageFleet = tango.canManage || tango.isCommand
  const canViewDrivers = tango.isMember || tango.isCommand || hopOnly
  const rosterQuery = useTangoDriverRoster(canViewDrivers && (activeTab === "allocations" || activeTab === "drivers" || feedbackOpen))
  const roster = useMemo(() => rosterQuery.data ?? [], [rosterQuery.data])
  const driverById = useMemo(() => new Map(roster.map((driver) => [driver.id, driver] as [string, any])), [roster])
  const today = lagosDate(new Date()) as string
  const journeys = useMemo<any[]>(() => journeysQuery.data || [], [journeysQuery.data])
  const allocations = useMemo<any[]>(() => allocationsQuery.data || [], [allocationsQuery.data])
  const dutyOfficers = useMemo<any[]>(() => dutyOfficersQuery.data || [], [dutyOfficersQuery.data])
  const cheetahById = useMemo(() => new Map<string, any>(cheetahs.map((cheetah: any) => [cheetah.id, cheetah] as [string, any])), [cheetahs])
  const journeyById = useMemo(() => new Map<string, any>(journeys.map((journey: any) => [journey.id, journey] as [string, any])), [journeys])
  const activeJourneys = useMemo(
    () => sortBoardJourneys(journeys.filter((journey: any) => !CLOSED_JOURNEY_STATUSES.includes(journey.status || journey.current_status))),
    [journeys],
  )

  // Programmes this member may allocate on (can_work_unit_programme). Command
  // and Tango head / sub-leads need no lookup.
  const journeyProgramIds = Array.from(new Set<string>(activeJourneys.map((journey: any) => journey.program_id).filter(Boolean))).sort()
  const needsWorkLookup = tango.isMember && !tango.canCoordinate && !tango.isCommand && journeyProgramIds.length > 0
  const workQuery = useQuery({
    queryKey: ["unit-access", "tango-programme-work", userId, journeyProgramIds.join(",")],
    queryFn: async () => {
      const allowed = await Promise.all(journeyProgramIds.map(async (programId) => {
        const { data, error } = await (supabase as any).rpc("can_work_unit_programme", { unit_slug: "tango", target_program: programId })
        if (error) throw error
        return data === true ? programId : null
      }))
      return allowed.filter((programId): programId is string => Boolean(programId))
    },
    enabled: needsWorkLookup,
    staleTime: 60 * 1000,
  })
  const workProgramIds = useMemo(() => new Set<string>(workQuery.data ?? []), [workQuery.data])
  const canAllocate = (journey: any) => canAllocateForJourney(tango, workProgramIds, journey)
  const allocatableJourneys = activeJourneys.filter(canAllocate)
  const showAllocationForm = tango.isCommand || tango.canCoordinate || allocatableJourneys.length > 0

  const myJourneyIds = useMemo(() => {
    if (!userId) return new Set<string>()
    const ids = new Set<string>()
    const rejectedIds = new Set<string>()
    dutyOfficers.forEach((assignment: any) => {
      if (assignment.user_id === userId && assignment.status === "rejected") rejectedIds.add(assignment.journey_id)
      if (assignment.user_id === userId && !["removed", "rejected"].includes(assignment.status)) ids.add(assignment.journey_id)
    })
    journeys.forEach((journey: any) => {
      if (!rejectedIds.has(journey.id) && (journey.assigned_do_id === userId || journey.assigned_duty_officer_id === userId)) ids.add(journey.id)
    })
    return ids
  }, [dutyOfficers, journeys, userId])

  const myJourneys = activeJourneys.filter((journey: any) => myJourneyIds.has(journey.id))
  const feedbackJourneyOptions = myJourneys

  const savePartner = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before saving a partner")
      const payload = {
        ...partnerForm,
        name: partnerForm.name.trim(),
        contact_name: partnerForm.contact_name.trim() || null,
        phone: partnerForm.phone.trim() || null,
        email: partnerForm.email.trim() || null,
        notes: partnerForm.notes.trim() || null,
        is_active: true,
      }
      if (!payload.name) throw new UserFacingError("Partner name is required")
      const query = (supabase as any).from("fleet_partners")
      if (editingPartnerId) {
        await mustSave(query.update(payload).eq("id", editingPartnerId).select("id"))
        return
      }
      const { error } = await query.insert({ ...payload, created_by: userId })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(editingPartnerId ? "Partner updated" : "Partner added")
      setEditingPartnerId(null)
      setPartnerForm(emptyPartner)
      void queryClient.invalidateQueries({ queryKey: ["fleet-partners"] })
    },
    onError: (error: any) => notifyError(error, "Partner could not be saved"),
  })

  const deletePartner = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("fleet_partners").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Partner removed")
      void queryClient.invalidateQueries({ queryKey: ["fleet-partners"] })
    },
    onError: (error: any) => notifyError(error, "Partner could not be removed"),
  })

  const linkVehicle = useMutation({
    mutationFn: async ({ cheetahId, partnerId, ownershipType }: { cheetahId: string; partnerId: string | null; ownershipType: string }) => {
      await mustSave((supabase as any)
        .from("cheetahs")
        .update({ partner_id: partnerId, ownership_type: ownershipType })
        .eq("id", cheetahId)
        .select("id"))
    },
    // The ownership selects are controlled by the cached vehicle, so show the
    // choice straight away and put it back if the save fails.
    onMutate: async ({ cheetahId, partnerId, ownershipType }) => {
      await queryClient.cancelQueries({ queryKey: ["cheetahs"] })
      const previous = queryClient.getQueryData<any[]>(["cheetahs"])
      queryClient.setQueryData<any[]>(["cheetahs"], (current) =>
        current?.map((cheetah) => cheetah.id === cheetahId ? { ...cheetah, partner_id: partnerId, ownership_type: ownershipType } : cheetah)
      )
      return { previous }
    },
    onSuccess: () => {
      toast.success("Fleet ownership updated")
    },
    onError: (error: any, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(["cheetahs"], context.previous)
      notifyError(error, "Vehicle ownership could not be updated")
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["cheetahs"] })
    },
  })

  const addAllocation = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before assigning a vehicle")
      if (!allocationForm.journey_id || !allocationForm.cheetah_id) throw new UserFacingError("Choose a journey and Cheetah")
      if (!canAllocate(journeyById.get(allocationForm.journey_id))) throw new UserFacingError("You are not active on this journey's programme yet")
      // driver_name / driver_phone are copied from the driver by the database.
      const { error } = await (supabase as any).from("journey_cheetahs").insert({
        journey_id: allocationForm.journey_id,
        cheetah_id: allocationForm.cheetah_id,
        assignment_role: allocationForm.assignment_role,
        ...allocationDriverFields(allocationForm.driver_id),
        status: "assigned",
        assigned_by: userId,
      })
      if (error) rethrowDriverError(error)
    },
    onSuccess: () => {
      toast.success("Cheetah assigned to journey")
      setAllocationForm({ journey_id: "", cheetah_id: "", assignment_role: "support", driver_id: "", driver_auto: false })
      void queryClient.invalidateQueries({ queryKey: ["journey-cheetahs"] })
      void queryClient.invalidateQueries({ queryKey: ["tango-journeys-board"] })
    },
    onError: (error: any) => notifyError(error, "Cheetah could not be assigned"),
  })

  // Change or clear the driver on an existing allocation. Setting a driver is
  // guarded and copied by the database; clearing also clears the copied text.
  const setAllocationDriver = useMutation({
    mutationFn: async ({ id, driverId }: { id: string; driverId: string | null }) => {
      const payload = driverId ? { driver_id: driverId } : { driver_id: null, driver_name: null, driver_phone: null }
      const { data, error } = await (supabase as any).from("journey_cheetahs").update(payload).eq("id", id).select("id")
      if (error) rethrowDriverError(error)
      if (!data?.length) throw new UserFacingError(NOTHING_SAVED)
    },
    onSuccess: (_data, { driverId }) => {
      toast.success(driverId ? "Driver updated" : "Driver removed from the allocation")
      void queryClient.invalidateQueries({ queryKey: ["journey-cheetahs"] })
    },
    onError: (error: any) => notifyError(error, "Driver could not be changed"),
  })

  const removeAllocation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("journey_cheetahs").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Vehicle allocation removed")
      void queryClient.invalidateQueries({ queryKey: ["journey-cheetahs"] })
      void queryClient.invalidateQueries({ queryKey: ["tango-journeys-board"] })
    },
    onError: (error: any) => notifyError(error, "Allocation could not be removed"),
  })

  const submitFeedback = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before sending feedback")
      if (!feedbackForm.journey_id || !feedbackForm.cheetah_id) throw new UserFacingError("Choose the journey and Cheetah")
      if (!myJourneyIds.has(feedbackForm.journey_id)) throw new UserFacingError("Only an assigned Duty Officer can review this journey")
      if (!feedbackForm.rating) throw new UserFacingError("Tap the stars to give an overall rating")
      const journey = journeyById.get(feedbackForm.journey_id)
      const { error } = await (supabase as any).from("driver_feedback").insert({
        journey_id: feedbackForm.journey_id,
        cheetah_id: feedbackForm.cheetah_id,
        ...feedbackScores(feedbackForm),
        papa_id: journey?.papa_id || null,
        reviewer_id: userId,
        notes: feedbackForm.notes.trim() || null,
        status: "submitted",
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Driver feedback sent")
      setFeedbackForm(emptyFeedback)
      void queryClient.invalidateQueries({ queryKey: ["driver-feedback"] })
    },
    onError: (error: any) => notifyError(error, "Feedback could not be sent"),
  })

  const handlePartnerSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!savePartner.isPending) savePartner.mutate()
  }

  const handleAllocationSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!addAllocation.isPending) addAllocation.mutate()
  }

  const handleFeedbackSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!submitFeedback.isPending) submitFeedback.mutate()
  }

  const allocationsForJourney = (journey: any) => {
    const rows = allocations.filter((allocation: any) => allocation.journey_id === journey.id)
    if (!rows.length && journey.assigned_cheetah_id) {
      return [{ id: `legacy-${journey.id}`, cheetah_id: journey.assigned_cheetah_id, assignment_role: "primary", status: "assigned", legacy: true }]
    }
    return rows
  }

  const dutyNamesForJourney = (journey: any) => dutyNames(journey, dutyOfficers)

  // Vehicles under maintenance or retired are not offered for a new journey.
  // The current choice stays listed so the select never shows a blank value.
  const allocatableCheetahs = cheetahs.filter((cheetah: any) =>
    !UNAVAILABLE_VEHICLE_STATUSES.includes(cheetah.status) || cheetah.id === allocationForm.cheetah_id
  )
  const hiddenVehicleCount = cheetahs.length - allocatableCheetahs.length

  // Other active journeys already holding the chosen Cheetah (a warning only).
  const conflictingJourneys = allocationForm.cheetah_id
    ? activeJourneys.filter((journey: any) =>
        journey.id !== allocationForm.journey_id &&
        allocationsForJourney(journey).some((allocation: any) =>
          allocation.cheetah_id === allocationForm.cheetah_id && !RELEASED_ALLOCATION_STATUSES.includes(allocation.status)
        )
      )
    : []

  const flightRows = useMemo(() => (flightsQuery.data ?? []).map((papa: any) => {
    const legs = (papa.flight_itineraries ?? [])
      .filter((itinerary: any) => itinerary.status !== "cancelled")
      .flatMap((itinerary: any) => itinerary.flight_legs ?? [])
      .sort((a: any, b: any) => Number(a.leg_order || 0) - Number(b.leg_order || 0))
    if (!legs.length && papa.flight_number) {
      legs.push({
        id: `legacy-${papa.id}`,
        flight_number: papa.flight_number,
        airline: papa.airline || papa.flight_provider,
        origin: null,
        destination: [papa.arrival_city, papa.arrival_country].filter(Boolean).join(", "),
        scheduled_departure: papa.flight_departure_time || papa.departure_date,
        scheduled_arrival: papa.flight_arrival_time || papa.arrival_date,
        status: "scheduled",
      })
    }
    return { papa, legs, next: nextPapaMovement(papa, today) }
  }).filter((row: any) => row.legs.length)
    // No date still to come (not entered yet) goes last.
    .sort((a: any, b: any) => (a.next ?? "9999").localeCompare(b.next ?? "9999")), [flightsQuery.data, today])

  // The board names Cheetahs and Duty Officers from two reads beside the
  // journeys. While either has no answer, a gap is "not known", not "none".
  const allocationsKnown = allocationsQuery.data !== undefined
  const dutyKnown = dutyOfficersQuery.data !== undefined
  const boardGapFailed = (allocationsQuery.isError && !allocationsKnown) || (dutyOfficersQuery.isError && !dutyKnown)
  const refreshBoard = () => { void journeysQuery.refetch(); void allocationsQuery.refetch(); void dutyOfficersQuery.refetch() }
  const shownAllocationsQuery = showPastAllocations ? pastAllocationsQuery : allocationsQuery
  const shownAllocations = showPastAllocations ? pastAllocationsQuery.data ?? [] : allocations
  const boardRefreshing = journeysQuery.isFetching || allocationsQuery.isFetching || dutyOfficersQuery.isFetching

  const allocationJourney = journeyById.get(allocationForm.journey_id)
  const allocationNeeded = journeyNeededDate(allocationJourney)
  const chooseAllocationCheetah = (cheetahId: string) => {
    // Start from the vehicle's default driver when that driver can work.
    const fallback = cheetahId ? cheetahById.get(cheetahId)?.default_driver_id : null
    const driver = fallback ? driverById.get(fallback) : null
    const usable = driver && !driverShortBlocker(driver, allocationNeeded, today) ? (fallback as string) : null
    setAllocationForm((current) => allocationFormForCheetah(current, cheetahId, usable))
  }

  return (
    <section className="space-y-4" aria-labelledby="tango-operations-title">
      <div className="flex flex-col gap-3 rounded-2xl border bg-card/70 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-success" aria-hidden="true" />
            <p className="text-xs font-semibold tracking-[0.16em] text-success">TRANSPORT DESK</p>
          </div>
          <h2 id="tango-operations-title" className="mt-2 text-xl font-semibold tracking-tight">{hopOnly ? "Drivers" : "Journeys, drivers and partner fleet"}</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {hopOnly
              ? "Add Cheetahs and drivers to the programme you head. Tango looks after the rest of their records."
              : "Allocate more than one Cheetah, monitor operational call signs, review driver service and read Papa flight movements."}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {hopOnly ? null : tango.canCoordinate ? "Coordinator controls enabled" : tango.isCommand ? "Command controls enabled" : "Operational view"}
        </p>
      </div>

      {/* A failed membership read is reported once, by CheetahsClient above. */}

      <Tabs value={activeTab} onValueChange={changeTab} className="w-full">
        <TabsList ref={tabStrip} className={`relative h-auto w-full justify-start overflow-x-auto p-1 ${hopOnly ? "hidden" : ""}`}>
          <TabsTrigger value="board" className="gap-2"><Route className="h-3.5 w-3.5" />Call-sign board</TabsTrigger>
          <TabsTrigger value="allocations" className="gap-2"><Car className="h-3.5 w-3.5" />Allocations</TabsTrigger>
          <TabsTrigger value="drivers" className="gap-2"><IdCard className="h-3.5 w-3.5" />Drivers</TabsTrigger>
          <TabsTrigger value="partners" className="gap-2"><Building2 className="h-3.5 w-3.5" />Partners</TabsTrigger>
          <TabsTrigger value="feedback" className="gap-2"><MessageSquareText className="h-3.5 w-3.5" />Driver feedback</TabsTrigger>
          <TabsTrigger value="flights" className="gap-2"><Plane className="h-3.5 w-3.5" />Papa flights</TabsTrigger>
          {canSeeWork && (
            <>
              <TabsTrigger value="tasks" className="gap-2"><ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />Tasks</TabsTrigger>
              <TabsTrigger value="team" className="gap-2"><UsersRound className="h-3.5 w-3.5" aria-hidden="true" />Programme team</TabsTrigger>
            </>
          )}
        </TabsList>

        <TabsContent value="board" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {journeysQuery.dataUpdatedAt ? `Updated ${formatLagosTime(journeysQuery.dataUpdatedAt)}. Refreshes by itself while open.` : "Not loaded yet"}
            </p>
            <Button type="button" variant="outline" size="sm" pending={boardRefreshing} onClick={refreshBoard}>
              {!boardRefreshing && <RefreshCw aria-hidden="true" />}Refresh
            </Button>
          </div>
          {boardGapFailed && <QueryNotice title="Some Cheetahs and Duty Officers could not be loaded" onRetry={refreshBoard} />}
          <ListState
            query={journeysQuery}
            isEmpty={activeJourneys.length === 0}
            errorTitle="The journey board could not be loaded"
            empty={<EmptyState icon={CheckCircle2} title="No active transport movements" description="Planned journeys will appear here with their Duty Officers and Cheetahs." className="rounded-xl border border-dashed" />}
          >
            <div className="grid gap-3 xl:grid-cols-2">
              {activeJourneys.map((journey: any) => {
                const journeyAllocations = allocationsForJourney(journey)
                const dutyNames = dutyNamesForJourney(journey)
                const program = programs.find((item: any) => item.id === journey.program_id)
                const status = journey.status || journey.current_status || "planned"
                const statusLabel = journeyStatusLabel(status)
                return (
                  <article key={journey.id} className="rounded-xl border bg-card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <CallSignChip callSign={status} label={statusLabel} size="sm" />
                          {journey.current_call_sign && journey.current_call_sign !== statusLabel && <span className="font-mono text-xs font-semibold text-success">{journey.current_call_sign}</span>}
                        </div>
                        <h3 className="mt-2 line-clamp-2 break-words font-semibold">{journeyLabel(journey)}</h3>
                        {program?.name && <p className="mt-0.5 truncate text-xs text-muted-foreground">{program.name}</p>}
                      </div>
                      <div className="shrink-0 text-right">
                        {allocationsKnown || journeyAllocations.length > 0 ? (
                          <>
                            <p className="text-2xl font-semibold tabular-nums">{journeyAllocations.length}{allocationsKnown ? "" : "+"}</p>
                            <p className="text-xs text-muted-foreground">Cheetah{journeyAllocations.length === 1 ? "" : "s"}</p>
                          </>
                        ) : (
                          <p className="text-xs text-muted-foreground">Cheetahs not known</p>
                        )}
                      </div>
                    </div>
                    <ul className="mt-4 space-y-2">
                      {journeyAllocations.map((allocation: any) => {
                        const vehicle = cheetahById.get(allocation.cheetah_id)
                        // Free text or the vehicle's own driver until the allocation names one.
                        const driverName = allocation.driver_name || (allocation.legacy ? vehicle?.driver_name : null)
                        const driverPhone = allocation.driver_phone || (allocation.legacy ? vehicle?.driver_phone : null)
                        return (
                          <li key={allocation.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs">
                            <Car className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                            <strong>{vehicle?.call_sign || vehicle?.registration_number || "Cheetah"}</strong>
                            <span className="text-muted-foreground">{allocation.assignment_role || "support"}</span>
                            <span className="min-w-0 break-words">{driverName || "No driver yet"}</span>
                            {driverPhone && (
                              <a href={`tel:${driverPhone}`} aria-label={`Call ${driverName || "the driver"}`} className="ml-auto inline-flex min-h-11 items-center gap-1.5 px-1 font-medium text-success underline-offset-2 hover:underline sm:min-h-0">
                                <Phone className="h-3.5 w-3.5" aria-hidden="true" />{driverPhone}
                              </a>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                    <div className="mt-4 grid gap-2 border-t pt-3 text-xs text-muted-foreground sm:grid-cols-2">
                      <span className="flex items-center gap-2"><UsersRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{dutyNames.length ? dutyNames.join(", ") : dutyKnown ? "Duty Officer not assigned" : "Duty Officer not known"}</span>
                      <span className="flex items-center gap-2"><Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{formatDateTime(journey.etd || journey.scheduled_departure)}</span>
                    </div>
                  </article>
                )
              })}
            </div>
          </ListState>
        </TabsContent>

        <TabsContent value="allocations" className="space-y-4">
          {workQuery.isError && <QueryNotice title="Your programme work could not be checked" onRetry={() => void workQuery.refetch()} />}
          {!showAllocationForm && tango.isMember && journeysQuery.data !== undefined && !workQuery.isLoading && !workQuery.isError && (
            <p role="status" className="flex items-start gap-2 rounded-xl border bg-muted/30 p-3 text-sm text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>You are not active on a programme with Tango work yet. The Tango head and sub-leads allocate Cheetahs; you can follow every allocation below.</span>
            </p>
          )}
          {showAllocationForm && journeysQuery.isError && journeysQuery.data === undefined && <QueryNotice title="The journeys could not be loaded" onRetry={() => void journeysQuery.refetch()} />}
          {showAllocationForm && (
            <form onSubmit={handleAllocationSubmit} className="grid gap-4 rounded-xl border bg-muted/20 p-4 sm:grid-cols-2 lg:grid-cols-[1.35fr_1fr_.7fr_1.2fr_auto] lg:items-end">
              <div className="space-y-2">
                <Label>Journey</Label>
                <Select value={allocationForm.journey_id || "none"} onValueChange={(value) => setAllocationForm((current) => ({ ...current, journey_id: value === "none" ? "" : value }))}>
                  <SelectTrigger aria-label="Journey"><SelectValue placeholder="Choose journey" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">Choose journey</SelectItem>{allocatableJourneys.map((journey: any) => <SelectItem key={journey.id} value={journey.id}>{journeyLabel(journey)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Cheetah</Label>
                <Select value={allocationForm.cheetah_id || "none"} onValueChange={(value) => chooseAllocationCheetah(value === "none" ? "" : value)}>
                  <SelectTrigger aria-label="Cheetah"><SelectValue placeholder="Choose Cheetah" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">Choose Cheetah</SelectItem>{allocatableCheetahs.map((cheetah: any) => <SelectItem key={cheetah.id} value={cheetah.id}>{cheetahName(cheetah)}</SelectItem>)}</SelectContent>
                </Select>
                {hiddenVehicleCount > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {hiddenVehicleCount} in maintenance or retired {hiddenVehicleCount === 1 ? "is" : "are"} not listed.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={allocationForm.assignment_role} onValueChange={(value) => setAllocationForm((current) => ({ ...current, assignment_role: value }))}>
                  <SelectTrigger aria-label="Allocation role"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="primary">Primary</SelectItem><SelectItem value="support">Support</SelectItem><SelectItem value="luggage">Luggage</SelectItem><SelectItem value="security">Security</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="allocation-driver">Driver</Label>
                <Select value={allocationForm.driver_id || "auto"} onValueChange={(value) => setAllocationForm((current) => ({ ...current, driver_id: value === "auto" ? "" : value, driver_auto: false }))}>
                  <SelectTrigger id="allocation-driver" aria-label="Driver"><SelectValue placeholder="Choose driver" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Vehicle&apos;s default driver (if available)</SelectItem>
                    <SelectItem value={NO_DRIVER}>No driver for this journey</SelectItem>
                    {roster.filter((driver) => driver.status !== "inactive" || driver.id === allocationForm.driver_id).map((driver) => {
                      const reason = driverShortBlocker(driver, allocationNeeded, today)
                      return <SelectItem key={driver.id} value={driver.id} disabled={Boolean(reason)}>{driverOptionLabel(driver, reason)}</SelectItem>
                    })}
                  </SelectContent>
                </Select>
                {rosterQuery.isError && <p className="text-xs text-muted-foreground">Drivers could not be loaded; the vehicle&apos;s default driver is used.</p>}
              </div>
              <Button type="submit" disabled={addAllocation.isPending} className="gap-2">{addAllocation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Assign</Button>
              {conflictingJourneys.length > 0 && (
                <p role="status" className="flex min-w-0 items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-2.5 text-xs text-warning lg:col-span-full">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">
                    This Cheetah is already allocated to {conflictingJourneys.map((journey: any) => journeyLabel(journey)).join(", ")}. You can still assign it.
                  </span>
                </p>
              )}
            </form>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{showPastAllocations ? "Finished journeys" : "Current and planned journeys"}</h3>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowPastAllocations((shown) => !shown)}>
              {showPastAllocations ? "Show current journeys" : "Show finished journeys"}
            </Button>
          </div>
          {showPastAllocations && <p className="text-xs text-muted-foreground">The latest 100. These are part of each driver&apos;s history and cannot be changed.</p>}
          <ListState
            query={shownAllocationsQuery}
            isEmpty={shownAllocations.length === 0}
            errorTitle="The allocations could not be loaded"
            empty={<p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">{showPastAllocations ? "No finished journey had a Cheetah allocated." : "No Cheetah has been allocated to a current journey."}</p>}
          >
          <div className="space-y-3">
            {shownAllocations.map((allocation: any) => {
              const journey = journeyById.get(allocation.journey_id) ?? allocation.journeys
              const closed = isClosedJourney(journey)
              const vehicle = cheetahById.get(allocation.cheetah_id)
              const vehicleName = vehicle?.call_sign || vehicle?.registration_number || "Unknown Cheetah"
              const mayChange = !closed && (canAllocate(journey) || tango.canManage)
              const canChangeDriver = canViewDrivers && rosterQuery.isSuccess && mayChange
                && !RELEASED_ALLOCATION_STATUSES.includes(allocation.status)
              const rowNeeded = journeyNeededDate(journey)
              return (
                <div key={allocation.id} className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success"><Car className="h-5 w-5" aria-hidden="true" /></div>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{vehicleName} · {allocation.assignment_role}</p>
                      <p className="line-clamp-2 break-words text-xs text-muted-foreground">{journeyLabel(journey)} · {allocation.driver_name || (closed ? "No driver recorded" : "No driver yet")}</p>
                      {allocation.driver_phone && <a href={`tel:${allocation.driver_phone}`} aria-label={`Call ${allocation.driver_name || "the driver"}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm text-success underline-offset-2 hover:underline sm:min-h-0"><Phone className="h-3.5 w-3.5" aria-hidden="true" />{allocation.driver_phone}</a>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canChangeDriver && (
                      <Select
                        value={allocationDriverValue(allocation)}
                        onValueChange={(value) => {
                          const change = allocationDriverChange(allocation, value)
                          if (change) setAllocationDriver.mutate({ id: allocation.id, driverId: change.driverId })
                        }}
                        disabled={setAllocationDriver.isPending}
                      >
                        <SelectTrigger aria-label={`Driver for ${vehicleName}`} className="h-11 w-full min-w-0 sm:h-9 sm:w-48"><SelectValue placeholder="Choose driver" /></SelectTrigger>
                        <SelectContent>
                          {allocation.driver_name && !allocation.driver_id && <SelectItem value={LEGACY_DRIVER}>{`${allocation.driver_name} (not on the list)`}</SelectItem>}
                          <SelectItem value={NO_DRIVER}>No driver</SelectItem>
                          {roster.filter((driver) => driver.status !== "inactive" || driver.id === allocation.driver_id).map((driver) => {
                            const reason = driver.id === allocation.driver_id ? null : driverShortBlocker(driver, rowNeeded, today)
                            return <SelectItem key={driver.id} value={driver.id} disabled={Boolean(reason)}>{driverOptionLabel(driver, reason)}</SelectItem>
                          })}
                        </SelectContent>
                      </Select>
                    )}
                    <Badge variant={closed ? "outline" : statusVariant(allocation.status)}>{closed ? `Journey ${journeyStatusLabel(journey?.status).toLowerCase()}` : statusWords(allocation.status || "assigned")}</Badge>
                    {mayChange && (
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${vehicleName} from ${journeyLabel(journey)}`} disabled={removeAllocation.isPending} onClick={async () => {
                        if (await confirm({ title: "Remove this Cheetah?", message: `${vehicleName} will no longer be allocated to ${journeyLabel(journey)}.`, confirmText: "Remove", variant: "destructive" })) removeAllocation.mutate(allocation.id)
                      }}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          </ListState>
        </TabsContent>

        <TabsContent value="drivers" className="space-y-4">
          <DriversPanel
            programs={hopOnly ? programs.filter((program: any) => tango.addToProgrammeIds.includes(program.id)) : programs}
            hopOnly={hopOnly}
            cheetahs={cheetahs}
            partners={partnersQuery.data || []}
            userId={userId}
            canView={canViewDrivers}
            canEdit={tango.canCoordinate || tango.isCommand}
            canAdd={tango.canCoordinate || tango.isCommand || tango.canAddRecords}
            addToProgrammeIds={tango.addToProgrammeIds}
            canSeeLicences={tango.canCoordinate}
            accessLoading={tango.isLoading}
            accessFailed={tango.loadFailed && !tango.isCommand}
            onRetryAccess={() => void queryClient.invalidateQueries({ queryKey: ["unit-access"] })}
          />
        </TabsContent>

        <TabsContent value="partners" className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[.85fr_1.15fr]">
            {canManagePartners && (
              <form onSubmit={handlePartnerSubmit} className="space-y-4 rounded-xl border bg-muted/20 p-4">
                <div><h3 className="font-semibold">{editingPartnerId ? "Edit fleet partner" : "Add fleet partner"}</h3><p className="mt-1 text-xs text-muted-foreground">Record internal teams and external vehicle suppliers.</p></div>
                <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="partner-name">Partner name</Label><Input id="partner-name" required value={partnerForm.name} onChange={(event) => setPartnerForm((current) => ({ ...current, name: event.target.value }))} /></div><div className="space-y-2"><Label htmlFor="partner-type">Partner type</Label><Select value={partnerForm.partner_type} onValueChange={(value: "internal" | "external") => setPartnerForm((current) => ({ ...current, partner_type: value }))}><SelectTrigger id="partner-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="internal">Internal</SelectItem><SelectItem value="external">External</SelectItem></SelectContent></Select></div></div>
                <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="partner-contact">Contact person</Label><Input id="partner-contact" value={partnerForm.contact_name} onChange={(event) => setPartnerForm((current) => ({ ...current, contact_name: event.target.value }))} /></div><div className="space-y-2"><Label htmlFor="partner-phone">Phone</Label><Input id="partner-phone" type="tel" value={partnerForm.phone} onChange={(event) => setPartnerForm((current) => ({ ...current, phone: event.target.value }))} /></div></div>
                <div className="space-y-2"><Label htmlFor="partner-email">Email</Label><Input id="partner-email" type="email" value={partnerForm.email} onChange={(event) => setPartnerForm((current) => ({ ...current, email: event.target.value }))} /></div>
                <div className="space-y-2"><Label htmlFor="partner-notes">Notes</Label><Textarea id="partner-notes" value={partnerForm.notes} onChange={(event) => setPartnerForm((current) => ({ ...current, notes: event.target.value }))} /></div>
                <div className="flex justify-end gap-2">{editingPartnerId && <Button type="button" variant="outline" onClick={() => { setEditingPartnerId(null); setPartnerForm(emptyPartner) }}>Cancel</Button>}<Button type="submit" disabled={savePartner.isPending}>{savePartner.isPending ? "Saving…" : editingPartnerId ? "Save changes" : "Add partner"}</Button></div>
              </form>
            )}
            <div className="space-y-3">
              <ListState query={partnersQuery} isEmpty={(partnersQuery.data || []).length === 0} errorTitle="The fleet partners could not be loaded" empty={<EmptyState icon={Building2} title="No fleet partners recorded" className="rounded-xl border border-dashed" />}>
              {(partnersQuery.data || []).map((partner: any) => (
                <article key={partner.id} className="rounded-xl border p-4">
                  <div className="flex items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{partner.name}</h3><Badge variant="outline">{partner.partner_type}</Badge>{partner.is_active === false && <Badge variant="secondary">Inactive</Badge>}</div><p className="mt-1 text-xs text-muted-foreground">{[partner.contact_name, partner.phone, partner.email].filter(Boolean).join(" · ") || "Contact details pending"}</p></div>{canManagePartners && <div className="flex gap-1"><Button type="button" variant="ghost" size="icon" aria-label={`Edit ${partner.name}`} onClick={() => { setEditingPartnerId(partner.id); setPartnerForm({ name: partner.name || "", partner_type: partner.partner_type || "internal", contact_name: partner.contact_name || "", phone: partner.phone || "", email: partner.email || "", notes: partner.notes || "" }) }}><Edit3 className="h-4 w-4" /></Button><Button type="button" variant="ghost" size="icon" aria-label={`Delete ${partner.name}`} onClick={async () => { if (await confirm({ title: "Delete this fleet partner?", message: `${partner.name} will be deleted. Cheetahs linked to it must be moved to another partner first.`, confirmText: "Delete", variant: "destructive" })) deletePartner.mutate(partner.id) }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}</div>
                  {partner.notes && <p className="mt-3 text-sm text-muted-foreground">{partner.notes}</p>}
                </article>
              ))}
              </ListState>
            </div>
          </div>
          {canManageFleet && listed.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">Fleet ownership</CardTitle><CardDescription>Connect every Cheetah to its internal owner or external supplier.</CardDescription></CardHeader>
              <CardContent className="grid gap-3 lg:grid-cols-2">
                {listed.map((cheetah: any) => (
                  <div key={cheetah.id} className="grid gap-3 rounded-lg bg-muted/35 p-3 sm:grid-cols-[1fr_.7fr_1fr] sm:items-center">
                    <div className="min-w-0"><p className="truncate text-sm font-medium">{cheetahName(cheetah)}</p><p className="truncate text-xs text-muted-foreground">{[cheetah.make, cheetah.model].filter(Boolean).join(" ") || cheetah.registration_number}</p></div>
                    <Select value={cheetah.ownership_type || "internal"} onValueChange={(value) => linkVehicle.mutate({ cheetahId: cheetah.id, partnerId: cheetah.partner_id || null, ownershipType: value })}><SelectTrigger aria-label={`Ownership of ${cheetah.call_sign || cheetah.registration_number}`} className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="internal">Internal</SelectItem>{/* The database needs a partner before a Cheetah can be partner-owned. */}<SelectItem value="partner" disabled={!cheetah.partner_id}>{cheetah.partner_id ? "Partner" : "Partner (choose which first)"}</SelectItem></SelectContent></Select>
                    <Select value={cheetah.partner_id || "none"} onValueChange={(value) => linkVehicle.mutate({ cheetahId: cheetah.id, partnerId: value === "none" ? null : value, ownershipType: value === "none" ? "internal" : "partner" })}><SelectTrigger aria-label={`Partner for ${cheetah.call_sign || cheetah.registration_number}`} className="h-9"><SelectValue placeholder="Partner" /></SelectTrigger><SelectContent><SelectItem value="none">No partner</SelectItem>{(partnersQuery.data || []).filter((partner: any) => partner.is_active !== false || partner.id === cheetah.partner_id).map((partner: any) => <SelectItem key={partner.id} value={partner.id}>{partner.name}</SelectItem>)}</SelectContent></Select>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="feedback" className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[.85fr_1.15fr]">
            {feedbackJourneyOptions.length === 0 && (journeysQuery.data === undefined || !dutyKnown) ? (
              // Still finding out which journeys are this officer's: say so,
              // rather than "no assigned journey".
              <ListState query={journeysQuery.data === undefined ? journeysQuery : dutyOfficersQuery} isEmpty={false} empty={null} errorTitle="Your journeys could not be loaded">{null}</ListState>
            ) : feedbackJourneyOptions.length > 0 ? (
              <form onSubmit={handleFeedbackSubmit} className="space-y-4 rounded-xl border bg-muted/20 p-4">
                <div><h3 className="font-semibold">Record driver feedback</h3><p className="mt-1 text-xs text-muted-foreground">The assigned Duty Officer can send observations while an operation is underway.</p></div>
                <div className="space-y-2"><Label htmlFor="feedback-journey">Journey</Label><Select value={feedbackForm.journey_id || "none"} onValueChange={(value) => setFeedbackForm((current) => ({ ...current, journey_id: value === "none" ? "" : value, cheetah_id: "" }))}><SelectTrigger id="feedback-journey"><SelectValue placeholder="Choose assigned journey" /></SelectTrigger><SelectContent><SelectItem value="none">Choose journey</SelectItem>{feedbackJourneyOptions.map((journey: any) => <SelectItem key={journey.id} value={journey.id}>{journeyLabel(journey)}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label htmlFor="feedback-cheetah">Cheetah / driver</Label><Select value={feedbackForm.cheetah_id || "none"} onValueChange={(value) => setFeedbackForm((current) => ({ ...current, cheetah_id: value === "none" ? "" : value }))}><SelectTrigger id="feedback-cheetah"><SelectValue placeholder="Choose Cheetah" /></SelectTrigger><SelectContent><SelectItem value="none">Choose Cheetah</SelectItem>{(feedbackForm.journey_id ? allocationsForJourney(journeyById.get(feedbackForm.journey_id)) : []).map((allocation: any) => { const vehicle = cheetahById.get(allocation.cheetah_id); return <SelectItem key={allocation.cheetah_id} value={allocation.cheetah_id}>{vehicle?.call_sign || vehicle?.registration_number || "Cheetah"}{allocation.driver_name ? ` · ${allocation.driver_name}` : ""}</SelectItem> })}</SelectContent></Select></div>
                {allocationsQuery.isError && !allocationsKnown && <QueryNotice title="The Cheetahs on this journey could not be loaded" onRetry={() => void allocationsQuery.refetch()} />}
                <div className="space-y-1">
                  <Label>Overall</Label>
                  <StarInput value={feedbackForm.rating} onChange={(value) => setFeedbackForm((current) => ({ ...current, rating: value }))} label="Overall rating" />
                </div>
                <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-1">
                  {([["safety_rating", "Safety"], ["punctuality_rating", "Punctuality"], ["cleanliness_rating", "Cleanliness"]] as const).map(([field, label]) => (
                    <div key={field} className="space-y-1">
                      <Label className="text-xs">{label} (optional)</Label>
                      <StarInput size="sm" value={feedbackForm[field]} onChange={(value) => setFeedbackForm((current) => ({ ...current, [field]: value }))} label={label} />
                    </div>
                  ))}
                </div>
                <div className="space-y-2"><Label htmlFor="feedback-notes">What should Tango know?</Label><Textarea id="feedback-notes" required value={feedbackForm.notes} onChange={(event) => setFeedbackForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Describe the driver's conduct, vehicle condition or action needed." /></div>
                <Button type="submit" disabled={feedbackForm.rating === 0} pending={submitFeedback.isPending} className="w-full">{submitFeedback.isPending ? "Sending…" : "Send feedback"}</Button>
              </form>
            ) : (
              <div className="rounded-xl border border-dashed p-8 text-center"><UserRound className="mx-auto h-8 w-8 text-muted-foreground/40" /><p className="mt-3 text-sm font-medium">No assigned journey to review</p><p className="mt-1 text-xs text-muted-foreground">The feedback form opens for the assigned Duty Officer.</p></div>
            )}
            <div className="space-y-3">
              <div className="flex items-center justify-between"><div><h3 className="font-semibold">Live feedback feed</h3><p className="text-xs text-muted-foreground">Newest observations appear first.</p></div><span className="flex items-center gap-2 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />Live</span></div>
              <ListState query={feedbackQuery} isEmpty={(feedbackQuery.data || []).length === 0} errorTitle="The driver feedback could not be loaded" empty={<p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">No driver feedback submitted.</p>}>
                {(feedbackQuery.data || []).map((feedback: any) => {
                  const vehicle = cheetahById.get(feedback.cheetah_id)
                  const details = ([["Safety", feedback.safety_rating], ["Punctuality", feedback.punctuality_rating], ["Cleanliness", feedback.cleanliness_rating]] as const).filter(([, value]) => value != null)
                  return (
                    <article key={feedback.id} className="rounded-xl border p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{vehicle?.call_sign || vehicle?.registration_number || "Driver review"}{feedback.driver_id && driverById.get(feedback.driver_id) ? ` · ${driverById.get(feedback.driver_id).full_name}` : ""}</p>
                          <p className="line-clamp-2 break-words text-xs text-muted-foreground">{journeyLabel(feedback.journeys)} · {feedback.reviewer?.full_name || "Duty Officer"}</p>
                        </div>
                        <div className="text-right"><p className="text-lg font-semibold tabular-nums">{feedback.rating}/5</p><p className="text-xs text-muted-foreground">overall</p></div>
                      </div>
                      {feedback.notes && <p className="mt-3 break-words text-sm leading-relaxed">{feedback.notes}</p>}
                      <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        {details.length > 0 && <span>{details.map(([label, value]) => `${label} ${value}/5`).join(" · ")}</span>}
                        <span className="ml-auto">{formatDateTime(feedback.created_at)}</span>
                      </div>
                    </article>
                  )
                })}
              </ListState>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="flights" className="space-y-3">
          <ListState query={flightsQuery} isEmpty={flightRows.length === 0} errorTitle="The Papa flights could not be loaded" empty={<EmptyState icon={Plane} title="No flights still to come" description="Flights of Papas on open programmes appear here once they are on the Papa form." className="rounded-xl border border-dashed" />}>
          {flightRows.map(({ papa, legs }: any) => (
            <article key={papa.id} className="rounded-xl border p-4">
              <div className="flex flex-col gap-1 border-b pb-3 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs text-muted-foreground">Papa itinerary</p><h3 className="font-semibold">{[papa.title, papa.full_name].filter(Boolean).join(" ")}</h3></div><Badge variant="outline">{legs.length} leg{legs.length === 1 ? "" : "s"}</Badge></div>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">{legs.map((leg: any, index: number) => (
                <div key={leg.id || index} className="rounded-lg bg-muted/35 p-3">
                  <div className="flex items-center justify-between gap-3"><p className="font-mono text-sm font-semibold">{leg.flight_number || leg.adsb_callsign || leg.callsign || "Flight pending"}</p><Badge variant={statusVariant(leg.status)}>{statusWords(leg.status || "scheduled")}</Badge></div>
                  <div className="mt-3 flex items-center gap-2 text-sm"><span className="font-medium">{leg.origin || leg.departure_airport || "Origin pending"}</span><ArrowRight className="h-3.5 w-3.5 text-muted-foreground" /><span className="font-medium">{leg.destination || leg.arrival_airport || "Destination pending"}</span></div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{leg.airline || papa.airline || papa.flight_provider || "Airline pending"}</span><span>Departs {formatDateTime(leg.actual_departure || leg.scheduled_departure)}</span><span>Arrives {formatDateTime(leg.actual_arrival || leg.scheduled_arrival)}</span></div>
                </div>
              ))}</div>
            </article>
          ))}
          </ListState>
        </TabsContent>

        {canSeeWork && (
          <>
            <TabsContent value="tasks" className="space-y-4">
              <UnitTasks unitSlug="tango" />
            </TabsContent>
            <TabsContent value="team" className="space-y-4">
              <UnitTeam unitSlug="tango" />
              <UnitProgrammeTeam unitSlug="tango" />
            </TabsContent>
          </>
        )}
      </Tabs>
    </section>
  )
}
