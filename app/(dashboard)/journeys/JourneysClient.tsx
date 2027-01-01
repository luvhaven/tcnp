"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useState, useMemo, useRef } from "react"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { cn, canManageJourney, isAdmin } from "@/lib/utils"
import { isCommandAuthority, isPlatformAdminAuthority } from "@/lib/unit-access"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { Plus, SlidersHorizontal } from "lucide-react"
import { JourneySummaryDialog } from "@/components/journeys/JourneySummaryDialog"
import { JourneyTimelineDialog } from "@/components/journeys/JourneyTimelineDialog"
import { didNotTakePlace, NOT_HELD_LABEL } from "@/lib/journey-not-held"
import { canReadJourneySummary } from "@/lib/journey-summary"
import { Tabs } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { papaChoices } from '@/lib/papa-reuse'
import { ErrorState } from '@/components/ui/error-state'
import { RouteLink } from '@/components/route/ActionSign'
import { CallSignGlyph, CallSignLabel } from '@/components/route/CallSignGlyph'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { HoodTabs } from '@/components/route/HoodTabs'
import { NumberPlate } from '@/components/route/NumberPlate'
import { PageHood } from '@/components/route/PageHood'
import { Fact, Facts, SearchField, Toolbar, WithSidePanel } from '@/components/route/PageParts'
import { FormFooter, NativeSelect, Notice } from '@/components/journeys/FormParts'
import { GroupedList, ListGroup } from '@/components/journeys/GroupedList'
import { papaNameOf, PHASE_GROUPS, phaseOf, type LivePhase } from '@/components/journeys/journey-facts'
import { JOURNEY_COLUMNS, JOURNEY_WIDE_ONLY, JourneyListRow } from '@/components/journeys/JourneyListRow'
import { JourneyPanel } from '@/components/journeys/JourneyPanel'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'
import { getCallSignLabel } from "@/lib/constants/tncpCallSigns"
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { isReportableCallSign, receiptTime, sendJourneyReport } from "@/lib/journey-report"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import OperationalReadiness from "@/components/journeys/OperationalReadiness"
import { DutyOfficerPicker } from "@/components/journeys/DutyOfficerPicker"
import type { PickerOfficer } from "@/lib/duty-officer-picker"
import { DutyJourneyActions } from '@/components/operations/DutyJourneyActions'
import { journeyTypeForEditedRoute, journeyTypeForRoute, SELF_ARRIVAL } from '@/lib/journey-type'
import { useHeadedProgrammes } from '@/hooks/useHeadedProgrammes'
import { availableCallSigns } from '@/components/journeys/next-call-sign'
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
  broken_arrow: "Broken Arrow",
}

const toTitleCase = (value: string) =>
  value
    .replace(/_/g, " ")
    .replace(/\b[a-z]/g, (char) => char.toUpperCase())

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
const isActiveJourneyStatus = (status?: string | null) => !!status && !FINISHED_JOURNEY_STATUSES.has(status)
/** Planned, never started, and its programme is over: listed with the finished journeys. */
const neverRan = (journey: Journey) => didNotTakePlace(journey, journey.programs, Date.now())
const outcomeLabel = (journey: Journey) => neverRan(journey) ? NOT_HELD_LABEL : getStatusLabel(journey.status)

type JourneyTab = 'active' | 'completed'
const resolveJourneyTab = (value: string | null): JourneyTab => value === 'completed' ? 'completed' : 'active'

const cheetahName = (cheetah: { call_sign: string | null; registration_number: string } | null | undefined) =>
  [cheetah?.call_sign, cheetah?.registration_number].filter(Boolean).join(', ')

const etdLine = (journey: Journey) => {
  const etd = formatLagosDateTime(journey.etd), eta = formatLagosDateTime(journey.eta)
  return [etd ? `ETD ${etd}` : 'No ETD', eta && `ETA ${eta}`].filter(Boolean).join(', ')
}

// Realtime sends one event per changed row; a DO sending a call sign can touch
// several rows at once. Wait for the burst to settle and reload once.
const REALTIME_RELOAD_DELAY_MS = 1000

