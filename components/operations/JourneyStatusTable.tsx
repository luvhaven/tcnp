"use client"

import { saveFile, saveFileError } from '@/lib/save-file'
import { callName } from '@/lib/call-name'
import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { audioManager } from '@/lib/audio/AudioManager'
import FlightStatusBadge from '@/components/tracking/FlightStatusBadge'
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs } from '@/components/ui/tabs'
import { format, formatDistance } from 'date-fns'
import { AlertTriangle, ChevronLeft, Clock, Download, ListFilter, MoreHorizontal, Phone, Route, Search } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { CALL_SIGNS, getCallSignLabel, SITREP_CODES } from '@/lib/constants/call-signs'
import { toast } from 'sonner'
import { cn, isAdmin } from '@/lib/utils'
import { OfficerProfileDialog, type OfficerProfileData } from '@/components/officers/OfficerProfileDialog'
import { acknowledgeEmergency, canReportOnJourney, fetchReportHealth, isReportableCallSign, receiptTime, sendJourneyReport } from '@/lib/journey-report'
import { fetchOpsSnapshot, snapshotAge } from '@/lib/ops-monitor'
import { friendlyErrorMessage, notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { useProgrammes } from '@/lib/use-programmes'
import { isCommandAuthority } from '@/lib/unit-access'
import { useCallOfficer } from '@/components/command/useCallOfficer'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { sitrepHealth, sitrepReturning } from '@/lib/sitrep'
import { travelFromRow, travelStage } from '@/lib/duty-workflow'
import { didNotTakePlace } from '@/lib/journey-not-held'
import { isPositionCallSign, positionStands } from '@/lib/do-position'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useHeadedProgrammes } from '@/hooks/useHeadedProgrammes'
import { formatLagosTime, todayInLagos } from '@/lib/lagos-date'
import { roadFor, roadWords } from '@/lib/route/road'
import { CallSignGlyph, CallSignLabel } from '@/components/route/CallSignGlyph'
import { HoodTabs } from '@/components/route/HoodTabs'
import { JourneyTable, type JourneyLayout, type JourneyRowData } from '@/components/route/JourneyRow'
import { PageHood } from '@/components/route/PageHood'
import { Fact, Facts, Row, Rows, SearchField, Section, Segmented, Toolbar } from '@/components/route/PageParts'
import { useNavWide } from '@/components/route/shell'

// Latest live SITREP broadcast (traffic / route / emergency) per journey — these
// come from journey_events, not journeys.status, so they'd otherwise be invisible
// on this monitor. Keyed by journey_id.
interface LiveBroadcast {
    key: string        // underscored call sign key — drives the shared severity system
    code: string       // Title-case call sign, e.g. "Red Cocktail"
    meaning: string
    kind: 'status' | 'broadcast' | 'position' | 'emergency'
    at: string
    notes: string | null
    /** Set when it arrived live, on this device's clock. */
    heardAt?: number
}
// The last report of a journey: a call sign or an "All normal" check-in.
interface LastReport {
    at: string
    label: string | null
    by: string | null
}
// Command's acknowledgement of a journey's open Broken Arrow incident.
interface EmergencyAck {
    acknowledgedAt: string | null
    acknowledgedBy: string | null
}
// SITREP_CODES.code is the same Title-case value stored in journey_events.event_type
const SITREP_BY_DB_CODE: Record<string, (typeof SITREP_CODES)[number]> = Object.fromEntries(
    SITREP_CODES.map(s => [s.code, s])
)

interface DutyOfficerRow {
    user_id: string
    is_lead: boolean
    status?: string | null
    users: { full_name: string; oscar: string | null } | null
}

interface Journey {
    id: string
    program_id: string
    papa_id: string
    assigned_cheetah_id: string
    assigned_duty_officer_id: string
    current_call_sign: string
    status: string
    eta: string | null
    etd: string | null
    status_updated_at: string
    do_return_destination?: string | null
    /** Travel with the Papa to another city, when the duty officer has reported it. */
    do_travel_city?: string | null
    do_travel_started_at?: string | null
    do_travel_arrived_at?: string | null
    created_at: string
    papas: { full_name: string; title: string; flight_number?: string; flight_departure_time?: string; flight_arrival_time?: string } | null
    cheetahs: { call_sign: string | null; registration_number: string | null } | null
    assigned_do: { full_name: string; oscar: string } | null
    /** Where the trip runs. Missing while the snapshot does not carry them. */
    origin?: string | null
    destination?: string | null
    journey_type?: string | null
    assigned_theatre_id?: string | null
    duty_officers?: DutyOfficerRow[]
}

/** Below this width the tabs, the search and the switch do not fit on one line. */
const TOOLBAR_WIDTH = 700

const MOVING = new Set(['cocktail', 'first_course', 'dessert', 're_order'])
/** Traffic and route call signs are reports on a journey, never its status. */
const STATUS_FILTERS = ['first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow']
/** The four views on the tabs. Every other value of the filter is one status. */
const VIEWS = [
    { value: 'all', label: 'All' },
    { value: 'moving', label: 'Moving' },
    { value: 'waiting', label: 'Waiting' },
    { value: 'attention', label: 'Needs attention' },
]
const statusOf = (journey: Pick<Journey, 'status' | 'current_call_sign'>) => journey.status || journey.current_call_sign

/** "Pastor Ade", with the title in front unless the name already starts with it. */
const papaName = (papa: Journey['papas']) => {
    const name = papa?.full_name?.trim()
    const title = papa?.title?.trim()
    if (!name) return title || 'Unknown Papa'
    return title && !name.toLowerCase().startsWith(title.toLowerCase()) ? `${title} ${name}` : name
}
const cheetahName = (journey: Journey) => {
    const callSign = journey.cheetahs?.call_sign
    return callSign ? (/^cheetah/i.test(callSign) ? callSign : `Cheetah ${callSign}`) : null
}
/** The duty officers still on the journey; one who declined is not. */
const teamOf = (journey: Journey) => (journey.duty_officers ?? []).filter(d => d.status !== 'rejected')

