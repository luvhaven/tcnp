'use client'

import { useEffect, useState, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import 'leaflet/dist/leaflet.css'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { AlertTriangle, Check, ChevronDown, ChevronUp, RefreshCw, Search, TrafficCone, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CallSignKey, getCallSignLabel, CALL_SIGNS } from '@/lib/constants/call-signs'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { CallSignGlyph } from '@/components/route/CallSignGlyph'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { PageHood } from '@/components/route/PageHood'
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
  getRoleDisplay: (role?: string | null) => { label: string }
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

const ROLE_LABELS: Record<string, string> = {
  delta_oscar: 'Delta Oscar',
  tango_oscar: 'Tango Oscar',
  alpha_oscar: 'Alpha Oscar',
  victor_oscar: 'Victor Oscar',
  november_oscar: 'November Oscar',
  noscar_den: 'November (Den)',
  head_noscar_den: 'Head, November (Den)',
  noscar_nest: 'November (Nest)',
  head_noscar_nest: 'Head, November (Nest)',
  captain: 'Captain',
  vice_captain: 'Vice Captain',
  head_tango_oscar: 'Head, Tango Oscar',
  head_of_operations: 'Head of Operations',
  head_of_command: 'Head of Command',
  command: 'Command',
  admin: 'Admin',
  dev_admin: 'Dev Admin',
  prof: 'Prof',
  duchess: 'Duchess',
  viewer: 'Viewer',
}

const toTitleCase = (value: string) =>
  value.split('_').filter(Boolean).map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ')

const formatRole = (role?: string | null) => {
  if (!role || role === 'unassigned') return 'Unassigned'
  return ROLE_LABELS[role] ?? toTitleCase(role)
}

const getRoleDisplayMeta = (role?: string | null) => ({ label: formatRole(role) })

/** A part of the panel that folds away. */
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
    <div className="shrink-0 overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="flex min-h-12 w-full items-center justify-between gap-2 px-3.5 text-left text-[1.0625rem] font-extrabold leading-[1.375rem] hover:bg-muted/50 focus-visible:outline-offset-[-3px]"
      >
        <span className="min-w-0 break-words">{title}</span>
        {open
          ? <ChevronUp className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          : <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>
      {open && <div className="px-3.5 pb-3.5">{children}</div>}
    </div>
  )
}

/** The colour of the pin on the map. The word always stands beside it. */
const FreshnessDot = ({ state }: { state: StatusCategory }) => (
  <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', STATUS_METADATA[state].colorClass)} aria-hidden="true" />
)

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