type PlannerPapa = { id: string; title: string | null; full_name: string; program_id: string | null }
type PlannerCheetah = { id: string; call_sign: string | null; registration_number: string }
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
  const [filtersOpen, setFiltersOpen] = useState(false)
  /** The journey whose panel is open. */
  const [chosenId, setChosenId] = useState<string | null>(null)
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
    setPhase(next)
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

  const handleEditClick = (journey: Journey) => {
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

  const handleDeleteClick = (journey: Journey) => {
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

  // Broken Arrow raises an incident and Cancelled ends the journey: ask first.
  const executeCallSign = async (journey: Journey, callSign: string) => {
    if (callSign === 'broken_arrow' && !await confirm({
      title: 'Declare Broken Arrow?',
      message: `This marks the journey for ${papaNameOf(journey)} as an incident and alerts Command.`,
      confirmText: 'Declare Broken Arrow',
      variant: 'destructive',
    })) return
    if (callSign === 'cancelled' && !await confirm({
      title: 'Cancel this journey?',
      message: `The journey for ${papaNameOf(journey)}, ${journey.origin} to ${journey.destination}, will leave the active list. ${journey.assigned_do?.full_name || 'The duty officer'} and the receiving unit will be alerted. Tell the driver yourself.`,
      confirmText: 'Cancel journey',
      cancelText: 'Keep journey',
      variant: 'dark',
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
  // Papas of the chosen Programme first; the rest stay reachable.
  const papaOptions = () => {
    // A Papa used again has a record on each programme: only the one on the chosen programme is offered.
    const choices = papaChoices(papas, { programId: formData.program_id, selectedId: formData.papa_id, programmes: programs })
    const option = (choice: (typeof choices)[number]) => <option key={choice.id} value={choice.id}>{choice.label}</option>
    const own = choices.filter(({ papa }) => formData.program_id && papa.program_id === formData.program_id)
    const others = choices.filter(choice => !own.includes(choice))
    if (own.length === 0) return others.map(option)
    return <>
      <optgroup label="Papas on this programme">{own.map(option)}</optgroup>
      {others.length > 0 && <optgroup label="Other Papas">{others.map(option)}</optgroup>}
    </>
  }
  const plannerListNote = plannerLists === 'loading'
    ? <p className="text-body text-muted-foreground" role="status">Loading Papas and Cheetahs…</p>
    : plannerLists === 'failed'
      ? <Notice role="alert" action={<Button type="button" variant="outline" onClick={() => { void loadPlannerLists() }}>Try again</Button>}>Papas and Cheetahs could not be loaded.</Notice>
      : null

  // A clash is a note, not a refusal: one Papa can have several trips a day.
  const clashNote = (kind: 'papa' | 'cheetah', id: string) => {
    const other = otherJourneyFor(liveJourneys, kind, id, selectedJourney?.id)
    if (!other) return null
    return <p className="text-caption font-semibold text-warning-text" role="status">
      Already on another journey: {kind === 'cheetah' && `${papaNameOf(other)}, `}{other.origin} to {other.destination}, {etdLine(other)}.
    </p>
  }
  const busyOfficers = selectedDOs
    .filter(id => otherJourneyFor(liveJourneys, 'officer', id, selectedJourney?.id))
    .map(id => [...programOfficers, ...journeyOfficers].find(officer => officer.id === id)?.full_name)
    .filter(Boolean)
  const officerNotes = <>
    {teamCleared && <p className="text-caption font-semibold text-warning-text" role="status">The programme changed, so your duty officer choice was cleared. Choose again.</p>}
    {busyOfficers.length > 0 && <p className="text-caption font-semibold text-warning-text" role="status">Already on another journey: {busyOfficers.join(', ')}.</p>}
  </>

  // Older journeys can hold a place typed by hand; it stays in the list.
  const placeOptions = (current: string) => <>
    {current && !(JOURNEY_PLACES as readonly string[]).includes(current) && <option value={current}>{current}</option>}
    {JOURNEY_PLACES.map(place => <option key={place} value={place}>{place}</option>)}
  </>

  // To the minute, so typing in a form does not draw every row again.
  const now = Math.floor(new Date().getTime() / 60_000) * 60_000
  const nothingRead = loading || (journeysLoadFailed && liveJourneys.length === 0)
  const view: LivePhase | 'finished' = activeTab === 'completed' ? 'finished' : phase
  const selectView = (next: string) => next === 'finished' ? selectTab('completed') : selectPhase(next as LivePhase)
  const shown = activeTab === 'completed' ? finishedJourneys : activeJourneys
  const chosen = chosenId ? shown.find(journey => journey.id === chosenId) ?? null : null
  const programmeName = (id: string | null | undefined) => programs.find(program => program.id === id)?.name
  const openTimeline = (journey: Journey) => {
    setTimelineJourneyId(journey.id)
    setTimelinePapaName(papaNameOf(journey))
  }
  const incidents = inPhase('broken_arrow')
  const facts = nothingRead || liveJourneys.length === 0 ? undefined : [
    incidents > 0 && `${incidents} Broken Arrow`,
    `${inPhase('moving')} on the road`,
    `${inPhase('planned')} planned`,
  ].filter(Boolean).join(', ')
  const clearButton = <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
  const rowsOf = (rows: Journey[], finished = false) => rows.map(journey => (
    <JourneyListRow
      key={journey.id}
      journey={journey}
      finished={finished}
      outcome={neverRan(journey) ? NOT_HELD_LABEL : undefined}
      now={now}
      // The journey an alert led to is marked for a moment, as if chosen.
      selected={journey.id === chosen?.id || pulsingJourneyId === journey.id}
      onOpen={setChosenId}
    />
  ))
  const listHeadings = [{ label: 'Papa and route' }, { label: 'Last call sign and duty officer' }, { label: activeTab === 'completed' ? 'Date' : 'Planned' }, { label: 'Cheetah', className: JOURNEY_WIDE_ONLY }]

  const activeList = loading ? <ListSkeleton label="Loading journeys" />
    : journeysLoadFailed && liveJourneys.length === 0 ? (
      <div className="rounded-xl bg-card">
        <ErrorState title="Journeys did not load" onRetry={() => { setLoading(true); void loadJourneys(false) }} />
      </div>
    ) : liveJourneys.length === 0 ? (
      <div className="rounded-xl bg-card">
        <RoadMessage title="No active journeys" action={canCreateJourney && <Button variant="outline" onClick={openCreateDialog}><Plus aria-hidden="true" />Create journey</Button>}>
          {canCreateJourney ? 'Plan one, and its duty officer is told at once.' : 'Journeys will appear here once they are planned.'}
        </RoadMessage>
      </div>
    ) : activeJourneys.length === 0 ? (
      <div className="rounded-xl bg-card">
        <RoadMessage title={phase === 'broken_arrow' && !journeySearch.trim() && programmeFilter === 'all' ? 'No Broken Arrow' : 'No active journeys match'} action={clearButton}>
          {phase === 'broken_arrow' && !journeySearch.trim() && programmeFilter === 'all' ? 'No journey is reporting an incident.' : 'Try another search or programme.'}
        </RoadMessage>
      </div>
    ) : (
      <GroupedList grid={JOURNEY_COLUMNS} headings={listHeadings}>
        {PHASE_GROUPS.map(group => {
          const rows = activeJourneys.filter(journey => phaseOf(journey.status) === group.phase)
          return rows.length > 0 && <ListGroup key={group.phase} title={group.title} count={rows.length}>{rowsOf(rows)}</ListGroup>
        })}
      </GroupedList>
    )

  const finishedList = (
    <div className="space-y-4">
      {finishedState === 'failed' && (allFinishedJourneys.length === 0
        ? <div className="rounded-xl bg-card"><ErrorState title="Finished journeys did not load" onRetry={() => { void loadFinished() }} /></div>
        : <Notice role="alert" action={<Button variant="outline" onClick={() => { void loadFinished() }}>Try again</Button>}><b className="font-bold">The finished journeys could not be refreshed.</b> Newer ones may be missing.</Notice>)}
      {finishedJourneys.length > 0 && (
        <GroupedList grid={JOURNEY_COLUMNS} headings={listHeadings}>
          <ListGroup title="Finished" count={finishedJourneys.length}>{rowsOf(finishedJourneys, true)}</ListGroup>
        </GroupedList>
      )}
      {(finishedState === 'idle' || finishedState === 'loading') && <ListSkeleton label="Loading finished journeys" rows={3} />}
      {(finishedState === 'ready' || finishedState === 'stale') && finishedJourneys.length === 0 && (
        <div className="rounded-xl bg-card">
          {allFinishedJourneys.length > 0
            ? <RoadMessage title="No finished journeys match" action={clearButton}>{finishedHasMore ? 'Nothing in the ones loaded so far. Load more to look further back.' : 'Try another search or programme.'}</RoadMessage>
            : <RoadMessage title="No finished journeys yet">Completed and cancelled journeys are kept here, with planned ones that never ran before their programme ended.</RoadMessage>}
        </div>
      )}
      {finishedHasMore && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => { void loadFinished(finishedJourneysLoaded.length) }} pending={loadingMore}>
            Load more
          </Button>
        </div>
      )}
    </div>
  )

  return (
    <>
      <PageHood
        title="Journeys"
        description={facts}
        actions={canCreateJourney && (
          <>
            {/* Leadership reaches the monitor from the Command Centre, which a HOP cannot open. */}
            {!isJourneyLeadership && (
              <Button asChild variant="outline"><RouteLink href="/operations-monitor">Open Ops Monitor</RouteLink></Button>
            )}
            <Button onClick={openCreateDialog}>
              <Plus aria-hidden="true" />
              Create journey
            </Button>
          </>
        )}
        quick={(
          <>
            <Button variant="ghost" size="icon" aria-label="Filters" aria-expanded={filtersOpen || hasFilters} aria-controls="journey-filters" onClick={() => setFiltersOpen(open => !open)}>
              <SlidersHorizontal aria-hidden="true" />
            </Button>
            {canCreateJourney && (
              <Button size="icon" aria-label="Create journey" onClick={openCreateDialog}>
                <Plus aria-hidden="true" />
              </Button>
            )}
          </>
        )}
      />

      <div className="space-y-4">
        {/* Registry readiness — journeys compose unit-owned registries, never create them */}
        {canCreateJourney && <OperationalReadiness />}

        {/* On a phone the monitor is not in the hood: there is no room beside Create. */}
        {canCreateJourney && !isJourneyLeadership && (
          <Button asChild variant="outline" className="w-full nav:hidden"><RouteLink href="/operations-monitor">Open Ops Monitor</RouteLink></Button>
        )}

        {/* The search and the Programme apply to every tab. */}
        <Toolbar>
          <SearchField
            label="Search journeys"
            placeholder="Papa, DO or call sign"
            value={journeySearch}
            onChange={(e) => changeSearch(e.target.value)}
          />
          <Tabs value={view} onValueChange={selectView} className="min-w-0 max-w-full">
            <HoodTabs
              flush
              label="Show journeys"
              items={[
                { value: 'all', label: 'All', count: nothingRead ? null : liveJourneys.length },
                { value: 'moving', label: 'On the road', count: nothingRead ? null : inPhase('moving') },
                { value: 'planned', label: 'Planned', count: nothingRead ? null : inPhase('planned') },
                { value: 'broken_arrow', label: 'Broken Arrow', count: nothingRead ? null : incidents },
                { value: 'finished', label: 'Finished' },
              ]}
            />
          </Tabs>
          <div id="journey-filters" className={cn('flex min-w-0 flex-[1_1_100%] flex-wrap items-center gap-2 nav:flex-[1_1_14rem] nav:justify-end', !filtersOpen && !hasFilters && 'max-nav:hidden')}>
            {hasFilters && <Button variant="ghost" onClick={clearFilters}>Clear</Button>}
            <Select value={programmeFilter} onValueChange={selectProgramme}>
              <SelectTrigger className="h-11 min-w-0 flex-[1_1_10rem] nav:max-w-[14rem]" aria-label="Filter by programme">
                <SelectValue placeholder="All programmes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All programmes</SelectItem>
                {programs.map((program) => (
                  <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>
                ))}
                {/* A programme from the link that is not in the list (deleted, or not visible to you). */}
                {programmeFilter !== 'all' && !programs.some((program) => program.id === programmeFilter) && (
                  <SelectItem value={programmeFilter}>Unknown programme</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
        </Toolbar>

        {journeysLoadFailed && liveJourneys.length > 0 && activeTab === 'active' && (
          <Notice role="alert" action={<Button variant="outline" onClick={() => { void loadJourneys() }}>Try again</Button>}>
            <b className="font-bold">The list could not be refreshed,</b> so it may be out of date.
          </Notice>
        )}
        {activeTab === 'active' && unfinishedJourneys.length >= LIVE_JOURNEY_LIMIT && (
          <p className="px-2 text-body text-muted-foreground nav:px-0">Showing the {LIVE_JOURNEY_LIMIT} unfinished journeys that leave first. Complete or cancel old ones to see the rest.</p>
        )}

        <WithSidePanel panel={chosen && (
          <JourneyPanel
            journey={chosen}
            programName={programmeName(chosen.program_id)}
            finished={!isActiveJourneyStatus(chosen.status) || neverRan(chosen)}
            outcome={neverRan(chosen) ? NOT_HELD_LABEL : undefined}
            // Your own number is not one to call.
            callOfficerId={canCallOfficers && chosen.assigned_duty_officer_id !== resolvedUserId ? chosen.assigned_duty_officer_id : null}
            onSummary={canReadSummary(chosen) && (!isActiveJourneyStatus(chosen.status) || neverRan(chosen)) ? () => setSummaryFor(chosen) : undefined}
            canUpdate={Boolean(canUpdateJourney(chosen))}
            canEdit={canEditJourney(chosen)}
            showMonitor={canCreateJourney}
            onClose={() => setChosenId(null)}
            onUpdateStatus={() => setCallSignFor(chosen)}
            onTimeline={() => openTimeline(chosen)}
            onEdit={() => handleEditClick(chosen)}
            onDelete={() => handleDeleteClick(chosen)}
          />
        )}>
          {activeTab === 'completed' ? finishedList : activeList}
        </WithSidePanel>
      </div>

      {/* Create journey Dialog */}
      <Dialog
        open={createDialogOpen}
        dirty={formDirty}
        onOpenChange={(open) => { setCreateDialogOpen(open); if (!open) resetJourneyForm() }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create a journey</DialogTitle>
            <DialogDescription>One journey is one trip for a Papa. Create another for each trip that follows.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateJourney} className="mt-4 space-y-5">
            {plannerListNote}
            <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
              <Field id="program_id" label="Programme" required>
                {(control) => (
                  <NativeSelect {...control} required value={formData.program_id} onChange={(e) => chooseProgrammeForNewJourney(e.target.value)}>
                    <option value="">Choose a programme</option>
                    {openPrograms.map((program) => <option key={program.id} value={program.id}>{program.name}</option>)}
                  </NativeSelect>
                )}
              </Field>
              <div className="space-y-2">
                <Field id="papa_id" label="Papa" required>
                  {(control) => (
                    <NativeSelect {...control} required value={formData.papa_id} onChange={(e) => changeForm({ papa_id: e.target.value })}>
                      <option value="">Choose a Papa</option>
                      {papaOptions()}
                    </NativeSelect>
                  )}
                </Field>
                {clashNote('papa', formData.papa_id)}
              </div>

              <Field id="origin" label="From" required>
                {(control) => (
                  <NativeSelect {...control} required value={formData.origin} onChange={(e) => changeForm({ origin: e.target.value })}>
                    <option value="">Choose where it starts</option>
                    {placeOptions(formData.origin)}
                  </NativeSelect>
                )}
              </Field>
              <Field id="destination" label="To" required error={formErrors.destination}>
                {(control) => (
                  <NativeSelect {...control} required value={formData.destination} onChange={(e) => changeForm({ destination: e.target.value })}>
                    <option value="">Choose where it ends</option>
                    {placeOptions(formData.destination)}
                  </NativeSelect>
                )}
              </Field>

              <Field id="etd" label="Leaves (ETD)" hint="When the duty officer should leave">
                {(control) => <DateTimePicker {...control} value={formData.etd} onChange={(value) => changeForm({ etd: value })} placeholder="Choose a day and time" />}
              </Field>
              <Field id="eta" label="Arrives (ETA)" hint="When he should be there" error={formErrors.eta}>
                {(control) => (
                  <DateTimePicker
                    {...control}
                    value={formData.eta}
                    onChange={(value) => changeForm({ eta: value })}
                    minDate={formData.etd ? new Date(formData.etd) : undefined}
                    placeholder="Choose a day and time"
                  />
                )}
              </Field>

              <div className="space-y-2">
                <Field id="assigned_cheetah_id" label="Cheetah" required={!selfDriven} hint={selfDriven ? 'Not needed: Papa has his own transport' : undefined}>
                  {(control) => (
                    <NativeSelect {...control} required={!selfDriven} value={formData.assigned_cheetah_id} onChange={(e) => changeForm({ assigned_cheetah_id: e.target.value })}>
                      <option value="">{selfDriven ? 'No Cheetah' : 'Choose a Cheetah'}</option>
                      {cheetahs.map((cheetah) => <option key={cheetah.id} value={cheetah.id}>{cheetahName(cheetah)}</option>)}
                    </NativeSelect>
                  )}
                </Field>
                {clashNote('cheetah', formData.assigned_cheetah_id)}
              </div>
            </div>

            <div className="space-y-2" role="group" aria-labelledby="do-team-label">
              <p id="do-team-label" className="text-body font-semibold">Duty officers</p>
              <p className="text-caption text-muted-foreground">Only officers working or available for the programme can be chosen. They are told, and accept before they start.</p>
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

            <Field id="notes" label="Notes">
              {(control) => <Textarea {...control} placeholder="Anything the duty officer should know" value={formData.notes} onChange={(e) => changeForm({ notes: e.target.value })} />}
            </Field>

            <FormFooter>
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={isCreatingJourney}>
                Create journey
              </Button>
            </FormFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Call-Sign Dialog */}
      <Dialog open={callSignJourney !== null} onOpenChange={(open) => { if (!open) setCallSignFor(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update status</DialogTitle>
            <DialogDescription>
              {papaNameOf(callSignJourney)}{callSignJourney && `, ${callSignJourney.origin} to ${callSignJourney.destination}`}
            </DialogDescription>
          </DialogHeader>

          {callSignJourney && canUpdateSelectedJourney && (
            <div className="mt-4 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-muted px-3.5 py-3 [--sf:var(--muted)]">
                <CallSignLabel sign={callSignJourney.status} meaning />
                <NumberPlate callSign={callSignJourney.cheetahs?.call_sign} />
              </div>

              {callSignJourney.papa_id && <DutyJourneyActions journey={callSignJourney} onChanged={() => { setCallSignFor(null); void refreshJourneys() }} />}
              <div className="space-y-2">
                <p id="call-signs-label" className="text-body font-semibold">Call signs you can send now</p>
                <div className="grid gap-2" role="group" aria-labelledby="call-signs-label">
                  {availableCallSigns(callSignJourney).map((callSign) => (
                    <Button
                      key={callSign}
                      variant={callSign === 'broken_arrow' ? 'destructive' : 'outline'}
                      size="lg"
                      className="justify-start gap-3"
                      pending={sendingSign === callSign}
                      disabled={sendingSign !== null}
                      onClick={() => { void executeCallSign(callSignJourney, callSign) }}
                    >
                      {/* The button would draw it as small as an icon. */}
                      <CallSignGlyph sign={callSign} className="!h-5 !w-11" />
                      {callSign === 'cancelled' ? 'Cancel journey' : getStatusLabel(callSign)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {callSignJourney && !canUpdateSelectedJourney && (
            <p className="mt-4 text-body text-muted-foreground">
              You do not have permission to send call signs for this journey.
            </p>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit journey Dialog */}
      <Dialog open={editDialogOpen} dirty={formDirty} onOpenChange={(open) => { if (!open) closeEditDialog() }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit journey</DialogTitle>
            <DialogDescription>
              {selectedJourney ? `${papaNameOf(selectedJourney)}, ${etdLine(selectedJourney)}. Times are changed on the Ops Monitor.` : ''}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleUpdateJourney} className="mt-4 space-y-5">
            {plannerListNote}
            <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
              <Field id="edit_program_id" label="Programme">
                {(control) => (
                  <NativeSelect {...control} value={formData.program_id} onChange={(e) => changeForm({ program_id: e.target.value })}>
                    <option value="">Choose a programme</option>
                    {plannablePrograms.map((prog) => <option key={prog.id} value={prog.id}>{prog.name}</option>)}
                  </NativeSelect>
                )}
              </Field>
              <div className="space-y-2">
                <Field
                  id="edit_papa_id"
                  label="Papa"
                  required
                  hint={canChangePapa ? undefined : "Only an administrator or the programme's HOP can change the Papa. For another Papa, create a new journey."}
                >
                  {(control) => (
                    <NativeSelect {...control} required disabled={!canChangePapa} value={formData.papa_id} onChange={(e) => changeForm({ papa_id: e.target.value })}>
                      <option value="">Choose a Papa</option>
                      {/* His Papa shows at once, before the full list is here. */}
                      {selectedJourney?.papa_id && !papas.some(papa => papa.id === selectedJourney.papa_id) && (
                        <option value={selectedJourney.papa_id}>{papaNameOf(selectedJourney)}</option>
                      )}
                      {papaOptions()}
                    </NativeSelect>
                  )}
                </Field>
                {formData.papa_id !== formBefore.papa_id && clashNote('papa', formData.papa_id)}
              </div>

              <Field id="edit_origin" label="From" required>
                {(control) => (
                  <NativeSelect {...control} required value={formData.origin} onChange={(e) => changeForm({ origin: e.target.value })}>
                    <option value="">Choose where it starts</option>
                    {placeOptions(formData.origin)}
                  </NativeSelect>
                )}
              </Field>
              <Field id="edit_destination" label="To" required error={formErrors.destination}>
                {(control) => (
                  <NativeSelect {...control} required value={formData.destination} onChange={(e) => changeForm({ destination: e.target.value })}>
                    <option value="">Choose where it ends</option>
                    {placeOptions(formData.destination)}
                  </NativeSelect>
                )}
              </Field>

              <div className="space-y-2">
                <Field id="edit_assigned_cheetah_id" label="Cheetah">
                  {(control) => (
                    <NativeSelect {...control} value={formData.assigned_cheetah_id} onChange={(e) => changeForm({ assigned_cheetah_id: e.target.value })}>
                      <option value="">No Cheetah</option>
                      {selectedJourney?.assigned_cheetah_id && !cheetahs.some(cheetah => cheetah.id === selectedJourney.assigned_cheetah_id) && (
                        <option value={selectedJourney.assigned_cheetah_id}>{cheetahName(selectedJourney.cheetahs) || 'The Cheetah on this journey'}</option>
                      )}
                      {cheetahs.map((cheetah) => <option key={cheetah.id} value={cheetah.id}>{cheetahName(cheetah)}</option>)}
                    </NativeSelect>
                  )}
                </Field>
                {formData.assigned_cheetah_id !== formBefore.assigned_cheetah_id && clashNote('cheetah', formData.assigned_cheetah_id)}
              </div>
            </div>

            <div className="space-y-2" role="group" aria-labelledby="edit-do-team-label">
              <p id="edit-do-team-label" className="text-body font-semibold">Duty officers</p>
              {teamState === 'failed' && selectedJourney ? (
                <Notice role="alert" action={<Button type="button" variant="outline" onClick={() => { void loadTeam(selectedJourney) }}>Try again</Button>}>
                  The duty team of this journey could not be loaded, so it cannot be changed. Saving keeps it as it is.
                </Notice>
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

            <Field id="edit_notes" label="Notes">
              {(control) => <Textarea {...control} placeholder="Anything the duty officer should know" value={formData.notes} onChange={(e) => changeForm({ notes: e.target.value })} rows={3} />}
            </Field>

            <FormFooter>
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={isUpdatingJourney}>
                Save changes
              </Button>
            </FormFooter>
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
            <DialogTitle>Delete this journey?</DialogTitle>
            <DialogDescription>
              This removes the journey and its timeline for good. To keep the record, cancel it instead.
            </DialogDescription>
          </DialogHeader>

          {journeyToDelete && (
            <Facts className="mt-4 border-y border-border">
              <Fact name="Papa" detail={`${journeyToDelete.origin} to ${journeyToDelete.destination}`}>{papaNameOf(journeyToDelete)}</Fact>
              <Fact name="Call sign"><CallSignLabel sign={journeyToDelete.status} /></Fact>
            </Facts>
          )}

          <div className="mt-5 flex justify-end gap-2 max-sm:[&>*]:flex-1">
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
              Delete journey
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
    </>
  )
}
