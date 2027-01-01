"use client"

import { FormEvent, useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Pencil, Phone, Plus, RefreshCw, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave, NOTHING_SAVED } from "@/lib/save-check"
import { formatLagosTime } from "@/lib/lagos-date"
import { didNotTakePlace } from "@/lib/journey-not-held"
import { getCallSignLabel } from "@/lib/constants/call-signs"
import { roadFor, STOP_NAMES } from "@/lib/route/road"
import { routeSign, standingSign } from "@/lib/route/signs"
import { CallSignLabel } from "@/components/route/CallSignGlyph"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { NumberPlate } from "@/components/route/NumberPlate"
import { PageHood } from "@/components/route/PageHood"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import StarInput from "@/components/recognition/StarInput"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Stars } from "@/components/tango/DriverProfileDialog"
import DriversPanel, {
  driverOptionLabel,
  driverShortBlocker,
  journeyNeededDate,
  lagosDate,
  rethrowDriverError,
  useTangoDriverRoster,
} from "@/components/tango/DriversPanel"
import { PanelNotice, PanelRow, WarningText } from "@/components/units/panel-parts"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork } from "@/components/units/unit-work-tabs"

type TangoOperationsProps = {
  cheetahs: any[]
  programs: any[]
  /** The title line: "Transport, 9 Cheetahs, 7 out". */
  description?: React.ReactNode
  /** What concerns the whole page: the fleet or the officer's access did not load. */
  notices?: React.ReactNode
  /** The Cheetahs tab. The page holds the fleet, so it draws it. */
  fleet?: React.ReactNode
  fleetCount?: number | null
  /** The hood's button on the Cheetahs tab, and its icon form on a phone. */
  actions?: React.ReactNode
  quick?: React.ReactNode
  /** Today's FLOWER checks by Cheetah, once they are known to an officer who may run one. */
  checks?: Record<string, { all_passed: boolean | null }>
  onStartCheck?: (cheetahId: string) => void
}

export const TANGO_TABS = ["board", "allocations", "cheetahs", "drivers", "partners", "feedback", "flights", "tasks", "team"] as const
export type TangoTab = (typeof TANGO_TABS)[number]

/** The tab named by ?tab=, or the board. */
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

/** Amber for what is late or stopped. Red is not used here: it is for Broken Arrow. */
const statusVariant = (status?: string | null): "success" | "warning" | "secondary" => {
  if (["arrived", "completed"].includes(status || "")) return "success"
  if (["delayed", "attention", "cancelled", "failed", "rejected"].includes(status || "")) return "warning"
  return "secondary"
}

/** Where the trip is going now, as a sentence reads it: "to the Nest". */
export function headingFor(journey: any): string | null {
  const to = roadFor({ ...journey, status: journey.status || journey.current_status || "planned" }).to
  if (!to) return null
  if (!to.stop || to.name !== STOP_NAMES[to.stop]) return `to ${to.name}`
  return to.stop === "eagle_square" ? "to Eagle Square" : to.stop === "nest" ? "to the Nest" : "to the Theatre"
}

/** A planned time for the board: the clock, and the day only when it is not today. */
function plannedTime(value: string | null | undefined, today: string) {
  const date = new Date(value || "")
  if (Number.isNaN(date.getTime())) return null
  const day = lagosDate(date) === today ? null : new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short" }).format(date)
  return { at: date.getTime(), iso: date.toISOString(), clock: formatLagosTime(date), day }
}

const vehicleName = (vehicle: any): string => vehicle?.call_sign || vehicle?.registration_number || "Cheetah"

function CallLink({ phone, name }: { phone: string; name?: string | null }) {
  return (
    <a href={`tel:${phone}`} aria-label={`Call ${name || "the driver"}`} className="inline-flex min-h-11 items-center gap-1.5 text-caption font-semibold tabular-nums underline underline-offset-4">
      <Phone className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />{phone}
    </a>
  )
}

const emptyAllocation = {
  journey_id: "",
  cheetah_id: "",
  assignment_role: "support",
  driver_id: "",
  /** driver_id came from the vehicle's default, not from the officer. */
  driver_auto: false,
}

const differs = (form: object, opened: object) => JSON.stringify(form) !== JSON.stringify(opened)