export default function LiveTrackingMap({ startListClosed = false, hood = false }: {
  startListClosed?: boolean
  /** On its own page the map draws the title strip, because only it knows whether it is live. */
  hood?: boolean
} = {}) {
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

  const delayed = feedDelayed(confirmedAt, now)
  const troubled = Boolean(locationError) || delayed
  const officerCount = `${stats.users} ${stats.users === 1 ? 'officer' : 'officers'}`
  const title = hood && (
    <PageHood
      title="Live map"
      badge={(
        <span className={cn('inline-flex items-center gap-2 text-row font-normal', troubled ? 'text-warning-text' : 'text-muted-foreground')}>
          <span className={cn('h-2 w-2 shrink-0 rounded-full', troubled ? 'bg-warning-text' : loading ? 'bg-input' : 'bg-success-text')} aria-hidden="true" />
          <span>
            {loading ? 'Loading' : locationError ? 'Not updating' : delayed ? 'Delayed' : 'Live'}
            {!loading && <span className="hidden nav:inline">, {officerCount}</span>}
          </span>
        </span>
      )}
    />
  )

  // ─── Loading skeleton ────────────────────────────────────────────────────
  if (loading) {
    return (
      <>
        {title}
        <div className="flex h-full min-h-0 flex-col gap-2" role="status" aria-label="Loading the map">
          <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-3 nav:px-0">
            <div className="skeleton h-9 w-44 rounded-md" />
            <div className="skeleton h-11 w-28 rounded-md" />
          </div>
          <div className="flex min-h-0 flex-1 gap-3">
            <div className="skeleton flex-1 nav:rounded-xl" />
            {!startListClosed && <div className="skeleton hidden rounded-xl lg:block lg:w-72" />}
          </div>
        </div>
      </>
    )
  }

  const notice = 'flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 bg-warning-wash px-3.5 py-2 text-row font-normal nav:rounded-lg'

  return (
    <>
    {title}
    {/* On a phone the page scrolls once larger words, or Broken Arrow, need more room than the screen has. */}
    <div className="flex h-full min-h-0 flex-col gap-2 max-lg:overflow-y-auto max-lg:overflow-x-hidden">
      {(locationError || journeyError) && (
        <div role="alert" className={notice}>
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <p className="min-w-0 flex-[1_1_12rem]">{locationError} {locationError && confirmedAt !== null && 'The pins are the last known positions.'} {journeyError}</p>
          <Button type="button" variant="outline" size="sm" onClick={handleManualRefresh} pending={refreshing}>Retry</Button>
        </div>
      )}
      {delayed && !locationError && (
        <div role="status" className={notice}>
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <p className="min-w-0 flex-1">Positions are delayed. Last confirmed at {lastUpdated}; pins may have moved since.</p>
        </div>
      )}
      {emergencies.length > 0 && (
        <div role="alert" className="shrink-0 bg-destructive px-3.5 py-2 text-row font-normal text-destructive-foreground nav:rounded-lg">
          {emergencies.map(emergency => {
            const pin = userLocations.find(location => emergency.team.includes(location.user_id) && location.latitude && location.longitude)
            return (
              <div key={emergency.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
                <p className="flex min-w-0 items-center gap-2.5 font-bold"><CallSignGlyph sign="broken_arrow" white /><span className="min-w-0 break-words">Broken Arrow: {emergency.papa ?? pin?.papa_name ?? 'a Papa'}</span></p>
                {pin ? (
                  <button type="button" className="min-h-11 text-left font-bold underline underline-offset-4 focus-visible:outline-destructive-foreground" onClick={() => showOnMap(pin.user_id)}>
                    Show {pin.full_name} on the map
                  </button>
                ) : <span>No officer on this journey is sharing a position</span>}
              </div>
            )
          })}
        </div>
      )}

      {/* ── What this phone sends, and the map's own controls ───────────── */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-1.5 nav:px-0 nav:pt-0">
        <div className="flex min-h-11 min-w-0 items-center gap-2.5">
          <Switch id="map-location-sharing" checked={sharingChecked} onCheckedChange={setSharingEnabled} />
          <div className="min-w-0">
            <Label htmlFor="map-location-sharing">Share my location</Label>
            {sharingPending ? (
              <p className="text-caption text-muted-foreground" role="status">{sharingChecked ? 'Enabling location sharing…' : 'Hiding your shared location…'}</p>
            ) : sharingError ? null : !sharingEnabled ? (
              <p className="text-caption text-muted-foreground" role="status">Off. Your pin is hidden</p>
            ) : broadcast === 'live' ? (
              <p className="flex items-center gap-1 text-caption text-muted-foreground">
                <Check className="h-4 w-4 shrink-0 text-success-text" aria-hidden="true" />
                On the map now
              </p>
            ) : broadcast === 'finding' ? (
              <p className="text-caption text-muted-foreground" role="status">Finding your location…</p>
            ) : null}
          </div>
        </div>

        {/* One line of facts on its own page, where there is room. */}
        {hood && (
          <p className="hidden min-w-0 flex-1 text-caption tabular-nums text-muted-foreground xl:block">
            {stats.active} of {officerCount} active, {stats.journeys} {stats.journeys === 1 ? 'journey' : 'journeys'} under way{lastUpdated && `. Positions confirmed at ${lastUpdated}`}
          </p>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant={showTraffic ? 'dark' : 'outline'}
            className="max-sm:w-11 max-sm:px-0"
            onClick={() => {
              if (!trafficAvailable) {
                toast.info('Live traffic is temporarily unavailable. Map tracking remains active.')
                return
              }
              setShowTraffic(v => !v)
            }}
            aria-pressed={showTraffic}
            aria-label="Traffic"
            disabled={trafficAvailable === null}
            title={trafficAvailable === false ? 'Live traffic is not configured' : 'Show live traffic'}
          >
            <TrafficCone aria-hidden="true" />
            <span className="max-sm:hidden">Traffic</span>
          </Button>
          <Button type="button" variant="outline" size="icon" onClick={handleManualRefresh} aria-label="Refresh map" title="Refresh map">
            <RefreshCw className={cn(refreshing && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant={sidebarOpen ? 'dark' : 'outline'}
            className="max-sm:w-11 max-sm:px-0"
            onClick={() => setSidebarOpen(v => !v)}
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? 'Hide officers' : 'Show officers'}
          >
            <Users aria-hidden="true" />
            <span className="max-sm:hidden">Officers</span>
          </Button>
        </div>

        {/* In a pane there is no title strip to say the map is live. */}
        {!hood && lastUpdated && <p className="w-full text-caption tabular-nums text-muted-foreground">Positions confirmed at {lastUpdated}</p>}

        {/* Something to put right takes a line of its own. */}
        {sharingError ? (
          <p className="flex w-full flex-wrap items-center gap-x-2.5 text-caption font-semibold text-warning-text" role="alert">
            <span className="min-w-0">{sharingError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setSharingEnabled(false)}>Retry</Button>
          </p>
        ) : sharingPending || !sharingEnabled || broadcast === 'live' || broadcast === 'finding' ? null : broadcast === 'blocked' ? (
          <button type="button" onClick={handleEnableLocation} className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-warning-wash px-3.5 text-left text-caption font-semibold text-warning-text sm:w-auto">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            Location blocked — tap to fix
          </button>
        ) : (
          // The app-wide tracker asks for location on the next tap (iOS needs a
          // real gesture), so tapping here is enough to bring up the prompt.
          <button type="button" onClick={handleEnableLocation} className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-warning-wash px-3.5 text-left text-caption font-semibold text-warning-text sm:w-auto">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            Waiting for location — tap to allow
          </button>
        )}
      </div>

      {/* ── Map + officers ──────────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">

        {/* Map column */}
        <div className={cn(
          'min-w-0',
          // On phones the panel stacks below the map, so give the map a fixed share and let the panel scroll.
          // 13.75rem is the least that holds the four map buttons above each other, at every text size.
          sidebarOpen ? 'h-[calc(var(--app-h)*0.42)] min-h-[13.75rem] shrink-0 lg:h-auto lg:min-h-0 lg:shrink lg:flex-[0.74]' : 'min-h-[13.75rem] flex-1'
        )}>
          <div className="isolate flex h-full flex-col overflow-hidden bg-card text-card-foreground nav:rounded-xl">
            <CardContent className="relative min-h-0 flex-1 p-0">
              <div className="absolute inset-0">
                {isClient && (
                  <ErrorBoundary fallback={
                    <RoadMessage state="failed" title="The map could not be drawn" action={<Button type="button" variant="outline" onClick={() => window.location.reload()}>Reload the page</Button>}>
                      The officers are still listed beside it.
                    </RoadMessage>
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
                // Between the zoom control and the map buttons. An open list on a phone gives the reason itself.
                <div role="status" className="pointer-events-none absolute bottom-12 left-16 right-16 z-[450] max-w-sm rounded-lg border border-border bg-card p-3">
                  <p className="text-row">{userLocations.length === 0 ? 'Nobody is on the map yet' : 'No officer matches'}</p>
                  <p className={cn('mt-0.5 text-caption text-muted-foreground', sidebarOpen && 'max-lg:hidden')}>
                    {userLocations.length === 0 ? 'Officers appear here once they share their location.' : 'Change the filters to see the others.'}
                  </p>
                </div>
              )}
            </CardContent>
          </div>
        </div>

        {/* Officers and filters */}
        <div
          className={cn(
            'flex w-full flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3 pb-2 [-webkit-overflow-scrolling:touch] nav:px-0 max-lg:min-h-32 large-text:max-lg:min-h-56 large-text:max-lg:overscroll-auto lg:min-h-0 lg:w-auto lg:flex-[0.26]',
            sidebarOpen ? 'lg:min-w-[17rem]' : 'hidden'
          )}
        >
          {/* Officers first: finding a person is what this list is for. */}
          <SidebarSection title={`Officers ${recentLocations.length}`} defaultOpen>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden="true" />
              <Input
                type="search"
                placeholder="Name, Oscar or role"
                aria-label="Find an officer by name, Oscar or role"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="pl-11"
              />
            </div>
            {hood && lastUpdated && <p className="mt-2 text-caption tabular-nums text-muted-foreground xl:hidden">Positions confirmed at {lastUpdated}</p>}
            {recentLocations.length === 0 ? (
              <p className="pt-3 text-caption text-muted-foreground">{userLocations.length === 0 ? 'Nobody is sharing a location.' : 'No officer matches the search and filters.'}</p>
            ) : (
              <ul className="-mx-3.5 mt-2">
                {recentLocations.map(loc => {
                  const cat = freshnessOf(loc.seen_at, now)
                  const facts = [
                    loc.speed != null && loc.speed > 0 ? `${Math.round(loc.speed * 3.6)} km/h` : null,
                    Number.isFinite(loc.accuracy) ? `within ${Math.round(loc.accuracy)} m` : null,
                    loc.battery_level != null ? `battery ${Math.round(loc.battery_level)}%` : null,
                  ].filter(Boolean).join(', ')

                  return (
                    <li key={loc.user_id} className="relative px-3.5 py-2.5 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border hover:bg-muted/50">
                      {/* The whole row is the button; its text stays readable to a screen reader. */}
                      <button
                        type="button"
                        className="absolute inset-0 z-10 focus-visible:outline-offset-[-3px]"
                        aria-label={`Show ${loc.full_name} on the map`}
                        onClick={() => showOnMap(loc.user_id)}
                      />
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 break-words text-row">{loc.full_name}</p>
                        <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-caption font-semibold', cat !== 'active' && 'text-warning-text')}>
                          <FreshnessDot state={cat} />
                          {STATUS_METADATA[cat].label}
                        </span>
                      </div>
                      {emergencyUserIds.has(loc.user_id) && <p className="my-0.5 flex items-center gap-2 text-caption font-bold text-destructive-text"><CallSignGlyph sign="broken_arrow" width={34} />Broken Arrow</p>}
                      {loc.papa_name && <p className="break-words text-caption font-semibold">With {loc.papa_name}</p>}
                      <p className="break-words text-caption text-muted-foreground">
                        {formatRole(loc.role)}{loc.oscar ? `, ${loc.oscar}` : ''}
                      </p>
                      <p className="text-caption tabular-nums text-muted-foreground">
                        {cat === 'active' ? `Updated ${ageLabel(loc.seen_at, now)}` : `Last seen ${new Date(loc.seen_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, ${ageLabel(loc.seen_at, now)}`}
                        {facts && <span className="block">{facts.charAt(0).toUpperCase() + facts.slice(1)}</span>}
                      </p>
                    </li>
                  )
                })}
              </ul>
            )}
          </SidebarSection>

          <SidebarSection title={roleFilter !== 'all' || statusFilter !== 'all' ? 'Filters on' : 'Filters'} defaultOpen={false}>
            <div className="flex flex-col gap-3">
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger aria-label="Filter by role">
                  <SelectValue placeholder="All roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {roleOptions.map(role => (
                    <SelectItem key={role} value={role}>
                      {formatRole(role)}{roleCounts[role] ? ` (${roleCounts[role]})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* How old a position may be. The marks are the ones on the map. */}
              <div role="group" aria-label="Filter by last position" className="grid grid-cols-1 gap-2">
                {(['all', 'active', 'stale', 'offline'] as StatusFilter[]).map(key => {
                  const chosen = statusFilter === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => setStatusFilter(key)}
                      className={cn(
                        'flex min-h-11 items-center gap-2.5 rounded-md border-[1.5px] px-3 text-left text-caption font-semibold',
                        chosen ? 'border-foreground bg-muted' : 'border-input hover:bg-muted'
                      )}
                    >
                      {key !== 'all' && <FreshnessDot state={key} />}
                      <span className="min-w-0 flex-1">
                        {key === 'all' ? 'All' : STATUS_METADATA[key].label}
                        {key !== 'all' && <span className="font-normal text-muted-foreground"> {STATUS_METADATA[key].range}</span>}
                      </span>
                      <span className="tabular-nums">{key === 'all' ? userLocations.length : statusCounts[key]}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </SidebarSection>

          {roleEntries.length > 0 && (
            <SidebarSection title="Roles on the map" defaultOpen={false}>
              <ul className="space-y-1.5 text-caption">
                {roleEntries.map(([role, count]) => (
                  <li key={role} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words">{formatRole(role)}</span>
                    <span className="font-semibold tabular-nums">{count}</span>
                  </li>
                ))}
              </ul>
            </SidebarSection>
          )}

          <SidebarSection title={`Journeys under way ${stats.journeys}`} defaultOpen={false}>
            <ul className="space-y-2 text-caption">
              {CALL_SIGNS.filter(cs => cs.category === 'movement').map(cs => (
                <li key={cs.key} className="flex items-center gap-2.5">
                  <CallSignGlyph sign={cs.key} width={34} />
                  <span className="min-w-0 flex-1">{getCallSignLabel(cs.key)}</span>
                  <span className={cn('tabular-nums', journeyPhaseCounts[cs.key] ? 'font-semibold' : 'text-muted-foreground')}>{journeyPhaseCounts[cs.key] ?? 0}</span>
                </li>
              ))}
            </ul>
          </SidebarSection>

          {/* The colours are TomTom's own: they have to match the picture it sends. */}
          {showTraffic && (
            <SidebarSection title="Traffic" defaultOpen>
              <ul className="space-y-2 text-caption">
                {[
                  { color: '#00b200', label: 'Free flow', desc: 'Road clear' },
                  { color: '#92b300', label: 'Mostly free', desc: 'Minor slowdowns' },
                  { color: '#ffd700', label: 'Moderate', desc: 'Noticeable delay' },
                  { color: '#ff8c00', label: 'Heavy', desc: 'Significant congestion' },
                  { color: '#cc0000', label: 'Very heavy', desc: 'Severe slowdown' },
                  { color: '#4a0000', label: 'Standstill', desc: 'Near-stationary' },
                ].map(({ color, label, desc }) => (
                  <li key={label} className="flex items-baseline gap-2.5">
                    <span className="h-1.5 w-6 shrink-0 self-center rounded-sm ring-1 ring-border" style={{ backgroundColor: color }} aria-hidden="true" />
                    <span className="font-semibold">{label}</span>
                    <span className="min-w-0 text-muted-foreground">{desc}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-caption text-muted-foreground">Traffic by TomTom</p>
            </SidebarSection>
          )}
        </div>
      </div>
    </div>
    </>
  )
}
