'use client'

import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { detachTileLayer } from '@/lib/maps/tile-layer-detach'
import { DARK_TILE_FILTER, STREET_TILE_SOURCES, type TileSource } from '@/lib/maps/basemap-sources'
import 'leaflet/dist/leaflet.css'
import { toast } from 'sonner'
import { Check, Layers, Locate, MapPinned, Maximize, Minimize, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { LEAFLET_LOOK } from '@/components/tracking/leaflet-look'
import { crossPath } from '@/lib/route/geometry'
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
  getRoleDisplay: (role?: string | null) => { label: string }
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

/** The drawing CallSignGlyph makes for Broken Arrow, for a popup that is plain HTML. */
const BROKEN_ARROW_MARK = `<svg width="34" height="15.45" viewBox="0 0 44 20" fill="none" aria-hidden="true" style="flex:none"><path d="M2.5 6H13M31 14H41.5${crossPath(22, 10, 5.4)}" stroke="#B3141A" stroke-width="3.8" stroke-linecap="round"/></svg>`

const buildPopupContent = (
  location: LiveTrackingLeafletLocation,
  status: PinStatus,
  roleDisplay: { label: string },
  inEmergency: boolean
) => {
  const name = escapeHtml(location.full_name)
  // Leaflet's popup is white in both themes, so its words keep the light theme's colours.
  const line = (text: string, style = 'color:#4C5762') => `<p style="font-size:.875rem;line-height:1.125rem;margin:2px 0 0;${style}">${text}</p>`
  // papa_name is set only for an officer on the duty team of a journey that is
  // under way, so it alone marks them as that Papa's DO right now, whatever
  // their own unit or Oscar is.
  const papaLine = location.papa_name ? line(`DO for ${escapeHtml(location.papa_name)}`, 'color:#12161B;font-weight:600') : ''
  const who = [roleDisplay.label, location.oscar].filter(Boolean).map(part => escapeHtml(part as string)).join(', ')
  const seen = `${escapeHtml(status.label)}, ${status.fresh ? 'updated' : 'last seen'} ${escapeHtml(status.lastSeen)}`
  const speed = location.speed !== null && location.speed !== undefined ? `Speed: ${Math.round(location.speed * 3.6)} km/h` : 'Speed not reported'
  const level = location.battery_level
  const battery = level !== null && level !== undefined
    ? line(`Battery: ${level}%`, level <= 20 ? 'color:#6E4C00;font-weight:600' : undefined)
    : line('Battery not reported')

  const latNum = Number(location.latitude)
  const lngNum = Number(location.longitude)
  const latDisplay = Number.isFinite(latNum) ? latNum.toFixed(5) : 'N/A'
  const lngDisplay = Number.isFinite(lngNum) ? lngNum.toFixed(5) : 'N/A'

  return `
    <div style="font-family:inherit;overflow-wrap:anywhere">
      <p style="font-weight:800;font-size:1rem;line-height:1.25rem;margin:0;color:#12161B">${name}</p>
      ${inEmergency ? line(`${BROKEN_ARROW_MARK}Broken Arrow`, 'display:flex;align-items:center;gap:8px;color:#B3141A;font-weight:700') : ''}
      ${papaLine}
      ${line(who)}
      ${line(seen, status.fresh ? 'color:#12161B' : 'color:#6E4C00;font-weight:600')}
      ${battery}
      ${line(speed)}
      ${line(`${latDisplay}, ${lngDisplay}`)}
    </div>`
}

/**
 * The room for an officer's card: between the zoom control and the map buttons,
 * which would lie over its words and its close button, and no taller than the
 * map. Both columns grow with the text size; 45 and 60 are Leaflet's own edges
 * around the words.
 */
const cardRoom = (map: L.Map): L.PopupOptions => {
  const { x: width, y: height } = map.getSize()
  const beside = 3.5 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) + 4
  const maxWidth = Math.max(120, Math.min(300, width - 2 * beside - 45))
  return {
    maxWidth, minWidth: Math.min(200, maxWidth), maxHeight: Math.max(120, height - 60),
    // The bottom keeps the pin itself above the credit line.
    autoPanPaddingTopLeft: [beside, 8], autoPanPaddingBottomRight: [beside, 56],
  }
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

    // Bottom left: the four buttons need the whole right edge of a short map.
    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map)
    L.control.zoom({ position: 'bottomleft' }).addTo(map)

    // Turning the phone or opening the list leaves a card another amount of room.
    map.on('resize', () => Object.values(markersRef.current).forEach(marker => Object.assign(marker.getPopup()?.options ?? {}, cardRoom(map))))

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
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${status.color}" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
          <circle cx="12" cy="10" r="3" fill="white"></circle>
        </svg>
      `

      // A Broken Arrow is ringed whatever the pin's age, so it is found at a glance.
      const ring = '<span style="position:absolute;inset:-7px;border-radius:9999px;border:4px solid #C2161C;box-shadow:0 0 0 2px #fff"></span>'
      const html = isStale
        ? `<div title="${escapeHtml(status.label)}" style="position:relative;background:${status.color};width:14px;height:14px;border-radius:50%;border:2px solid white;box-shadow:0 0 0 1px #12161B">${inEmergency ? ring : ''}</div>`
        : `<div style="position:relative;width:28px;height:28px;margin-top:-14px;margin-left:-14px;">${inEmergency ? ring : ''}${svgMarker}</div>`
      const makeIcon = () => L.divIcon({
        className: 'custom-div-icon',
        html,
        iconSize: isStale ? [14, 14] : [28, 28],
        iconAnchor: isStale ? [7, 7] : [14, 28],
        popupAnchor: isStale ? [0, -7] : [0, -28],
      })

      const next: PinView = { lat, lng, icon: html, popup }
      const before = pinViewsRef.current[location.user_id]
      try {
        if (markers[location.user_id] && before) {
          updatePin(markers[location.user_id], before, next, makeIcon)
        } else {
          markers[location.user_id] = L.marker([lat, lng], { icon: makeIcon(), title: location.full_name }).addTo(map).bindPopup(popup, cardRoom(map))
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
    <div
      className={cn(
        'relative h-full w-full bg-muted',
        LEAFLET_LOOK,
        // On a phone the credit line takes the whole width, so the scale and the zoom control stand above it.
        'max-sm:[&_.leaflet-bottom.leaflet-left]:bottom-6',
        // A pin with a popup is 44 px to a thumb without being drawn larger.
        "[&_.custom-div-icon]:after:absolute [&_.custom-div-icon]:after:left-1/2 [&_.custom-div-icon]:after:top-1/2 [&_.custom-div-icon]:after:h-11 [&_.custom-div-icon]:after:w-11 [&_.custom-div-icon]:after:-translate-x-1/2 [&_.custom-div-icon]:after:-translate-y-1/2 [&_.custom-div-icon]:after:content-['']",
      )}
    >
      <div ref={containerRef} style={{ height: '100%', width: '100%' }} />

      {/* Tile-load failure banner — replaces silent grey with an honest message.
          Fires on explicit tile errors AND on silent/hung requests that never
          fire an event at all (the classic "blank map, no warning" case). */}
      {tilesFailing && (
        <div className="pointer-events-none absolute inset-x-0 top-2.5 z-[500] flex justify-center px-16">
          <div role="status" className="pointer-events-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-caption text-foreground">
            <WifiOff className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
            <span className="min-w-0 flex-[1_1_9rem]">The map picture could not load. Check your connection.</span>
            <Button type="button" variant="outline" size="sm" onClick={retryTiles}>Retry</Button>
          </div>
        </div>
      )}

      {/* Top-right control cluster: layers, locate, fit-all, fullscreen.
          On a map too short for one column, the last ones start a second beside it. */}
      <div className="absolute right-2.5 top-2.5 z-[500] flex max-h-[calc(100%-1.25rem)] flex-col flex-wrap-reverse gap-1.5">
        <div className="relative" ref={layerMenuRef}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-expanded={layerMenuOpen}
            onClick={() => setLayerMenuOpen((v) => !v)}
            aria-label="Change map style"
            title={activeStyleLabel ? `Map style: ${activeStyleLabel}` : 'Map style'}
          >
            <Layers aria-hidden="true" />
          </Button>
          {layerMenuOpen && (
            <div className="absolute right-0 top-12 z-10 w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground">
              {([
                { id: 'auto' as BasemapId, label: 'Same as the app' },
                { id: 'streets' as BasemapId, label: 'Light' },
                { id: 'dark' as BasemapId, label: 'Dark' },
              ]).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={basemap === opt.id}
                  onClick={() => { setBasemap(opt.id); setLayerMenuOpen(false) }}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-sm px-3 text-left text-caption font-semibold hover:bg-accent focus-visible:outline-offset-[-3px]"
                >
                  {opt.label}
                  {basemap === opt.id && <Check className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={locateMe}
          disabled={!sharingEnabled}
          aria-label="Center on my location"
          title={sharingEnabled ? "Locate me" : "Turn on location sharing to locate yourself"}
        >
          <Locate aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={fitAllMarkers}
          disabled={locations.length === 0}
          aria-label="Show every officer"
          title="Show every officer"
        >
          <MapPinned aria-hidden="true" />
        </Button>

        {/* iPhone Safari cannot show part of a page full screen, so it is not offered. */}
        {document.fullscreenEnabled && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
          </Button>
        )}
      </div>
    </div>
  )
}
