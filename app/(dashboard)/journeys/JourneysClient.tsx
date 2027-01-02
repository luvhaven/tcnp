"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useState, useMemo, useRef } from "react"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { cn, canManageJourney, isAdmin } from "@/lib/utils"
import { isCommandAuthority, isPlatformAdminAuthority } from "@/lib/unit-access"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import {
  MapPin,
  Plus,
  Radio,
  AlertTriangle,
  CheckCircle,
  Clock,
  Navigation,
  Flag,
  User,
  Car,
  Hotel,
  Pencil,
  Phone,
  Trash2,
  History,
  Route,
  Search,
  Activity,
} from "lucide-react"
import Link from "next/link"
import { CallDutyOfficer } from "@/components/journeys/CallDutyOfficer"
import { JourneyTimes } from "@/components/journeys/JourneyTimes"
import { JourneyTimelineDialog } from "@/components/journeys/JourneyTimelineDialog"
import { JourneySummaryDialog } from "@/components/journeys/JourneySummaryDialog"
import { didNotTakePlace, NOT_HELD_LABEL } from "@/lib/journey-not-held"
import { canReadJourneySummary } from "@/lib/journey-summary"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { formatDistanceToNow } from "date-fns"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { formatLagosDate, formatLagosDateTime } from '@/lib/lagos-date'
import { papaChoices } from '@/lib/papa-reuse'
import { cheetahName, withPapaNames } from '@/lib/cheetah-name'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { getCallSignLabel, resolveCallSignKey, TNCP_CALL_SIGN_COLORS } from "@/lib/constants/tncpCallSigns"
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { isReportableCallSign, receiptTime, sendJourneyReport } from "@/lib/journey-report"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import OperationalReadiness from "@/components/journeys/OperationalReadiness"
import { DutyOfficerPicker } from "@/components/journeys/DutyOfficerPicker"
import type { PickerOfficer } from "@/lib/duty-officer-picker"
import { DutyJourneyActions } from '@/components/operations/DutyJourneyActions'
import { journeyTypeForEditedRoute, journeyTypeForRoute, SELF_ARRIVAL } from '@/lib/journey-type'
import { useHeadedProgrammes } from '@/hooks/useHeadedProgrammes'
import { callSignsFor, MOVEMENT_CALL_SIGNS } from '@/components/journeys/next-call-sign'
import {
  BLANK_JOURNEY_FORM, byUrgency, changedJourneyFields, JOURNEY_PLACES, journeyFormChanged, journeyFormErrors, journeyFormFrom,
  otherJourneyFor, theatreForRoute, type JourneyForm, type JourneyFormErrors,
} from '@/components/journeys/journey-form'
import {
  FINISHED_PAGE_SIZE, FINISHED_STATUS_LIST, FINISHED_STATUSES, JOURNEY_LIST_SELECT, LIVE_JOURNEY_LIMIT, NOT_DELETED_JOURNEYS,
  PLANNER_CHEETAH_COLUMNS, PLANNER_PAPA_COLUMNS, PLANNER_PROGRAMME_COLUMNS,
} from '@/components/journeys/journey-query'

/**
 * The role journey permissions are checked against: 'admin' for an admin
 * grant, otherwise the officer's own role. The Oscar never counts (it is a
 * display label), so a Delta Oscar whose Oscar reads "Command" is not
 * leadership here, matching SQL is_admin() and update_journey_call_sign.
 */
function journeyAuthorityRole(role: string | null | undefined, hasAdminAccess: boolean | null | undefined): string | null {
  if (hasAdminAccess === true) return 'admin'
  return role ?? null
}

const FALLBACK_STATUS_LABELS: Record<string, string> = {
  planned: "Planned",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
  broken_arrow: "BROKEN ARROW",
}

const FALLBACK_STATUS_COLORS: Record<string, string> = {
  planned: "bg-blue-500 text-white",
  in_progress: "bg-yellow-500 text-white",
  completed: "bg-green-500 text-white",
  cancelled: "bg-red-500 text-white",
  broken_arrow: "bg-red-600 text-white",
}

const toTitleCase = (value: string) =>
  value
    .replace(/_/g, " ")
    .replace(/\b[a-z]/g, (char) => char.toUpperCase())

const getStatusColor = (status: string): string => {
  const key = resolveCallSignKey(status)

  if (key) {
    return TNCP_CALL_SIGN_COLORS[key]
  }
  return FALLBACK_STATUS_COLORS[status] || "bg-gray-500 text-white"
}

const getStatusIndicatorClass = (status: string): string => {
  const classes = getStatusColor(status)
  const background = classes.split(" ").find((className) => className.startsWith("bg-"))
  return background || "bg-gray-500"
}

const getStatusLabel = (status: string): string =>
  getCallSignLabel(status) || FALLBACK_STATUS_LABELS[status] || toTitleCase(status)

type Journey = {
  id: string
  papa_id: string
  assigned_cheetah_id: string | null
  status: string
  journey_type?: string | null
  assigned_do_id?: string | null
  assigned_duty_officer_id?: string | null
  assigned_theatre_id?: string | null
  program_id?: string | null
  origin: string
  destination: string
  notes: string | null
  created_at: string
  updated_at?: string | null
  status_updated_at?: string | null
  is_deleted?: boolean | null
  eta: string | null
  etd: string | null
  papas: { full_name: string; title: string } | null
  cheetahs: { call_sign: string | null; registration_number: string; driver_name?: string; driver_phone?: string } | null
  assigned_do?: { full_name: string; oscar: string } | null
  nests?: { name: string } | null
  eagle_squares?: { name: string; code: string } | null
  programs?: { name: string; status: string | null; end_date?: string | null } | null
  journey_duty_officers?: { user_id: string; status: string }[] | null
  do_return_destination?: string | null
  do_travel_started_at?: string | null
  do_travel_arrived_at?: string | null
}

// Everything that isn't finished is live. A fixed allow-list here once hid
// journeys in Cocktail (Papa in transit) and other early statuses until the
// DO sent a later call sign.
const FINISHED_JOURNEY_STATUSES = new Set<string>(FINISHED_STATUSES)

/** The lead duty officer, or any officer on the journey's duty team who has accepted it. */
const isOnDutyTeam = (journey: Journey, userId: string) => journey.assigned_do_id === userId
  || Boolean(journey.journey_duty_officers?.some(row => row.user_id === userId && row.status === 'acknowledged'))
/**
 * Who sends the movements (First Course, Cocktail, Chapman, Dessert): an officer
 * who has accepted this journey, or its lead from before teams were recorded.
 * Same rule as report_journey_call_sign. Command does not.
 */
const isDutyOfficerOf = (journey: Journey, userId: string | null | undefined) => {
  if (!userId) return false
  const own = journey.journey_duty_officers?.find(row => row.user_id === userId)
  if (own) return (own.status ?? 'acknowledged') === 'acknowledged'
  return (journey.assigned_duty_officer_id ?? journey.assigned_do_id) === userId
}
const isActiveJourneyStatus = (status?: string | null) => !!status && !FINISHED_JOURNEY_STATUSES.has(status)
/** Planned, never started, and its programme is over: listed with the finished journeys. */
const neverRan = (journey: Journey) => didNotTakePlace(journey, journey.programs, Date.now())
const outcomeLabel = (journey: Journey) => neverRan(journey) ? NOT_HELD_LABEL : getStatusLabel(journey.status)

type JourneyTab = 'active' | 'completed'
const resolveJourneyTab = (value: string | null): JourneyTab => value === 'completed' ? 'completed' : 'active'

/** Which live journeys the figures at the top have narrowed the list to. */
type LivePhase = 'all' | 'moving' | 'planned' | 'broken_arrow'
const phaseOf = (status: string): LivePhase =>
  status === 'broken_arrow' ? 'broken_arrow' : ['planned', 'planning', 'scheduled'].includes(status) ? 'planned' : 'moving'

const papaNameOf = (journey: Pick<Journey, 'papas'> | null | undefined) =>
  [journey?.papas?.title, journey?.papas?.full_name].filter(Boolean).join(' ') || 'this Papa'
const routeOf = (journey: Pick<Journey, 'origin' | 'destination'>) => `${journey.origin} → ${journey.destination}`

const etdLine = (journey: Journey) => {
  const etd = formatLagosDateTime(journey.etd), eta = formatLagosDateTime(journey.eta)
  return [etd ? `ETD ${etd}` : 'No ETD', eta && `ETA ${eta}`].filter(Boolean).join(' · ')
}

const SELECT_CLASS = "flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60 sm:h-10 sm:text-sm"

// Realtime sends one event per changed row; a DO sending a call sign can touch
// several rows at once. Wait for the burst to settle and reload once.
const REALTIME_RELOAD_DELAY_MS = 1000

type PlannerPapa = { id: string; title: string | null; full_name: string; program_id: string | null }
type PlannerCheetah = { id: string; call_sign: string | null; registration_number: string; papa_id?: string | null; music_ministers_program_id?: string | null }
type PlannerProgramme = { id: string; name: string; status: string | null; theatre_id: string | null; hop_user_id?: string | null }

