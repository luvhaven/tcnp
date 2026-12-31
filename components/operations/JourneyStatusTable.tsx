"use client"

import { saveFile, saveFileError } from '@/lib/save-file'
import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { audioManager } from '@/lib/audio/AudioManager'
import FlightStatusBadge from '@/components/tracking/FlightStatusBadge'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { format, formatDistance } from 'date-fns'
import { Search, Radio, Clock, ChevronDown, Download, AlertTriangle, Phone, SlidersHorizontal, Star } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { CALL_SIGNS, getCallSignLabel, SITREP_CODES } from '@/lib/constants/call-signs'
import { CallSignChip } from '@/components/ui/call-sign-chip'
import { toast } from 'sonner'
import { cn, isAdmin } from '@/lib/utils'
import { OfficerProfileDialog, type OfficerProfileData } from '@/components/officers/OfficerProfileDialog'
import { acknowledgeEmergency, canReportOnJourney, fetchReportHealth, isReportableCallSign, receiptTime, sendJourneyReport } from '@/lib/journey-report'
import { fetchOpsSnapshot, snapshotAge } from '@/lib/ops-monitor'
import { friendlyErrorMessage, notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { useProgrammes } from '@/lib/use-programmes'
import { isCommandAuthority } from '@/lib/unit-access'
import { StatCard, StatGrid } from '@/components/ui/stat-card'
import { useCallOfficer } from '@/components/command/useCallOfficer'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { sitrepAge, sitrepHealth, sitrepReturning } from '@/lib/sitrep'
import { travelFromRow, travelStage } from '@/lib/duty-workflow'
import { didNotTakePlace } from '@/lib/journey-not-held'
import { isPositionCallSign, positionStands } from '@/lib/do-position'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useHeadedProgrammes } from '@/hooks/useHeadedProgrammes'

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
    duty_officers?: DutyOfficerRow[]
}

/** Below this width seven columns do not fit, so each journey is a card. */
const TABLE_WIDTH = 700

const MOVING = new Set(['cocktail', 'first_course', 'dessert', 're_order'])
/** Traffic and route call signs are reports on a journey, never its status. */
const STATUS_FILTERS = ['first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow']
const statusOf = (journey: Pick<Journey, 'status' | 'current_call_sign'>) => journey.status || journey.current_call_sign