const millis = (iso: string | null | undefined) => {
    const at = iso ? Date.parse(iso) : NaN
    return Number.isFinite(at) ? at : null
}
/** "Just now", "7 min ago", "1 h 05 min ago". */
const ageWords = (ms: number) => {
    const minutes = Math.floor(Math.max(0, ms) / 60_000)
    if (minutes < 1) return 'Just now'
    if (minutes < 60) return `${minutes} min ago`
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min ago`
}
const lagosDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' })
const sameLagosDay = (a: number, b: number) => todayInLagos(new Date(a)) === todayInLagos(new Date(b))
/** "19:10" today, "Mon 28 Dec, 01:30" on another day, so tomorrow is never read as today. */
const whenWords = (at: number, now: number) => sameLagosDay(at, now) ? formatLagosTime(at) : `${lagosDay.format(at)}, ${formatLagosTime(at)}`

/** Marks a journey that has just changed. Still, not pulsing: the row is washed for two seconds. */
function markChanged(journeyId: string | undefined) {
    document.querySelectorAll(`[data-journey-id="${journeyId}"]`).forEach(element => {
        const row = element.closest('[role="row"],[role="listitem"]') ?? element
        row.classList.add('bg-primary-wash')
        setTimeout(() => row.classList.remove('bg-primary-wash'), 2000)
    })
}

const LAYOUT_KEY = 'tcnp-monitor-layout'

type RowAction = 'open' | 'call' | 'acknowledge' | 'callSign' | 'times'
interface RowChoices { call: string | null; acknowledge: boolean; callSign: boolean; times: 'Edit times' | 'Set times' | null }

function JourneyMenu({ id, papa, choices, act }: { id: string; papa: string; choices: RowChoices; act: (id: string, action: RowAction) => void }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" data-journey-id={id} aria-label={`More for ${papa}`}>
                    <MoreHorizontal aria-hidden="true" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => act(id, 'open')}>Journey details</DropdownMenuItem>
                {choices.call && <DropdownMenuItem onSelect={() => act(id, 'call')}>Call {choices.call}</DropdownMenuItem>}
                {choices.acknowledge && <DropdownMenuItem onSelect={() => act(id, 'acknowledge')}>Acknowledge Broken Arrow</DropdownMenuItem>}
                {choices.callSign && <DropdownMenuItem onSelect={() => act(id, 'callSign')}>Update call sign</DropdownMenuItem>}
                {choices.times && <DropdownMenuItem onSelect={() => act(id, 'times')}>{choices.times}</DropdownMenuItem>}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

/** One function that never changes for the rows to hold, which always runs the newest action. */
function createDispatcher() {
    let run: (id: string, action: RowAction) => void = () => {}
    return {
        listen(next: typeof run) { run = next },
        act: (id: string, action: RowAction) => run(id, action),
    }
}

type RowFacts = Omit<JourneyRowData, 'menu' | 'onOpen'> & { choices: RowChoices }

/** Hands back the same row for a journey whose facts have not changed, so the table draws only what did. */
function keepRow(kept: Map<string, { facts: string; row: JourneyRowData }>, { choices, ...data }: RowFacts, act: (id: string, action: RowAction) => void) {
    const facts = JSON.stringify([data, choices])
    const known = kept.get(data.id)
    if (known?.facts === facts) return known.row
    const row: JourneyRowData = {
        ...data,
        onOpen: () => act(data.id, 'open'),
        menu: <JourneyMenu id={data.id} papa={data.papa} choices={choices} act={act} />,
    }
    kept.set(data.id, { facts, row })
    return row
}

export interface JourneyStatusTableProps {
    /**
     * On its own page the monitor draws the title strip, because only it knows
     * whether it is live. Beside the map it is a pane and has none.
     */
    hood?: {
        /** Beside the clock: "Open beside the map". */
        actions?: ReactNode
        /** On a phone, after the search button. */
        quick?: ReactNode
    }
}

export default function JourneyStatusTable({ hood }: JourneyStatusTableProps = {}) {
    const supabase = createClient()
    // The room this list has, not the window's: beside the map it gets half a
    // laptop screen.
    const [frame, setFrame] = useState<HTMLDivElement | null>(null)
    const [wide, setWide] = useState(false)
    const navWide = useNavWide()
    useLayoutEffect(() => {
        if (!frame) return
        const measure = () => setWide(frame.getBoundingClientRect().width >= TOOLBAR_WIDTH * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16)
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(frame)
        return () => observer.disconnect()
    }, [frame])
    const [layout, setLayout] = useState<JourneyLayout>('route')
    useEffect(() => {
        // Read after the first drawing, so the server and the browser agree on it.
        try { if (localStorage.getItem(LAYOUT_KEY) === 'time') setLayout('time') } catch { /* private window */ }
    }, [])
    const chooseLayout = (value: JourneyLayout) => {
        setLayout(value)
        try { localStorage.setItem(LAYOUT_KEY, value) } catch { /* private window */ }
    }
    const [searchOpen, setSearchOpen] = useState(false)
    const [detailsId, setDetailsId] = useState<string | null>(null)
    const [dispatcher] = useState(createDispatcher)
    const [keptRows] = useState(() => new Map<string, { facts: string; row: JourneyRowData }>())
    const [loadedJourneys, setJourneys] = useState<Journey[]>([])
    const [broadcasts, setBroadcasts] = useState<Record<string, LiveBroadcast>>({})
    // Last report per journey, for SITREP health. Loaded with the journeys and
    // kept current from realtime, never polled per journey.
    const [reports, setReports] = useState<Record<string, LastReport>>({})
    // Open emergencies and whether Command has acknowledged them (snapshot only).
    const [emergencies, setEmergencies] = useState<Record<string, EmergencyAck>>({})
    const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null)
    // When the picture on screen was last confirmed by the server. A failed
    // refresh keeps the picture and this time, and says so, rather than
    // blanking the monitor or guessing.
    const [confirmedAt, setConfirmedAt] = useState<number | null>(null)
    const [truncated, setTruncated] = useState(false)
    // The check-in table exists on this database (migration applied).
    const [sitrepsLive, setSitrepsLive] = useState(false)
    // A local clock so "3m ago" and the amber/red states age without requests.
    const [now, setNow] = useState(() => Date.now())
    // Report times are the server's, so their age is counted on its clock.
    const [clockOffsetMs, setClockOffsetMs] = useState(0)
    const serverNow = now + clockOffsetMs
    const journeysRef = useRef<Journey[]>([])
    const [loading, setLoading] = useState(true)
    // The last load failed. With no journeys on screen this shows an error
    // instead of "No active journeys", which would be a guess.
    const [loadFailed, setLoadFailed] = useState(false)
    const [retrying, setRetrying] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [filtersOpen, setFiltersOpen] = useState(false)
    const [statusFilter, setStatusFilter] = useState<string>('all')
    const { programmes } = useProgrammes()
    // A trip that never ran before its programme ended is not active, as on Journeys.
    const journeys = loadedJourneys.filter(journey => !didNotTakePlace(journey, programmes.find(p => p.id === journey.program_id), serverNow))
    const [selectedProgram, setSelectedProgram] = useState<string>('all')
    const [selectedJourney, setSelectedJourney] = useState<Journey | null>(null)
    const [callSignDialogOpen, setCallSignDialogOpen] = useState(false)
    // Remembered and retried in one place: a failed check is not "nobody".
    const { data: currentUser } = useCurrentUser()
    const { call: callOfficer, callingId } = useCallOfficer()
    const headedProgrammes = useHeadedProgrammes()
    const [setTimesDialogOpen, setSetTimesDialogOpen] = useState(false)
    const [selectedJourneyForTimes, setSelectedJourneyForTimes] = useState<Journey | null>(null)
    const [timesForm, setTimesForm] = useState({ eta: '', etd: '' })
    const [savingTimes, setSavingTimes] = useState(false)
    const [selectedOfficer, setSelectedOfficer] = useState<OfficerProfileData | null>(null)
    const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting')
    // For the poll and the return to the app, which run outside a render.
    const live = useRef(false)
    const lastConfirmed = useRef(0)
    // Stable per-tab channel name — prevents multi-tab subscription collision
    const loadSeqRef = useRef(0)
    const channelName = useRef(`journey-monitor-${Math.random().toString(36).slice(2)}`).current
    // Debounce timer for INSERT-triggered full reloads
    const insertDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const noteReport = (journeyId: string, at: string | null | undefined, label: string | null, userId?: string | null) => {
        const when = at || new Date().toISOString()
        const by = userId
            ? journeysRef.current.find(j => j.id === journeyId)?.duty_officers?.find(d => d.user_id === userId)?.users?.full_name ?? null
            : null
        setReports(prev => {
            const known = prev[journeyId]
            if (known && Date.parse(known.at) >= Date.parse(when)) return prev
            return { ...prev, [journeyId]: { at: when, label, by } }
        })
    }

    useEffect(() => {
        let mounted = true

        loadActiveJourneys()

        // Unique channel per tab — prevents multi-admin-tab subscription conflicts
        const channel = supabase
            .channel(channelName)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'journeys'
                },
                (payload) => {
                    if (!mounted) return

                    // Journeys that just left the active set disappear instantly
                    // (soft-delete, completion or cancellation) instead of waiting
                    // for the 60s fallback poll
                    if (
                        payload.new?.is_deleted === true ||
                        payload.new?.status === 'completed' ||
                        payload.new?.status === 'cancelled'
                    ) {
                        setJourneys(prev => prev.filter(j => j.id !== payload.new?.id))
                        return
                    }

                    // DIRECT state update for instant UI change
                    setJourneys(prev => {
                        const updated = prev.map(journey => {
                            if (journey.id === payload.new?.id) {
                                return {
                                    ...journey,
                                    current_call_sign: payload.new.current_call_sign || journey.current_call_sign,
                                    status: payload.new.status || journey.status,
                                    status_updated_at: payload.new.status_updated_at || journey.status_updated_at
                                }
                            }
                            return journey
                        })
                        return updated
                    })

                    // The instant patch covers status only. Reload shortly after to
                    // pick up restored journeys and edits to ETA, DO or Cheetah.
                    if (insertDebounceRef.current) clearTimeout(insertDebounceRef.current)
                    insertDebounceRef.current = setTimeout(() => {
                        if (mounted) loadActiveJourneys()
                    }, 500)

                    // Shows which row changed
                    markChanged(payload.new?.id)
                }
            )
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'journeys'
                },
                (payload) => {
                    if (!mounted) return
                    // Debounce burst inserts — reload once after 200ms of quiet
                    if (insertDebounceRef.current) clearTimeout(insertDebounceRef.current)
                    insertDebounceRef.current = setTimeout(() => {
                        if (mounted) loadActiveJourneys()
                    }, 200)
                }
            )
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'journey_duty_officers'
                },
                (payload) => {
                    if (!mounted) return
                    // Reload when DOs are assigned or they acknowledge the shift
                    if (insertDebounceRef.current) clearTimeout(insertDebounceRef.current)
                    insertDebounceRef.current = setTimeout(() => {
                        if (mounted) loadActiveJourneys()
                    }, 200)
                }
            )
            .on(
                'postgres_changes',
                {
                    event: 'DELETE',
                    schema: 'public',
                    table: 'journeys'
                },
                (payload) => {
                    if (!mounted) return
                    // Remove deleted journey from state immediately
                    setJourneys(prev => prev.filter(j => j.id !== (payload.old as any)?.id))
                }
            )
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'journey_events'
                },
                (payload) => {
                    if (!mounted) return
                    // Live SITREP broadcasts (traffic / route / emergency) only ever
                    // land here — journeys.status doesn't change for them — so this
                    // is the relay that makes them visible on the monitor.
                    const row = payload.new as any
                    if (!row?.journey_id) return
                    // Any call sign is a report: it resets the journey's SITREP clock.
                    noteReport(row.journey_id, row.triggered_at || row.created_at, row.event_type ?? null, row.triggered_by)
                    const meta = SITREP_BY_DB_CODE[row?.event_type]
                    if (!meta) return
                    setBroadcasts(prev => ({
                        ...prev,
                        [row.journey_id]: {
                            key: meta.key,
                            code: meta.code,
                            meaning: meta.meaning,
                            kind: meta.kind,
                            at: row.triggered_at || row.created_at || new Date().toISOString(),
                            notes: row.description ?? null,
                            heardAt: Date.now(),
                        }
                    }))
                    // Mark the affected row + audible cue for traffic / emergency
                    markChanged(row.journey_id)
                    if (meta.kind === 'emergency') {
                        try { audioManager.playChime('broken_arrow') } catch { /* ignore */ }
                        toast.error(meta.code, { description: meta.meaning })
                    } else if (meta.kind === 'broadcast') {
                        try { audioManager.playChime('info') } catch { /* ignore */ }
                        toast.info(meta.code, { description: meta.meaning })
                    } else if (meta.kind === 'position') {
                        // Vanguard, or Arrived with the place the officer sent.
                        try { audioManager.playChime('info') } catch { /* ignore */ }
                        toast.info(meta.code, { description: meta.key === 'arrived' && row.description ? `At ${row.description}` : meta.meaning })
                    }
                }
            )
            .subscribe((status, err) => {
                live.current = status === 'SUBSCRIBED'
                if (status === 'SUBSCRIBED') {
                    if (mounted) setRealtimeStatus('connected')
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    if (mounted) setRealtimeStatus('disconnected')
                    console.error('Ops Monitor realtime error:', err)
                } else if (status === 'CLOSED') {
                    if (mounted) setRealtimeStatus('disconnected')
                }
            })

        // Reduced polling to 60 seconds as fallback (realtime is primary)
        const pollInterval = setInterval(() => {
            if (!mounted) return
            // A hidden monitor still chimes for an overdue journey. While live
            // updates arrive it needs no poll for that; without them it does.
            if (document.visibilityState === 'hidden' && live.current) return
            loadActiveJourneys()
        }, 60000)

        // Back on screen after more than a moment away: read again at once.
        const onVisible = () => {
            if (document.visibilityState !== 'visible') return
            setNow(Date.now())
            if (Date.now() - lastConfirmed.current > 15_000) loadActiveJourneys()
        }
        document.addEventListener('visibilitychange', onVisible)

        return () => {
            mounted = false
            if (insertDebounceRef.current) clearTimeout(insertDebounceRef.current)
            clearInterval(pollInterval)
            document.removeEventListener('visibilitychange', onVisible)
            supabase.removeChannel(channel)
        }
    }, [])

    useEffect(() => { journeysRef.current = loadedJourneys }, [loadedJourneys])

    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 15_000)
        return () => clearInterval(id)
    }, [])

    // "All normal" check-ins as they land. Its own channel, opened only once the
    // table is known to exist, so the main channel never depends on it.
    useEffect(() => {
        if (!sitrepsLive) return
        const channel = supabase
            .channel(`${channelName}-sitreps`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'journey_sitreps' }, (payload) => {
                const row = payload.new as any
                if (row?.journey_id) noteReport(row.journey_id, row.reported_at || row.created_at, 'All normal', row.user_id)
            })
            .subscribe()
        return () => { supabase.removeChannel(channel) }
    }, [sitrepsLive])

    useReloadOnDeletion(['programs', 'journeys', 'papas', 'cheetahs', 'nests', 'eagle_squares', 'users'], () => {
        void loadActiveJourneys()
    })

    const loadActiveJourneys = async () => {
        // Overlapping loads (poll, realtime, post-save) must not let an older
        // response overwrite a newer one.
        const seq = ++loadSeqRef.current
        const startedAt = Date.now()
        try {
            // One bounded request for the whole picture. Null only before the
            // snapshot migration is applied; the previous reads follow below.
            const snapshot = await fetchOpsSnapshot()
            if (snapshot) {
                if (seq !== loadSeqRef.current) return
                const seeded: Record<string, LiveBroadcast> = {}
                const lastReports: Record<string, LastReport> = {}
                const acks: Record<string, EmergencyAck> = {}
                for (const row of snapshot.journeys) {
                    if (row.last_report?.at) lastReports[row.id] = row.last_report
                    const meta = row.broadcast ? SITREP_BY_DB_CODE[row.broadcast.code] : undefined
                    if (meta && row.broadcast) {
                        seeded[row.id] = { key: meta.key, code: meta.code, meaning: meta.meaning, kind: meta.kind, at: row.broadcast.at, notes: row.broadcast.note }
                    }
                    if (row.emergency) acks[row.id] = { acknowledgedAt: row.emergency.acknowledged_at, acknowledgedBy: row.emergency.acknowledged_by }
                }
                const ids = new Set(snapshot.journeys.map(row => row.id))
                setJourneys(snapshot.journeys as unknown as Journey[])
                // A position heard while this load was in flight is newer than its answer.
                setBroadcasts(prev => {
                    const heard = Object.entries(prev).filter(([id, known]) => ids.has(id) && (known.heardAt ?? 0) >= startedAt)
                    return { ...seeded, ...Object.fromEntries(heard) }
                })
                setEmergencies(acks)
                // Keep anything realtime delivered while this load was in flight.
                setReports(prev => {
                    const merged = { ...lastReports }
                    for (const [id, known] of Object.entries(prev)) {
                        if (merged[id] ? Date.parse(known.at) > Date.parse(merged[id].at) : ids.has(id)) merged[id] = known
                    }
                    return merged
                })
                setTruncated(snapshot.truncated)
                setClockOffsetMs(snapshot.clockOffsetMs)
                setConfirmedAt(Date.now())
                lastConfirmed.current = Date.now()
                setNow(Date.now())
                setLoadFailed(false)
                if (ids.size > 0) setSitrepsLive(true)
                return
            }

            const { data, error } = await (supabase as any)
                .from('journeys')
                .select(`
                    *,
                    papas:papa_id(full_name, title, flight_number, flight_departure_time, flight_arrival_time),
                    cheetahs:assigned_cheetah_id(call_sign, registration_number),
                    assigned_do:assigned_duty_officer_id(full_name, oscar)
                `)
                .not('status', 'in', '(completed,cancelled)')
                // Soft-deleted journeys must never appear on the Ops Monitor
                .or('is_deleted.is.null,is_deleted.eq.false')
                .order('created_at', { ascending: false })

            if (error) {
                console.error('Supabase query error:', JSON.stringify(error, null, 2))
                throw error
            }

            const rawJourneys = (data || []) as Journey[]

            // Fetch duty officer teams for all journeys
            const ids = rawJourneys.map(j => j.id)
            let doMap: Record<string, DutyOfficerRow[]> = {}
            if (ids.length > 0) {
                const { data: doData } = await (supabase as any)
                    .from('journey_duty_officers')
                    .select('journey_id, user_id, is_lead, status, users:user_id(full_name, oscar)')
                    .in('journey_id', ids)
                for (const row of doData || []) {
                    if (!doMap[row.journey_id]) doMap[row.journey_id] = []
                    doMap[row.journey_id].push(row)
                }
            }

            if (seq !== loadSeqRef.current) return
            setJourneys(rawJourneys.map(j => ({ ...j, duty_officers: doMap[j.id] || [] })))
            setLoadFailed(false)
            setConfirmedAt(Date.now())
            lastConfirmed.current = Date.now()

            // The last report and the latest live broadcast (traffic / route /
            // emergency) per journey, in one bounded request, so a monitor opened
            // mid-operation shows where each journey stands.
            const health = ids.length > 0 ? await fetchReportHealth(ids).catch(() => null) : []
            if (health) {
                if (seq !== loadSeqRef.current) return
                const seeded: Record<string, LiveBroadcast> = {}
                const lastReports: Record<string, LastReport> = {}
                for (const row of health) {
                    if (row.lastReportAt) lastReports[row.journeyId] = { at: row.lastReportAt, label: row.lastReportLabel, by: row.lastReportBy }
                    const meta = row.broadcastCode ? SITREP_BY_DB_CODE[row.broadcastCode] : undefined
                    if (meta && row.broadcastAt) {
                        seeded[row.journeyId] = { key: meta.key, code: meta.code, meaning: meta.meaning, kind: meta.kind, at: row.broadcastAt, notes: row.broadcastNote }
                    }
                }
                setBroadcasts(seeded)
                // Keep anything realtime delivered while this load was in flight.
                setReports(prev => {
                    const merged = { ...lastReports }
                    for (const [id, known] of Object.entries(prev)) {
                        if (merged[id] ? Date.parse(known.at) > Date.parse(merged[id].at) : ids.includes(id)) merged[id] = known
                    }
                    return merged
                })
                if (ids.length > 0) setSitrepsLive(true)
            } else if (ids.length > 0) {
                // Before the SITREP migration is applied: the previous read.
                const { data: evData } = await (supabase as any)
                    .from('journey_events')
                    .select('journey_id, event_type, description, triggered_at, created_at')
                    .in('journey_id', ids)
                    .order('triggered_at', { ascending: false, nullsFirst: false })
                const seeded: Record<string, LiveBroadcast> = {}
                const lastReports: Record<string, LastReport> = {}
                for (const row of evData || []) {
                    // Rows are newest-first: the first of each journey is its last report.
                    if (!lastReports[row.journey_id]) lastReports[row.journey_id] = { at: row.triggered_at || row.created_at, label: row.event_type ?? null, by: null }
                    if (seeded[row.journey_id]) continue // rows are newest-first — keep the first
                    const meta = SITREP_BY_DB_CODE[row.event_type]
                    if (!meta) continue
                    seeded[row.journey_id] = {
                        key: meta.key,
                        code: meta.code,
                        meaning: meta.meaning,
                        kind: meta.kind,
                        at: row.triggered_at || row.created_at || new Date().toISOString(),
                        notes: row.description ?? null,
                    }
                }
                if (seq === loadSeqRef.current) { setBroadcasts(seeded); setReports(lastReports) }
            }
        } catch (error) {
            console.error('Error loading journeys:', JSON.stringify(error, null, 2))
            // What is on screen stays, marked with when it was last confirmed.
            if (seq === loadSeqRef.current) setLoadFailed(true)
        } finally {
            setLoading(false)
        }
    }

    // datetime-local wants the officer's local wall-clock time. toISOString()
    // is UTC, which shifted every pre-filled time by the UTC offset.
    const toLocalInput = (iso: string | null) => {
        if (!iso) return ''
        const date = new Date(iso)
        return Number.isNaN(date.getTime()) ? '' : format(date, "yyyy-MM-dd'T'HH:mm")
    }

    const handleSetTimes = (journey: Journey) => {
        setSelectedJourneyForTimes(journey)
        setTimesForm({
            eta: toLocalInput(journey.eta),
            etd: toLocalInput(journey.etd),
        })
        setSetTimesDialogOpen(true)
    }

    const timesChanged = Boolean(selectedJourneyForTimes) && (
        timesForm.eta !== toLocalInput(selectedJourneyForTimes!.eta) || timesForm.etd !== toLocalInput(selectedJourneyForTimes!.etd)
    )

    const handleSaveTimes = async () => {
        if (!selectedJourneyForTimes) return
        if (timesForm.eta && timesForm.etd && new Date(timesForm.eta) < new Date(timesForm.etd)) {
            toast.error('The ETA is before the ETD', { description: 'A journey cannot arrive before it leaves. Check both times.' })
            return
        }
        setSavingTimes(true)
        try {
            // new Date('yyyy-MM-ddTHH:mm') parses as local time, so this is the
            // exact inverse of toLocalInput above.
            // Row-level security refuses silently (no error, no rows).
            await mustSave((supabase as any)
                .from('journeys')
                .update({
                    eta: timesForm.eta ? new Date(timesForm.eta).toISOString() : null,
                    etd: timesForm.etd ? new Date(timesForm.etd).toISOString() : null,
                })
                .eq('id', selectedJourneyForTimes.id)
                .select('id'), 'These times were not saved. Only leadership or the journey\'s assigned duty officer can change them.')
            toast.success('Journey times updated')
            setSetTimesDialogOpen(false)
            setSelectedJourneyForTimes(null)
            loadActiveJourneys()
        } catch (error) {
            notifyError(error, 'The times could not be saved. Try again.')
        } finally {
            setSavingTimes(false)
        }
    }

    const playCallSignChime = () => {
        audioManager.playChime('success')
    }

    // Same rule as My Operations and the database: a duty officer who has
    // accepted this journey. Command reads this screen; a pending or declined
    // officer sees the status only.
    const canReport = (journey: Journey) => canReportOnJourney(journey as any, currentUser?.id)

    const handleCallSignClick = (journey: Journey) => {
        if (!canReport(journey)) return
        setSelectedJourney(journey)
        setCallSignDialogOpen(true)
    }

    const [sendingCallSign, setSendingCallSign] = useState(false)
    const sendingRef = useRef(false)
    const confirm = useConfirm()

    const handleUpdateCallSign = async (newCallSign: string) => {
        const journey = selectedJourney
        if (!journey || !isReportableCallSign(newCallSign)) return
        // A double click fires twice before React re-renders the disabled state.
        if (sendingRef.current) return
        if (newCallSign === 'broken_arrow' && !await confirm({
            title: 'Declare Broken Arrow?',
            message: `This declares an emergency on ${journey.papas?.full_name ?? 'this Papa'}'s journey, opens a critical incident and alerts Command.`,
            confirmText: 'Declare Broken Arrow',
            variant: 'destructive',
        })) return
        sendingRef.current = true
        setSendingCallSign(true)
        try {
            // One request: status, timeline and (for Broken Arrow) the incident
            // together, with a receipt. This desk screen does not keep an outbox.
            const outcome = await sendJourneyReport({
                journeyId: journey.id,
                callSign: newCallSign,
                source: 'ops_monitor',
                seenStatusAt: journey.status_updated_at ?? null,
            })
            if (outcome.state !== 'received') return
            const { receipt } = outcome
            playCallSignChime()
            const label = getCallSignLabel(newCallSign)
            toast.success(`${label} received ${receiptTime(receipt.receivedAt)}`, {
                description: receipt.incidentId ? 'Critical incident opened. Command is being alerted.' : undefined,
            })
            setCallSignDialogOpen(false)
            setSelectedJourney(null)
            loadActiveJourneys()
        } catch (error: any) {
            console.error('Error updating call sign:', error)
            toast.error(error?.code === '42501'
                ? 'You can no longer send call signs for this journey.'
                : friendlyErrorMessage(error, 'The call sign was not sent. Try again.'))
        } finally {
            sendingRef.current = false
            setSendingCallSign(false)
        }
    }

    const isLeadership = Boolean(currentUser && isAdmin(currentUser.role, currentUser.has_admin_access))
    // The same check the officer details route makes before it gives out a number.
    const canCall = Boolean(currentUser && isCommandAuthority(currentUser.role, currentUser.has_admin_access))
    // Leadership, or the HOP of this journey's programme.
    const managesJourney = (journey: Journey) => isLeadership || headedProgrammes.has((journey as any).program_id ?? '')

    // Mirrors journeys_update_role_scoped (supabase/migrations/20260927120000):
    // leadership roles, or a DO on this journey whose assignment wasn't rejected.
    // Everyone else is refused by the database, so the button would only fail.
    const canEditTimes = (journey: Journey) => {
        if (managesJourney(journey)) return true
        const uid = currentUser?.id as string | undefined
        if (!uid) return false
        const ownRow = journey.duty_officers?.find(d => d.user_id === uid)
        if (ownRow) return ownRow.status !== 'rejected'
        return journey.assigned_duty_officer_id === uid || (journey as any).assigned_do_id === uid
    }

    /**
     * The journey's standing report. A position (Vanguard, Arrived) stands
     * only until the journey next moves; the return escort and travel with
     * Papa move it without a call sign of their own, so it is checked against
     * the journey's status time as well.
     */
    const standingOf = (journey: Journey): LiveBroadcast | undefined => {
        const broadcast = broadcasts[journey.id]
        if (!broadcast || broadcast.kind !== 'position' || !isPositionCallSign(broadcast.key)) return broadcast
        const stands = positionStands({ key: broadcast.key, at: broadcast.at, note: broadcast.notes }, journey.status || journey.current_call_sign, journey.status_updated_at)
        return stands ? broadcast : undefined
    }

    const healthOf = (journey: Journey) => sitrepHealth({
        status: journey.status || journey.current_call_sign,
        returning: sitrepReturning(journey.do_return_destination, travelStage(travelFromRow(journey)) === 'arrived'),
        travelling: travelStage(travelFromRow(journey)) === 'travelling',
        arrived: standingOf(journey)?.key === 'arrived',
        lastReportAt: reports[journey.id]?.at ?? journey.status_updated_at ?? null,
        now: serverNow,
    })

    /** Who to call about a journey: the lead, or whoever on the team has accepted. */
    const leadOf = (journey: Journey): { id: string; name: string | null } | null => {
        const team = (journey.duty_officers ?? []).filter(d => d.status !== 'rejected')
        const lead = team.find(d => d.is_lead) ?? team.find(d => d.status === 'acknowledged') ?? team[0]
        if (lead) return { id: lead.user_id, name: lead.users?.full_name ?? null }
        return journey.assigned_duty_officer_id ? { id: journey.assigned_duty_officer_id, name: journey.assigned_do?.full_name ?? null } : null
    }

    // Tell Command once when a journey misses its second SITREP in a row. Local
    // only: no request, and nothing for journeys already overdue when the
    // monitor was opened.
    const overdueKey = journeys.filter(j => healthOf(j).state === 'overdue').map(j => j.id).sort().join(',')
    const knownOverdue = useRef<Set<string> | null>(null)
    useEffect(() => {
        if (loading) return
        const current = new Set(overdueKey ? overdueKey.split(',') : [])
        const previous = knownOverdue.current
        knownOverdue.current = current
        if (!previous) return
        const fresh = [...current].filter(id => !previous.has(id))
        if (fresh.length === 0) return
        const names = fresh.map(id => journeysRef.current.find(j => j.id === id)?.papas?.full_name || 'A journey')
        try { audioManager.playChime('warning') } catch { /* ignore */ }
        const only = fresh.length === 1 ? journeysRef.current.find(j => j.id === fresh[0]) : undefined
        const lead = only && leadOf(only)
        toast.warning('SITREP overdue', {
            description: `${names.join(', ')}: no report for over 6 minutes. Call the duty officer.`,
            duration: 15000,
            position: 'bottom-center', // the rows that say so are at the top
            action: canCall && lead ? { label: 'Call', onClick: () => { void callOfficer(lead.id, lead.name) } } : undefined,
        })
    }, [overdueKey, loading])

    // Moving, waiting and planned journeys at a glance. "Needs attention" is a
    // Broken Arrow, a missed second SITREP, or nobody assigned.
    const hasOfficer = (journey: Journey) => teamOf(journey).length > 0 || ((journey.duty_officers ?? []).length === 0 && Boolean(journey.assigned_duty_officer_id))
    const inView = (journey: Journey, view: string) => {
        const status = statusOf(journey)
        if (view === 'all') return true
        if (view === 'moving') return MOVING.has(status)
        if (view === 'waiting') return !MOVING.has(status) && status !== 'broken_arrow'
        if (view === 'attention') return urgency(journey) < 2 || !hasOfficer(journey)
        return status === view
    }

    const query = searchQuery.trim().toLowerCase()
    // Emergencies first, then journeys that have gone quiet.
    const urgency = (journey: Journey) =>
        (journey.status || journey.current_call_sign) === 'broken_arrow' ? 0 : healthOf(journey).state === 'overdue' ? 1 : 2
    const programmeJourneys = journeys.filter(journey => selectedProgram === 'all' || journey.program_id === selectedProgram)
    const filteredJourneys = programmeJourneys.map((journey, index) => ({ journey, index }))
        .sort((a, b) => urgency(a.journey) - urgency(b.journey) || a.index - b.index)
        .map(entry => entry.journey)
        .filter(journey => {
        // `[].join(' ')` is '' (never nullish), so the old `??` fallback to the
        // legacy lead-DO column was dead code. Search both.
        const doNames = [
            ...(journey.duty_officers ?? []).map(d => d.users?.full_name ?? ''),
            journey.assigned_do?.full_name ?? '',
        ].join(' ').toLowerCase()
        const matchesSearch = !query ||
            papaName(journey.papas).toLowerCase().includes(query) ||
            doNames.includes(query) ||
            (journey.cheetahs?.call_sign ?? '').toLowerCase().includes(query) ||
            (journey.cheetahs?.registration_number ?? '').toLowerCase().includes(query)

        return matchesSearch && inView(journey, statusFilter)
    })

    // CSV Export
    const handleExportCSV = () => {
        const headers = ['Papa', 'Title', 'DO Name', 'Cheetah', 'Status', 'ETA', 'ETD', 'Last Updated']
        const rows = filteredJourneys.map(j => [
            j.papas?.full_name ?? '',
            j.papas?.title ?? '',
            j.duty_officers?.find(d => d.is_lead)?.users?.full_name ?? j.assigned_do?.full_name ?? '',
            j.cheetahs?.call_sign ?? '',
            j.status || j.current_call_sign || '',
            j.eta ? new Date(j.eta).toLocaleString('en-GB') : '',
            j.etd ? new Date(j.etd).toLocaleString('en-GB') : '',
            j.status_updated_at ? new Date(j.status_updated_at).toLocaleString('en-GB') : '',
        ])
        const csv = [headers, ...rows]
            .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
            .join('\n')
        const count = filteredJourneys.length
        saveFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `ops-monitor-${new Date().toISOString().slice(0, 10)}.csv`)
            .then(() => toast.success(`Exported ${count} journey${count !== 1 ? 's' : ''} to CSV`))
            .catch(error => toast.error(saveFileError(error)))
    }

    // Running programmes, and any other that still has a journey on screen.
    const programmeChoices = programmes.filter(p => p.status === 'active' || journeys.some(j => j.program_id === p.id))

    /** "3 minutes ago", counted on the server's clock and never in the future. */
    const ago = (iso: string) => {
        const at = new Date(iso)
        return Number.isNaN(at.getTime()) ? '' : formatDistance(at, Math.max(serverNow, at.getTime()), { addSuffix: true })
    }

    // 24-hour time with the day, so a 01:30 ETA tomorrow can't be read as today.
    const formatWhen = (iso: string | null) => {
        const at = millis(iso)
        return at === null ? null : `${lagosDay.format(at)}, ${formatLagosTime(at)}`
    }

    const acknowledgeRow = async (journey: Journey) => {
        if (acknowledgingId) return
        setAcknowledgingId(journey.id)
        try {
            const result = await acknowledgeEmergency(journey.id)
            if (result) {
                setEmergencies(prev => ({ ...prev, [journey.id]: { acknowledgedAt: result.acknowledgedAt, acknowledgedBy: result.acknowledgedBy } }))
                toast.success(result.duplicate ? `Already acknowledged${result.acknowledgedBy ? ` by ${result.acknowledgedBy}` : ''}` : 'Acknowledged', {
                    description: result.duplicate ? undefined : 'Recorded on the incident. The duty officer can see it.',
                })
            } else {
                toast.warning('Not recorded', { description: 'There is no open emergency to acknowledge, or acknowledgements are not switched on yet.' })
            }
        } catch (error) {
            toast.error('Not acknowledged', { description: friendlyErrorMessage(error, 'Check your connection and try again.') })
        } finally {
            setAcknowledgingId(null)
        }
    }

    const retryLoad = () => {
        setRetrying(true)
        void loadActiveJourneys().finally(() => setRetrying(false))
    }

    const filtersActive = query !== '' || statusFilter !== 'all' || selectedProgram !== 'all'
    const clearFilters = () => {
        setSearchQuery('')
        setStatusFilter('all')
        setSelectedProgram('all')
    }

    // ── What each journey says ───────────────────────────────────────────

    /** The lead, or whoever is on the team. Null only when there is nobody. */
    const officerWords = (journey: Journey): string | null => {
        const team = teamOf(journey)
        if (!hasOfficer(journey)) return null
        if (team.length === 0) return journey.assigned_do?.full_name ?? 'Duty officer'
        const lead = team.find(d => d.is_lead) ?? team.find(d => d.status === 'acknowledged') ?? team[0]
        const more = team.length > 1 ? ` +${team.length - 1}` : ''
        return `${lead.users?.full_name ?? 'Duty officer'}${more}${team.some(d => d.status === 'acknowledged') ? '' : ', not accepted yet'}`
    }

    const travelOf = (journey: Journey) => {
        const travel = travelFromRow(journey)
        return { travel, stage: travelStage(travel) }
    }

    /** What replaces the short meaning of the call sign, when there is more to say. */
    const meaningOf = (journey: Journey): string | undefined => {
        const { travel, stage } = travelOf(journey)
        const emergency = statusOf(journey) === 'broken_arrow' ? emergencies[journey.id] : undefined
        if (emergency) return emergency.acknowledgedAt ? `Acknowledged ${receiptTime(emergency.acknowledgedAt)}` : 'Not acknowledged'
        if (stage === 'travelling') return `Travelling to ${travel!.city}`
        const broadcast = standingOf(journey)
        if (broadcast?.key === 'arrived' && broadcast.notes) return `At ${broadcast.notes}`
        if (stage === 'arrived') return healthOf(journey).state === 'paused' ? `At the venue in ${travel!.city}` : `Out of station, ${travel!.city}`
        return undefined
    }

    /** The last report as the table shows it, and whether it is late. */
    const reportWords = (journey: Journey, full = false): { words: string; late: boolean } => {
        const health = healthOf(journey)
        const status = statusOf(journey)
        const broadcast = standingOf(journey)
        const at = millis(reports[journey.id]?.at)
        const eta = millis(journey.eta)
        const etd = millis(journey.etd)
        // The table has room for the hour only, so another day is said here.
        const due = eta !== null && !sameLagosDay(eta, serverNow) ? `, due ${lagosDay.format(eta)}` : ''
        if (health.state === 'late' || health.state === 'overdue') {
            return { words: `${health.ageMs === null ? 'No report yet' : ageWords(health.ageMs)}${full ? `, ${health.missed} missed` : ''}${due}`, late: true }
        }
        if (health.state === 'on_time') return { words: `${ageWords(health.ageMs ?? 0)}${due}`, late: false }
        if (health.state === 'paused') {
            const { travel, stage } = travelOf(journey)
            const since = stage === 'travelling' && travel?.startedAt ? `Since ${receiptTime(travel.startedAt)}` : at === null ? null : ageWords(serverNow - at)
            return { words: `${since ? `${since}, ` : ''}${full ? 'SITREPs paused' : since ? 'paused' : 'Paused'}${due}`, late: false }
        }
        if (broadcast?.key === 'vanguard') return { words: `Waiting${due}`, late: false }
        if (!MOVING.has(status) && status !== 'chapman' && etd !== null) {
            const words = `Leaves ${whenWords(etd, serverNow)}`
            return { words: due && eta !== null && !sameLagosDay(eta, etd) ? `${words}${due}` : words, late: false }
        }
        return { words: at === null ? `Not started${due}` : `${ageWords(serverNow - at)}${due}`, late: false }
    }

    /** When he left the last stop, as far as the record says. Never guessed. */
    const leftAtOf = (journey: Journey) => {
        const status = statusOf(journey)
        const broadcast = standingOf(journey)
        if (broadcast?.key === 'vanguard') return millis(broadcast.at)
        if (status === 'first_course' || status === 'dessert') return millis(journey.status_updated_at)
        if (status === 'cocktail' && /eagle|airport/i.test(journey.origin ?? '')) return millis(journey.status_updated_at)
        return MOVING.has(status) || status === 'chapman' || status === 'broken_arrow' ? null : millis(journey.etd)
    }

    const roadOf = (journey: Journey) => {
        const travel = travelFromRow(journey)
        // The snapshot does not carry the stops yet. Until it does, only what
        // the call sign itself says is drawn: First Course leaves the Nest.
        const origin = journey.origin === undefined && statusOf(journey) === 'first_course' ? 'Nest' : journey.origin
        return roadFor({
            status: statusOf(journey),
            origin,
            destination: journey.destination,
            journey_type: journey.journey_type,
            assigned_theatre_id: journey.assigned_theatre_id,
            do_return_destination: journey.do_return_destination,
            travel: travel ? { city: travel.city, arrivedAt: travel.arrivedAt ?? null } : null,
        })
    }

    const timesWord = (journey: Journey) => canEditTimes(journey) ? (journey.eta || journey.etd ? 'Edit times' as const : 'Set times' as const) : null
    const canAcknowledge = (journey: Journey) =>
        statusOf(journey) === 'broken_arrow' && Boolean(emergencies[journey.id]) && !emergencies[journey.id].acknowledgedAt && managesJourney(journey)

    const factsOf = (journey: Journey): RowFacts => {
        const broadcast = standingOf(journey)
        const report = reportWords(journey)
        const lead = canCall && urgency(journey) < 2 ? leadOf(journey) : null
        return {
            id: journey.id,
            papa: papaName(journey.papas),
            officer: officerWords(journey),
            cheetah: cheetahName(journey),
            status: statusOf(journey) || 'planned',
            report: broadcast && broadcast.kind !== 'status' ? broadcast.key : null,
            meaning: meaningOf(journey),
            road: roadOf(journey),
            leftAt: leftAtOf(journey),
            reportedAt: millis(reports[journey.id]?.at),
            plannedAt: millis(journey.eta),
            lastReport: report.words,
            late: report.late,
            selected: detailsId === journey.id,
            choices: {
                call: lead ? lead.name ?? 'the duty officer' : null,
                acknowledge: canAcknowledge(journey),
                callSign: canReport(journey),
                times: timesWord(journey),
            },
        }
    }

    const doAction = (id: string, action: RowAction) => {
        const journey = journeys.find(j => j.id === id)
        if (!journey) return
        if (action === 'open') { setDetailsId(id); return }
        if (action === 'acknowledge') { void acknowledgeRow(journey); return }
        if (action === 'call') {
            const lead = leadOf(journey)
            if (lead) void callOfficer(lead.id, lead.name)
            return
        }
        setDetailsId(null)
        if (action === 'callSign') handleCallSignClick(journey)
        else handleSetTimes(journey)
    }
    useEffect(() => { dispatcher.listen(doAction) })
    const { act } = dispatcher
    const rows = filteredJourneys.map(journey => keepRow(keptRows, factsOf(journey), act))

    // ── Parts of the page ────────────────────────────────────────────────

    const age = confirmedAt === null ? null : snapshotAge(confirmedAt, now)
    // A failed first load has no count to give: a nought would read as "no journeys".
    const nothingLoaded = loadFailed && journeys.length === 0
    const troubled = loadFailed || realtimeStatus === 'disconnected'
    const count = `${journeys.length} ${journeys.length === 1 ? 'journey' : 'journeys'}`
    const feedWord = loadFailed ? 'Not updating' : realtimeStatus === 'disconnected' ? 'Checking every minute' : realtimeStatus === 'connected' ? 'Live' : 'Connecting'
    // First, so the officer knows whether to trust the list before reading it.
    const feed = (
        <span className={cn('inline-flex min-w-0 items-center gap-2 text-row font-normal', troubled || age?.stale ? 'text-warning-text' : 'text-muted-foreground')}>
            <span className={cn('h-2 w-2 shrink-0 rounded-full', troubled ? 'bg-warning-text' : realtimeStatus === 'connected' ? 'bg-success-text' : 'bg-input')} aria-hidden="true" />
            <span>
                {loading ? 'Loading' : feedWord}
                {!loading && confirmedAt !== null && <span className={cn(hood && 'hidden nav:inline')}>, {count}</span>}
                {age?.stale && `, confirmed ${age.label}`}
            </span>
        </span>
    )

    const title = hood && (
        <PageHood
            title="Ops Monitor"
            badge={feed}
            leading={(
                <Button asChild variant="ghost" size="icon" className="nav:hidden">
                    <Link href="/dashboard" aria-label="Back to the dashboard"><ChevronLeft className="!size-6" aria-hidden="true" /></Link>
                </Button>
            )}
            actions={(
                <>
                    <span className="hidden text-[1.5rem] font-extrabold leading-[1.875rem] tabular-nums nav:inline"><span className="sr-only">Lagos time </span>{formatLagosTime(serverNow)}</span>
                    {hood.actions}
                </>
            )}
            quick={(
                <>
                    {/* Where the list is wide enough the search box is already there. */}
                    {!wide && (
                        <Button type="button" variant="ghost" size="icon" aria-label="Search journeys" aria-expanded={searchOpen || query !== ''} onClick={() => setSearchOpen(open => !open)}>
                            <Search className="!size-[1.375rem]" aria-hidden="true" />
                        </Button>
                    )}
                    {hood.quick}
                </>
            )}
        />
    )

    if (loading) {
        return (
            <>
                {title}
                <div ref={setFrame} className="space-y-4" role="status" aria-label="Loading active journeys">
                    <div className="flex items-center justify-between gap-4" aria-hidden="true">
                        <div className="skeleton h-11 w-48 rounded-md" />
                        <div className="skeleton h-11 w-28 rounded-md" />
                    </div>
                    <div className="rounded-xl bg-card px-4" aria-hidden="true">
                        {[...Array(6)].map((_, i) => (
                            <div key={i} className="flex min-h-[72px] items-center gap-4 border-b border-border last:border-b-0">
                                <div className="flex-1 space-y-2">
                                    <div className="skeleton h-4 w-40 max-w-full rounded-sm" />
                                    <div className="skeleton h-3.5 w-28 max-w-full rounded-sm" />
                                </div>
                                <div className="skeleton h-6 w-20 rounded-sm" />
                                {wide && <div className="skeleton h-4 w-24 rounded-sm" />}
                            </div>
                        ))}
                    </div>
                </div>
            </>
        )
    }

    // The search, the view and the programme together, on a phone and beside the map.
    const viewLabel = VIEWS.find(view => view.value === statusFilter)?.label ?? getCallSignLabel(statusFilter)
    const chosenLabel = statusFilter === 'planned' ? 'Planned' : viewLabel
    const viewCount = programmeJourneys.filter(journey => inView(journey, statusFilter)).length
    // Beside the map there is no title strip, so no button to open the search with.
    const showSearch = !hood || wide || navWide || searchOpen || query !== ''
    const quiet = programmeJourneys.filter(journey => urgency(journey) < 2).sort((a, b) => urgency(a) - urgency(b))
    // While the red band is up it names the only Broken Arrow there is. With
    // more than one, it may be about another of them, so none is left out here.
    const bandNamesIt = journeys.filter(journey => statusOf(journey) === 'broken_arrow').length === 1
    const withFlights = filteredJourneys.filter(journey => journey.papas?.flight_number)
    const details = detailsId ? journeys.find(j => j.id === detailsId) ?? null : null

    /** Call the lead, on a journey in trouble only. */
    const renderCall = (journey: Journey, size: 'sm' | 'default' = 'sm') => {
        const lead = leadOf(journey)
        if (!canCall || !lead || urgency(journey) === 2) return null
        return (
            <Button
                type="button"
                variant="outline"
                size={size}
                className="max-w-full"
                pending={callingId === lead.id}
                onClick={() => void callOfficer(lead.id, lead.name)}
                aria-label={`Call ${lead.name ?? 'the duty officer'}, duty officer for ${papaName(journey.papas)}`}
            >
                {callingId !== lead.id && <Phone aria-hidden="true" />}
                <span className="min-w-0 truncate">Call {lead.name?.trim() ? callName(lead.name) : 'duty officer'}</span>
            </Button>
        )
    }
    const renderAcknowledge = (journey: Journey, size: 'sm' | 'default' = 'sm') => canAcknowledge(journey) ? (
        <Button type="button" size={size} variant="dark" pending={acknowledgingId === journey.id} onClick={() => void acknowledgeRow(journey)}>
            Acknowledge
        </Button>
    ) : null

    /** One journey nobody has heard from, with the call beside it. */
    const renderQuiet = (journey: Journey) => {
        const broken = statusOf(journey) === 'broken_arrow'
        const health = healthOf(journey)
        const acknowledged = emergencies[journey.id]?.acknowledgedAt
        return (
            <li
                key={journey.id}
                className={cn(
                    'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-3.5 py-2.5',
                    broken ? 'bg-destructive-wash [--sf:var(--destructive-wash)]' : 'bg-warning-wash [--sf:var(--warning-wash)]',
                    // The red band already names it, with the same two buttons.
                    broken && bandNamesIt && '[html[data-emergency]_&]:hidden',
                )}
            >
                <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
                    {broken ? <CallSignGlyph sign="broken_arrow" /> : <Clock className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />}
                    <p className="min-w-0 break-words text-caption">
                        <span className="text-row">{papaName(journey.papas)}</span>{' '}
                        <span className={cn('block font-semibold nav:inline', broken ? 'text-destructive-text' : 'text-warning-text')}>
                            {broken
                                ? `Broken Arrow, ${acknowledged ? `acknowledged ${receiptTime(acknowledged)}${emergencies[journey.id].acknowledgedBy ? ` by ${emergencies[journey.id].acknowledgedBy}` : ''}` : emergencies[journey.id] ? 'not acknowledged' : 'major incident'}`
                                : `${health.missed} SITREPs missed`}
                        </span>
                        <span className="block text-muted-foreground">
                            {officerWords(journey) ?? 'No duty officer'}
                            {health.ageMs !== null && `, last report ${ageWords(health.ageMs).toLowerCase()}`}
                        </span>
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">{renderAcknowledge(journey)}{renderCall(journey)}</div>
            </li>
        )
    }

    const renderDOTeam = (journey: Journey) => {
        const allDOs = journey.duty_officers ?? []
        if (allDOs.length === 0) {
            return journey.assigned_do?.full_name ?? <span className="text-warning-text">No duty officer</span>
        }
        return (
            <span className="flex min-w-0 flex-col">
                {allDOs.map(d => (
                    <button
                        key={d.user_id}
                        type="button"
                        onClick={() => setSelectedOfficer({
                            id: d.user_id,
                            full_name: d.users?.full_name ?? null,
                            email: '',
                            phone: null,
                            oscar: d.users?.oscar ?? null,
                            role: 'officer',
                            unit: null,
                            current_title_id: null,
                            is_active: true,
                            activation_status: 'active',
                            created_at: new Date().toISOString()
                        })}
                        className="-mx-2 flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 rounded-md px-2 text-left hover:bg-muted"
                        aria-label={`View profile of ${d.users?.full_name ?? 'this officer'}${d.is_lead ? ', team lead' : ''}`}
                    >
                        <span className="min-w-0 break-words underline decoration-input underline-offset-4">{d.users?.full_name ?? 'Name not known'}</span>
                        {d.is_lead && <span className="text-caption font-normal text-muted-foreground">Lead</span>}
                        <Badge variant={d.status === 'rejected' ? 'warning' : d.status === 'acknowledged' ? 'success' : 'secondary'}>
                            {d.status === 'rejected' ? 'Declined' : d.status === 'acknowledged' ? 'Accepted' : 'Pending'}
                        </Badge>
                    </button>
                ))}
            </span>
        )
    }

    /** Everything the monitor knows about one journey. */
    const renderDetails = (journey: Journey) => {
        const broadcast = standingOf(journey)
        const health = healthOf(journey)
        const report = reports[journey.id]
        const { travel, stage } = travelOf(journey)
        const status = statusOf(journey) || 'planned'
        const late = health.state === 'late' || health.state === 'overdue'
        return (
            <Facts>
                <Fact name="Call sign"><CallSignLabel sign={status} meaning={meaningOf(journey) ?? true} /></Fact>
                {broadcast && broadcast.kind !== 'status' && (
                    <Fact name="Standing report" detail={[broadcast.key === 'arrived' ? null : broadcast.notes, ago(broadcast.at)].filter(Boolean).join(', ')}>
                        <CallSignLabel sign={broadcast.key} meaning={broadcast.key === 'arrived' && broadcast.notes ? `At ${broadcast.notes}` : true} />
                    </Fact>
                )}
                {status === 'broken_arrow' && emergencies[journey.id]?.acknowledgedAt && (
                    <Fact name="Command">Acknowledged {receiptTime(emergencies[journey.id].acknowledgedAt as string)}{emergencies[journey.id].acknowledgedBy ? ` by ${emergencies[journey.id].acknowledgedBy}` : ''}</Fact>
                )}
                {health.state !== 'off' && (
                    <Fact
                        name="SITREP"
                        detail={report ? `${report.label ?? 'Report'}${report.by ? ` by ${report.by}` : ''} at ${receiptTime(report.at)}` : 'No report on record for this leg'}
                    >
                        <span className={cn(late && 'text-warning-text')}>{reportWords(journey, true).words}</span>
                    </Fact>
                )}
                {travel && (
                    <Fact name="Out of station" detail={travel.startedAt ? `Left with Papa at ${receiptTime(travel.startedAt)}` : undefined}>
                        {stage === 'travelling' ? `Travelling to ${travel.city}` : travel.city}
                    </Fact>
                )}
                <Fact name="Duty officers">{renderDOTeam(journey)}</Fact>
                <Fact name="Cheetah" detail={journey.cheetahs?.registration_number ?? undefined}>{cheetahName(journey) ?? 'No Cheetah'}</Fact>
                <Fact name="Route">{roadWords(roadOf(journey))}</Fact>
                <Fact name="Leaves (ETD)">{formatWhen(journey.etd) ?? <span className="font-normal text-muted-foreground">Not set</span>}</Fact>
                <Fact name="Arrives (ETA)">{formatWhen(journey.eta) ?? <span className="font-normal text-muted-foreground">Not set</span>}</Fact>
                {journey.papas?.flight_number && (
                    <Fact name="Flight">
                        <FlightStatusBadge
                            flightNumber={journey.papas.flight_number}
                            departureTime={journey.papas.flight_departure_time}
                            arrivalTime={journey.papas.flight_arrival_time}
                            now={serverNow}
                        />
                    </Fact>
                )}
                <Fact name="Updated">{journey.status_updated_at ? ago(journey.status_updated_at) : 'No status update yet'}</Fact>
            </Facts>
        )
    }

    const filterButton = (
        <Button type="button" variant="outline" className="shrink-0" onClick={() => setFiltersOpen(true)} aria-label={wide ? 'Filter and export journeys' : nothingLoaded ? 'Filter journeys' : `Filter journeys. Showing ${chosenLabel}, ${viewCount}`}>
            <ListFilter aria-hidden="true" />
            {wide ? (selectedProgram !== 'all' || !VIEWS.some(view => view.value === statusFilter) ? 'Filter on' : 'Filter') : nothingLoaded ? chosenLabel : `${chosenLabel} ${viewCount}`}
        </Button>
    )

    return (
        <>
        {title}
        <div ref={setFrame} className="space-y-4">
            {!hood && <p>{feed}</p>}

            <div className="space-y-2.5">
                <Toolbar className="justify-between">
                    {wide && (
                        <Tabs value={statusFilter} onValueChange={setStatusFilter} className="min-w-0">
                            <HoodTabs flush label="Show journeys" items={VIEWS.map(view => ({ ...view, count: programmeJourneys.filter(journey => inView(journey, view.value)).length }))} />
                        </Tabs>
                    )}
                    <div className={cn('flex min-w-0 flex-wrap items-center gap-2.5', !wide && 'w-full')}>
                        {wide && (
                            <SearchField label="Search journeys by Papa, DO or Cheetah" placeholder="Papa, DO or Cheetah" className="nav:w-56" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} />
                        )}
                        <Segmented<JourneyLayout>
                            label="Draw journeys"
                            value={layout}
                            onChange={chooseLayout}
                            className={cn(!wide && 'min-w-0 flex-[1_1_13rem]')}
                            options={[{ value: 'route', label: <span className="whitespace-nowrap">By route</span>, icon: Route }, { value: 'time', label: <span className="whitespace-nowrap">By time</span>, icon: Clock }]}
                        />
                        {filterButton}
                    </div>
                </Toolbar>
                {!wide && showSearch && (
                    <SearchField
                        label="Search journeys by Papa, DO or Cheetah"
                        placeholder="Papa, DO or Cheetah"
                        className="nav:w-full"
                        autoFocus={searchOpen}
                        value={searchQuery}
                        onChange={event => setSearchQuery(event.target.value)}
                    />
                )}
            </div>

            {/* A refresh failed: the last confirmed picture stays, clearly dated. */}
            {loadFailed && journeys.length > 0 && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-row font-normal">
                    <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-2.5">
                        <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
                        <span className="min-w-0">
                            Could not refresh. Showing what was confirmed
                            {confirmedAt ? ` at ${new Date(confirmedAt).toLocaleTimeString('en-GB')}` : ' earlier'}; it may have changed since.
                        </span>
                    </span>
                    <Button type="button" variant="outline" size="sm" onClick={retryLoad} pending={retrying}>
                        {retrying ? 'Retrying…' : 'Retry now'}
                    </Button>
                </div>
            )}

            {quiet.length > 0 && (
                <ul className="space-y-2" aria-label="Journeys that need a call">
                    {quiet.slice(0, 3).map(renderQuiet)}
                    {quiet.length > 3 && statusFilter !== 'attention' && (
                        <li><Button type="button" variant="outline" size="sm" onClick={() => setStatusFilter('attention')}>{quiet.length - 3} more need a call</Button></li>
                    )}
                    {quiet.length > 3 && statusFilter === 'attention' && quiet.slice(3).map(renderQuiet)}
                </ul>
            )}

            {truncated && (
                <p role="status" className="text-caption text-muted-foreground">Showing the 200 newest active journeys.</p>
            )}

            {filteredJourneys.length === 0 ? (
                journeys.length === 0 && loadFailed ? (
                    <ErrorState title="We couldn't load active journeys" onRetry={retryLoad} retrying={retrying} />
                ) : (
                    <EmptyState
                        title={journeys.length === 0 ? 'No active journeys at the moment' : 'No journeys match your filters'}
                        description={journeys.length === 0 ? 'A journey shows here from the moment it is planned.' : undefined}
                        action={filtersActive && journeys.length > 0 ? (
                            <Button type="button" variant="outline" onClick={clearFilters}>Clear filters</Button>
                        ) : undefined}
                    />
                )
            ) : (
                <JourneyTable journeys={rows} by={layout} now={serverNow} label="Active journeys" />
            )}

            {withFlights.length > 0 && (
                <Section title="Flights" count={withFlights.length}>
                    <Rows>
                        {withFlights.map(journey => (
                            <Row
                                key={journey.id}
                                title={papaName(journey.papas)}
                                detail={(
                                    <FlightStatusBadge
                                        flightNumber={journey.papas!.flight_number}
                                        departureTime={journey.papas!.flight_departure_time}
                                        arrivalTime={journey.papas!.flight_arrival_time}
                                        now={serverNow}
                                    />
                                )}
                            />
                        ))}
                    </Rows>
                </Section>
            )}

            {journeys.length > 0 && (
                <p className="px-2 text-caption text-muted-foreground nav:px-0">
                    Showing {filteredJourneys.length} of {journeys.length} active {journeys.length === 1 ? 'journey' : 'journeys'}
                    {age && <>. Confirmed {age.label}</>}
                </p>
            )}

            {/* One place to narrow the list: the view, one call sign, one programme. */}
            <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
                <DialogContent className="sm:max-w-[420px]">
                    <DialogHeader><DialogTitle>Filter journeys</DialogTitle></DialogHeader>
                    <div className="mt-4 space-y-4">
                        <Field label="Show">
                            {control => (
                                <Select value={statusFilter} onValueChange={setStatusFilter}>
                                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {VIEWS.map(view => <SelectItem key={view.value} value={view.value}>{view.value === 'all' ? 'All journeys' : view.label}</SelectItem>)}
                                        <SelectItem value="planned">Planned</SelectItem>
                                        {STATUS_FILTERS.map(key => (
                                            <SelectItem key={key} value={key}>{getCallSignLabel(key)}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            )}
                        </Field>
                        <Field label="Programme">
                            {control => (
                                <Select value={selectedProgram} onValueChange={setSelectedProgram}>
                                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">All programmes</SelectItem>
                                        {programmeChoices.map(program => (
                                            <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            )}
                        </Field>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="outline" onClick={handleExportCSV} disabled={filteredJourneys.length === 0}>
                                <Download aria-hidden="true" />
                                Export these to CSV
                            </Button>
                            {filtersActive && <Button type="button" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
                        </div>
                    </div>
                    <DialogFooter className="mt-4">
                        <DialogClose variant="dark" size="lg">Show {filteredJourneys.length} {filteredJourneys.length === 1 ? 'journey' : 'journeys'}</DialogClose>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* One journey, everything known about it */}
            <Dialog open={details !== null} onOpenChange={open => { if (!open) setDetailsId(null) }}>
                {details && (
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{papaName(details.papas)}</DialogTitle>
                            <DialogDescription>{officerWords(details) ?? 'No duty officer'}</DialogDescription>
                        </DialogHeader>
                        <div className="mt-2">{renderDetails(details)}</div>
                        <div className="mt-4 flex flex-wrap gap-2 empty:hidden [&>*]:flex-[1_1_9rem]">
                            {renderAcknowledge(details, 'default')}
                            {renderCall(details, 'default')}
                            {canReport(details) && <Button type="button" variant={canAcknowledge(details) ? 'outline' : 'dark'} onClick={() => act(details.id, 'callSign')}>Update call sign</Button>}
                            {timesWord(details) && (
                                <Button type="button" variant="outline" onClick={() => act(details.id, 'times')} aria-label={`${timesWord(details)} for ${papaName(details.papas)}`}>
                                    {timesWord(details)}
                                </Button>
                            )}
                        </div>
                    </DialogContent>
                )}
            </Dialog>

            {/* Call Sign Update Dialog */}
            <Dialog open={callSignDialogOpen} onOpenChange={setCallSignDialogOpen}>
                <DialogContent className="sm:max-w-[600px]">
                    <DialogHeader>
                        <DialogTitle>Update call sign</DialogTitle>
                        <DialogDescription>
                            For {papaName(selectedJourney?.papas ?? null)}. It is sent as soon as you choose it.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {CALL_SIGNS.filter(cs => cs.category === 'movement').map((callSign) => {
                            const current = selectedJourney?.status === callSign.key
                            return (
                                <button
                                    key={callSign.key}
                                    type="button"
                                    disabled={sendingCallSign}
                                    onClick={() => handleUpdateCallSign(callSign.key)}
                                    aria-current={current ? 'true' : undefined}
                                    className={cn(
                                        "flex min-h-[60px] items-center justify-between gap-3 rounded-lg border-[1.5px] px-3.5 py-2.5 text-left hover:bg-muted disabled:cursor-wait disabled:opacity-60",
                                        current ? "border-foreground" : "border-input"
                                    )}
                                >
                                    <CallSignLabel sign={callSign.key} meaning={callSign.description} />
                                    {current && <Badge variant="secondary">Now</Badge>}
                                </button>
                            )
                        })}
                    </div>

                    <h3 className="mt-5 text-row">In an emergency</h3>
                    <div className="mt-2 grid grid-cols-1 gap-2">
                        {CALL_SIGNS.filter(cs => cs.category === 'incident').map((callSign) => (
                            <button
                                key={callSign.key}
                                type="button"
                                disabled={sendingCallSign}
                                onClick={() => handleUpdateCallSign(callSign.key)}
                                aria-current={selectedJourney?.status === callSign.key ? 'true' : undefined}
                                className="flex min-h-[60px] items-center justify-between gap-3 rounded-lg border-[1.5px] border-destructive-text px-3.5 py-2.5 text-left hover:bg-destructive-wash disabled:cursor-wait disabled:opacity-60"
                            >
                                <CallSignLabel sign={callSign.key} meaning={callSign.description} />
                                {selectedJourney?.status === callSign.key && <Badge variant="secondary">Now</Badge>}
                            </button>
                        ))}
                    </div>
                </DialogContent>
            </Dialog>

            {/* Set Times Dialog */}
            <Dialog open={setTimesDialogOpen} onOpenChange={setSetTimesDialogOpen} dirty={timesChanged}>
                <DialogContent className="sm:max-w-[420px]">
                    <DialogHeader>
                        <DialogTitle>Journey times</DialogTitle>
                        <DialogDescription>For {papaName(selectedJourneyForTimes?.papas ?? null)}</DialogDescription>
                    </DialogHeader>
                    <div className="mt-4 space-y-4">
                        <Field label="Leaves (ETD)" id="ops-monitor-etd">
                            {control => <Input {...control} type="datetime-local" value={timesForm.etd} onChange={(e) => setTimesForm(prev => ({ ...prev, etd: e.target.value }))} />}
                        </Field>
                        <Field label="Arrives (ETA)" id="ops-monitor-eta">
                            {control => <Input {...control} type="datetime-local" value={timesForm.eta} onChange={(e) => setTimesForm(prev => ({ ...prev, eta: e.target.value }))} />}
                        </Field>
                    </div>
                    <DialogFooter className="mt-4">
                        <DialogClose>Cancel</DialogClose>
                        <Button type="button" size="lg" onClick={handleSaveTimes} pending={savingTimes}>Save times</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Officer Full Profile Dialog */}
            <OfficerProfileDialog
                officer={selectedOfficer}
                open={!!selectedOfficer}
                onOpenChange={(open) => {
                    if (!open) setSelectedOfficer(null)
                }}
                canManage={isLeadership}
            />
        </div>
        </>
    )
}
