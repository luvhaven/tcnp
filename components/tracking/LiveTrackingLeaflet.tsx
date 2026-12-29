'use client'

import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { detachTileLayer } from '@/lib/maps/tile-layer-detach'
import { DARK_TILE_FILTER, STREET_TILE_SOURCES, type TileSource } from '@/lib/maps/basemap-sources'
import 'leaflet/dist/leaflet.css'
import { toast } from 'sonner'
import { Layers, Locate, Maximize, Minimize, WifiOff } from 'lucide-react'
import { useLocationSharing } from '@/hooks/useLocationSharing'
import { createLocationSharingGuard } from '@/lib/location-sharing'
import { updatePin, type PinView } from './pin-updates'

export type LiveTrackingLeafletLocation = {
  user_id: string
  full_name: string
  oscar: string
  role?: string | null
  latitude: number
  longitude: number
  accuracy: number
  speed: number | null
  battery_level: number | null
  updated_at: string
  papa_name?: string | null
  /** When the position was reported, on this viewer's clock. */
  seen_at?: number
}

/** How fresh a pin is, decided in one place (lib/location-freshness). */
export type PinStatus = { label: string; color: string; fresh: boolean; lastSeen: string }

export type LiveTrackingLeafletProps = {
  center: [number, number]
  locations: LiveTrackingLeafletLocation[]
  getUserStatus: (location: LiveTrackingLeafletLocation) => PinStatus
  getRoleDisplay: (role?: string | null) => { label: string; color: string }
  /** Show TomTom traffic flow overlay */
  showTraffic?: boolean
  /** Same-origin traffic tile URL; the TomTom key remains server-side. */
  trafficTileUrl?: string
  /** Officers on a journey in Broken Arrow; their pins carry a red ring. */
  emergencyUserIds?: ReadonlySet<string>
  /** Go to this officer's pin and open it. A new object asks again. */
  focus?: { userId: string } | null
}

// Using completely native SVG DivIcons to guarantee offline/PWA rendering without cross-origin image blockades.

const escapeHtml = (value: string) =>
  value.replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  }[char] as string))

const buildPopupContent = (
  location: LiveTrackingLeafletLocation,
  status: PinStatus,
  roleDisplay: { label: string; color: string },
  inEmergency: boolean
) => {
  const name = escapeHtml(location.full_name)
  const oscar = escapeHtml(location.oscar || 'Unknown')
  const statusLabel = escapeHtml(status.label)
  const roleLabel = escapeHtml(roleDisplay.label)
  const papaName = location.papa_name ? escapeHtml(location.papa_name) : null
  // papa_name is set only for an officer on the duty team of a journey that is
  // under way, so it alone marks them as that Papa's DO right now, whatever
  // their own unit or Oscar is.
  const titleDisplay = papaName ? `${name} - ${papaName}` : name
  const papaLine = papaName
    ? `<p style="font-size:max(11px,.6875rem);color:#2563EB;font-weight:600;margin:2px 0 6px">DO for ${papaName}</p>`
    : ''

  const speedLine =
    location.speed !== null && location.speed !== undefined
      ? `<p style="font-size:max(11px,.6875rem);color:#666;margin:4px 0 0">Speed: ${Math.round(location.speed * 3.6)} km/h</p>`
      : `<p style="font-size:max(11px,.6875rem);color:#999;margin:4px 0 0">Speed: N/A</p>`

  let batteryLine = ''
  if (location.battery_level !== null && location.battery_level !== undefined) {
    const lvl = location.battery_level
    const col = lvl <= 20 ? '#EF4444' : lvl <= 50 ? '#F59E0B' : '#22C55E'
    batteryLine = `<p style="font-size:.75rem;font-weight:600;color:${col};margin:6px 0 0">Battery: ${lvl}%</p>`
  } else {
    batteryLine = `<p style="font-size:max(11px,.6875rem);color:#999;margin:6px 0 0">Battery: N/A</p>`
  }

  const latNum = Number(location.latitude)
  const lngNum = Number(location.longitude)
  const latDisplay = Number.isFinite(latNum) ? latNum.toFixed(5) : 'N/A'
  const lngDisplay = Number.isFinite(lngNum) ? lngNum.toFixed(5) : 'N/A'
  const seenLine = `${status.fresh ? 'Updated' : 'Last seen'}: ${escapeHtml(status.lastSeen)}`

  return `
    <div style="min-width:220px">
      <p style="font-weight:700;font-size:.875rem;margin-bottom:2px">${titleDisplay}</p>
      <p style="font-size:.75rem;color:#444;margin:0 0 4px">${oscar}</p>
      ${papaLine}
      ${inEmergency ? '<p style="font-size:.75rem;font-weight:700;color:#b91c1c;margin:0 0 6px">Broken Arrow</p>' : ''}
      <span style="display:inline-block;padding:2px 8px;border-radius:9999px;font-size:max(10px,.625rem);font-weight:600;color:#fff;background:${roleDisplay.color};margin-right:4px;margin-bottom:6px">${roleLabel}</span>
      <span style="display:inline-block;padding:2px 8px;border-radius:9999px;font-size:max(10px,.625rem);font-weight:600;color:#fff;background:${status.color}">${statusLabel}</span>
      ${batteryLine}
      ${speedLine}
      <p style="font-size:max(11px,.6875rem);color:${status.fresh ? '#666' : '#b91c1c'};font-weight:${status.fresh ? 400 : 600};margin:8px 0 0">${seenLine}</p>
      <p style="font-size:max(10px,.625rem);color:#999;margin:4px 0 0">${latDisplay}, ${lngDisplay}</p>
    </div>`
}

