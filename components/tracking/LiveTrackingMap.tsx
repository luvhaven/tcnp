'use client'

import { useEffect, useState, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import 'leaflet/dist/leaflet.css'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import {
  MapPin, Users, Navigation, Search,
  Wifi, WifiOff, Radio, Battery, Gauge, Signal, ChevronDown, ChevronUp, RefreshCw
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CallSignKey, getCallSignLabel, getCallSignColor, CALL_SIGNS } from '@/lib/constants/call-signs'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useLocationSharing } from '@/hooks/useLocationSharing'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { visibleSharedLocations } from '@/lib/location-visibility'
import { isLocationSharingEnabled } from '@/lib/location-sharing'
import { broadcastStatus } from '@/lib/location-broadcast'
import { FRESHNESS, STALE_MAX_MS, ageLabel, feedDelayed, freshnessOf, seenAt, type Freshness } from '@/lib/location-freshness'

type UserLocation = {
  user_id: string
  full_name: string
  oscar: string
  role: string
  latitude: number
  longitude: number
  accuracy: number
  speed: number | null
  heading: number | null
  battery_level: number | null
  updated_at: string
  papa_name?: string | null
  /** Measured by the server at the moment of the read. */
  age_seconds?: number | null
  /** When the position was reported, on this viewer's clock (lib/location-freshness). */
  seen_at: number
}

type LiveTrackingLeafletProps = {
  center: [number, number]
  locations: UserLocation[]
  getUserStatus: (location: { seen_at?: number }) => { label: string; color: string; fresh: boolean; lastSeen: string }
  getRoleDisplay: (role?: string | null) => { label: string; color: string }
  showTraffic?: boolean
  trafficTileUrl?: string
  emergencyUserIds?: ReadonlySet<string>
  focus?: { userId: string } | null
}

const LiveTrackingLeaflet = dynamic<LiveTrackingLeafletProps>(
  () => import('./LiveTrackingLeaflet'),
  { ssr: false }
)

type Journey = {
  id: string
  status: string
}

/** A journey in Broken Arrow: whose it is, and which officers' pins to ring. */
type Emergency = { id: string; papa: string | null; team: string[] }

// One rule for how fresh a pin is, everywhere on this page: lib/location-freshness.
type StatusCategory = Freshness
type StatusFilter = 'all' | StatusCategory
const STATUS_METADATA = FRESHNESS

const JOURNEY_PHASE_SET = new Set<string>(
  CALL_SIGNS.filter(cs => cs.category === 'movement').map(cs => cs.key)
)

const ROLE_METADATA: Record<string, { label: string; color: string }> = {
  delta_oscar: { label: 'Delta Oscar', color: '#2563EB' },
  tango_oscar: { label: 'Tango Oscar', color: '#059669' },
  alpha_oscar: { label: 'Alpha Oscar', color: '#0F766E' },
  victor_oscar: { label: 'Victor Oscar', color: '#D97706' },
  november_oscar: { label: 'November Oscar', color: '#4338CA' },
  noscar_den: { label: 'November (Den)', color: '#4338CA' },
  head_noscar_den: { label: 'Head, November (Den)', color: '#3730A3' },
  noscar_nest: { label: 'November (Nest)', color: '#4F46E5' },
  head_noscar_nest: { label: 'Head, November (Nest)', color: '#4338CA' },
  captain: { label: 'Captain', color: '#16A34A' },
  vice_captain: { label: 'Vice Captain', color: '#22C55E' },
  head_tango_oscar: { label: 'Head, Tango Oscar', color: '#0EA5E9' },
  head_of_operations: { label: 'Head of Operations', color: '#DB2777' },
  head_of_command: { label: 'Head of Command', color: '#0F172A' },
  command: { label: 'Command', color: '#1D4ED8' },
  admin: { label: 'Admin', color: '#1F2937' },
  dev_admin: { label: 'Dev Admin', color: '#111827' },
  prof: { label: 'Prof', color: '#0F766E' },
  duchess: { label: 'Duchess', color: '#DB2777' },
  viewer: { label: 'Viewer', color: '#6B7280' },
}

const toTitleCase = (value: string) =>
  value.split('_').filter(Boolean).map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ')

const formatRole = (role?: string | null) => {
  if (!role || role === 'unassigned') return 'Unassigned'
  return ROLE_METADATA[role]?.label ?? toTitleCase(role)
}

const getRoleColor = (role?: string | null) =>
  ROLE_METADATA[role ?? '']?.color ?? '#4B5563'