export default function TangoOperations({ cheetahs, programs, description, notices, fleet, fleetCount, actions, quick, checks, onStartCheck }: TangoOperationsProps) {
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
  // from them, so those would look empty when they are not: only these two show.
  const hopOnly = tango.isProgrammeHop
  const activeTab: TangoTab = hopOnly ? (shownTab === "cheetahs" ? "cheetahs" : "drivers") : (shownTab === "tasks" || shownTab === "team") && !canSeeWork ? "board" : shownTab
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
  /** The partner form as it opened, to know whether closing would lose something. */
  const [openedPartner, setOpenedPartner] = useState<PartnerForm>(emptyPartner)
  const [allocationForm, setAllocationForm] = useState(emptyAllocation)
  const [openForm, setOpenForm] = useState<"allocation" | "partner" | "feedback" | null>(null)
  const [feedbackForm, setFeedbackForm] = useState<FeedbackForm>(emptyFeedback)
  const [showPastAllocations, setShowPastAllocations] = useState(false)

  // Each tab reads only what it shows, when it is opened.
  const boardOpen = activeTab === "board"
  const needsJourneys = boardOpen || activeTab === "allocations" || activeTab === "feedback"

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

  /** Closes whichever form is open and forgets what was typed (the dialog asked first). */
  const closeForm = () => {
    setOpenForm(null)
    setEditingPartnerId(null)
    setPartnerForm(emptyPartner)
    setOpenedPartner(emptyPartner)
    setAllocationForm(emptyAllocation)
    setFeedbackForm(emptyFeedback)
  }
  const openPartner = (partner: any | null) => {
    const opened: PartnerForm = partner
      ? { name: partner.name || "", partner_type: partner.partner_type || "internal", contact_name: partner.contact_name || "", phone: partner.phone || "", email: partner.email || "", notes: partner.notes || "" }
      : emptyPartner
    setEditingPartnerId(partner?.id ?? null)
    setPartnerForm(opened)
    setOpenedPartner(opened)
    setOpenForm("partner")
  }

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
      closeForm()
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
      closeForm()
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
      closeForm()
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

  const dutyNamesForJourney = (journey: any): string[] => {
    const names: string[] = dutyOfficers
      .filter((assignment: any) => assignment.journey_id === journey.id && !["removed", "rejected"].includes(assignment.status))
      .sort((a: any, b: any) => Number(b.is_lead) - Number(a.is_lead))
      .map((assignment: any) => assignment.users?.full_name)
      .filter(Boolean)
    if (!names.length) {
      const fallback = journey.assigned_do?.full_name || journey.assigned_duty_officer?.full_name
      if (fallback) names.push(fallback)
    }
    return names
  }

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

  // The board: what is moving, by when it is due in, then what leaves next.
  const arrivalOf = (journey: any) => plannedTime(journey.eta || journey.scheduled_arrival, today)
  const inEmergency = (journey: any) => Number(standingSign(journey.status || journey.current_status, journey.current_call_sign).tone === "emergency")
  const onTheRoad = activeJourneys.filter(isMovingJourney).sort((a: any, b: any) =>
    inEmergency(b) - inEmergency(a)
    || (arrivalOf(a)?.at ?? Infinity) - (arrivalOf(b)?.at ?? Infinity)
    || 0)
  const leavingNext = activeJourneys.filter((journey: any) => !isMovingJourney(journey))

  const boardRow = (journey: any, moving: boolean) => {
    const journeyAllocations = allocationsForJourney(journey)
    const dutyNames = dutyNamesForJourney(journey)
    const program = programs.find((item: any) => item.id === journey.program_id)
    const status = journey.status || journey.current_status || "planned"
    const sign = standingSign(status, journey.current_call_sign)
    const reported = journey.current_call_sign ? routeSign(journey.current_call_sign) : null
    const time = moving ? arrivalOf(journey) : plannedTime(journey.etd || journey.scheduled_departure, today)
    const heading = headingFor(journey)
    return (
      <PanelRow key={journey.id} className="py-3">
        <div className="flex items-start gap-3">
          <h3 className="min-w-0 flex-1 break-words text-body-lg font-bold">{journeyLabel(journey)}</h3>
          <p className="shrink-0 text-right">
            {time ? (
              <>
                <span className="sr-only">{moving ? "Planned arrival " : "Planned departure "}</span>
                <time dateTime={time.iso} className="block text-title tabular-nums">{time.clock}</time>
                {time.day && <span className="block text-caption text-muted-foreground">{time.day}</span>}
              </>
            ) : <span className="text-caption text-muted-foreground">No time planned</span>}
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <CallSignLabel sign={sign.key} />
          {heading && <span className="min-w-0 break-words text-right text-caption text-muted-foreground">{heading}</span>}
        </div>
        {reported && reported.key !== sign.key && <p className="mt-1 text-caption text-muted-foreground">Last call sign sent: {reported.word}</p>}
        <ul className="mt-1.5">
          {journeyAllocations.map((allocation: any) => {
            const vehicle = cheetahById.get(allocation.cheetah_id)
            // Free text or the vehicle's own driver until the allocation names one.
            const driverName = allocation.driver_name || (allocation.legacy ? vehicle?.driver_name : null)
            const driverPhone = allocation.driver_phone || (allocation.legacy ? vehicle?.driver_phone : null)
            const check = checks?.[allocation.cheetah_id]
            const toCheck = !moving && checks && vehicle && !check?.all_passed
            return (
              <li key={allocation.id} className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1">
                <NumberPlate callSign={vehicleName(vehicle)} />
                <span className="min-w-0 break-words text-caption text-muted-foreground">{driverName || "No driver yet"}, {allocation.assignment_role || "support"}</span>
                {driverPhone && <CallLink phone={driverPhone} name={driverName} />}
                {toCheck && (
                  <span className="ml-auto flex flex-wrap items-center gap-2.5">
                    <WarningText>{check ? "Not all clear" : "Not checked"}</WarningText>
                    {onStartCheck && <Button type="button" variant="dark" size="sm" aria-label={`Start the FLOWER check for ${vehicleName(vehicle)}`} onClick={() => onStartCheck(vehicle.id)}>{check ? "Check again" : "Start check"}</Button>}
                  </span>
                )}
              </li>
            )
          })}
          {(!allocationsKnown || journeyAllocations.length === 0) && (
            <li className={allocationsKnown ? "py-1 text-caption font-semibold text-warning-text" : "py-1 text-caption text-muted-foreground"}>
              {allocationsKnown ? "No Cheetah yet" : journeyAllocations.length > 0 ? "There may be more Cheetahs: not known yet" : "Cheetahs not known"}
            </li>
          )}
        </ul>
        <p className="mt-1 break-words text-caption text-muted-foreground">
          {dutyNames.length ? <><span className="sr-only">Duty Officer: </span>{dutyNames.join(", ")}</> : dutyKnown ? <span className="font-semibold text-warning-text">No Duty Officer yet</span> : "Duty Officer not known"}
          {program?.name && <span>. {program.name}</span>}
        </p>
      </PanelRow>
    )
  }

  // One orange button in the hood: the next thing to do on the open tab.
  const addButton = (label: string, open: () => void) => ({
    actions: <Button type="button" onClick={open}><Plus aria-hidden="true" />{label}</Button>,
    quick: <Button type="button" size="icon" aria-label={label} onClick={open}><Plus aria-hidden="true" /></Button>,
  })
  const hoodButton = activeTab === "cheetahs" ? { actions, quick }
    : activeTab === "allocations" && showAllocationForm ? addButton("Assign a Cheetah", () => setOpenForm("allocation"))
    : activeTab === "partners" && canManagePartners ? addButton("Add partner", () => openPartner(null))
    : activeTab === "feedback" && feedbackJourneyOptions.length > 0 ? addButton("Give feedback", () => setOpenForm("feedback"))
    : {}

  return (
    <Tabs value={activeTab} onValueChange={changeTab} className="w-full">
      <PageHood
        title="Tango"
        description={description}
        actions={hoodButton.actions}
        quick={hoodButton.quick}
        tabs={(
          <HoodTabsList aria-label="Tango sections">
            {!hopOnly && <HoodTab value="board">Board</HoodTab>}
            {!hopOnly && <HoodTab value="allocations">Allocations</HoodTab>}
            <HoodTab value="cheetahs" count={fleetCount}>Cheetahs</HoodTab>
            <HoodTab value="drivers" count={rosterQuery.data?.length}>Drivers</HoodTab>
            {!hopOnly && (
              <>
                <HoodTab value="partners">Partners</HoodTab>
                <HoodTab value="feedback">Driver feedback</HoodTab>
                <HoodTab value="flights">Papa flights</HoodTab>
              </>
            )}
            {canSeeWork && !hopOnly && (
              <>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="team">Programme team</TabsTrigger>
              </>
            )}
          </HoodTabsList>
        )}
      />

      {/* A failed membership read is reported once, by CheetahsClient. */}
      {notices}
      {hopOnly && <p className="mb-4 px-2 text-body text-muted-foreground nav:px-0">Add Cheetahs and drivers to the programme you head. Tango looks after the rest of their records.</p>}

      <TabsContent value="board" className="space-y-4">
        {boardGapFailed && <PanelNotice onRetry={refreshBoard}>Some Cheetahs and Duty Officers could not be loaded. The rest of Tango still works.</PanelNotice>}
        <ListState
          query={journeysQuery}
          isEmpty={activeJourneys.length === 0}
          errorTitle="The journey board could not be loaded"
          empty={<EmptyState title="No trips to run" description="Planned journeys appear here with their Cheetahs and Duty Officers." />}
        >
          <div className="grid items-start gap-5 min-[1180px]:grid-cols-2">
            <Section title="On the road" actions={onTheRoad.length > 0 && <span className="text-caption text-muted-foreground">By planned arrival</span>}>
              {onTheRoad.length > 0
                ? <Rows>{onTheRoad.map((journey: any) => boardRow(journey, true))}</Rows>
                : <p className="rounded-xl bg-card px-3.5 py-4 text-body text-muted-foreground">No Cheetah is out now.</p>}
            </Section>
            <Section title="Leaving next" actions={leavingNext.length > 0 && <span className="text-caption text-muted-foreground">By planned departure</span>}>
              {leavingNext.length > 0
                ? <Rows>{leavingNext.map((journey: any) => boardRow(journey, false))}</Rows>
                : <p className="rounded-xl bg-card px-3.5 py-4 text-body text-muted-foreground">No other trip is planned.</p>}
            </Section>
          </div>
        </ListState>
        {journeysQuery.data !== undefined && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 nav:px-0">
            <p className="text-caption text-muted-foreground">Updated {formatLagosTime(journeysQuery.dataUpdatedAt)}. It refreshes by itself while open.</p>
            <Button type="button" variant="outline" size="sm" pending={boardRefreshing} onClick={refreshBoard}>
              {!boardRefreshing && <RefreshCw aria-hidden="true" />}Refresh
            </Button>
          </div>
        )}
      </TabsContent>

      <TabsContent value="allocations" className="space-y-4">
        {workQuery.isError && <PanelNotice onRetry={() => void workQuery.refetch()}>Your programme work could not be checked. The rest of Tango still works.</PanelNotice>}
        {!showAllocationForm && tango.isMember && journeysQuery.data !== undefined && !workQuery.isLoading && !workQuery.isError && (
          <p role="status" className="px-2 text-body text-muted-foreground nav:px-0">
            You are not active on a programme with Tango work yet. The Tango head and sub-leads allocate Cheetahs; you can follow every allocation below.
          </p>
        )}
        {showAllocationForm && journeysQuery.isError && journeysQuery.data === undefined && <PanelNotice onRetry={() => void journeysQuery.refetch()}>The journeys could not be loaded. The rest of Tango still works.</PanelNotice>}
        <Section
          title={showPastAllocations ? "Finished journeys" : "Current and planned journeys"}
          actions={(
            <Button type="button" variant="outline" size="sm" onClick={() => setShowPastAllocations((shown) => !shown)}>
              {showPastAllocations ? "Show current journeys" : "Show finished journeys"}
            </Button>
          )}
        >
          {showPastAllocations && <p className="mb-2 px-2 text-caption text-muted-foreground nav:px-0">The latest 100. These are part of each driver&apos;s history and cannot be changed.</p>}
          <ListState
            query={shownAllocationsQuery}
            isEmpty={shownAllocations.length === 0}
            errorTitle="The allocations could not be loaded"
            empty={<EmptyState road={showPastAllocations ? "finished" : "empty"} title={showPastAllocations ? "No finished journey had a Cheetah" : "No Cheetah is allocated yet"} description={showPastAllocations ? undefined : "Each Cheetah given to a journey is listed here with its driver."} />}
          >
            <Rows>
              {shownAllocations.map((allocation: any) => {
                const journey = journeyById.get(allocation.journey_id) ?? allocation.journeys
                const closed = isClosedJourney(journey)
                const vehicle = cheetahById.get(allocation.cheetah_id)
                const name = vehicle ? vehicleName(vehicle) : "Unknown Cheetah"
                const mayChange = !closed && (canAllocate(journey) || tango.canManage)
                const canChangeDriver = canViewDrivers && rosterQuery.isSuccess && mayChange
                  && !RELEASED_ALLOCATION_STATUSES.includes(allocation.status)
                const rowNeeded = journeyNeededDate(journey)
                return (
                  <PanelRow key={allocation.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><NumberPlate callSign={name} /><span className="min-w-0 break-words text-row">{journeyLabel(journey)}</span></p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground">
                        <span className="min-w-0 break-words">{statusWords(allocation.assignment_role || "support")}, {allocation.driver_name || (closed ? "no driver recorded" : "no driver yet")}</span>
                        {allocation.driver_phone && <CallLink phone={allocation.driver_phone} name={allocation.driver_name} />}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
                      {canChangeDriver && (
                        <Select
                          value={allocationDriverValue(allocation)}
                          onValueChange={(value) => {
                            const change = allocationDriverChange(allocation, value)
                            if (change) setAllocationDriver.mutate({ id: allocation.id, driverId: change.driverId })
                          }}
                          disabled={setAllocationDriver.isPending}
                        >
                          <SelectTrigger aria-label={`Driver for ${name}`} className="h-11 w-full min-w-0 flex-1 basis-40 sm:w-52 sm:flex-none"><SelectValue placeholder="Choose driver" /></SelectTrigger>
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
                        <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name} from ${journeyLabel(journey)}`} disabled={removeAllocation.isPending} onClick={async () => {
                          if (await confirm({ title: "Remove this Cheetah?", message: `${name} will no longer be allocated to ${journeyLabel(journey)}.`, confirmText: "Remove", variant: "destructive" })) removeAllocation.mutate(allocation.id)
                        }}><Trash2 aria-hidden="true" /></Button>
                      )}
                    </div>
                  </PanelRow>
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>

      <TabsContent value="cheetahs">{fleet}</TabsContent>

      <TabsContent value="drivers">
        <DriversPanel
          programs={hopOnly ? programs.filter((program: any) => tango.addToProgrammeIds.includes(program.id)) : programs}
          hopOnly={hopOnly}
          addToProgrammeIds={tango.addToProgrammeIds}
          cheetahs={cheetahs}
          partners={partnersQuery.data || []}
          userId={userId}
          canView={canViewDrivers}
          canEdit={tango.canCoordinate || tango.isCommand}
          canAdd={tango.canCoordinate || tango.isCommand || tango.canAddRecords}
          canSeeLicences={tango.canCoordinate}
          accessLoading={tango.isLoading}
          accessFailed={tango.loadFailed && !tango.isCommand}
          onRetryAccess={() => void queryClient.invalidateQueries({ queryKey: ["unit-access"] })}
        />
      </TabsContent>

      <TabsContent value="partners" className="space-y-6">
        <Section title="Fleet partners" count={partnersQuery.data?.length}>
          <ListState query={partnersQuery} isEmpty={(partnersQuery.data || []).length === 0} errorTitle="The fleet partners could not be loaded" empty={<EmptyState title="No fleet partners yet" description="Internal teams and outside suppliers that lend Cheetahs are listed here." />}>
            <Rows>
              {(partnersQuery.data || []).map((partner: any) => (
                <Row
                  key={partner.id}
                  title={partner.name}
                  detail={(
                    <>
                      {[statusWords(partner.partner_type || "internal"), partner.contact_name, partner.email].filter(Boolean).join(", ")}
                      {!partner.contact_name && !partner.phone && !partner.email && ", no contact details yet"}
                      {partner.notes && <span className="mt-0.5 block">{partner.notes}</span>}
                      {partner.phone && <span className="block"><CallLink phone={partner.phone} name={partner.contact_name || partner.name} /></span>}
                    </>
                  )}
                  trailing={partner.is_active === false && <Badge variant="secondary">Inactive</Badge>}
                  menu={canManagePartners && (
                    <>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${partner.name}`} onClick={() => openPartner(partner)}><Pencil aria-hidden="true" /></Button>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${partner.name}`} onClick={async () => { if (await confirm({ title: "Delete this fleet partner?", message: `${partner.name} will be deleted. Cheetahs linked to it must be moved to another partner first.`, confirmText: "Delete", variant: "destructive" })) deletePartner.mutate(partner.id) }}><Trash2 aria-hidden="true" /></Button>
                    </>
                  )}
                />
              ))}
            </Rows>
          </ListState>
        </Section>
        {canManageFleet && cheetahs.length > 0 && (
          <Section title="Who owns each Cheetah">
            <Rows>
              {cheetahs.map((cheetah: any) => (
                <PanelRow key={cheetah.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_12rem_14rem] sm:items-center sm:gap-3">
                  <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><NumberPlate callSign={vehicleName(cheetah)} /><span className="min-w-0 break-words text-caption text-muted-foreground">{[cheetah.make, cheetah.model].filter(Boolean).join(" ") || cheetah.registration_number}</span></p>
                  <Select value={cheetah.ownership_type || "internal"} onValueChange={(value) => linkVehicle.mutate({ cheetahId: cheetah.id, partnerId: cheetah.partner_id || null, ownershipType: value })}><SelectTrigger aria-label={`Ownership of ${vehicleName(cheetah)}`} className="h-11"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="internal">Internal</SelectItem>{/* The database needs a partner before a Cheetah can be partner-owned. */}<SelectItem value="partner" disabled={!cheetah.partner_id}>{cheetah.partner_id ? "Partner" : "Partner (choose which first)"}</SelectItem></SelectContent></Select>
                  <Select value={cheetah.partner_id || "none"} onValueChange={(value) => linkVehicle.mutate({ cheetahId: cheetah.id, partnerId: value === "none" ? null : value, ownershipType: value === "none" ? "internal" : "partner" })}><SelectTrigger aria-label={`Partner for ${vehicleName(cheetah)}`} className="h-11"><SelectValue placeholder="Partner" /></SelectTrigger><SelectContent><SelectItem value="none">No partner</SelectItem>{(partnersQuery.data || []).filter((partner: any) => partner.is_active !== false || partner.id === cheetah.partner_id).map((partner: any) => <SelectItem key={partner.id} value={partner.id}>{partner.name}</SelectItem>)}</SelectContent></Select>
                </PanelRow>
              ))}
            </Rows>
          </Section>
        )}
      </TabsContent>

      <TabsContent value="feedback" className="space-y-4">
        {feedbackJourneyOptions.length === 0 && (journeysQuery.data === undefined || !dutyKnown) ? (
          // Still finding out which journeys are this officer's: say so,
          // rather than "no assigned journey".
          <ListState query={journeysQuery.data === undefined ? journeysQuery : dutyOfficersQuery} isEmpty={false} empty={null} errorTitle="Your journeys could not be loaded">{null}</ListState>
        ) : feedbackJourneyOptions.length === 0 && (
          <p className="px-2 text-body text-muted-foreground nav:px-0">You have no open journey to review. The Duty Officer on a journey gives the feedback.</p>
        )}
        <Section title="What Duty Officers said" actions={<span className="text-caption text-muted-foreground">Newest first, updates by itself</span>}>
          <ListState query={feedbackQuery} isEmpty={(feedbackQuery.data || []).length === 0} errorTitle="The driver feedback could not be loaded" empty={<EmptyState title="No driver feedback yet" description="It appears here as soon as a Duty Officer sends it." />}>
            <Rows>
              {(feedbackQuery.data || []).map((feedback: any) => {
                const vehicle = cheetahById.get(feedback.cheetah_id)
                const driver = feedback.driver_id ? driverById.get(feedback.driver_id) : null
                const details = ([["Safety", feedback.safety_rating], ["Punctuality", feedback.punctuality_rating], ["Cleanliness", feedback.cleanliness_rating]] as const).filter(([, value]) => value != null)
                return (
                  <PanelRow key={feedback.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {vehicle ? <NumberPlate callSign={vehicleName(vehicle)} /> : <span className="text-row">Driver review</span>}
                      {driver && <span className="min-w-0 break-words text-row">{driver.full_name}</span>}
                      <span className="ml-auto"><Stars value={feedback.rating} label="Overall rating" /></span>
                    </div>
                    {feedback.notes && <p className="mt-1.5 break-words text-body">{feedback.notes}</p>}
                    <p className="mt-1 break-words text-caption text-muted-foreground">
                      {details.length > 0 && <>{details.map(([label, value]) => `${label} ${value} of 5`).join(", ")}. </>}
                      {feedback.reviewer?.full_name || "Duty Officer"}, {journeyLabel(feedback.journeys)}, {formatDateTime(feedback.created_at)}
                    </p>
                  </PanelRow>
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>

      <TabsContent value="flights">
        <ListState query={flightsQuery} isEmpty={flightRows.length === 0} errorTitle="The Papa flights could not be loaded" empty={<EmptyState title="No flights still to come" description="Flights of Papas on open programmes appear here once they are on the Papa form." />}>
          <div className="space-y-5">
            {flightRows.map(({ papa, legs }: any) => (
              <Section key={papa.id} title={[papa.title, papa.full_name].filter(Boolean).join(" ")} actions={legs.length > 1 && <span className="text-caption text-muted-foreground">{legs.length} flights</span>}>
                <Rows>
                  {legs.map((leg: any, index: number) => (
                    <Row
                      key={leg.id || index}
                      title={`${leg.origin || leg.departure_airport || "Origin not known"} to ${leg.destination || leg.arrival_airport || "destination not known"}`}
                      detail={(
                        <>
                          <span className="block">{leg.flight_number || leg.adsb_callsign || leg.callsign || "No flight number"}, {leg.airline || papa.airline || papa.flight_provider || "airline not known"}</span>
                          <span className="block tabular-nums">Departs {formatDateTime(leg.actual_departure || leg.scheduled_departure)}, arrives {formatDateTime(leg.actual_arrival || leg.scheduled_arrival)}</span>
                        </>
                      )}
                      trailing={<Badge variant={statusVariant(leg.status)}>{statusWords(leg.status || "scheduled")}</Badge>}
                    />
                  ))}
                </Rows>
              </Section>
            ))}
          </div>
        </ListState>
      </TabsContent>

      {canSeeWork && (
        <>
          <TabsContent value="tasks">
            <UnitTasks unitSlug="tango" />
          </TabsContent>
          <TabsContent value="team" className="space-y-6">
            <UnitTeam unitSlug="tango" />
            <UnitProgrammeTeam unitSlug="tango" />
          </TabsContent>
        </>
      )}

      <Dialog open={openForm === "allocation"} onOpenChange={(open) => { if (!open) closeForm() }} dirty={differs(allocationForm, emptyAllocation)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign a Cheetah</DialogTitle>
            <DialogDescription>A journey can have more than one.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAllocationSubmit} className="mt-4 space-y-4">
            <Field label="Journey">
              {(control) => (
                <Select value={allocationForm.journey_id || "none"} onValueChange={(value) => setAllocationForm((current) => ({ ...current, journey_id: value === "none" ? "" : value }))}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose journey" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">Choose journey</SelectItem>{allocatableJourneys.map((journey: any) => <SelectItem key={journey.id} value={journey.id}>{journeyLabel(journey)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Cheetah" hint={hiddenVehicleCount > 0 ? `${hiddenVehicleCount} in maintenance or retired ${hiddenVehicleCount === 1 ? "is" : "are"} not listed.` : undefined}>
                {(control) => (
                  <Select value={allocationForm.cheetah_id || "none"} onValueChange={(value) => chooseAllocationCheetah(value === "none" ? "" : value)}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose Cheetah" /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Choose Cheetah</SelectItem>{allocatableCheetahs.map((cheetah: any) => <SelectItem key={cheetah.id} value={cheetah.id}>{vehicleName(cheetah)}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="Role">
                {(control) => (
                  <Select value={allocationForm.assignment_role} onValueChange={(value) => setAllocationForm((current) => ({ ...current, assignment_role: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="primary">Primary</SelectItem><SelectItem value="support">Support</SelectItem><SelectItem value="luggage">Luggage</SelectItem><SelectItem value="security">Security</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            {conflictingJourneys.length > 0 && (
              <PanelNotice>This Cheetah is already allocated to {conflictingJourneys.map((journey: any) => journeyLabel(journey)).join(", ")}. You can still assign it.</PanelNotice>
            )}
            <Field label="Driver" hint={rosterQuery.isError ? "Drivers could not be loaded; the vehicle's default driver is used." : undefined}>
              {(control) => (
                <Select value={allocationForm.driver_id || "auto"} onValueChange={(value) => setAllocationForm((current) => ({ ...current, driver_id: value === "auto" ? "" : value, driver_auto: false }))}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose driver" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Vehicle&apos;s default driver (if available)</SelectItem>
                    <SelectItem value={NO_DRIVER}>No driver for this journey</SelectItem>
                    {roster.filter((driver) => driver.status !== "inactive" || driver.id === allocationForm.driver_id).map((driver) => {
                      const reason = driverShortBlocker(driver, allocationNeeded, today)
                      return <SelectItem key={driver.id} value={driver.id} disabled={Boolean(reason)}>{driverOptionLabel(driver, reason)}</SelectItem>
                    })}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={addAllocation.isPending}>Assign</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={openForm === "partner"} onOpenChange={(open) => { if (!open) closeForm() }} dirty={differs(partnerForm, openedPartner)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingPartnerId ? "Edit partner" : "Add partner"}</DialogTitle>
            <DialogDescription>An internal team or an outside supplier that lends Cheetahs.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handlePartnerSubmit} className="mt-4 space-y-4">
            <Field id="partner-name" label="Partner name" required>{(control) => <Input {...control} required value={partnerForm.name} onChange={(event) => setPartnerForm((current) => ({ ...current, name: event.target.value }))} />}</Field>
            <Field id="partner-type" label="Partner type">
              {(control) => (
                <Select value={partnerForm.partner_type} onValueChange={(value: "internal" | "external") => setPartnerForm((current) => ({ ...current, partner_type: value }))}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="internal">Internal</SelectItem><SelectItem value="external">External</SelectItem></SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="partner-contact" label="Contact person">{(control) => <Input {...control} value={partnerForm.contact_name} onChange={(event) => setPartnerForm((current) => ({ ...current, contact_name: event.target.value }))} />}</Field>
              <Field id="partner-phone" label="Phone">{(control) => <Input {...control} type="tel" value={partnerForm.phone} onChange={(event) => setPartnerForm((current) => ({ ...current, phone: event.target.value }))} />}</Field>
            </div>
            <Field id="partner-email" label="Email">{(control) => <Input {...control} type="email" value={partnerForm.email} onChange={(event) => setPartnerForm((current) => ({ ...current, email: event.target.value }))} />}</Field>
            <Field id="partner-notes" label="Notes">{(control) => <Textarea {...control} value={partnerForm.notes} onChange={(event) => setPartnerForm((current) => ({ ...current, notes: event.target.value }))} />}</Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={savePartner.isPending}>{editingPartnerId ? "Save partner" : "Add partner"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={openForm === "feedback"} onOpenChange={(open) => { if (!open) closeForm() }} dirty={differs(feedbackForm, emptyFeedback)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Give driver feedback</DialogTitle>
            <DialogDescription>You can send it while the journey is still under way.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleFeedbackSubmit} className="mt-4 space-y-4">
            <Field id="feedback-journey" label="Journey">
              {(control) => (
                <Select value={feedbackForm.journey_id || "none"} onValueChange={(value) => setFeedbackForm((current) => ({ ...current, journey_id: value === "none" ? "" : value, cheetah_id: "" }))}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose journey" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">Choose journey</SelectItem>{feedbackJourneyOptions.map((journey: any) => <SelectItem key={journey.id} value={journey.id}>{journeyLabel(journey)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Field id="feedback-cheetah" label="Cheetah and driver">
              {(control) => (
                <Select value={feedbackForm.cheetah_id || "none"} onValueChange={(value) => setFeedbackForm((current) => ({ ...current, cheetah_id: value === "none" ? "" : value }))}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose Cheetah" /></SelectTrigger>
                  <SelectContent><SelectItem value="none">Choose Cheetah</SelectItem>{(feedbackForm.journey_id ? allocationsForJourney(journeyById.get(feedbackForm.journey_id)) : []).map((allocation: any) => <SelectItem key={allocation.cheetah_id} value={allocation.cheetah_id}>{vehicleName(cheetahById.get(allocation.cheetah_id))}{allocation.driver_name ? `, ${allocation.driver_name}` : ""}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            {allocationsQuery.isError && !allocationsKnown && <PanelNotice onRetry={() => void allocationsQuery.refetch()}>The Cheetahs on this journey could not be loaded. The rest of Tango still works.</PanelNotice>}
            <div>
              <Label>Overall</Label>
              <StarInput value={feedbackForm.rating} onChange={(value) => setFeedbackForm((current) => ({ ...current, rating: value }))} label="Overall rating" />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {([["safety_rating", "Safety"], ["punctuality_rating", "Punctuality"], ["cleanliness_rating", "Cleanliness"]] as const).map(([field, label]) => (
                <div key={field}>
                  <Label>{label} <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <StarInput size="sm" value={feedbackForm[field]} onChange={(value) => setFeedbackForm((current) => ({ ...current, [field]: value }))} label={label} />
                </div>
              ))}
            </div>
            <Field id="feedback-notes" label="What should Tango know?" required>{(control) => <Textarea {...control} required value={feedbackForm.notes} onChange={(event) => setFeedbackForm((current) => ({ ...current, notes: event.target.value }))} placeholder="The driver's conduct, the car, or what needs doing" />}</Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" disabled={feedbackForm.rating === 0} pending={submitFeedback.isPending}>Send feedback</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