export default function JourneysClient({
  initialJourneys,
  initialPrograms,
}: {
  /** Every unfinished journey. null when the server read failed; the client then loads them itself. */
  initialJourneys: Journey[] | null
  /** null when the server read failed. */
  initialPrograms: PlannerProgramme[] | null
}) {
  const [supabase] = useState(() => createClient())
  // Every journey nobody has closed, split below into the live ones and those
  // that never ran before their programme ended.
  const [unfinishedJourneys, setUnfinishedJourneys] = useState<Journey[]>(() => (initialJourneys ?? []).filter(j => isActiveJourneyStatus(j.status)))
  const liveJourneys = useMemo(() => unfinishedJourneys.filter(journey => !neverRan(journey)), [unfinishedJourneys])
  const [finishedJourneysLoaded, setFinishedJourneysLoaded] = useState<Journey[]>([])
  // 'stale': loaded before, but a journey changed since. Read again when shown.
  const [finishedState, setFinishedState] = useState<'idle' | 'loading' | 'ready' | 'stale' | 'failed'>('idle')
  const [finishedHasMore, setFinishedHasMore] = useState(false)
  // A finished journey an alert pointed at, which may be older than the loaded page.
  const [linkedJourney, setLinkedJourney] = useState<Journey | null>(null)
  const [papas, setPapas] = useState<PlannerPapa[]>([])
  const [cheetahs, setCheetahs] = useState<PlannerCheetah[]>([])
  const [plannerLists, setPlannerLists] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [programs, setPrograms] = useState<PlannerProgramme[]>(initialPrograms ?? [])
  // Start in the loading state when the server could not supply the list, so
  // "No active journeys" is never shown for a list we never read.
  const [loading, setLoading] = useState(initialJourneys == null)
  const [journeysLoadFailed, setJourneysLoadFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [isCreatingJourney, setIsCreatingJourney] = useState(false)
  const [isUpdatingJourney, setIsUpdatingJourney] = useState(false)
  const createJourneyInFlight = useRef(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [journeyToDelete, setJourneyToDelete] = useState<Journey | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  // The journey in the Edit form. The call-sign dialog keeps its own below:
  // sharing one let a call sign sent during an edit load empty the form's
  // journey, or point it at another one.
  const [selectedJourney, setSelectedJourney] = useState<Journey | null>(null)
  const [callSignFor, setCallSignFor] = useState<Journey | null>(null)
  const [sendingSign, setSendingSign] = useState<string | null>(null)
  const signInFlight = useRef(false)
  const { data: currentUser } = useCurrentUser()

  // Derive role/id from the shared cached hook — no async race condition.
  // Leadership comes from the role or the admin grant only; the Oscar is a
  // display label and never makes anyone leadership. A Delta Oscar keeps their
  // own journey powers through the assigned-DO check below.
  const resolvedRole = useMemo(
    () => currentUser ? journeyAuthorityRole(currentUser.role, currentUser.has_admin_access) : null,
    [currentUser],
  )
  const resolvedUserId = currentUser?.id ?? null

  // Timeline UI State
  const [timelineJourneyId, setTimelineJourneyId] = useState<string | null>(null)
  const [timelinePapaName, setTimelinePapaName] = useState<string>('')

  const [summaryFor, setSummaryFor] = useState<Journey | null>(null)

  // Multi-DO state
  const [programOfficers, setProgramOfficers] = useState<any[]>([])
  const [loadingOfficers, setLoadingOfficers] = useState(false)
  // The programme's officers could not be read; the picker offers a retry
  // instead of claiming the programme has no officers.
  const [officersLoadFailed, setOfficersLoadFailed] = useState(false)
  const [officersReload, setOfficersReload] = useState(0)
  // The officers already on the journey being edited, so the picker can show
  // them even when they are no longer on the programme's list.
  const [journeyOfficers, setJourneyOfficers] = useState<PickerOfficer[]>([])
  const searchParams = useSearchParams()
  const [pulsingJourneyId, setPulsingJourneyId] = useState<string | null>(null)
  const confirm = useConfirm()

  // The tab, search and programme live in the address bar, so a link or a
  // refresh lands on the same view.
  const [activeTab, setActiveTab] = useState<JourneyTab>(() => resolveJourneyTab(searchParams.get('tab')))
  const [journeySearch, setJourneySearch] = useState(() => searchParams.get('q') ?? '')
  const [programmeFilter, setProgrammeFilter] = useState(() => searchParams.get('programme') || 'all')
  const [phase, setPhase] = useState<LivePhase>('all')
  const writeAddress = (name: 'tab' | 'q' | 'programme', value: string | null) => {
    const url = new URL(window.location.href)
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
    // A notification's ?highlight= has done its job once the view changes.
    url.searchParams.delete('highlight')
    window.history.replaceState(null, '', url)
  }
  const selectTab = (next: string) => {
    const tab = resolveJourneyTab(next)
    setActiveTab(tab)
    writeAddress('tab', tab === 'active' ? null : tab)
  }
  const selectPhase = (next: LivePhase) => {
    // From the finished tab a figure always opens its journeys; only a second
    // tap on the list it already narrows widens that list again.
    setPhase(current => current === next && activeTab === 'active' ? 'all' : next)
    if (activeTab !== 'active') selectTab('active')
  }
  const changeSearch = (next: string) => {
    setJourneySearch(next)
    writeAddress('q', next.trim() ? next : null)
  }
  const selectProgramme = (next: string) => {
    setProgrammeFilter(next)
    writeAddress('programme', next === 'all' ? null : next)
  }
  const clearFilters = () => {
    setJourneySearch('')
    setProgrammeFilter('all')
    setPhase('all')
    const url = new URL(window.location.href)
    url.searchParams.delete('q')
    url.searchParams.delete('programme')
    url.searchParams.delete('highlight')
    window.history.replaceState(null, '', url)
  }
  const hasFilters = journeySearch.trim() !== '' || programmeFilter !== 'all' || (activeTab === 'active' && phase !== 'all')

  const [selectedDOs, setSelectedDOs] = useState<string[]>([])
  const [teamLeadId, setTeamLeadId] = useState<string>('')
  // True once the officer adds or removes a duty officer in the open dialog.
  // Only an edited list is sent, and it is authoritative (it may be empty).
  const [doListTouched, setDOListTouched] = useState(false)
  // The duty team of the journey being edited. Until it has been read the
  // picker is not shown: a list missing officers, once saved, removes them.
  const [teamState, setTeamState] = useState<'ready' | 'loading' | 'failed'>('ready')
  // Which journey the Edit form is waiting for; a slower answer for one the
  // planner has left is dropped.
  const editRequest = useRef(0)
  // Said under the picker when changing the Programme cleared the choice.
  const [teamCleared, setTeamCleared] = useState(false)

  const [formData, setFormData] = useState<JourneyForm>(BLANK_JOURNEY_FORM)
  /** What the Edit form opened with, to send only what changed. */
  const [formBefore, setFormBefore] = useState<JourneyForm>(BLANK_JOURNEY_FORM)
  const [formErrors, setFormErrors] = useState<JourneyFormErrors>({})
  const changeForm = (change: Partial<JourneyForm>) => {
    setFormData(current => ({ ...current, ...change }))
    setFormErrors({})
  }
  const formDirty = journeyFormChanged(formBefore, formData) || doListTouched
  const selfDriven = journeyTypeForRoute(formData.origin, formData.destination, null) === SELF_ARRIVAL

  // Leadership plans journeys on any programme; a programme's HOP plans them on
  // their own. The database applies the same rule (journeys_hop_* policies).
  const isJourneyLeadership = resolvedRole ? isAdmin(resolvedRole) : false
  const headedProgrammes = useHeadedProgrammes()
  // The roles the phone-number route answers. HOD and HOP lead journeys but are not among them.
  const canCallOfficers = isCommandAuthority(currentUser?.role, currentUser?.has_admin_access)
  const canCreateJourney = isJourneyLeadership || headedProgrammes.size > 0
  const canEditJourney = (journey: Pick<Journey, 'program_id'>) =>
    isJourneyLeadership || headedProgrammes.has(journey.program_id ?? '')
  // Leadership and the programme's HOP, also after it has ended. The route checks again.
  const canReadSummary = (journey: Pick<Journey, 'program_id'>) =>
    canReadJourneySummary(currentUser, programs.find(program => program.id === journey.program_id))
  // The database lets only an administrator or the programme's HOP move a
  // journey to another Papa, so for others the field is shown but not offered.
  const canChangePapa = isPlatformAdminAuthority(currentUser?.role, currentUser?.has_admin_access)
    || headedProgrammes.has(selectedJourney?.program_id ?? '')
  const plannablePrograms = isJourneyLeadership ? programs : programs.filter(program => headedProgrammes.has(program.id))
  // A finished programme takes no new journeys. The edit form keeps the full
  // list, so a journey already on one still shows its programme.
  const openPrograms = plannablePrograms.filter(program => !['completed', 'archived'].includes(program.status ?? ''))

  // Fetch officers eligible for the SELECTED program only — eligible means
  // formally title-assigned to it, or having responded "available" to a
  // mission-availability request tied to it. Not "any officer in the
  // system": a DO must actually be working/available for this specific
  // program.
  useEffect(() => {
    if (!formData.program_id) {
      setProgramOfficers([])
      setOfficersLoadFailed(false)
      return
    }
    // A slower answer for a programme the form has moved on from is dropped.
    let cancelled = false
    const fetchOfficers = async () => {
      setLoadingOfficers(true)
      setOfficersLoadFailed(false)
      try {
        const res = await fetch(`/api/officers/by-program?program_id=${formData.program_id}`)
        if (cancelled) return
        if (!res.ok) throw new Error(`Officers could not be loaded (${res.status})`)
        const json = await res.json()
        if (cancelled) return
        if (json.error) throw new Error(json.error)
        setProgramOfficers(json.officers || [])
      } catch (err) {
        if (cancelled) return
        // The picker itself says so and offers a retry.
        console.error('Error fetching programme officers:', err)
        setProgramOfficers([])
        setOfficersLoadFailed(true)
      } finally {
        if (!cancelled) setLoadingOfficers(false)
      }
    }
    void fetchOfficers()
    return () => { cancelled = true }
  }, [formData.program_id, officersReload])

  const toggleDO = (userId: string) => {
    // Work out the next selection and lead together in the handler, not inside
    // a state updater, so the lead can never point at an unselected officer.
    const next = selectedDOs.includes(userId) ? selectedDOs.filter(id => id !== userId) : [...selectedDOs, userId]
    setSelectedDOs(next)
    setDOListTouched(true)
    setTeamCleared(false)
    if (next.length === 1 || !next.includes(teamLeadId)) setTeamLeadId(next[0] ?? '')
  }
  const chooseLead = (userId: string) => {
    setTeamLeadId(userId)
    setDOListTouched(true)
  }

  // Officers are chosen for one Programme. On a new journey, changing it used
  // to keep the old choice, visible only as a count.
  const chooseProgrammeForNewJourney = (programId: string) => {
    changeForm({ program_id: programId })
    if (selectedDOs.length === 0) return
    resetDOState()
    setTeamCleared(true)
  }

  const resetDOState = () => {
    setJourneyOfficers([])
    setSelectedDOs([])
    setTeamLeadId('')
    setDOListTouched(false)
    setTeamCleared(false)
  }

  const resetJourneyForm = () => {
    editRequest.current += 1
    setFormData(BLANK_JOURNEY_FORM)
    setFormBefore(BLANK_JOURNEY_FORM)
    setFormErrors({})
    setTeamState('ready')
    resetDOState()
  }

  // Create always opens blank. The create and edit dialogs share one form
  // state, so without this a journey just opened for editing came back as a
  // pre-filled "new" journey and could be saved as a near-duplicate.
  const openCreateDialog = () => {
    setSelectedJourney(null)
    resetJourneyForm()
    setCreateDialogOpen(true)
    void refreshPrograms()
    void loadPlannerLists()
  }

  // The list is read once per visit; a programme may have been completed since.
  // On failure the list already on screen stays.
  const refreshPrograms = async () => {
    const { data } = await supabase.from('programs').select(PLANNER_PROGRAMME_COLUMNS).order('name')
    if (data) setPrograms(data as unknown as PlannerProgramme[])
  }

  // Papas and Cheetahs, for the form only. The lists on screen stay up while
  // they are read again, so opening the form twice does not empty it.
  const loadPlannerLists = async () => {
    setPlannerLists(current => current === 'ready' ? current : 'loading')
    const [papasRes, cheetahsRes] = await Promise.all([
      supabase.from('papas_basic').select(PLANNER_PAPA_COLUMNS).order('full_name'),
      supabase.from('cheetahs').select(PLANNER_CHEETAH_COLUMNS).order('registration_number'),
    ])
    if (papasRes.data) setPapas(papasRes.data as unknown as PlannerPapa[])
    if (cheetahsRes.data) setCheetahs(cheetahsRes.data as unknown as PlannerCheetah[])
    if (papasRes.error || cheetahsRes.error) {
      console.error('Error loading the journey form lists:', papasRes.error ?? cheetahsRes.error)
      setPlannerLists(current => current === 'ready' ? current : 'failed')
    } else setPlannerLists('ready')
  }

  const loadJourneys = useCallback(async (reportError = true): Promise<boolean> => {
    try {
      const { data, error } = await supabase.from('journeys').select(JOURNEY_LIST_SELECT)
        .or(NOT_DELETED_JOURNEYS)
        .not('status', 'in', FINISHED_STATUS_LIST)
        .order('etd', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(LIVE_JOURNEY_LIMIT)
      if (error) throw error
      setUnfinishedJourneys(((data ?? []) as unknown as Journey[]).filter(journey => isActiveJourneyStatus(journey.status)))
      setJourneysLoadFailed(false)
      return true
    } catch (error) {
      console.error('Error loading journeys data:', error)
      setJourneysLoadFailed(true)
      if (reportError) notifyError(error, 'Failed to load journeys')
      return false
    } finally {
      setLoading(false)
    }
  }, [supabase])

  const finishedCount = useRef(0)
  useEffect(() => { finishedCount.current = finishedJourneysLoaded.length }, [finishedJourneysLoaded])
  /** Finished journeys, newest first, a page at a time; only once their tab is opened. */
  const loadFinished = useCallback(async (from = 0) => {
    // Reading the list again keeps every page already on screen, so a call sign
    // sent elsewhere does not throw the officer back to the first one.
    const size = from === 0 ? Math.max(1, Math.ceil(finishedCount.current / FINISHED_PAGE_SIZE)) * FINISHED_PAGE_SIZE : FINISHED_PAGE_SIZE
    if (from === 0) setFinishedState(current => current === 'ready' || current === 'stale' ? 'ready' : 'loading')
    else setLoadingMore(true)
    try {
      const { data, error } = await supabase.from('journeys').select(JOURNEY_LIST_SELECT)
        .or(NOT_DELETED_JOURNEYS)
        .in('status', [...FINISHED_STATUSES] as any)
        .order('created_at', { ascending: false })
        .range(from, from + size - 1)
      if (error) throw error
      const rows = (data ?? []) as unknown as Journey[]
      const finished = rows.filter(journey => FINISHED_JOURNEY_STATUSES.has(journey.status))
      setFinishedJourneysLoaded(current => from === 0 ? finished : [...current, ...finished.filter(row => !current.some(known => known.id === row.id))])
      setFinishedHasMore(rows.length === size)
      setFinishedState('ready')
    } catch (error) {
      console.error('Error loading finished journeys:', error)
      // The first read says so on the page, with a retry; it often runs in the background.
      if (from === 0) setFinishedState('failed')
      else notifyError(error, 'More finished journeys could not be loaded')
    } finally {
      setLoadingMore(false)
    }
  }, [supabase])

  useEffect(() => {
    if (activeTab === 'completed' && (finishedState === 'idle' || finishedState === 'stale')) void loadFinished()
  }, [activeTab, finishedState, loadFinished])

  /** Reads the live list again; the finished one follows when it is next on screen. */
  const refreshJourneys = useCallback((reportError = false) => {
    setFinishedState(current => current === 'ready' ? 'stale' : current)
    return loadJourneys(reportError)
  }, [loadJourneys])

  const missedOnServer = useRef({ journeys: initialJourneys == null, programmes: initialPrograms == null })
  useEffect(() => {
    if (missedOnServer.current.journeys) void loadJourneys()
    if (missedOnServer.current.programmes) void refreshPrograms()

    // Subscribe to real-time updates
    let reloadTimer: ReturnType<typeof setTimeout> | null = null
    const channel = supabase
      .channel(`journeys_changes_${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'journeys' }, () => {
        // Refresh in place. Realtime refreshes are background work: their
        // failures must not emit a second, contradictory toast after a
        // successful create/update. Debounced so a burst reloads once.
        if (reloadTimer) clearTimeout(reloadTimer)
        reloadTimer = setTimeout(() => {
          reloadTimer = null
          void refreshJourneys()
        }, REALTIME_RELOAD_DELAY_MS)
      })
      .subscribe()

    return () => {
      if (reloadTimer) clearTimeout(reloadTimer)
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useReloadOnDeletion(['programs', 'papas', 'cheetahs'], () => {
    void refreshPrograms()
    if (plannerLists === 'ready') void loadPlannerLists()
  })
  useReloadOnDeletion(['programs', 'journeys', 'papas', 'cheetahs', 'nests', 'eagle_squares', 'users'], () => {
    void refreshJourneys()
  })

  // A link from an alert ("/journeys?highlight=<id>"): show that journey once.
  // The id is remembered, because this effect also runs when the list reloads,
  // and each call sign from any DO used to drag the page back to it.
  const shownHighlight = useRef<string | null>(null)
  useEffect(() => {
    const id = searchParams.get('highlight')
    if (!id) { shownHighlight.current = null; return }
    if (loading || shownHighlight.current === id) return
    shownHighlight.current = id

    const show = async () => {
      let journey = unfinishedJourneys.find(row => row.id === id)
      if (!journey) {
        // Finished, or not in the list yet: read that one.
        const { data, error } = await supabase.from('journeys').select(JOURNEY_LIST_SELECT).or(NOT_DELETED_JOURNEYS).eq('id', id).maybeSingle()
        if (error) return void notifyError(error, 'That journey could not be opened. Reload the page to try again.')
        if (!data) return void toast.info('That journey is no longer available to you.')
        journey = data as unknown as Journey
      }
      const live = isActiveJourneyStatus(journey.status) && !neverRan(journey)
      if (live) {
        const found = journey
        setUnfinishedJourneys(rows => rows.some(row => row.id === id) ? rows : [found, ...rows])
      } else setLinkedJourney(journey)
      setActiveTab(live ? 'active' : 'completed')
      setPhase('all')
      setJourneySearch('')
      setProgrammeFilter('all')
      // The address follows what is on screen, and lets go of the id so a second
      // alert about the same journey opens it again.
      const url = new URL(window.location.href)
      for (const name of ['highlight', 'q', 'programme', 'tab']) url.searchParams.delete(name)
      if (!live) url.searchParams.set('tab', 'completed')
      window.history.replaceState(null, '', url)
      setTimeout(() => {
        document.getElementById(`journey-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setPulsingJourneyId(id)
        setTimeout(() => setPulsingJourneyId(null), 2600)
      }, 250)
    }
    void show()
  }, [searchParams, loading, unfinishedJourneys, supabase])

  const handleCreateJourney = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!canCreateJourney) {
      toast.error('You are not authorized to create journeys')
      return
    }
    const problems = journeyFormErrors(formData)
    if (problems.destination || problems.eta) return showFormErrors(problems)

    // React state updates on the next render; the ref closes the window for a
    // second submit event arriving before the button becomes disabled.
    if (createJourneyInFlight.current) return
    createJourneyInFlight.current = true
    setIsCreatingJourney(true)

    try {
      const lead = teamLeadId || selectedDOs[0] || null
      const journey = {
        // Empty choices are null: the database refuses '' for an id or a time.
        ...Object.fromEntries(Object.entries(formData).map(([key, value]) => [key, value || null])),
        assigned_theatre_id: theatreForRoute(formData, programs) || null,
        assigned_duty_officer_id: lead,
        assigned_do_id: lead,
        journey_type: journeyTypeForRoute(formData.origin, formData.destination, formData.journey_type),
      }
      const { data: newJourney, error } = await (supabase as any)
        .from('journeys')
        .insert([{ ...journey, status: 'planned' }])
        .select('id')
        .single()

      if (error) throw error
      if (!newJourney?.id) throw new Error('Journey was not returned after creation')

      let teamSaveFailed = false
      if (selectedDOs.length > 0) {
        try {
          await saveTeam(newJourney.id, lead)
        } catch (assignmentError) {
          console.error('Journey created, but duty officer assignments could not be saved:', assignmentError)
          // The journey exists; report this as a partial save below, not as a
          // failed journey creation.
          teamSaveFailed = true
        }
      }

      setCreateDialogOpen(false)
      resetJourneyForm()
      const journeyListRefreshed = await refreshJourneys()
      if (teamSaveFailed || !journeyListRefreshed) {
        const followUpIssues = [
          teamSaveFailed && 'the duty officers could not be saved. Open it with Edit to assign them again',
          !journeyListRefreshed && 'the journey list could not be refreshed',
        ].filter(Boolean)
        toast.warning(`Journey created, but ${followUpIssues.join(', and ')}.`)
      } else {
        toast.success('Journey created')
      }
    } catch (error: any) {
      console.error('Error creating journey:', error)
      notifyError(error, 'Failed to create journey')
    } finally {
      createJourneyInFlight.current = false
      setIsCreatingJourney(false)
    }
  }

  const showFormErrors = (problems: JourneyFormErrors) => {
    setFormErrors(problems)
    // The message can be off screen in a long sheet on a phone.
    const field = document.getElementById(`${editDialogOpen ? 'edit_' : ''}${problems.destination ? 'destination' : 'eta'}`)
    field?.scrollIntoView?.({ block: 'center' })
    field?.focus()
  }

  const saveTeam = async (journeyId: string, lead: string | null) => {
    const response = await fetch('/api/journey-duty-officers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ journey_id: journeyId, officers: selectedDOs.map(uid => ({ user_id: uid, is_lead: uid === (lead ?? '') })) })
    })
    if (!response.ok) throw new Error(`Duty officer assignment failed (${response.status})`)
  }

  const loadTeam = async (journey: Journey) => {
    const request = ++editRequest.current
    setTeamState('loading')
    try {
      const res = await fetch(`/api/journey-duty-officers?journey_id=${journey.id}`)
      if (!res.ok) throw new Error(`Duty team could not be read (${res.status})`)
      const team: any[] = (await res.json()).duty_officers ?? []
      if (request !== editRequest.current) return
      const legacyLead = journey.assigned_duty_officer_id || journey.assigned_do_id || ''
      setSelectedDOs(team.length > 0 ? team.map(row => row.user_id) : legacyLead ? [legacyLead] : [])
      setTeamLeadId(team.length > 0 ? (team.find(row => row.is_lead) ?? team[0]).user_id : legacyLead)
      setJourneyOfficers(team
        .filter(row => row.users && !row.users.is_directory_hidden)
        .map(row => ({ id: row.user_id, full_name: row.users.full_name, oscar: row.users.oscar, role: row.users.role })))
      setDOListTouched(false)
      setTeamState('ready')
    } catch (error) {
      if (request !== editRequest.current) return
      console.error('Duty team could not be loaded:', error)
      setTeamState('failed')
    }
  }

  const handleEditClick = (journey: Journey, e: React.MouseEvent) => {
    e.stopPropagation() // Prevent card click
    // The form opens at once with this journey's own details, so what is on
    // screen and what will be saved are always the same journey.
    resetJourneyForm()
    const form = journeyFormFrom(journey)
    setSelectedJourney(journey)
    setFormData(form)
    setFormBefore(form)
    setEditDialogOpen(true)
    void loadTeam(journey)
    void loadPlannerLists()
  }

  const closeEditDialog = () => {
    setEditDialogOpen(false)
    setSelectedJourney(null)
    resetJourneyForm()
  }

  const handleUpdateJourney = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!selectedJourney) return
    if (!canEditJourney(selectedJourney)) {
      toast.error('You are not authorized to edit journeys')
      return
    }
    const routeChanged = formBefore.origin !== formData.origin || formBefore.destination !== formData.destination
    const problems = journeyFormErrors({ ...formData, etd: '', eta: '' })
    if (routeChanged && problems.destination) return showFormErrors(problems)

    if (isUpdatingJourney) return
    setIsUpdatingJourney(true)
    try {
      const changes = changedJourneyFields(formBefore, {
        ...formData,
        assigned_theatre_id: theatreForRoute(formData, programs, formBefore),
        journey_type: journeyTypeForEditedRoute(selectedJourney, formData.origin, formData.destination, formData.journey_type),
      })
      // An edited duty list is authoritative, so removing every DO clears the lead.
      const lead = teamLeadId || selectedDOs[0] || null
      if (doListTouched) Object.assign(changes, { assigned_duty_officer_id: lead, assigned_do_id: lead })
      if (Object.keys(changes).length > 0) {
        await mustSave((supabase as any)
          .from('journeys')
          .update({ ...changes, updated_at: new Date().toISOString() })
          .eq('id', selectedJourney.id)
          .select('id'))
      }

      let teamSaveFailed = false
      if (doListTouched) {
        try {
          await saveTeam(selectedJourney.id, lead)
        } catch (assignmentError) {
          console.error('Journey updated, but duty officer assignments could not be saved:', assignmentError)
          teamSaveFailed = true
        }
      }

      if (teamSaveFailed) {
        toast.warning(`Journey updated, but the duty officers could not be saved. Open it again to retry.`)
      } else {
        toast.success('Journey updated')
      }
      setEditDialogOpen(false)
      setSelectedJourney(null)
      resetJourneyForm()
      void refreshJourneys()
    } catch (error: any) {
      console.error('Error updating journey:', error)
      notifyError(error, 'Failed to update journey')
    } finally {
      setIsUpdatingJourney(false)
    }
  }

  const handleCallSign = async (journey: Journey, newStatus: string) => {
    // One tap, one report: each send has its own report id, so a second tap
    // while the first was on its way recorded the call sign twice.
    if (signInFlight.current) return
    signInFlight.current = true
    setSendingSign(newStatus)
    try {
      const canUpdate = resolvedRole && resolvedUserId
        ? canManageJourney(resolvedRole, canEditJourney(journey) || isOnDutyTeam(journey, resolvedUserId))
        : false

      if (!canUpdate) {
        toast.error('You are not authorized to update this journey')
        return
      }
      // A movement says where the Papa is: only his duty officer sends it.
      if (MOVEMENT_CALL_SIGNS.includes(newStatus) && !isDutyOfficerOf(journey, resolvedUserId)) {
        toast.error('Only the duty officer on this journey sends its call signs')
        return
      }

      // Call signs go through the same one-request path as My Operations and
      // the Operations Monitor: status, timeline and (for Broken Arrow) the
      // incident together, with a receipt.
      if (isReportableCallSign(newStatus)) {
        const label = getCallSignLabel(newStatus) ?? newStatus.replace(/_/g, ' ')
        const outcome = await sendJourneyReport({
          journeyId: journey.id,
          callSign: newStatus,
          source: 'journeys',
          seenStatusAt: journey.status_updated_at ?? null,
          allowQueue: true,
          about: `${papaNameOf(journey)}, ${journey.origin} to ${journey.destination}`,
        })
        if (outcome.state === 'received') {
          toast.success(`${label} received ${receiptTime(outcome.receipt.receivedAt)}`, {
            description: outcome.receipt.incidentId ? 'Critical incident opened. Command is being alerted.' : undefined,
          })
        } else {
          toast.warning(`${label} is saved in your Outbox`, {
            description: newStatus === 'broken_arrow'
              ? 'Command has NOT been told yet. It will be sent when you are connected. Call Command now.'
              : 'It has not been sent yet. It goes by itself when you are connected.',
          })
        }
        setCallSignFor(null)
        void refreshJourneys()
        return
      }

      // Cancelled and other administrative statuses: a direct update governed
      // by RLS journeys_update_role_scoped.
      const now = new Date().toISOString()
      const { data: updated, error } = await (supabase as any)
        .from('journeys')
        .update({ status: newStatus, current_status: newStatus, status_updated_at: now, updated_at: now })
        .eq('id', journey.id)
        // A journey its duty officer has just finished stays finished.
        .not('status', 'in', FINISHED_STATUS_LIST)
        .select('id')

      if (error) {
        throw error
      }
      // RLS filters a refused update to zero rows rather than raising.
      if (!updated || updated.length === 0) {
        toast.error('Nothing was changed. The journey may already be finished, or you may not have permission to change it.')
        void refreshJourneys()
        return
      }

      if (newStatus === 'cancelled') {
        const id = toast.success('Journey cancelled', { description: 'Alerting the duty officer and the receiving unit. Tell the driver yourself.' })
        void broadcastJourneyUpdate(journey.id, 'cancelled').then(told => {
          if (told) toast.success('Journey cancelled', { id, description: 'The duty officer and the receiving unit have been alerted. Tell the driver yourself.' })
          else toast.warning('Journey cancelled', { id, duration: 30000, description: 'The alert did not go out. Tell the duty officer, the driver and the receiving unit yourself.' })
        })
      }
      else toast.success(`Journey marked ${getStatusLabel(newStatus)}`)
      setCallSignFor(null)
      void refreshJourneys()
    } catch (error: any) {
      console.error('Error updating journey:', error)
      notifyError(error, 'Failed to update journey')
    } finally {
      signInFlight.current = false
      setSendingSign(null)
    }
  }

  const handleDeleteClick = (journey: Journey, e: React.MouseEvent) => {
    e.stopPropagation()
    setJourneyToDelete(journey)
    setDeleteDialogOpen(true)
  }

  const handleConfirmDelete = async () => {
    if (!journeyToDelete) return
    setIsDeleting(true)
    try {
      await mustSave(
        supabase.from('journeys').delete().eq('id', journeyToDelete.id).select('id'),
        'The journey was not deleted. It may already be gone, or you may not have permission to delete it.',
      )

      toast.success('Journey deleted')
      setDeleteDialogOpen(false)
      setLinkedJourney(current => current?.id === journeyToDelete.id ? null : current)
      setJourneyToDelete(null)
      await refreshJourneys()
    } catch (err: any) {
      console.error('Error deleting journey:', err)
      notifyError(err, 'Failed to delete journey')
    } finally {
      setIsDeleting(false)
    }
  }

  // One rule for opening the call-sign dialog, showing its actions and
  // executing a call sign (handleCallSign applies the same check).
  const canUpdateJourney = (journey: Journey | null) => journey && resolvedRole && resolvedUserId
    ? canManageJourney(resolvedRole, canEditJourney(journey) || isOnDutyTeam(journey, resolvedUserId))
    : false
  // The row as it is now, so the dialog never offers the step after a status
  // that has already moved on. It closes when the journey is finished elsewhere.
  const callSignJourney = callSignFor ? liveJourneys.find(journey => journey.id === callSignFor.id) ?? null : null
  const canUpdateSelectedJourney = canUpdateJourney(callSignJourney)
  const isSelectedJourneyDutyOfficer = Boolean(callSignJourney && isDutyOfficerOf(callSignJourney, resolvedUserId))

  // Broken Arrow raises an incident and Cancelled ends the journey: ask first.
  const executeCallSign = async (journey: Journey, callSign: string) => {
    if (callSign === 'broken_arrow' && !await confirm({
      title: 'Declare Broken Arrow?',
      message: `This marks the journey for ${papaNameOf(journey)} as an incident (BROKEN ARROW) and alerts Command.`,
      confirmText: 'Declare Broken Arrow',
      variant: 'destructive',
    })) return
    if (callSign === 'cancelled' && !await confirm({
      title: 'Cancel this journey?',
      message: `The journey for ${papaNameOf(journey)}, ${journey.origin} to ${journey.destination}, will leave the active list. ${journey.assigned_do?.full_name || 'The duty officer'} and the receiving unit will be alerted. Tell the driver yourself.`,
      confirmText: 'Cancel journey',
      cancelText: 'Keep journey',
      variant: 'destructive',
    })) return
    await handleCallSign(journey, callSign)
  }

  const matchesJourneyFilters = (journey: Journey) => {
    if (programmeFilter !== 'all' && journey.program_id !== programmeFilter) return false
    const q = journeySearch.trim().toLowerCase()
    if (!q) return true
    return [
      journey.papas?.title,
      journey.papas?.full_name,
      journey.assigned_do?.full_name,
      journey.cheetahs?.call_sign,
      journey.cheetahs?.registration_number,
      journey.origin,
      journey.destination,
      outcomeLabel(journey),
    ].filter(Boolean).join(' ').toLowerCase().includes(q)
  }
  const activeJourneys = liveJourneys
    .filter(journey => (phase === 'all' || phaseOf(journey.status) === phase) && matchesJourneyFilters(journey))
    .sort(byUrgency)
  // Those that never ran sit among the finished ones by the same order, newest first.
  const pastJourneys = [...unfinishedJourneys.filter(neverRan), ...finishedJourneysLoaded]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const allFinishedJourneys = linkedJourney && !pastJourneys.some(row => row.id === linkedJourney.id)
    ? [linkedJourney, ...pastJourneys]
    : pastJourneys
  const finishedJourneys = allFinishedJourneys.filter(matchesJourneyFilters)
  const inPhase = (wanted: LivePhase) => liveJourneys.filter(journey => phaseOf(journey.status) === wanted).length
  // "0" would be a guess while the list could not be read.
  const figure = (count: number) => journeysLoadFailed && liveJourneys.length === 0 ? '–' : count

  // Papas of the chosen Programme first; the rest stay reachable.
  const papaOptions = () => {
    // A Papa used again has a record on each programme: only the one on the chosen programme is offered.
    const choices = papaChoices(papas, { programId: formData.program_id, selectedId: formData.papa_id, programmes: programs })
    const option = (choice: (typeof choices)[number]) => <option key={choice.id} value={choice.id}>{choice.label}</option>
    const own = choices.filter(({ papa }) => formData.program_id && papa.program_id === formData.program_id)
    const others = choices.filter(choice => !own.includes(choice))
    if (own.length === 0) return others.map(option)
    return <>
      <optgroup label="Papas on this Programme">{own.map(option)}</optgroup>
      {others.length > 0 && <optgroup label="Other Papas">{others.map(option)}</optgroup>}
    </>
  }
  // "CHEETAH-005 (Lawal) - AAA 700 RE": which car, and which Papa it is for.
  const cheetahOptions = withPapaNames(cheetahs, papas).map(cheetah => (
    <option key={cheetah.id} value={cheetah.id}>
      {[...new Set([cheetahName(cheetah), cheetah.registration_number])].filter(Boolean).join(' - ')}
    </option>
  ))
  const plannerListNote = plannerLists === 'loading'
    ? <p className="text-xs text-muted-foreground" role="status">Loading Papas and Cheetahs…</p>
    : plannerLists === 'failed'
      ? <p className="flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">
          Papas and Cheetahs could not be loaded.
          <Button type="button" variant="outline" size="sm" onClick={() => { void loadPlannerLists() }}>Try again</Button>
        </p>
      : null

  // A clash is a note, not a refusal: one Papa can have several trips a day.
  const clashNote = (kind: 'papa' | 'cheetah', id: string) => {
    const other = otherJourneyFor(liveJourneys, kind, id, selectedJourney?.id)
    if (!other) return null
    return <p className="text-xs text-warning" role="status">
      Already on another journey: {kind === 'cheetah' && `${papaNameOf(other)}, `}{other.origin} to {other.destination}, {etdLine(other)}.
    </p>
  }
  const busyOfficers = selectedDOs
    .filter(id => otherJourneyFor(liveJourneys, 'officer', id, selectedJourney?.id))
    .map(id => [...programOfficers, ...journeyOfficers].find(officer => officer.id === id)?.full_name)
    .filter(Boolean)
  const officerNotes = <>
    {teamCleared && <p className="text-xs text-warning" role="status">The Programme changed, so your duty officer choice was cleared. Choose again.</p>}
    {busyOfficers.length > 0 && <p className="text-xs text-warning" role="status">Already on another journey: {busyOfficers.join(', ')}.</p>}
  </>

  // Older journeys can hold a place typed by hand; it stays in the list.
  const placeOptions = (current: string) => <>
    {current && !(JOURNEY_PLACES as readonly string[]).includes(current) && <option value={current}>{current}</option>}
    {JOURNEY_PLACES.map(place => <option key={place} value={place}>{place}</option>)}
  </>
  const errorNote = (id: string, message: string | undefined) => message
    ? <p id={id} className="text-xs text-destructive" role="alert">{message}</p>
    : null

  if (loading) {
    return (
      <div className="space-y-6">
        {/* Header skeleton */}
        <div className="flex items-center justify-between">
          <div>
            <div className="h-8 w-48 rounded-md skeleton" />
            <div className="mt-2 h-4 w-96 rounded-md skeleton" />
          </div>
          <div className="h-10 w-36 rounded-md skeleton" />
        </div>

        {/* Stats cards skeleton */}
        <div className="grid gap-6 md:grid-cols-4">
          {[...Array(4)].map((_, index) => (
            <Card key={index}>
              <CardHeader className="pb-2">
                <div className="h-4 w-28 rounded-md skeleton" />
              </CardHeader>
              <CardContent>
                <div className="h-7 w-16 rounded-md skeleton" />
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Tabs skeleton */}
        <div className="space-y-4">
          <div className="flex gap-2">
            <div className="h-9 w-32 rounded-md skeleton" />
            <div className="h-9 w-40 rounded-md skeleton" />
          </div>

          {/* Journey cards skeleton */}
          <Card>
            <CardHeader>
              <div className="h-5 w-36 rounded-md skeleton" />
              <div className="mt-2 h-4 w-48 rounded-md skeleton" />
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {[...Array(3)].map((_, index) => (
                  <div
                    key={index}
                    className="flex flex-col gap-4 rounded-lg border p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="h-6 w-24 rounded-md skeleton" />
                        <div className="h-4 w-32 rounded-md skeleton" />
                      </div>
                      <div className="h-4 w-28 rounded-md skeleton" />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 nav:grid-cols-4 gap-4">
                      {[...Array(4)].map((_, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <div className="mt-1 h-8 w-8 rounded-full skeleton" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-32 rounded-md skeleton" />
                            <div className="h-3 w-24 rounded-md skeleton" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <PageHeader
        icon={Route}
        title="Journeys"
        description="Manage all Papa journeys and call-signs."
        actions={canCreateJourney && (
          <>
            {/* Leadership reaches the monitor from the Command Centre, which a HOP cannot open. */}
            {!isJourneyLeadership && (
              <Button asChild variant="outline">
                <Link href="/operations-monitor"><Activity aria-hidden="true" />Ops Monitor</Link>
              </Button>
            )}
            <Button onClick={openCreateDialog}>
              <Plus aria-hidden="true" />
              Create Journey
            </Button>
          </>
        )}
      />

      {/* Registry readiness — journeys compose unit-owned registries, never create them */}
      {canCreateJourney && <OperationalReadiness />}

      {/* Stats */}
      <StatGrid columns={3}>
        <StatCard label="On the road" icon={Radio} tone="info" value={figure(inPhase('moving'))} onClick={() => selectPhase('moving')} selected={phase === 'moving'} />
        <StatCard label="Planned" icon={Route} value={figure(inPhase('planned'))} onClick={() => selectPhase('planned')} selected={phase === 'planned'} />
        <StatCard label="Incidents" icon={AlertTriangle} tone="destructive" value={figure(inPhase('broken_arrow'))} onClick={() => selectPhase('broken_arrow')} selected={phase === 'broken_arrow'} />
      </StatGrid>

      {/* Journeys Tabs */}
      <Tabs value={activeTab} onValueChange={selectTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="active">Active Journeys</TabsTrigger>
          <TabsTrigger value="completed">Completed / Cancelled</TabsTrigger>
        </TabsList>

        {/* Search and programme filter apply to both tabs. */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search journeys"
              placeholder="Search Papa, DO or call sign…"
              className="bg-background pl-9 text-base sm:h-9 sm:text-sm"
              value={journeySearch}
              onChange={(e) => changeSearch(e.target.value)}
            />
          </div>
          <Select value={programmeFilter} onValueChange={selectProgramme}>
            <SelectTrigger className="h-11 w-full bg-background sm:h-9 sm:w-56" aria-label="Filter by Programme">
              <SelectValue placeholder="All Programmes" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Programmes</SelectItem>
              {programs.map((program) => (
                <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>
              ))}
              {/* A programme from the link that is not in the list (deleted, or not visible to you). */}
              {programmeFilter !== 'all' && !programs.some((program) => program.id === programmeFilter) && (
                <SelectItem value={programmeFilter}>Unknown Programme</SelectItem>
              )}
            </SelectContent>
          </Select>
          {hasFilters && (
            <Button variant="ghost" size="sm" className="h-11 sm:h-9" onClick={clearFilters}>
              Clear
            </Button>
          )}
        </div>

        <TabsContent value="active" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Active Journeys</CardTitle>
              <CardDescription>Live monitoring of ongoing movements</CardDescription>
            </CardHeader>
            <CardContent>
              {journeysLoadFailed && liveJourneys.length > 0 && (
                <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
                  The list could not be refreshed, so it may be out of date.
                  <Button variant="outline" size="sm" onClick={() => { void loadJourneys() }}>Try again</Button>
                </p>
              )}
              {journeysLoadFailed && liveJourneys.length === 0 ? (
                <ErrorState title="Couldn't load journeys" onRetry={() => { setLoading(true); void loadJourneys(false) }} />
              ) : liveJourneys.length === 0 ? (
                <EmptyState
                  icon={MapPin}
                  title="No active journeys"
                  description={canCreateJourney ? "Create a new journey to get started" : "Journeys will appear here once they are planned."}
                  action={canCreateJourney && (
                    <Button onClick={openCreateDialog}>
                      <Plus className="mr-2 h-4 w-4" />
                      Create Journey
                    </Button>
                  )}
                />
              ) : activeJourneys.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No active journeys match"
                  description="Try another search or Programme."
                  action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
                />
              ) : (
                <div className="space-y-4">
                  {unfinishedJourneys.length >= LIVE_JOURNEY_LIMIT && (
                    <p className="text-sm text-muted-foreground">Showing the {LIVE_JOURNEY_LIMIT} unfinished journeys that leave first. Complete or cancel old ones to see the rest.</p>
                  )}
                  {activeJourneys
                    .map((journey) => {
                      // Only people the call-sign dialog would accept can open it.
                      const canOpen = canUpdateJourney(journey)
                      return (
                      <div
                        key={journey.id}
                        id={`journey-${journey.id}`}
                        className={cn(
                          "flex min-w-0 flex-col gap-4 rounded-lg border p-4 transition-all animate-slide-up",
                          journey.status === 'broken_arrow' && "border-destructive ring-1 ring-destructive",
                          canOpen && "cursor-pointer hover:bg-accent/50 hover:shadow-md",
                          pulsingJourneyId === journey.id && "ring-2 ring-primary animate-pulse-highlight"
                        )}
                        // The card stays a plain container so its History/Edit/Delete
                        // buttons remain separate controls; the status badge below is
                        // the real button for keyboard and screen-reader users.
                        onClick={canOpen ? () => setCallSignFor(journey) : undefined}
                      >
                        {/* Header Row: Status & Time */}
                        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 flex-wrap items-center gap-3">
                            {(() => {
                              const badge = (
                                <Badge
                                  variant="secondary"
                                  className={cn(
                                    getStatusColor(journey.status),
                                    "px-3 py-1 text-sm font-medium text-white"
                                  )}
                                >
                                  {getStatusLabel(journey.status)}
                                </Badge>
                              )
                              return canOpen ? (
                                <button
                                  type="button"
                                  className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  aria-label={`Update status for ${papaNameOf(journey)} (now ${getStatusLabel(journey.status)})`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setCallSignFor(journey)
                                  }}
                                >
                                  {badge}
                                </button>
                              ) : badge
                            })()}
                            <JourneyTimes journey={journey} />
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="hidden text-xs text-muted-foreground sm:block">
                              Updated {formatDistanceToNow(new Date(journey.updated_at ?? journey.created_at), { addSuffix: true })}
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-11 w-11 text-info hover:bg-muted sm:h-9 sm:w-9"
                              onClick={(e) => {
                                e.stopPropagation()
                                setTimelineJourneyId(journey.id)
                                setTimelinePapaName(papaNameOf(journey))
                              }}
                              title="View timeline"
                            >
                              <History className="h-4 w-4" />
                              <span className="sr-only">Timeline</span>
                            </Button>
                            {canEditJourney(journey) && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-11 w-11 hover:bg-muted sm:h-9 sm:w-9"
                                  onClick={(e) => handleEditClick(journey, e)}
                                  title="Edit Journey"
                                >
                                  <Pencil className="h-4 w-4" />
                                  <span className="sr-only">Edit</span>
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-11 w-11 hover:bg-destructive/10 text-destructive hover:text-destructive sm:h-9 sm:w-9"
                                  onClick={(e) => handleDeleteClick(journey, e)}
                                  title="Delete Journey"
                                >
                                  <Trash2 className="h-4 w-4" />
                                  <span className="sr-only">Delete</span>
                                </Button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Main Info Row */}
                        <div className="grid grid-cols-1 md:grid-cols-2 nav:grid-cols-4 gap-4">
                          {/* Papa */}
                          <div className="flex items-start gap-2">
                            <div className="mt-1 p-1.5 bg-primary/10 rounded-full">
                              <User className="h-4 w-4 text-primary" />
                            </div>
                            <div>
                              <p className="break-words text-sm font-semibold">{papaNameOf(journey)}</p>
                              <p className="text-xs text-muted-foreground">Papa</p>
                            </div>
                          </div>

                          {/* Route */}
                          <div className="flex items-start gap-2">
                            <div className="mt-1 p-1.5 bg-orange-100 dark:bg-orange-900/30 rounded-full">
                              <MapPin className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                            </div>
                            <div>
                              <p className="break-words text-sm font-medium">{routeOf(journey)}</p>
                              <p className="text-xs text-muted-foreground">Route</p>
                            </div>
                          </div>

                          {/* DO & Cheetah */}
                          <div className="flex items-start gap-2">
                            <div className="mt-1 p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-full">
                              <Car className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            </div>
                            <div>
                              <p className="text-sm font-medium">
                                {journey.cheetahs?.call_sign
                                  ? `${journey.cheetahs.call_sign}`
                                  : (journey.cheetahs?.registration_number ? 'Cheetah' : 'No Cheetah')
                                }
                                {journey.cheetahs?.registration_number && ` (${journey.cheetahs.registration_number})`}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                DO: {journey.assigned_do?.full_name || 'Unassigned'}
                              </p>
                              {canCallOfficers && journey.assigned_do && journey.assigned_duty_officer_id && journey.assigned_duty_officer_id !== resolvedUserId && (
                                <CallDutyOfficer officerId={journey.assigned_duty_officer_id} name={journey.assigned_do.full_name || 'the duty officer'} />
                              )}
                              {journey.cheetahs?.driver_phone && (
                                <a
                                  href={`tel:${journey.cheetahs.driver_phone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-info sm:min-h-0"
                                >
                                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                                  Call {journey.cheetahs.driver_name || 'driver'}
                                </a>
                              )}
                            </div>
                          </div>

                          {/* Nest/Eagle: only when one is set. New journeys name the place in the route. */}
                          {(journey.nests?.name || journey.eagle_squares?.name) && (
                            <div className="flex items-start gap-2">
                              <div className="mt-1 p-1.5 bg-primary/10 rounded-full">
                                <Hotel className="h-4 w-4 text-primary" />
                              </div>
                              <div>
                                <p className="text-sm font-medium">{journey.nests?.name || journey.eagle_squares?.name}</p>
                                <p className="text-xs text-muted-foreground">{journey.nests?.name ? 'Nest' : 'Eagle Square'}</p>
                              </div>
                            </div>
                          )}
                        </div>

                        {(canOpen || journey.status === 'broken_arrow') && (
                          <div className="flex flex-wrap gap-2">
                            {canOpen && (
                              <Button
                                size="sm"
                                variant="outline"
                                aria-label={`Update status of ${papaNameOf(journey)}`}
                                onClick={(e) => { e.stopPropagation(); setCallSignFor(journey) }}
                              >
                                <Radio aria-hidden="true" />Update status
                              </Button>
                            )}
                            {journey.status === 'broken_arrow' && canCreateJourney && (
                              <Button asChild size="sm" variant="destructive">
                                <Link href="/operations-monitor" onClick={(e) => e.stopPropagation()}><Activity aria-hidden="true" />Open Ops Monitor</Link>
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                      )
                    })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="completed">
          <Card>
            <CardHeader>
              <CardTitle>Completed and cancelled</CardTitle>
              <CardDescription>Past journeys, and planned ones that never ran before their Programme ended</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {finishedJourneys
                  .map((journey) => {
                    const canOpenSummary = canReadSummary(journey)
                    return (
                    <div
                      key={journey.id}
                      id={`journey-${journey.id}`}
                      className={cn(
                        "flex min-w-0 flex-col gap-3 overflow-hidden rounded-lg border p-4 opacity-75 transition-all hover:opacity-100 sm:flex-row sm:items-center sm:justify-between",
                        canOpenSummary && "cursor-pointer hover:bg-accent/50",
                        pulsingJourneyId === journey.id && "ring-2 ring-primary animate-pulse-highlight opacity-100"
                      )}
                      // The Summary button below is the control for keyboards and screen readers.
                      onClick={canOpenSummary ? () => setSummaryFor(journey) : undefined}
                    >
                      <div className="flex min-w-0 items-center gap-4">
                        <div className={cn('h-3 w-3 shrink-0 rounded-full', getStatusIndicatorClass(journey.status))} />
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {papaNameOf(journey)}
                          </p>
                          <p className="truncate text-sm text-muted-foreground">
                            {routeOf(journey)}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:gap-4">
                        <Badge variant="outline">
                          {outcomeLabel(journey)}
                        </Badge>
                        {canOpenSummary && (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Summary of the journey for ${papaNameOf(journey)}`}
                            onClick={(e) => { e.stopPropagation(); setSummaryFor(journey) }}
                          >
                            Summary
                          </Button>
                        )}
                        <Button aria-label="View timeline"
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 text-info hover:bg-muted sm:h-9 sm:w-9"
                          onClick={(e) => {
                            e.stopPropagation()
                            setTimelineJourneyId(journey.id)
                            setTimelinePapaName(papaNameOf(journey))
                          }}
                          title="View timeline"
                        >
                          <History className="h-4 w-4" />
                        </Button>
                        {/* A trip that never ran can still be moved to another Programme. */}
                        {neverRan(journey) && canEditJourney(journey) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 hover:bg-muted sm:h-9 sm:w-9"
                            onClick={(e) => handleEditClick(journey, e)}
                            title="Edit Journey"
                          >
                            <Pencil className="h-4 w-4" />
                            <span className="sr-only">Edit</span>
                          </Button>
                        )}
                        {canEditJourney(journey) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 hover:bg-destructive/10 text-destructive hover:text-destructive sm:h-9 sm:w-9"
                            onClick={(e) => handleDeleteClick(journey, e)}
                            title="Delete Journey"
                          >
                            <Trash2 className="h-4 w-4" />
                            <span className="sr-only">Delete</span>
                          </Button>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {formatLagosDate(journey.etd ?? journey.created_at)}
                        </span>
                      </div>
                    </div>
                    )
                  })}
                {finishedState === 'failed' && (
                  <ErrorState title="Couldn't load finished journeys" onRetry={() => { void loadFinished() }} />
                )}
                {(finishedState === 'idle' || finishedState === 'loading') && (
                  <div className="space-y-3" role="status" aria-label="Loading finished journeys">
                    {[0, 1, 2].map(row => <div key={row} className="h-20 rounded-lg skeleton" />)}
                  </div>
                )}
                {(finishedState === 'ready' || finishedState === 'stale') && finishedJourneys.length === 0 && (
                  <div className="text-center py-8 text-muted-foreground">
                    {allFinishedJourneys.length > 0 ? (
                      <div className="flex flex-col items-center gap-3">
                        <span>{finishedHasMore ? 'No match in the finished journeys loaded so far. Load more to look further back.' : 'No finished journeys match these filters'}</span>
                        <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
                      </div>
                    ) : 'No finished journeys yet'}
                  </div>
                )}
                {finishedHasMore && (
                  <div className="flex justify-center pt-4">
                    <Button variant="outline" onClick={() => { void loadFinished(finishedJourneysLoaded.length) }} pending={loadingMore}>
                      Load more
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create Journey Dialog */}
      <Dialog
        open={createDialogOpen}
        dirty={formDirty}
        onOpenChange={(open) => { setCreateDialogOpen(open); if (!open) resetJourneyForm() }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Journey</DialogTitle>
            <DialogDescription>One journey is one trip for a Papa. Create another for each trip that follows.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateJourney} className="space-y-4 mt-4">
            {plannerListNote}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="program_id">Programme *</Label>
                <select
                  id="program_id"
                  required
                  className={SELECT_CLASS}
                  value={formData.program_id}
                  onChange={(e) => chooseProgrammeForNewJourney(e.target.value)}
                >
                  <option value="">Select Programme</option>
                  {openPrograms.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2 md:col-span-2" role="group" aria-labelledby="do-team-label">
                <p id="do-team-label" className="text-sm font-medium leading-none">Duty Officer(s), DO Team</p>
                <p className="text-xs text-muted-foreground">Only officers working or available for the selected Programme are eligible. They&apos;ll be notified and must accept before starting the journey.</p>
                <DutyOfficerPicker
                  key={formData.program_id}
                  idPrefix="do"
                  programId={formData.program_id}
                  loading={loadingOfficers}
                  failed={officersLoadFailed}
                  onRetry={() => setOfficersReload(count => count + 1)}
                  officers={programOfficers}
                  selected={selectedDOs}
                  leadId={teamLeadId}
                  onToggle={toggleDO}
                  onSetLead={chooseLead}
                />
                {officerNotes}
              </div>
            </div>

            {/* Journey Route (FROM and TO) */}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="origin">From (Origin) *</Label>
                <select
                  id="origin"
                  required
                  className={SELECT_CLASS}
                  value={formData.origin}
                  onChange={(e) => changeForm({ origin: e.target.value })}
                >
                  <option value="">Select Origin...</option>
                  {placeOptions(formData.origin)}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="destination">To (Destination) *</Label>
                <select
                  id="destination"
                  required
                  aria-invalid={formErrors.destination ? true : undefined}
                  aria-describedby={formErrors.destination ? 'destination-error' : undefined}
                  className={SELECT_CLASS}
                  value={formData.destination}
                  onChange={(e) => changeForm({ destination: e.target.value })}
                >
                  <option value="">Select Destination...</option>
                  {placeOptions(formData.destination)}
                </select>
                {errorNote('destination-error', formErrors.destination)}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="papa_id">Papa *</Label>
                <select
                  id="papa_id"
                  required
                  className={SELECT_CLASS}
                  value={formData.papa_id}
                  onChange={(e) => changeForm({ papa_id: e.target.value })}
                >
                  <option value="">Select Papa</option>
                  {papaOptions()}
                </select>
                {clashNote('papa', formData.papa_id)}
              </div>

              <div className="space-y-2">
                <Label htmlFor="assigned_cheetah_id">{selfDriven ? 'Cheetah (optional, Papa has his own transport)' : 'Cheetah *'}</Label>
                <select
                  id="assigned_cheetah_id"
                  required={!selfDriven}
                  className={SELECT_CLASS}
                  value={formData.assigned_cheetah_id}
                  onChange={(e) => changeForm({ assigned_cheetah_id: e.target.value })}
                >
                  <option value="">{selfDriven ? 'No Cheetah' : 'Select Cheetah'}</option>
                  {cheetahOptions}
                </select>
                {clashNote('cheetah', formData.assigned_cheetah_id)}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="etd">ETD (Estimated Time of Departure)</Label>
                <DateTimePicker
                  id="etd"
                  aria-describedby="etd-hint"
                  value={formData.etd}
                  onChange={(value) => changeForm({ etd: value })}
                  placeholder="Select estimated departure"
                />
                <p id="etd-hint" className="text-xs text-muted-foreground">When DO should depart</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="eta">ETA (Estimated Time of Arrival)</Label>
                <DateTimePicker
                  id="eta"
                  aria-describedby={formErrors.eta ? 'eta-error' : 'eta-hint'}
                  aria-invalid={formErrors.eta ? true : undefined}
                  value={formData.eta}
                  onChange={(value) => changeForm({ eta: value })}
                  minDate={formData.etd ? new Date(formData.etd) : undefined}
                  placeholder="Select estimated arrival"
                />
                {errorNote('eta-error', formErrors.eta) ?? <p id="eta-hint" className="text-xs text-muted-foreground">When DO should arrive</p>}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                placeholder="Additional journey details..."
                value={formData.notes}
                onChange={(e) => changeForm({ notes: e.target.value })}
              />
            </div>

            <div className="flex justify-end gap-2">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={isCreatingJourney}>
                Create Journey
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Call-Sign Dialog */}
      <Dialog open={callSignJourney !== null} onOpenChange={(open) => { if (!open) setCallSignFor(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update status</DialogTitle>
            <DialogDescription>
              {isSelectedJourneyDutyOfficer ? 'Send a call sign for' : 'Journey of'} {papaNameOf(callSignJourney)}
            </DialogDescription>
          </DialogHeader>

          {callSignJourney && canUpdateSelectedJourney && (
            <div className="space-y-4 mt-4">
              <div className="rounded-lg border p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Current status:</span>
                  <Badge variant="secondary">{getStatusLabel(callSignJourney.status)}</Badge>
                </div>
                <div className="text-sm text-muted-foreground">
                  <p>{routeOf(callSignJourney)}</p>
                  <p>{callSignJourney.cheetahs?.call_sign}</p>
                </div>
              </div>

              <div className="space-y-2">
                {callSignJourney.papa_id && <DutyJourneyActions journey={callSignJourney} onChanged={() => { setCallSignFor(null); void refreshJourneys() }} />}
                <p id="call-signs-label" className="text-sm font-medium leading-none">{isSelectedJourneyDutyOfficer ? 'Call signs you can send now:' : 'What you can do:'}</p>
                {!isSelectedJourneyDutyOfficer && (
                  <p className="text-sm text-muted-foreground">
                    Only {callSignJourney.assigned_do?.full_name || 'the duty officer'} sends the call signs for this journey, from My Operations.
                  </p>
                )}
                <div className="grid gap-2" role="group" aria-labelledby="call-signs-label">
                  {callSignsFor(callSignJourney, isSelectedJourneyDutyOfficer).map((callSign) => (
                    <Button
                      key={callSign}
                      variant={callSign === 'broken_arrow' ? 'destructive' : 'outline'}
                      className="justify-start"
                      pending={sendingSign === callSign}
                      disabled={sendingSign !== null}
                      onClick={() => { void executeCallSign(callSignJourney, callSign) }}
                    >
                      {callSign === 'first_course' && <Navigation className="mr-2 h-4 w-4" />}
                      {callSign === 'chapman' && <Flag className="mr-2 h-4 w-4" />}
                      {callSign === 'dessert' && <Clock className="mr-2 h-4 w-4" />}
                      {callSign === 'completed' && <CheckCircle className="mr-2 h-4 w-4" />}
                      {callSign === 'broken_arrow' && <AlertTriangle className="mr-2 h-4 w-4" />}
                      {callSign === 'cancelled' ? 'Cancel journey' : getStatusLabel(callSign)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {callSignJourney && !canUpdateSelectedJourney && (
            <div className="mt-4 text-sm text-muted-foreground">
              You do not have permission to send call signs for this journey.
            </div>
          )}
        </DialogContent>
      </Dialog>
      {/* Edit Journey Dialog - Reusing the form structure */}
      <Dialog open={editDialogOpen} dirty={formDirty} onOpenChange={(open) => { if (!open) closeEditDialog() }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Journey</DialogTitle>
            <DialogDescription>
              {selectedJourney ? `${papaNameOf(selectedJourney)}, ${etdLine(selectedJourney)}. Times are changed on the Ops Monitor.` : ''}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleUpdateJourney} className="space-y-6 mt-4">
            {plannerListNote}
            {/* Core Assignment */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="edit_papa_id">Papa *</Label>
                <select
                  id="edit_papa_id"
                  required
                  disabled={!canChangePapa}
                  aria-describedby={canChangePapa ? undefined : 'edit_papa_note'}
                  className={SELECT_CLASS}
                  value={formData.papa_id}
                  onChange={(e) => changeForm({ papa_id: e.target.value })}
                >
                  <option value="">Select Papa</option>
                  {/* His Papa shows at once, before the full list is here. */}
                  {selectedJourney?.papa_id && !papas.some(papa => papa.id === selectedJourney.papa_id) && (
                    <option value={selectedJourney.papa_id}>{papaNameOf(selectedJourney)}</option>
                  )}
                  {papaOptions()}
                </select>
                {!canChangePapa && (
                  <p id="edit_papa_note" className="text-xs text-muted-foreground">Only an administrator or the Programme&apos;s HOP can change the Papa. For another Papa, create a new journey.</p>
                )}
                {formData.papa_id !== formBefore.papa_id && clashNote('papa', formData.papa_id)}
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_program_id">Programme</Label>
                <select
                  id="edit_program_id"
                  className={SELECT_CLASS}
                  value={formData.program_id}
                  onChange={(e) => changeForm({ program_id: e.target.value })}
                >
                  <option value="">Select Programme</option>
                  {plannablePrograms.map((prog) => (
                    <option key={prog.id} value={prog.id}>
                      {prog.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="edit_assigned_cheetah_id">Assigned Cheetah</Label>
                <select
                  id="edit_assigned_cheetah_id"
                  className={SELECT_CLASS}
                  value={formData.assigned_cheetah_id}
                  onChange={(e) => changeForm({ assigned_cheetah_id: e.target.value })}
                >
                  <option value="">No Cheetah</option>
                  {selectedJourney?.assigned_cheetah_id && !cheetahs.some(cheetah => cheetah.id === selectedJourney.assigned_cheetah_id) && (
                    <option value={selectedJourney.assigned_cheetah_id}>
                      {[selectedJourney.cheetahs?.call_sign, selectedJourney.cheetahs?.registration_number].filter(Boolean).join(' - ') || 'Assigned Cheetah'}
                    </option>
                  )}
                  {cheetahOptions}
                </select>
                {formData.assigned_cheetah_id !== formBefore.assigned_cheetah_id && clashNote('cheetah', formData.assigned_cheetah_id)}
              </div>

              <div className="space-y-2" role="group" aria-labelledby="edit-do-team-label">
                <p id="edit-do-team-label" className="text-sm font-medium leading-none">Duty Officer(s), DO Team</p>
                {teamState === 'failed' && selectedJourney ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
                    <span>The duty team of this journey could not be loaded, so it cannot be changed. Saving keeps it as it is.</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => { void loadTeam(selectedJourney) }}>Try again</Button>
                  </div>
                ) : (
                  <DutyOfficerPicker
                    key={`${selectedJourney?.id ?? ''}:${formData.program_id}`}
                    idPrefix="edit-do"
                    programId={formData.program_id}
                    loading={loadingOfficers || teamState === 'loading'}
                    failed={officersLoadFailed}
                    onRetry={() => setOfficersReload(count => count + 1)}
                    officers={programOfficers}
                    assigned={journeyOfficers}
                    selected={selectedDOs}
                    leadId={teamLeadId}
                    onToggle={toggleDO}
                    onSetLead={chooseLead}
                  />
                )}
                {officerNotes}
              </div>
            </div>

            {/* Route Details */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="edit_origin">From (Origin) *</Label>
                <select
                  id="edit_origin"
                  required
                  className={SELECT_CLASS}
                  value={formData.origin}
                  onChange={(e) => changeForm({ origin: e.target.value })}
                >
                  <option value="">Select Origin...</option>
                  {placeOptions(formData.origin)}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit_destination">To (Destination) *</Label>
                <select
                  id="edit_destination"
                  required
                  aria-invalid={formErrors.destination ? true : undefined}
                  aria-describedby={formErrors.destination ? 'edit_destination-error' : undefined}
                  className={SELECT_CLASS}
                  value={formData.destination}
                  onChange={(e) => changeForm({ destination: e.target.value })}
                >
                  <option value="">Select Destination...</option>
                  {placeOptions(formData.destination)}
                </select>
                {errorNote('edit_destination-error', formErrors.destination)}
              </div>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label htmlFor="edit_notes">Operational Notes</Label>
              <Textarea
                id="edit_notes"
                placeholder="Any special requirements or instructions..."
                value={formData.notes}
                onChange={(e) => changeForm({ notes: e.target.value })}
                rows={3}
              />
            </div>

            <div className="flex justify-end gap-3 pt-4">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={isUpdatingJourney}>
                Save Changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {/* Delete Journey Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={(open) => {
        if (!open && !isDeleting) {
          setDeleteDialogOpen(false)
          setJourneyToDelete(null)
        }
      }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              Delete Journey
            </DialogTitle>
            <DialogDescription>
              This removes the journey and its timeline for good. To keep the record, cancel it instead.
            </DialogDescription>
          </DialogHeader>

          {journeyToDelete && (
            <div className="rounded-md border p-3 bg-muted/30 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Papa:</span>
                <span className="font-medium">
                  {papaNameOf(journeyToDelete)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Route:</span>
                <span className="font-medium">{routeOf(journeyToDelete)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status:</span>
                <Badge variant="outline" className={getStatusColor(journeyToDelete.status)}>
                  {getStatusLabel(journeyToDelete.status)}
                </Badge>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false)
                setJourneyToDelete(null)
              }}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDelete}
              pending={isDeleting}
            >
              Delete Journey
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Journey Timeline Dialog */}
      <JourneyTimelineDialog
        journeyId={timelineJourneyId}
        papaName={timelinePapaName}
        open={!!timelineJourneyId}
        onOpenChange={(open) => !open && setTimelineJourneyId(null)}
      />

      <JourneySummaryDialog
        journeyId={summaryFor?.id ?? null}
        papaName={summaryFor ? papaNameOf(summaryFor) : ''}
        onClose={() => setSummaryFor(null)}
      />
    </div>
  )
}