const getRoleDisplayMeta = (role?: string | null) => ({
  label: formatRole(role),
  color: getRoleColor(role)
})

const getCallSignBackgroundClass = (value: string): string => {
  const classes = getCallSignColor(value)
  return classes.split(' ').find(c => c.startsWith('bg-')) ?? 'bg-muted'
}

/** Collapsible accordion section used in the sidebar */
function SidebarSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    // shrink-0: without it the flex column squashes (and clips) sections instead of scrolling the panel.
    <div className="shrink-0 rounded-xl border border-border/60 bg-card shadow-sm overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold hover:bg-muted/50 transition-colors"
      >
        <span>{title}</span>
        {open
          ? <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
          : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </div>
  )
}

/** The browser's geolocation permission, kept current, without requesting a fix. */
function useGeolocationPermission(): PermissionState | 'unknown' {
  const [state, setState] = useState<PermissionState | 'unknown'>('unknown')
  useEffect(() => {
    let permission: PermissionStatus | null = null
    let cancelled = false
    const update = () => { if (!cancelled && permission) setState(permission.state) }
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return
    navigator.permissions.query({ name: 'geolocation' as PermissionName })
      .then(status => { permission = status; update(); status.addEventListener?.('change', update) })
      .catch(() => { /* Some browsers (older iOS) cannot query geolocation. */ })
    return () => { cancelled = true; permission?.removeEventListener?.('change', update) }
  }, [])
  return state
}