type BasemapId = 'auto' | 'streets' | 'dark'


// Each style lists PRIMARY first, then fallback providers tried in order if
// the primary produces zero loaded tiles within TILE_TIMEOUT_MS. The sources
// and the rule for adding one are in lib/maps/basemap-sources.ts. Dark uses
// the same tiles, recoloured in the browser.
const BASEMAPS: Record<Exclude<BasemapId, 'auto'>, { label: string; layers: TileSource[] }> = {
  streets: { label: 'Streets', layers: STREET_TILE_SOURCES },
  dark: { label: 'Dark', layers: STREET_TILE_SOURCES },
}

const BASEMAP_STORAGE_KEY = 'tcnp-map-basemap'
// If a tile provider hasn't successfully loaded a single tile within this
// window, treat it as unreachable (covers hung/silently-dropped requests
// that never fire a `tileerror` event) and try the next one in the chain.
const TILE_TIMEOUT_MS = 7000

export default function LiveTrackingLeaflet({
  center,
  locations,
  getUserStatus,
  getRoleDisplay,
  showTraffic = false,
  trafficTileUrl,
  emergencyUserIds,
  focus = null,
}: LiveTrackingLeafletProps) {
  const mapRef = useRef<L.Map | null>(null)
  const markersRef = useRef<Record<string, L.Marker>>({})
  const pinViewsRef = useRef<Record<string, PinView>>({})
  const layerMenuRef = useRef<HTMLDivElement>(null)
  const trafficRef = useRef<L.TileLayer | null>(null)
  const baseLayerRef = useRef<L.TileLayer | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const hasFitBoundsRef = useRef(false)
  const tileErrorCountRef = useRef(0)

  const [basemap, setBasemap] = useState<BasemapId>(() => {
    if (typeof window === 'undefined') return 'auto'
    try {
      const stored = localStorage.getItem(BASEMAP_STORAGE_KEY)
      return stored === 'streets' || stored === 'dark' || stored === 'auto' ? stored : 'auto'
    } catch {
      return 'auto'
    }
  })
  const [layerMenuOpen, setLayerMenuOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const { enabled: sharingEnabled } = useLocationSharing()
  const [tilesFailing, setTilesFailing] = useState(false)
  const [activeStyleLabel, setActiveStyleLabel] = useState<string | null>(null)
  const tileTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadedTileCountRef = useRef(0)
  const currentModeRef = useRef<BasemapId>(basemap)

  const resolveActiveStyle = (mode: BasemapId): Exclude<BasemapId, 'auto'> => {
    if (mode !== 'auto') return mode
    return document.documentElement.classList.contains('dark') ? 'dark' : 'streets'
  }

  /**
   * Attaches the tile source at `layerIndex` in the style's fallback chain.
   * If zero tiles load within TILE_TIMEOUT_MS, automatically advances to the
   * next source — this is what catches hung/silently-dropped requests that
   * never fire a `tileerror` event (the classic "grey map, no error" case).
   */
  const attachTileSource = (map: L.Map, mode: BasemapId, layerIndex: number) => {
    const style = BASEMAPS[resolveActiveStyle(mode)]
    const source = style.layers[layerIndex]
    if (!source) {
      // Exhausted every provider in the chain — nothing left to try
      setTilesFailing(true)
      return
    }

    if (tileTimeoutRef.current) clearTimeout(tileTimeoutRef.current)
    if (baseLayerRef.current) {
      // Not removed inline: a zoom animation in flight has already queued
      // Leaflet's _updateLevels for the next frame, and detaching first makes
      // that frame dereference a null map. See lib/maps/tile-layer-detach.ts.
      detachTileLayer(map, baseLayerRef.current)
    }

    tileErrorCountRef.current = 0
    loadedTileCountRef.current = 0
    setActiveStyleLabel(style.label)

    const layer = L.tileLayer(source.url, {
      attribution: source.attribution,
      subdomains: source.subdomains ?? 'abc',
      maxZoom: 19,
      maxNativeZoom: Math.min(source.maxZoom || 19, 19),
      // Transparent 1x1 gif — avoids the broken-image glyph on failed tiles
      errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7',
    })

    const failedTiles = new WeakSet<HTMLElement>()
    layer.on('tileerror', (event: L.TileErrorEvent) => {
      if (baseLayerRef.current !== layer) return
      if (event?.tile) failedTiles.add(event.tile)
      tileErrorCountRef.current += 1
      // A flood of explicit errors (not just silence) — advance asynchronously to next fallback
      if (tileErrorCountRef.current > 8 && loadedTileCountRef.current === 0) {
        if (layerIndex + 1 < style.layers.length) {
          setTimeout(() => {
            if (mapRef.current && baseLayerRef.current === layer) {
              attachTileSource(map, mode, layerIndex + 1)
            }
          }, 50)
        } else {
          setTilesFailing(true)
        }
      }
    })
    layer.on('tileload', (event: L.TileEvent) => {
      // Leaflet may emit tileload after loading errorTileUrl. A transparent
      // error placeholder is not evidence that the basemap is available.
      if (baseLayerRef.current !== layer || (event?.tile && failedTiles.has(event.tile))) return
      loadedTileCountRef.current += 1
      setTilesFailing(false)
      if (tileTimeoutRef.current) {
        clearTimeout(tileTimeoutRef.current)
        tileTimeoutRef.current = null
      }
    })
    baseLayerRef.current = layer
    try {
      layer.addTo(map)
    } catch { /* ignore */ }
    const tileContainer = layer.getContainer()
    if (tileContainer) tileContainer.style.filter = resolveActiveStyle(mode) === 'dark' ? DARK_TILE_FILTER : ''

    // Silence guard: hung/dropped requests fire neither tileload nor tileerror
    tileTimeoutRef.current = setTimeout(() => {
      if (loadedTileCountRef.current === 0 && baseLayerRef.current === layer) {
        if (layerIndex + 1 < style.layers.length) {
          attachTileSource(map, mode, layerIndex + 1)
        } else {
          setTilesFailing(true)
        }
      }
    }, TILE_TIMEOUT_MS)
  }

  const applyBasemap = (map: L.Map, mode: BasemapId) => {
    currentModeRef.current = mode
    setTilesFailing(false)
    attachTileSource(map, mode, 0)
  }

  /** Manual retry — restarts the fallback chain from the primary provider */
  const retryTiles = () => {
    const map = mapRef.current
    if (!map) return
    applyBasemap(map, currentModeRef.current)
  }

  // ── Init map ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const map = L.map(containerRef.current, {
      center,
      zoom: 12,
      minZoom: 3,
      maxZoom: 19,
      preferCanvas: true,
      zoomControl: false, // custom-positioned below
    })

    L.control.zoom({ position: 'bottomright' }).addTo(map)
    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map)

    // The basemap effect below attaches the tiles; doing it here as well
    // asked for the first screen of the map twice.
    mapRef.current = map

    // Guard against the classic "grey map" bug: if the container's height
    // wasn't finalized (CSS transition/animation, tab switch) at init time,
    // Leaflet caches a stale size. Re-measure shortly after mount and again
    // after the page-enter animation settles.
    const t1 = setTimeout(() => map.invalidateSize(), 150)
    const t2 = setTimeout(() => map.invalidateSize(), 500)

    return () => {
      clearTimeout(t1)
      clearTimeout(t2)

      // Ensure the map cleans up its DOM event listeners and state
      // so it can safely re-initialize immediately if Strict Mode remounts it.
      if (mapRef.current) {
        if (tileTimeoutRef.current) clearTimeout(tileTimeoutRef.current)
        try {
          mapRef.current.remove()
        } catch { /* ignore cleanup error */ }
        mapRef.current = null
        baseLayerRef.current = null
        markersRef.current = {}
        pinViewsRef.current = {}
        trafficRef.current = null
        hasFitBoundsRef.current = false
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Basemap switching (manual selection + auto theme-follow) ─────────────
  useEffect(() => {
    try { localStorage.setItem(BASEMAP_STORAGE_KEY, basemap) } catch { /* ignore */ }
    const map = mapRef.current
    if (!map) return
    applyBasemap(map, basemap)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap])

  useEffect(() => {
    if (basemap !== 'auto') return
    const map = mapRef.current
    if (!map) return
    const observer = new MutationObserver(() => applyBasemap(map, 'auto'))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap])

  // ── Traffic overlay (TomTom flow tiles) ──────────────────────────────────
  // Standard traffic colours shown by TomTom:
  //   Green  = free flow   | Yellow = moderate
  //   Orange = heavy       | Red    = very heavy / standstill
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (showTraffic && trafficTileUrl) {
      if (!trafficRef.current) {
        try {
          trafficRef.current = L.tileLayer(
            trafficTileUrl,
            {
              attribution: '© TomTom',
              maxZoom: 19,
              maxNativeZoom: 18,
              opacity: 0.75,
              errorTileUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7',
            }
          ).addTo(map)
        } catch { /* ignore */ }
      }
    } else {
      if (trafficRef.current) {
        try {
          trafficRef.current.remove()
        } catch { /* ignore */ }
        trafficRef.current = null
      }
    }
  }, [showTraffic, trafficTileUrl])

  useEffect(() => {
    if (mapRef.current && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
      try {
        mapRef.current.setView(center, mapRef.current.getZoom() ?? 12)
      } catch { /* ignore */ }
    }
  }, [center])

  // ── Resize observer ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || !mapRef.current) return
    const ro = new ResizeObserver(() => {
      try {
        mapRef.current?.invalidateSize()
      } catch { /* ignore */ }
    })
    ro.observe(containerRef.current)
    return () => ro.disconnect()
  }, [])

  // ── Fullscreen toggle ──────────────────────────────────────────────────────
  useEffect(() => {
    const handler = () => {
      setIsFullscreen(!!document.fullscreenElement)
      setTimeout(() => {
        try {
          mapRef.current?.invalidateSize()
        } catch { /* ignore */ }
      }, 100)
    }
    document.addEventListener('fullscreenchange', handler)
    return () => document.removeEventListener('fullscreenchange', handler)
  }, [])

  const toggleFullscreen = () => {
    const el = containerRef.current?.parentElement
    if (!el) return
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { })
    } else {
      el.requestFullscreen?.().catch(() => { })
    }
  }

  const locateMe = () => {
    const canShare = createLocationSharingGuard()
    if (!canShare()) return
    const map = mapRef.current
    if (!map || !('geolocation' in navigator)) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!canShare()) return
        try {
          const lat = pos.coords.latitude
          const lng = pos.coords.longitude
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            const currentZoom = map.getZoom() || 12
            const targetZoom = Math.min(Math.max(currentZoom, 14), 18)
            map.setView([lat, lng], targetZoom, { animate: true })
          }
        } catch { /* ignore */ }
      },
      (error) => {
        toast.error(error.code === error.PERMISSION_DENIED
          ? 'Location is blocked for TCNP on this device. Allow it in your settings to find yourself on the map.'
          : 'Your position could not be found. Try again with a clearer view of the sky.')
      },
      { enableHighAccuracy: true, timeout: 8000 }
    )
  }

  const fitAllMarkers = () => {
    const map = mapRef.current
    if (!map || locations.length === 0) return
    const validLocs = locations.filter((l) => {
      const lat = Number(l.latitude)
      const lng = Number(l.longitude)
      return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
    })
    if (validLocs.length === 0) return
    try {
      const bounds = L.latLngBounds(validLocs.map((l) => [Number(l.latitude), Number(l.longitude)] as L.LatLngExpression))
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 15 })
      }
    } catch { /* ignore */ }
  }

  // ── Markers ─
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const markers = markersRef.current

    Object.keys(markers).forEach((uid) => {
      if (!locations.find((l) => l.user_id === uid)) {
        try {
          markers[uid].remove()
        } catch { /* ignore */ }
        delete markers[uid]
        delete pinViewsRef.current[uid]
      }
    })

    locations.forEach((location) => {
      const lat = Number(location.latitude)
      const lng = Number(location.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return

      // The same rule as the list and the legend decides when a pin stops being live.
      const status = getUserStatus(location)
      const isStale = !status.fresh
      const roleDisplay = getRoleDisplay(location.role)
      const inEmergency = Boolean(emergencyUserIds?.has(location.user_id))
      const popup = buildPopupContent(location, status, roleDisplay, inEmergency)

      // Use highly stylized inline SVG rather than L.Icon.Default() (which fails in NextJS PWA)
      const svgMarker = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${roleDisplay.color}" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0px 4px 6px rgba(0,0,0,0.3));">
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
          <circle cx="12" cy="10" r="3" fill="white"></circle>
        </svg>
      `

      // A Broken Arrow is ringed whatever the pin's age, so it is found at a glance.
      const ring = '<span style="position:absolute;inset:-7px;border-radius:9999px;border:3px solid #dc2626;box-shadow:0 0 0 2px #fff,0 0 8px 2px rgba(220,38,38,.6)"></span>'
      const html = isStale
        ? `<div title="${escapeHtml(status.label)}" style="position:relative;background:${status.color};width:12px;height:12px;border-radius:50%;border:2px solid white;box-shadow:0 0 0 4px ${status.color}55">${inEmergency ? ring : ''}</div>`
        : `<div style="position:relative;width:28px;height:28px;margin-top:-14px;margin-left:-14px;">${inEmergency ? ring : ''}${svgMarker}</div>`
      const makeIcon = () => L.divIcon({
        className: 'custom-div-icon',
        html,
        iconSize: isStale ? [12, 12] : [28, 28],
        iconAnchor: isStale ? [6, 6] : [14, 28],
        popupAnchor: isStale ? [0, -6] : [0, -28],
      })

      const next: PinView = { lat, lng, icon: html, popup }
      const before = pinViewsRef.current[location.user_id]
      try {
        if (markers[location.user_id] && before) {
          updatePin(markers[location.user_id], before, next, makeIcon)
        } else {
          markers[location.user_id] = L.marker([lat, lng], { icon: makeIcon(), title: location.full_name }).addTo(map).bindPopup(popup)
        }
        pinViewsRef.current[location.user_id] = next
      } catch { /* ignore marker update error during fast zoom/pan */ }
    })

    if (locations.length > 0 && !hasFitBoundsRef.current) {
      const validLocs = locations.filter((l) => {
        const lat = Number(l.latitude)
        const lng = Number(l.longitude)
        return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
      })
      if (validLocs.length > 0) {
        try {
          const bounds = L.latLngBounds(validLocs.map((l) => [Number(l.latitude), Number(l.longitude)] as L.LatLngExpression))
          if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [60, 60], maxZoom: 15 })
            hasFitBoundsRef.current = true
          }
        } catch { /* ignore */ }
      }
    }
  }, [locations, getUserStatus, getRoleDisplay, emergencyUserIds])

  // After the pins, so an officer who was filtered out a moment ago is there.
  useEffect(() => {
    const map = mapRef.current
    const marker = focus && markersRef.current[focus.userId]
    if (!map || !marker) return
    map.setView(marker.getLatLng(), Math.max(map.getZoom() || 12, 15))
    marker.openPopup()
  }, [focus])

  // The style menu closes on Escape or a tap anywhere else.
  useEffect(() => {
    if (!layerMenuOpen) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setLayerMenuOpen(false) }
    const onPress = (event: PointerEvent) => {
      if (!layerMenuRef.current?.contains(event.target as Node)) setLayerMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
    }
  }, [layerMenuOpen])

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} style={{ height: '100%', width: '100%' }} />

      {/* Tile-load failure banner — replaces silent grey with an honest message.
          Fires on explicit tile errors AND on silent/hung requests that never
          fire an event at all (the classic "blank map, no warning" case). */}
      {tilesFailing && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-[500] flex justify-center pl-3 pr-16">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-warning/40 bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-lg">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>The map picture could not load. Check your connection.</span>
            <button
              type="button"
              onClick={retryTiles}
              className="ml-1 shrink-0 rounded-full bg-muted px-2 py-0.5 font-semibold hover:bg-muted/70"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Top-right control cluster: layers, locate, fit-all, fullscreen */}
      <div className="absolute right-2.5 top-2.5 z-[500] flex flex-col items-end gap-1.5">
        <div className="relative" ref={layerMenuRef}>
          <button
            type="button"
            aria-expanded={layerMenuOpen}
            onClick={() => setLayerMenuOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-foreground shadow-md transition-colors hover:bg-muted"
            aria-label="Change map style"
            title={activeStyleLabel ? `Map style: ${activeStyleLabel}` : 'Map style'}
          >
            <Layers className="h-4 w-4" />
          </button>
          {layerMenuOpen && (
            <div className="absolute right-0 top-11 w-36 overflow-hidden rounded-md border border-border bg-card shadow-lg">
              {([
                { id: 'auto' as BasemapId, label: 'Auto (theme)' },
                { id: 'streets' as BasemapId, label: 'Streets' },
                { id: 'dark' as BasemapId, label: 'Dark' },
              ]).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={basemap === opt.id}
                  onClick={() => { setBasemap(opt.id); setLayerMenuOpen(false) }}
                  className={`block w-full px-3 py-2 text-left text-xs transition-colors hover:bg-muted ${basemap === opt.id ? 'bg-primary/10 font-semibold text-primary' : 'text-foreground'
                    }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={locateMe}
          disabled={!sharingEnabled}
          className="flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-foreground shadow-md transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="Center on my location"
          title={sharingEnabled ? "Locate me" : "Turn on location sharing to locate yourself"}
        >
          <Locate className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={fitAllMarkers}
          disabled={locations.length === 0}
          className="flex h-9 items-center justify-center rounded-md border border-border bg-card px-2 text-xs font-semibold text-foreground shadow-md transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
          title="Fit all markers in view"
        >
          FIT ALL
        </button>

        {/* iPhone Safari cannot show part of a page full screen, so it is not offered. */}
        {document.fullscreenEnabled && (
          <button
            type="button"
            onClick={toggleFullscreen}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-foreground shadow-md transition-colors hover:bg-muted"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        )}
      </div>
    </div>
  )
}