export default function JourneyStatusTable() {
    const supabase = createClient()
    // The room this list has, not the window's: beside the map it gets half a
    // laptop screen. Only the layout that fits is drawn.
    const [frame, setFrame] = useState<HTMLDivElement | null>(null)
    const [wide, setWide] = useState(false)
    useLayoutEffect(() => {
        if (!frame) return
        const measure = () => setWide(frame.getBoundingClientRect().width >= TABLE_WIDTH * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16)
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(frame)
        return () => observer.disconnect()
    }, [frame])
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

                    // Flash effect for visual feedback
                    document.querySelectorAll(`[data-journey-id="${payload.new?.id}"]`).forEach(element => {
                        element.classList.add('animate-pulse', 'bg-primary/10')
                        setTimeout(() => {
                            element.classList.remove('animate-pulse', 'bg-primary/10')
                        }, 2000)
                    })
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
                    // Flash the affected row + audible cue for traffic / emergency
                    document.querySelectorAll(`[data-journey-id="${row.journey_id}"]`).forEach(el => {
                        el.classList.add('animate-pulse', 'bg-primary/10')
                        setTimeout(() => el.classList.remove('animate-pulse', 'bg-primary/10'), 2000)
                    })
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

    // Call-sign colours now come from the canonical severity system via
    // <CallSignChip>. The two local colour maps that used to live here disagreed
    // with the other surfaces (Cocktail was amber here, green on My Operations)
    // and have been removed rather than re-synced, so there is only one source.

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
            action: canCall && lead ? { label: 'Call', onClick: () => { void callOfficer(lead.id, lead.name) } } : undefined,
        })
    }, [overdueKey, loading])

    const query = searchQuery.trim().toLowerCase()
    // Emergencies first, then journeys that have gone quiet.
    const urgency = (journey: Journey) =>
        (journey.status || journey.current_call_sign) === 'broken_arrow' ? 0 : healthOf(journey).state === 'overdue' ? 1 : 2
    const filteredJourneys = journeys.map((journey, index) => ({ journey, index }))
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
            (journey.papas?.full_name ?? '').toLowerCase().includes(query) ||
            doNames.includes(query) ||
            (journey.cheetahs?.call_sign ?? '').toLowerCase().includes(query) ||
            (journey.cheetahs?.registration_number ?? '').toLowerCase().includes(query)

        const matchesStatus = statusFilter === 'all' || (statusFilter === 'moving' ? MOVING.has(statusOf(journey)) : statusOf(journey) === statusFilter)
        const matchesProgram = selectedProgram === 'all' || journey.program_id === selectedProgram

        return matchesSearch && matchesStatus && matchesProgram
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

    // Stats
    const stats = {
        total: journeys.length,
        inTransit: journeys.filter(j => MOVING.has(statusOf(j))).length,
        brokenArrow: journeys.filter(j => statusOf(j) === 'broken_arrow').length,
        planned: journeys.filter(j => statusOf(j) === 'planned').length,
    }
    // A tile shows its journeys; tapping it again shows them all.
    const filterBy = (status: string) => setStatusFilter(current => current === status ? 'all' : status)
    // Running programmes, and any other that still has a journey on screen.
    const programmeChoices = programmes.filter(p => p.status === 'active' || journeys.some(j => j.program_id === p.id))

    /** "3 minutes ago", counted on the server's clock and never in the future. */
    const ago = (iso: string) => {
        const at = new Date(iso)
        return Number.isNaN(at.getTime()) ? '' : formatDistance(at, Math.max(serverNow, at.getTime()), { addSuffix: true })
    }

    // 24-hour time with the day, so a 01:30 ETA tomorrow can't be read as today.
    const formatWhen = (iso: string | null) => {
        if (!iso) return null
        const date = new Date(iso)
        return Number.isNaN(date.getTime()) ? null : format(date, 'EEE d MMM, HH:mm')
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

    const renderStatus = (journey: Journey) => {
        const callSign = journey.status || journey.current_call_sign || 'planned'
        const callSignLabel = getCallSignLabel(callSign) || callSign.replace(/_/g, ' ')
        const canClick = canReport(journey)
        const broadcast = standingOf(journey)
        return (
            <>
                {/* Only the assigned DO can change a call sign. Previously the
                    read-only case rendered the same button at 70% opacity, which
                    reads as "disabled control" rather than "status" — so admins
                    now get a plain chip with no false affordance. */}
                {canClick ? (
                    <button
                        type="button"
                        onClick={() => handleCallSignClick(journey)}
                        title={`Update call sign — currently ${callSignLabel}`}
                        aria-label={`Update call sign, currently ${callSignLabel}`}
                        className={cn(
                            "group flex min-h-9 w-full items-center gap-1.5 rounded-full p-0.5 pr-2 text-left transition-all",
                            "hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        )}
                    >
                        <CallSignChip callSign={callSign} />
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-y-0.5" aria-hidden="true" />
                    </button>
                ) : (
                    <CallSignChip callSign={callSign} />
                )}
                {/* A Broken Arrow pulses its own badge, not the whole row: a
                    pulsing row is hard to read and drowns out the rest of the table. */}
                {callSign === 'broken_arrow' && (
                    <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground motion-safe:animate-pulse">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        Emergency
                    </span>
                )}
                {/* Has Command taken it? Known only from the snapshot. */}
                {callSign === 'broken_arrow' && emergencies[journey.id] && (
                    emergencies[journey.id].acknowledgedAt ? (
                        <p className="mt-1 text-[11px] font-medium text-foreground">
                            Acknowledged {receiptTime(emergencies[journey.id].acknowledgedAt as string)}
                            {emergencies[journey.id].acknowledgedBy ? ` · ${emergencies[journey.id].acknowledgedBy}` : ''}
                        </p>
                    ) : (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-semibold text-destructive">Not acknowledged</span>
                            {managesJourney(journey) && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    className="h-8 px-2 text-xs"
                                    disabled={acknowledgingId === journey.id}
                                    onClick={() => void acknowledgeRow(journey)}
                                >
                                    {acknowledgingId === journey.id ? 'Recording…' : 'Acknowledge'}
                                </Button>
                            )}
                        </div>
                    )
                )}
                {/* Latest live SITREP broadcast (traffic / route / emergency).
                    Rendered through the same chip as the status above so a
                    "Red Cocktail" here is the exact colour it is everywhere else. */}
                {broadcast && broadcast.kind !== 'status' && (
                    <div
                        className="mt-1.5 flex flex-wrap items-center gap-1.5"
                        title={broadcast.notes || broadcast.meaning}
                    >
                        <CallSignChip
                            callSign={broadcast.key}
                            variant="soft"
                            size="sm"
                            label={broadcast.key === 'arrived' && broadcast.notes ? `Arrived · ${broadcast.notes.replace(/^the /i, '')}` : undefined}
                        />
                        <span className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground">
                            {ago(broadcast.at)}
                        </span>
                    </div>
                )}
            </>
        )
    }

    // "SITREP 2m ago": green on time, amber after one missed, red after two.
    const renderSitrep = (journey: Journey) => {
        const health = healthOf(journey)
        if (health.state === 'off') return null
        const report = reports[journey.id]
        const travel = travelFromRow(journey)
        if (health.state === 'paused') {
            if (travelStage(travel) === 'travelling') {
                return <p className="mt-1.5 text-xs font-medium text-info">Travelling to {travel!.city} with Papa since {receiptTime(travel!.startedAt)} · SITREPs paused</p>
            }
            const standing = standingOf(journey)
            if (standing?.key === 'arrived' && !((journey.status || journey.current_call_sign) === 'chapman' && !journey.do_return_destination)) {
                return <p className="mt-1.5 text-[11px] text-muted-foreground">Arrived{standing.notes ? ` at ${standing.notes}` : ''} · SITREPs paused</p>
            }
            return <p className="mt-1.5 text-[11px] text-muted-foreground">{travel ? `At the venue in ${travel.city}` : 'At the Theatre'} · SITREPs paused</p>
        }
        const detail = report
            ? `Last report: ${report.label ?? 'report'}${report.by ? ` by ${report.by}` : ''} at ${receiptTime(report.at)}`
            : 'No report on record for this leg'
        return (
            <>
            {/* The duty officer went on with the Papa to another city; the duty is running there. */}
            {travelStage(travel) === 'arrived' && <p className="mt-1.5 text-xs font-medium text-info">Out of station · {travel!.city}</p>}
            <p
                title={detail}
                className={cn(
                    'mt-1.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                    health.state === 'on_time' && 'border-success/30 bg-success/10 text-success',
                    health.state === 'late' && 'border-warning/40 bg-warning/10 text-warning',
                    health.state === 'overdue' && 'border-destructive/50 bg-destructive/10 text-destructive',
                )}
            >
                <Radio className="h-3 w-3" aria-hidden="true" />
                <span>
                    SITREP {sitrepAge(health.ageMs)}
                    {health.state === 'late' && ' · 1 missed'}
                    {health.state === 'overdue' && ` · ${health.missed} missed`}
                </span>
            </p>
            </>
        )
    }

    /** Call the lead, on a journey in trouble only. */
    const renderCall = (journey: Journey) => {
        const lead = leadOf(journey)
        if (!canCall || !lead || urgency(journey) === 2) return null
        return (
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-1.5 h-9 text-xs"
                pending={callingId === lead.id}
                onClick={() => void callOfficer(lead.id, lead.name)}
                aria-label={`Call ${lead.name ?? 'the duty officer'}, duty officer for ${journey.papas?.full_name ?? 'this journey'}`}
            >
                {callingId !== lead.id && <Phone className="h-3 w-3" aria-hidden="true" />}
                Call duty officer
            </Button>
        )
    }

    const renderDOTeam = (journey: Journey) => {
        const allDOs = journey.duty_officers ?? []
        if (allDOs.length === 0) {
            return <span className="text-xs text-muted-foreground">{journey.assigned_do?.full_name || 'Unassigned'}</span>
        }
        return (
            <div className="flex min-w-0 flex-col gap-0.5">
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
                        className="group -mx-1 flex min-h-8 min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-xs transition-colors hover:bg-accent/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="View Officer Full Profile"
                        aria-label={`View profile of ${d.users?.full_name ?? 'this officer'}${d.is_lead ? ', team lead' : ''}`}
                    >
                        {d.is_lead && <Star className="h-3 w-3 shrink-0 fill-current text-primary" aria-hidden="true" />}
                        <span className={cn('truncate group-hover:underline', d.is_lead && 'font-semibold')}>{d.users?.full_name ?? '—'}</span>
                        <Badge variant={d.status === 'rejected' ? 'destructive' : d.status === 'acknowledged' ? 'secondary' : 'outline'} className="ml-1 shrink-0 px-1.5 py-0 text-[11px]">
                            {d.status === 'rejected' ? 'Declined' : d.status === 'acknowledged' ? 'Accepted' : 'Pending'}
                        </Badge>
                    </button>
                ))}
            </div>
        )
    }

    const renderTimesButton = (journey: Journey, className?: string) => canEditTimes(journey) ? (
        <Button
            variant="outline"
            size="sm"
            className={cn('h-9 text-xs', className)}
            onClick={() => handleSetTimes(journey)}
            aria-label={`${journey.eta || journey.etd ? 'Edit' : 'Set'} times for ${journey.papas?.full_name ?? 'this journey'}`}
        >
            <Clock className="h-3 w-3 mr-1" aria-hidden="true" />
            {journey.eta || journey.etd ? 'Edit Times' : 'Set Times'}
        </Button>
    ) : null

    if (loading) {
        return (
            <div ref={setFrame} className="space-y-4" role="status" aria-label="Loading active journeys">
                {/* Stats strip skeleton */}
                <div className={cn('grid gap-3', wide ? 'grid-cols-4' : 'grid-cols-2')}>
                    {[...Array(4)].map((_, i) => (
                        <div key={i} className="rounded-lg border bg-card px-4 py-3 flex items-center justify-between">
                            <div className="space-y-2">
                                <div className="h-3 w-20 rounded skeleton" />
                                <div className="h-7 w-10 rounded skeleton" />
                            </div>
                            <div className="h-6 w-6 rounded skeleton" />
                        </div>
                    ))}
                </div>
                {/* Filter bar skeleton */}
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                    <div className="h-10 flex-1 rounded-md skeleton" />
                    <div className="h-10 w-full rounded-md skeleton sm:w-[180px]" />
                    <div className="h-10 w-full rounded-md skeleton sm:w-[180px]" />
                    <div className="h-10 w-full rounded-md skeleton sm:w-24" />
                </div>
                {/* Card skeleton (phones) */}
                {!wide && <div className="space-y-3">
                    {[...Array(3)].map((_, i) => (
                        <div key={i} className="space-y-3 rounded-lg border p-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="h-4 w-36 rounded skeleton" />
                                <div className="h-6 w-20 rounded-full skeleton" />
                            </div>
                            <div className="h-3 w-48 rounded skeleton" />
                            <div className="grid grid-cols-2 gap-2">
                                <div className="h-8 rounded skeleton" />
                                <div className="h-8 rounded skeleton" />
                            </div>
                        </div>
                    ))}
                </div>}
                {/* Table skeleton */}
                {wide && <div className="border rounded-lg overflow-hidden">
                    <div className="bg-muted/50 px-4 py-3 border-b flex gap-4">
                        {['w-24', 'w-28', 'w-20', 'w-16', 'w-16', 'w-20', 'w-16'].map((w, i) => (
                            <div key={i} className={`h-3 ${w} rounded skeleton`} />
                        ))}
                    </div>
                    {[...Array(5)].map((_, i) => (
                        <div key={i} className="flex items-center gap-4 px-4 py-4 border-b last:border-b-0">
                            <div className="space-y-1.5 flex-1">
                                <div className="h-4 w-32 rounded skeleton" />
                                <div className="h-3 w-20 rounded skeleton" />
                            </div>
                            <div className="h-4 w-28 rounded skeleton" />
                            <div className="h-6 w-24 rounded-full skeleton" />
                            <div className="h-3 w-14 rounded skeleton" />
                            <div className="h-3 w-14 rounded skeleton" />
                            <div className="h-3 w-20 rounded skeleton" />
                            <div className="h-7 w-20 rounded skeleton" />
                        </div>
                    ))}
                </div>}
            </div>
        )
    }

    const age = confirmedAt === null ? null : snapshotAge(confirmedAt, now)
    const feed = loadFailed || realtimeStatus === 'disconnected'
        ? { dot: 'bg-destructive', label: loadFailed ? 'Not updating' : 'Live updates are off. Checking every minute' }
        : realtimeStatus === 'connected' ? { dot: 'bg-success', label: 'Live' } : { dot: 'bg-warning', label: 'Connecting' }

    return (
        <div ref={setFrame} className="space-y-4">
            {/* First, so the officer knows whether to trust the list before reading it. */}
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', feed.dot)} aria-hidden="true" />
                <span className="font-medium text-foreground">{feed.label}</span>
                {age && <span className={cn(age.stale && 'font-semibold text-warning')}>Confirmed {age.label}</span>}
            </p>

            {/* ─── Live Stats Strip ────────────────────────────────────── */}
            <StatGrid className={cn('gap-3 sm:gap-3', wide ? 'grid-cols-4' : 'nav:grid-cols-2')}>
                <StatCard className="p-3 sm:p-4" label="All active" value={stats.total} selected={statusFilter === 'all'} onClick={() => setStatusFilter('all')} />
                <StatCard className="p-3 sm:p-4" label="In transit" value={stats.inTransit} tone="success" selected={statusFilter === 'moving'} onClick={() => filterBy('moving')} />
                <StatCard className="p-3 sm:p-4" label="Planned" value={stats.planned} tone="info" selected={statusFilter === 'planned'} onClick={() => filterBy('planned')} />
                <StatCard
                    className={cn('p-3 sm:p-4', stats.brokenArrow > 0 && 'border-destructive bg-destructive/10')}
                    label="Broken Arrow"
                    value={stats.brokenArrow}
                    tone={stats.brokenArrow > 0 ? 'destructive' : 'neutral'}
                    selected={statusFilter === 'broken_arrow'}
                    onClick={() => filterBy('broken_arrow')}
                />
            </StatGrid>

            {/* Filters + Export */}
            <div className="flex flex-wrap gap-3">
                <div className="relative min-w-0 flex-1 basis-40 sm:min-w-[220px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <Input
                        placeholder="Search Papa, DO or Cheetah"
                        aria-label="Search journeys by Papa, DO or Cheetah"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-10"
                    />
                </div>
                {/* On a phone these three would push the first journey off the screen. */}
                {!wide && (
                    <Button variant="outline" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)} className="shrink-0">
                        <SlidersHorizontal aria-hidden="true" />
                        Filter{statusFilter !== 'all' || selectedProgram !== 'all' ? ' (on)' : ''}
                    </Button>
                )}
                {(wide || filtersOpen) && <>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-full sm:w-[180px]" aria-label="Filter by status">
                        <SelectValue placeholder="Filter by Status" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="planned">Planned</SelectItem>
                        <SelectItem value="moving">In transit (any)</SelectItem>
                        {STATUS_FILTERS.map(key => (
                            <SelectItem key={key} value={key}>{getCallSignLabel(key)}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Select value={selectedProgram} onValueChange={setSelectedProgram}>
                    <SelectTrigger className="w-full sm:w-[180px]" aria-label="Filter by programme">
                        <SelectValue placeholder="Filter by programme" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All programmes</SelectItem>
                        {programmeChoices.map(program => (
                            <SelectItem key={program.id} value={program.id}>
                                {program.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Button
                    variant="outline"
                    size="default"
                    onClick={handleExportCSV}
                    disabled={filteredJourneys.length === 0}
                    title="Export visible journeys to CSV"
                    className="shrink-0"
                >
                    <Download className="h-4 w-4 mr-2" />
                    Export
                </Button>
                </>}
            </div>

            {/* A refresh failed: the last confirmed picture stays, clearly dated. */}
            {loadFailed && journeys.length > 0 && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        Could not refresh. Showing what was confirmed
                        {confirmedAt ? ` at ${new Date(confirmedAt).toLocaleTimeString('en-GB')}` : ' earlier'}; it may have changed since.
                    </span>
                    <Button variant="outline" size="sm" className="h-8" onClick={retryLoad} disabled={retrying}>
                        {retrying ? 'Retrying…' : 'Retry now'}
                    </Button>
                </div>
            )}
            {truncated && (
                <p role="status" className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
                    Showing the 200 newest active journeys.
                </p>
            )}

            {filteredJourneys.length === 0 ? (
                journeys.length === 0 && loadFailed ? (
                    <ErrorState
                        className="rounded-lg border"
                        title="We couldn't load active journeys"
                        onRetry={retryLoad}
                        retrying={retrying}
                    />
                ) : (
                    <EmptyState
                        className="rounded-lg border"
                        icon={Radio}
                        title={journeys.length === 0 ? 'No active journeys at the moment' : 'No journeys match your filters'}
                        action={filtersActive && journeys.length > 0 ? (
                            <Button variant="outline" className="h-9" onClick={clearFilters}>Clear filters</Button>
                        ) : undefined}
                    />
                )
            ) : (
                <>
                    {/* Phones and half-width panes: one card per journey. */}
                    {!wide && <ul className="space-y-3" aria-label="Active journeys">
                        {filteredJourneys.map((journey) => {
                            const isBroken = (journey.status || journey.current_call_sign) === 'broken_arrow'
                            const eta = formatWhen(journey.eta)
                            const etd = formatWhen(journey.etd)
                            return (
                                <li
                                    key={journey.id}
                                    data-journey-id={journey.id}
                                    className={cn(
                                        "min-w-0 rounded-lg border bg-card p-3 transition-colors duration-300",
                                        isBroken && "border-destructive/50 bg-destructive/5"
                                    )}
                                >
                                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                                        {/* A long call sign goes under the name rather than squeezing it. */}
                                        <div className="min-w-[60%] flex-1">
                                            <p className="break-words font-medium">{journey.papas?.full_name || 'Unknown Papa'}</p>
                                            {(journey.papas?.title || journey.cheetahs?.call_sign) && (
                                                <p className="truncate text-xs text-muted-foreground">
                                                    {[journey.papas?.title, journey.cheetahs?.call_sign && (/^cheetah/i.test(journey.cheetahs.call_sign) ? journey.cheetahs.call_sign : `Cheetah ${journey.cheetahs.call_sign}`)].filter(Boolean).join(' · ')}
                                                </p>
                                            )}
                                        </div>
                                        <div className="flex max-w-full shrink-0 flex-col items-start">{renderStatus(journey)}{renderSitrep(journey)}{renderCall(journey)}</div>
                                    </div>
                                    {journey.papas?.flight_number && (
                                        <div className="mt-1">
                                            <FlightStatusBadge
                                                flightNumber={journey.papas.flight_number}
                                                departureTime={journey.papas.flight_departure_time}
                                                arrivalTime={journey.papas.flight_arrival_time}
                                                now={serverNow}
                                            />
                                        </div>
                                    )}
                                    <div className="mt-2">
                                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">DO team</p>
                                        {renderDOTeam(journey)}
                                    </div>
                                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                                        <div className="min-w-0 rounded-md bg-muted/40 px-2 py-1.5">
                                            <dt className="text-muted-foreground">ETA</dt>
                                            <dd className="font-medium tabular-nums">{eta ?? '—'}</dd>
                                        </div>
                                        <div className="min-w-0 rounded-md bg-muted/40 px-2 py-1.5">
                                            <dt className="text-muted-foreground">ETD</dt>
                                            <dd className="font-medium tabular-nums">{etd ?? '—'}</dd>
                                        </div>
                                    </dl>
                                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-xs text-muted-foreground">
                                            {journey.status_updated_at
                                                ? `Updated ${ago(journey.status_updated_at)}`
                                                : 'No status update yet'}
                                        </span>
                                        {renderTimesButton(journey)}
                                    </div>
                                </li>
                            )
                        })}
                    </ul>}

                    {wide && <div className="table-scroll-wrapper border rounded-lg">
                        <Table>
                            <TableHeader>
                                <TableRow className="bg-muted/50">
                                    <TableHead className="font-semibold">Papa</TableHead>
                                    <TableHead className="font-semibold">DO Team</TableHead>
                                    <TableHead className="font-semibold">Status</TableHead>
                                    <TableHead className="font-semibold">ETA</TableHead>
                                    <TableHead className="font-semibold">ETD</TableHead>
                                    <TableHead className="font-semibold">Updated</TableHead>
                                    <TableHead className="font-semibold">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredJourneys.map((journey) => {
                                    const isBroken = (journey.status || journey.current_call_sign) === 'broken_arrow'
                                    const eta = formatWhen(journey.eta)
                                    const etd = formatWhen(journey.etd)
                                    return (
                                        <TableRow
                                            key={journey.id}
                                            data-journey-id={journey.id}
                                            className={cn(
                                                "hover:bg-muted/30 transition-all duration-300",
                                                isBroken && "border-destructive/50 bg-destructive/5"
                                            )}
                                        >
                                            <TableCell>
                                                <div className="flex flex-col items-start min-w-[140px]">
                                                    <span className="font-medium">{journey.papas?.full_name || 'Unknown Papa'}</span>
                                                    <span className="text-xs text-muted-foreground">{journey.papas?.title}</span>
                                                    {journey.papas?.flight_number && (
                                                        <FlightStatusBadge
                                                            flightNumber={journey.papas.flight_number}
                                                            departureTime={journey.papas.flight_departure_time}
                                                            arrivalTime={journey.papas.flight_arrival_time}
                                                            now={serverNow}
                                                        />
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell>{renderDOTeam(journey)}</TableCell>
                                            <TableCell><div className="flex flex-col items-start">{renderStatus(journey)}{renderSitrep(journey)}{renderCall(journey)}</div></TableCell>
                                            <TableCell>
                                                {eta ? (
                                                    <div className="flex items-center gap-1 whitespace-nowrap text-sm tabular-nums">
                                                        <Clock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                                                        {eta}
                                                    </div>
                                                ) : <span className="text-muted-foreground text-xs">—</span>}
                                            </TableCell>
                                            <TableCell>
                                                {etd ? (
                                                    <div className="flex items-center gap-1 whitespace-nowrap text-sm tabular-nums">
                                                        <Clock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                                                        {etd}
                                                    </div>
                                                ) : <span className="text-muted-foreground text-xs">—</span>}
                                            </TableCell>
                                            <TableCell>
                                                {journey.status_updated_at ? (
                                                    <span className="text-xs text-muted-foreground">
                                                        {ago(journey.status_updated_at)}
                                                    </span>
                                                ) : <span className="text-xs text-muted-foreground">—</span>}
                                            </TableCell>
                                            <TableCell>
                                                {renderTimesButton(journey) ?? <span className="text-xs text-muted-foreground">—</span>}
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    </div>}
                </>
            )}

            <p className="border-t pt-4 text-sm text-muted-foreground">
                Showing {filteredJourneys.length} of {journeys.length} active {journeys.length === 1 ? 'journey' : 'journeys'}
            </p>

            {/* Call Sign Update Dialog */}
            <Dialog open={callSignDialogOpen} onOpenChange={setCallSignDialogOpen}>
                <DialogContent className="sm:max-w-[600px]">
                    <DialogHeader>
                        <DialogTitle>Update Call Sign</DialogTitle>
                        <DialogDescription>
                            Select the new call sign for {selectedJourney?.papas?.full_name}&apos;s journey
                        </DialogDescription>
                    </DialogHeader>

                    {/* Movement Call Signs */}
                    <div className="space-y-4 py-4">
                        <div>
                            <h4 className="text-sm font-semibold mb-3 text-muted-foreground">Movement Updates</h4>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                {CALL_SIGNS.filter(cs => cs.category === 'movement').map((callSign) => (
                                    <button
                                        key={callSign.key}
                                        type="button"
                                        disabled={sendingCallSign}
                                        onClick={() => handleUpdateCallSign(callSign.key)}
                                        aria-current={selectedJourney?.status === callSign.key ? 'true' : undefined}
                                        className={cn(
                                            "flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60",
                                            selectedJourney?.status === callSign.key && "ring-2 ring-primary ring-offset-2"
                                        )}
                                    >
                                        <CallSignChip callSign={callSign.key} variant="soft" />
                                        <span className="text-xs text-muted-foreground">{callSign.description}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Incident Call Signs */}
                        <div>
                            <h4 className="text-sm font-semibold mb-3 text-destructive">Emergency / Incident</h4>
                            <div className="grid grid-cols-1 gap-2">
                                {CALL_SIGNS.filter(cs => cs.category === 'incident').map((callSign) => (
                                    <button
                                        key={callSign.key}
                                        type="button"
                                        disabled={sendingCallSign}
                                        onClick={() => handleUpdateCallSign(callSign.key)}
                                        className={cn(
                                            "p-3 rounded-lg border-2 border-destructive/50 transition-all hover:scale-[1.02] flex items-center gap-3 disabled:cursor-wait disabled:opacity-60",
                                            "bg-destructive/10 hover:bg-destructive/20 text-destructive",
                                            selectedJourney?.status === callSign.key && "ring-2 ring-destructive ring-offset-2"
                                        )}
                                    >
                                        <div className="w-3 h-3 rounded-full bg-destructive" />
                                        <div className="text-left">
                                            <span className="font-semibold text-sm block">{callSign.label}</span>
                                            <span className="text-xs">{callSign.description}</span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Set Times Dialog */}
            <Dialog open={setTimesDialogOpen} onOpenChange={setSetTimesDialogOpen} dirty={timesChanged}>
                <DialogContent className="sm:max-w-[420px]">
                    <DialogHeader>
                        <DialogTitle>Set Journey Times</DialogTitle>
                        <DialogDescription>
                            Update ETA and ETD for {selectedJourneyForTimes?.papas?.full_name ?? 'this journey'}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <label htmlFor="ops-monitor-eta" className="text-sm font-medium">ETA — Estimated Time of Arrival</label>
                            <input
                                id="ops-monitor-eta"
                                type="datetime-local"
                                value={timesForm.eta}
                                onChange={(e) => setTimesForm(prev => ({ ...prev, eta: e.target.value }))}
                                className="w-full rounded-md border bg-background px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
                            />
                        </div>
                        <div className="space-y-2">
                            <label htmlFor="ops-monitor-etd" className="text-sm font-medium">ETD — Estimated Time of Departure</label>
                            <input
                                id="ops-monitor-etd"
                                type="datetime-local"
                                value={timesForm.etd}
                                onChange={(e) => setTimesForm(prev => ({ ...prev, etd: e.target.value }))}
                                className="w-full rounded-md border bg-background px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
                            />
                        </div>
                    </div>
                    <div className="flex gap-2 justify-end">
                        <DialogClose>Cancel</DialogClose>
                        <Button type="button" onClick={handleSaveTimes} pending={savingTimes}>
                            Save Times
                        </Button>
                    </div>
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
    )
}