export default function LiveTrackingMap({ startListClosed = false }: { startListClosed?: boolean } = {}) {
  const { enabled: sharingEnabled, checked: sharingChecked, pending: sharingPending, error: sharingError, setEnabled: setSharingEnabled } = useLocationSharing()
  const { data: currentUser } = useCurrentUser()
  const supabase = createClient()
  const [storedUserLocations, setUserLocations] = useState<UserLocation[]>([])
  const userLocations = useMemo(() => visibleSharedLocations(storedUserLocations, currentUser?.id, sharingEnabled), [storedUserLocations, currentUser?.id, sharingEnabled])
  const locationRequest = useRef(0)
  const ownUserId = useRef(currentUser?.id)
  const [journeys, setJourneys] = useState<Journey[]>([])
  const [emergencies, setEmergencies] = useState<Emergency[]>([])
  const journeyRequest = useRef(0)
  const [focus, setFocus] = useState<{ userId: string } | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [locationError, setLocationError] = useState<string | null>(null)
  const [journeyError, setJourneyError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  // When the pins were last confirmed by the server, and a local clock so ages
  // and the stale/offline states keep moving even when a read fails.
  const [confirmedAt, setConfirmedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const locationsInFlight = useRef(false)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])
  const [mapCenter] = useState<[number, number]>([6.5244, 3.3792])
  const [isClient, setIsClient] = useState(false)
  // On a phone the map is the page: the officer list starts closed so the
  // map fills the screen, and opens from its button.
  const [sidebarOpen, setSidebarOpen] = useState(() => !startListClosed && (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 1024px)').matches))
  const [showTraffic, setShowTraffic] = useState(false)
  const [trafficAvailable, setTrafficAvailable] = useState<boolean | null>(null)

  // Only one tracker publishes this device's location: the app-wide
  // LocationTracker in the dashboard layout. The map reads the shared sharing
  // state and the browser permission; it never starts a GPS watch of its own.
  // "Broadcasting" needs proof: this officer's own pin updated recently. Sharing
  // switched on is not enough (iOS waits for a tap; Safari may not report).
  const permissionStatus = useGeolocationPermission()
  const ownUpdatedAt = userLocations.find(location => location.user_id === currentUser?.id)?.updated_at
  const broadcast = broadcastStatus({ permission: permissionStatus, ownUpdatedAt })

  useEffect(() => { setIsClient(true) }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/maps/traffic-status', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { available: false })
      .then(result => { if (!cancelled) setTrafficAvailable(result.available === true) })
      .catch(() => { if (!cancelled) setTrafficAvailable(false) })
    return () => { cancelled = true }
  }, [])

  const handleEnableLocation = () => setSharingEnabled(true)

  useEffect(() => {
    // Unique per subscription: a fast remount (navigation, Strict Mode's
    // double effect) must not join a topic the previous run is still tearing down.
    const channelSuffix = Math.random().toString(36).slice(2, 10)
    loadData()
    // Pins refresh on a timer instead of a live feed of user_locations. With
    // dozens of officers sharing, every upload was sent to every open map
    // (each one a realtime message and a reload); uploads arrive at most every
    // 10 seconds anyway, so polling at that pace looks the same. Hidden tabs
    // skip the poll and catch up when shown again.
    const LOCATION_POLL_MS = 10_000
    // A programme changes journeys many times a minute; one read covers a burst.
    let journeyTimer: ReturnType<typeof setTimeout> | null = null
    const journeyChannel = supabase
      .channel(`journeys-realtime-${channelSuffix}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'journeys' }, () => {
        if (journeyTimer) clearTimeout(journeyTimer)
        journeyTimer = setTimeout(() => { void loadJourneys() }, 800)
      })
      .subscribe()
    const interval = setInterval(() => { if (document.visibilityState !== 'hidden') void loadUserLocations({ skipIfBusy: true }) }, LOCATION_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void loadUserLocations()
      // Changes made while the phone slept were not heard.
      void loadJourneys()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      if (journeyTimer) clearTimeout(journeyTimer)
      supabase.removeChannel(journeyChannel)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const loadData = async () => {
    setLoading(true)
    await Promise.all([loadUserLocations(), loadJourneys()])
    setLoading(false)
  }

  const handleManualRefresh = async () => {
    setRefreshing(true)
    const results = await Promise.all([loadUserLocations(), loadJourneys()])
    setRefreshing(false)
    if (results.every(Boolean)) toast.success('Map refreshed')
    else toast.error('Some tracking data could not be refreshed. Last known positions are retained.')
  }

  const loadUserLocations = async (options: { skipIfBusy?: boolean } = {}) => {
    // The timer never stacks reads: on a slow database a second poll would
    // only add load and then be thrown away. A refresh the officer asks for,
    // or a change to their own sharing, always reads again.
    if (options.skipIfBusy && locationsInFlight.current) return true
    locationsInFlight.current = true
    const requestId = ++locationRequest.current
    try {
      const readAt = Date.now()
      let rows: Array<Omit<UserLocation, 'seen_at'>>
      // One request: the pins, their age measured by the server, and the Papa
      // each officer is escorting (live_tracking_snapshot).
      const snapshot = await (supabase as any).rpc('live_tracking_snapshot')
      if (!snapshot.error && Array.isArray(snapshot.data?.locations)) {
        rows = snapshot.data.locations
      } else if (snapshot.error && snapshot.error.code !== 'PGRST202' && snapshot.error.code !== '42883') {
        throw snapshot.error
      } else {
        // Before the snapshot migration is applied: the previous reads.
        rows = await loadLocationsLegacy()
      }

      if (requestId !== locationRequest.current) return true
      const located = rows.map(row => ({ ...row, seen_at: seenAt(row, readAt) }))
      setUserLocations(visibleSharedLocations(located, ownUserId.current, isLocationSharingEnabled()))
      setLocationError(null)
      setConfirmedAt(Date.now())
      setLastUpdated(new Date().toLocaleTimeString())
      return true
    } catch (err) {
      if (requestId !== locationRequest.current) return false
      console.error('Error loading user locations:', err)
      setLocationError('Officer positions could not be refreshed.')
      return false
    } finally {
      locationsInFlight.current = false
    }
  }

  const loadLocationsLegacy = async (): Promise<Array<Omit<UserLocation, 'seen_at'>>> => {
      const { data, error } = await (supabase as any).rpc('get_active_user_locations')
      if (error) throw error

      // Which Papa each officer is escorting right now: every duty officer who
      // has accepted a journey that has set off and is not finished (a Broken
      // Arrow is still an escort).
      const { data: activeJourneys } = await supabase
        .from('journeys')
        .select('papa_id, assigned_duty_officer_id, assigned_do_id, is_deleted, papas:papa_id (title, full_name), journey_duty_officers (user_id, status)')
        .not('status', 'in', '(completed,cancelled,planned,scheduled,planning)')

      // The papas table is stage-scoped by RLS, so the embedded Papa can come
      // back empty for a viewer outside that stage. papas_basic (name and
      // title) is readable by every officer; fill the gaps from it.
      const namelessPapaIds = Array.from(new Set<string>(
        (activeJourneys ?? []).filter((j: any) => j.papa_id && !j.papas?.full_name).map((j: any) => j.papa_id)
      ))
      const basicPapas = new Map<string, { title: string | null; full_name: string }>()
      if (namelessPapaIds.length > 0) {
        const { data: basicRows } = await (supabase as any).from('papas_basic').select('id, title, full_name').in('id', namelessPapaIds)
        for (const row of basicRows ?? []) basicPapas.set(row.id, row)
      }

      const userToPapaMap = new Map<string, string>()
      activeJourneys?.forEach((j: any) => {
        const papaRow = j.papas?.full_name ? j.papas : basicPapas.get(j.papa_id)
        const papa = papaRow?.full_name ? [papaRow.title, papaRow.full_name].filter(Boolean).join(' ') : null
        if (!papa || j.is_deleted) return
        const rows = (j.journey_duty_officers ?? []) as Array<{ user_id: string; status: string | null }>
        const team = rows.filter(d => (d.status ?? 'acknowledged') === 'acknowledged').map(d => d.user_id)
        const lead = j.assigned_duty_officer_id || j.assigned_do_id
        // The lead column counts only when that officer has no team row of their own.
        const legacyLead = lead && !rows.some(d => d.user_id === lead) ? [lead] : []
        for (const id of [...team, ...legacyLead]) if (id) userToPapaMap.set(id, papa)
      })

      return (data || []).map((loc: UserLocation) => ({
        ...loc,
        papa_name: userToPapaMap.get(loc.user_id) || null,
      }))
  }

  useEffect(() => {
    ownUserId.current = currentUser?.id
    if (!currentUser?.id) return
    if (!sharingEnabled) setUserLocations(previous => previous.filter(location => location.user_id !== currentUser.id))
    void loadUserLocations()
  }, [currentUser?.id, sharingEnabled])

  // Journeys that have set off, for the counts, and the few facts needed to
  // point at a Broken Arrow. Names are read only when there is one.
  const loadJourneys = async () => {
    const requestId = ++journeyRequest.current
    try {
      const { data, error } = await supabase
        .from('journeys')
        .select('id, status')
        .not('status', 'in', '(completed,cancelled,planned,scheduled,planning)')
        .or('is_deleted.is.null,is_deleted.eq.false')
      if (error) throw error
      const underWay = (data ?? []) as Journey[]
      const alarmed = underWay.filter(journey => journey.status === 'broken_arrow').map(journey => journey.id)
      let found: Emergency[] = []
      if (alarmed.length > 0) {
        const { data: rows, error: teamError } = await supabase
          .from('journeys')
          .select('id, assigned_duty_officer_id, papas:papa_id (full_name), journey_duty_officers (user_id, status)')
          .in('id', alarmed)
        if (teamError) throw teamError
        found = (rows ?? []).map((row: any) => ({
          id: row.id,
          papa: row.papas?.full_name ?? null,
          team: Array.from(new Set<string>([
            row.assigned_duty_officer_id,
            ...(row.journey_duty_officers ?? []).filter((d: any) => d.status !== 'rejected').map((d: any) => d.user_id),
          ].filter(Boolean))),
        }))
      }
      if (requestId !== journeyRequest.current) return true
      setJourneys(underWay)
      setEmergencies(found)
      setJourneyError(null)
      return true
    } catch (err) {
      if (requestId !== journeyRequest.current) return false
      console.error('Error loading journeys:', (err as any)?.message || err)
      setJourneyError('Journey status could not be refreshed.')
      return false
    }
  }

  const roleCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    userLocations.forEach(loc => { const k = loc.role ?? 'unassigned'; counts[k] = (counts[k] ?? 0) + 1 })
    return counts
  }, [userLocations])

  const roleEntries = useMemo(() => Object.entries(roleCounts).sort((a, b) => b[1] - a[1]), [roleCounts])

  useEffect(() => {
    if (roleFilter === 'all') return
    if (!roleEntries.some(([r]) => r === roleFilter)) setRoleFilter('all')
  }, [roleEntries, roleFilter])

  const roleOptions = useMemo(() => roleEntries.map(([r]) => r), [roleEntries])

  const journeyCallSignList = useMemo(() =>
    journeys.filter(j => JOURNEY_PHASE_SET.has(j.status)),
    [journeys]
  )

  const journeyPhaseCounts = useMemo(() => {
    const counts = CALL_SIGNS.filter(cs => cs.category === 'movement').reduce((acc, cs) => {
      acc[cs.key] = 0; return acc
    }, {} as Record<CallSignKey, number>)
    journeyCallSignList.forEach(j => {
      const key = j.status as CallSignKey
      if (JOURNEY_PHASE_SET.has(key)) counts[key] = (counts[key] ?? 0) + 1
    })
    return counts
  }, [journeyCallSignList])

  const filteredLocations = useMemo<UserLocation[]>(() => {
    const s = searchTerm.toLowerCase()
    return userLocations.filter(loc => {
      const matchesSearch = loc.full_name.toLowerCase().includes(s) ||
        loc.oscar?.toLowerCase().includes(s) ||
        formatRole(loc.role).toLowerCase().includes(s)
      const matchesRole = roleFilter === 'all' || (loc.role ?? 'unassigned') === roleFilter
      const matchesStatus = statusFilter === 'all' || freshnessOf(loc.seen_at, now) === statusFilter
      const hasCoords = loc.latitude && loc.longitude && (loc.latitude !== 0 || loc.longitude !== 0)
      return matchesSearch && matchesRole && matchesStatus && hasCoords
    })
  }, [userLocations, searchTerm, roleFilter, statusFilter, now])

  const getUserStatus = (location: { seen_at?: number }) => {
    // A pin with no known age is never shown as live.
    const seen = location.seen_at ?? now - STALE_MAX_MS
    const cat = freshnessOf(seen, now)
    return {
      label: STATUS_METADATA[cat].label,
      // A real colour: the popup is plain HTML, where a class name paints nothing.
      color: STATUS_METADATA[cat].hex,
      fresh: cat === 'active',
      lastSeen: `${new Date(seen).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} (${ageLabel(seen, now)})`,
    }
  }

  const statusCounts = useMemo<Record<StatusCategory, number>>(() =>
    userLocations.reduce((acc, loc) => {
      const cat = freshnessOf(loc.seen_at, now); acc[cat] = (acc[cat] ?? 0) + 1; return acc
    }, { active: 0, stale: 0, offline: 0 }),
    [userLocations, now]
  )

  const stats = useMemo(() => ({
    journeys: journeyCallSignList.length,
    users: userLocations.length,
    active: statusCounts.active
  }), [statusCounts, userLocations, journeyCallSignList])

  const recentLocations = useMemo(() =>
    [...filteredLocations].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()),
    [filteredLocations]
  )

  const emergencyUserIds = useMemo(() => new Set(emergencies.flatMap(emergency => emergency.team)), [emergencies])

  /** Centre the map on an officer and open the pin, clearing filters that hide it. */
  const showOnMap = (userId: string) => {
    if (!filteredLocations.some(location => location.user_id === userId)) {
      setSearchTerm('')
      setRoleFilter('all')
      setStatusFilter('all')
    }
    // On a phone the list takes most of the screen; the map is what was asked for.
    if (!window.matchMedia('(min-width: 1024px)').matches) setSidebarOpen(false)
    setFocus({ userId })
  }

  // ─── Loading skeleton ────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3 animate-pulse" role="status" aria-label="Loading the map">
        <div className="flex items-center justify-between">
          <div className="space-y-1.5">
            <div className="h-5 w-36 rounded-lg bg-muted" />
            <div className="h-3 w-52 rounded-lg bg-muted" />
          </div>
          <div className="flex gap-2">
            <div className="h-7 w-24 rounded-full bg-muted" />
            <div className="h-7 w-7 rounded-full bg-muted" />
          </div>
        </div>
        <div className="flex flex-1 min-h-0 gap-3">
          <div className="flex-1 rounded-xl bg-muted" />
          <div className="hidden lg:flex lg:w-64 flex-col gap-3">
            <div className="h-36 rounded-xl bg-muted" />
            <div className="h-52 rounded-xl bg-muted" />
            <div className="h-28 rounded-xl bg-muted" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 animate-fade-in large-text:max-lg:overflow-y-auto large-text:max-lg:overflow-x-hidden">
      {(locationError || journeyError) && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{locationError} {locationError && confirmedAt !== null && 'The pins are the last known positions.'} {journeyError} <button type="button" className="underline" onClick={handleManualRefresh}>Retry</button></div>}
      {feedDelayed(confirmedAt, now) && !locationError && (
        <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          Positions are delayed. Last confirmed at {lastUpdated}; pins may have moved since.
        </div>
      )}
      {emergencies.length > 0 && (
        <div role="alert" className="shrink-0 space-y-1 rounded-lg bg-destructive px-3 py-2 text-sm text-destructive-foreground">
          {emergencies.map(emergency => {
            const pin = userLocations.find(location => emergency.team.includes(location.user_id) && location.latitude && location.longitude)
            return (
              <div key={emergency.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 break-words font-semibold">Broken Arrow: {emergency.papa ?? pin?.papa_name ?? 'a Papa'}</p>
                {pin ? (
                  <button type="button" className="min-h-9 rounded px-1 font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive-foreground" onClick={() => showOnMap(pin.user_id)}>
                    Show {pin.full_name} on the map
                  </button>
                ) : <span>No officer on this journey is sharing a position</span>}
              </div>
            )
          })}
        </div>
      )}

      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight sm:text-xl">Live Tracking</h1>
          {lastUpdated && <p className="text-xs text-muted-foreground">Positions confirmed at {lastUpdated}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-full border px-3 py-1.5">
            <Label htmlFor="map-location-sharing" className="text-xs">Share my location</Label>
            <Switch id="map-location-sharing" checked={sharingChecked} onCheckedChange={setSharingEnabled} />
          </div>
          {/* Location sharing indicator */}
          {sharingError ? (
            <span className="text-xs text-destructive" role="alert">{sharingError} <button type="button" className="underline" onClick={() => setSharingEnabled(false)}>Retry</button></span>
          ) : sharingPending ? (
            <span className="text-xs text-muted-foreground" role="status">{sharingChecked ? 'Enabling location sharing…' : 'Hiding your shared location…'}</span>
          ) : !sharingEnabled ? (
            <span className="text-xs text-muted-foreground" role="status">Location sharing is off — your pin is hidden</span>
          ) : broadcast === 'live' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 border border-success/30 px-3 py-1 text-xs font-medium text-success select-none">
              <span className="relative flex h-2 w-2">
                <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-success" />
              </span>
              Broadcasting location
            </span>
          ) : broadcast === 'blocked' ? (
            <button
              onClick={handleEnableLocation}
              className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 border border-destructive/30 px-3 py-1 text-xs font-medium text-destructive hover:bg-destructive/20 transition-colors"
            >
              <WifiOff className="h-3 w-3" />
              Location blocked — tap to fix
            </button>
          ) : broadcast === 'finding' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground" role="status">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Finding your location…
            </span>
          ) : (
            // The app-wide tracker asks for location on the next tap (iOS needs a
            // real gesture), so tapping here is enough to bring up the prompt.
            <button
              type="button"
              onClick={handleEnableLocation}
              className="inline-flex items-center gap-1.5 rounded-full bg-warning/10 border border-warning/40 px-3 py-1 text-xs font-medium text-warning hover:bg-warning/20 transition-colors"
            >
              <Wifi className="h-3 w-3" />
              Waiting for location — tap to allow
            </button>
          )}

          {/* Stat pills */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              <span className="font-semibold text-success">{stats.active}</span>
              <span className="text-muted-foreground">active</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1">
              <Navigation className="h-3 w-3 text-warning" aria-hidden="true" />
              <span className="font-semibold text-foreground">{stats.journeys}</span>
              <span className="text-muted-foreground">journeys</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1">
              <Users className="h-3 w-3 text-primary" />
              <span className="font-semibold text-primary">{stats.users}</span>
              <span className="text-muted-foreground">tracked</span>
            </span>
          </div>

          {/* Traffic toggle */}
          <Button
            type="button"
            variant={showTraffic ? 'default' : 'outline'}
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => {
              if (!trafficAvailable) {
                toast.info('Live traffic is temporarily unavailable. Map tracking remains active.')
                return
              }
              setShowTraffic(v => !v)
            }}
            aria-pressed={showTraffic}
            disabled={trafficAvailable === null}
            title={trafficAvailable === false ? 'Live traffic is not configured' : 'Toggle live TomTom traffic'}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Traffic
          </Button>

          {/* Refresh */}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={handleManualRefresh}
            aria-label="Refresh map"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          </Button>

          {/* Sidebar toggle */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setSidebarOpen(v => !v)}
            aria-expanded={sidebarOpen}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            {sidebarOpen ? 'Hide officers' : 'Show officers'}
          </Button>
        </div>
      </div>

      {/* ── Map + sidebar layout ─────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 flex-col gap-3 lg:flex-row">

        {/* Map column */}
        <div className={cn(
          'min-w-0 transition-all duration-300 ease-in-out',
          // On phones the panel stacks below the map, so give the map a fixed share and let the panel scroll.
          sidebarOpen ? 'h-[42dvh] min-h-[max(260px,13.5rem)] shrink-0 lg:h-auto lg:min-h-0 lg:shrink lg:flex-[0.74]' : 'flex-1 min-h-[300px]'
        )}>
          <Card className="flex flex-col h-full overflow-hidden shadow-lg border border-border/70">
            <CardContent className="flex-1 p-0 relative min-h-0 lg:min-h-[360px]">
              <div className="absolute inset-0">
                {isClient && (
                  <ErrorBoundary fallback={
                    <div className="flex items-center justify-center h-full bg-muted/50 rounded-lg">
                      <div className="text-center space-y-2 p-6">
                        <MapPin className="h-8 w-8 text-muted-foreground mx-auto" />
                        <p className="text-sm font-medium">Map display issue</p>
                        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Reload Map</Button>
                      </div>
                    </div>
                  }>
                    <LiveTrackingLeaflet
                      center={mapCenter}
                      locations={filteredLocations}
                      getUserStatus={getUserStatus}
                      getRoleDisplay={getRoleDisplayMeta}
                      showTraffic={showTraffic}
                      trafficTileUrl="/api/maps/traffic/{z}/{x}/{y}"
                      emergencyUserIds={emergencyUserIds}
                      focus={focus}
                    />
                  </ErrorBoundary>
                )}
              </div>

              {/* Empty state */}
              {filteredLocations.length === 0 && !locationError && (
                <div role="status" className="absolute bottom-16 left-3 right-16 z-[450] flex max-w-sm items-start gap-2 rounded-lg border border-border bg-background/95 p-3 shadow-sm pointer-events-none">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-semibold">No matching locations</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      The map is ready to explore. Check your filters or ask your team to enable location sharing.
                    </p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Sidebar column */}
        <div
          className={cn(
            'flex-1 min-h-0 lg:flex-[0.26] large-text:max-lg:min-h-56 w-full lg:w-auto flex flex-col gap-3 overflow-y-auto overscroll-contain large-text:max-lg:overscroll-auto pb-2 transition-all duration-300 ease-in-out [-webkit-overflow-scrolling:touch]',
            sidebarOpen ? 'min-w-[240px] opacity-100' : 'hidden lg:flex invisible pointer-events-none opacity-0 lg:max-w-0 lg:min-w-0 lg:overflow-hidden'
          )}
          style={{ willChange: 'opacity, max-width' }}
        >

          {/* Filters */}
          <SidebarSection title="Filters" defaultOpen>
            <div className="flex flex-col gap-3 pt-1">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Name, Oscar or role"
                  aria-label="Find an officer by name, Oscar or role"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="pl-9 h-10 text-base sm:h-8 sm:text-sm"
                />
              </div>

              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="h-8 text-sm" aria-label="Filter by role">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Roles</SelectItem>
                  {roleOptions.map(role => (
                    <SelectItem key={role} value={role}>
                      {formatRole(role)}{roleCounts[role] ? ` (${roleCounts[role]})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Status pills */}
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'active', 'stale', 'offline'] as StatusFilter[]).map(key => {
                  const count = key === 'all' ? userLocations.length : statusCounts[key as StatusCategory]
                  const dot = key !== 'all' ? STATUS_METADATA[key as StatusCategory].colorClass : null
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={statusFilter === key}
                      onClick={() => setStatusFilter(key)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border transition-colors',
                        statusFilter === key
                          ? 'bg-foreground text-background border-foreground'
                          : 'bg-muted/50 text-muted-foreground border-border hover:bg-muted'
                      )}
                    >
                      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dot)} />}
                      {key === 'all' ? 'All' : STATUS_METADATA[key as StatusCategory].label}
                      <span className="rounded-full bg-black/10 dark:bg-white/10 px-1 py-0.5 text-xs font-semibold">{count}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </SidebarSection>

          {/* Team Snapshot */}
          <SidebarSection title={`Officers (${recentLocations.length})`} defaultOpen>
            {recentLocations.length === 0 ? (
              <p className="text-xs text-muted-foreground pt-1">No matching officers yet.</p>
            ) : (
              <div className="flex flex-col gap-2 pt-1">
                {recentLocations.map(loc => {
                  const cat = freshnessOf(loc.seen_at, now)
                  const meta = STATUS_METADATA[cat]
                  const speedKmh = loc.speed != null && loc.speed > 0 ? `${Math.round(loc.speed * 3.6)} km/h` : null
                  const accuracy = Number.isFinite(loc.accuracy) ? `±${Math.round(loc.accuracy)}m` : null
                  const battery = loc.battery_level != null ? `${Math.round(loc.battery_level)}%` : null

                  return (
                    <div key={loc.user_id} className={cn('relative rounded-lg border border-border/60 bg-card p-3 shadow-sm transition-colors hover:bg-muted/50', emergencyUserIds.has(loc.user_id) && 'border-destructive')}>
                      {/* The whole card is the button; its text stays readable to a screen reader. */}
                      <button
                        type="button"
                        className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Show ${loc.full_name} on the map`}
                        onClick={() => showOnMap(loc.user_id)}
                      />
                      <div className={cn('absolute left-0 top-0 bottom-0 w-1 rounded-l-lg', meta.colorClass)} />
                      <div className="pl-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{loc.full_name}</p>
                            <p className="text-xs text-muted-foreground truncate">
                              {formatRole(loc.role)}{loc.oscar ? ` · ${loc.oscar}` : ''}
                            </p>
                            {loc.papa_name && (
                              <p className="text-xs mt-0.5 font-medium text-info">With {loc.papa_name}</p>
                            )}
                          </div>
                          {/* Coloured by freshness, like the stripe and the pin, not by role. */}
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs font-semibold">
                            <span className={cn('h-1.5 w-1.5 rounded-full', meta.colorClass)} aria-hidden="true" />
                            {meta.label}
                          </span>
                        </div>

                        {(speedKmh || accuracy || battery) && (
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {speedKmh && <span className="flex items-center gap-1"><Gauge className="h-3 w-3" />{speedKmh}</span>}
                            {accuracy && <span className="flex items-center gap-1"><Signal className="h-3 w-3" />{accuracy}</span>}
                            {battery && <span className="flex items-center gap-1"><Battery className="h-3 w-3" />{battery}</span>}
                          </div>
                        )}

                        <p className="mt-1.5 text-xs text-muted-foreground">
                          {cat === 'active' ? `Updated ${ageLabel(loc.seen_at, now)}` : `Last seen ${new Date(loc.seen_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${ageLabel(loc.seen_at, now)}`}
                        </p>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </SidebarSection>

          {/* Active Roles */}
          {roleEntries.length > 0 && (
            <SidebarSection title="Active Roles" defaultOpen={false}>
              <div className="flex flex-wrap gap-2 pt-1">
                {roleEntries.map(([role, count]) => {
                  const display = getRoleDisplayMeta(role === 'unassigned' ? null : role)
                  return (
                    <span
                      key={role}
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-white shadow-sm"
                      style={{ backgroundColor: display.color }}
                    >
                      {display.label}
                      <span className="rounded-full bg-black/20 px-1.5 py-0.5 text-xs">{count}</span>
                    </span>
                  )
                })}
              </div>
            </SidebarSection>
          )}

          {/* Journey Call Signs */}
          <SidebarSection title="Journey Call Signs" defaultOpen={false}>
            <div className="flex flex-wrap gap-2 pt-1">
              {CALL_SIGNS.filter(cs => cs.category === 'movement').map(cs => {
                const label = getCallSignLabel(cs.key)
                const bgClass = getCallSignBackgroundClass(cs.key)
                const count = journeyPhaseCounts[cs.key] ?? 0
                return (
                  <div key={cs.key} className="flex items-center gap-1.5">
                    <div className={cn('w-2.5 h-2.5 rounded-full', bgClass)} />
                    <span className="text-xs text-muted-foreground">{label}{count > 0 ? ` (${count})` : ''}</span>
                  </div>
                )
              })}
            </div>
          </SidebarSection>

          {/* Status Legend */}
          <SidebarSection title="Status Legend" defaultOpen={false}>
            <div className="flex flex-col gap-2 pt-1">
              {Object.entries(STATUS_METADATA).map(([key, meta]) => (
                <div key={key} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={cn('w-2.5 h-2.5 rounded-full', meta.colorClass)} />
                    <span className="text-xs font-medium">{meta.label}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {meta.range}
                  </span>
                </div>
              ))}
            </div>
          </SidebarSection>

          {/* Traffic legend */}
          {showTraffic && (
            <SidebarSection title="Traffic Conditions" defaultOpen>
              <div className="flex flex-col gap-2 pt-1">
                {[
                  { color: '#00b200', label: 'Free flow', desc: 'Road clear' },
                  { color: '#92b300', label: 'Mostly free', desc: 'Minor slowdowns' },
                  { color: '#ffd700', label: 'Moderate', desc: 'Noticeable delay' },
                  { color: '#ff8c00', label: 'Heavy', desc: 'Significant congestion' },
                  { color: '#cc0000', label: 'Very heavy', desc: 'Severe slowdown' },
                  { color: '#4a0000', label: 'Standstill', desc: 'Near-stationary' },
                ].map(({ color, label, desc }) => (
                  <div key={label} className="flex items-center gap-2.5">
                    <div className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: color }} />
                    <span className="text-xs font-semibold">{label}</span>
                    <span className="text-xs text-muted-foreground">{desc}</span>
                  </div>
                ))}
                <p className="mt-1 text-xs text-muted-foreground border-t pt-1.5">Powered by TomTom</p>
              </div>
            </SidebarSection>
          )}

        </div>
      </div>
    </div>
  )
}
