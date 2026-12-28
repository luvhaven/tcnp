"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import L from "leaflet"
import { RefreshCw } from "lucide-react"
import { Section } from "@/components/route/PageParts"
import { LEAFLET_LOOK } from "@/components/tracking/leaflet-look"
import { PanelNotice } from "@/components/units/panel-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { friendlyErrorMessage, UserFacingError } from "@/lib/notify"
import { cn } from "@/lib/utils"
import { OSM_ATTRIBUTION_HTML, OSM_TILE_URL } from "@/lib/maps/basemap-sources"

const MapContainer = dynamic(() => import("react-leaflet").then((module) => module.MapContainer), { ssr: false })
const TileLayer = dynamic(() => import("react-leaflet").then((module) => module.TileLayer), { ssr: false })
const Marker = dynamic(() => import("react-leaflet").then((module) => module.Marker), { ssr: false })
const Popup = dynamic(() => import("react-leaflet").then((module) => module.Popup), { ssr: false })
const MapBounds = dynamic(() => import("./FlightMapBounds"), { ssr: false })

type TrackedFlight = {
  id: string
  papaName: string
  papaTitle: string | null
  flightNumber: string
  callsign: string | null
  airline: string | null
  departureAirport: string | null
  arrivalAirport: string | null
  scheduledDeparture: string | null
  scheduledArrival: string | null
  state: null | {
    icao24: string
    callsign: string | null
    latitude: number | null
    longitude: number | null
    altitudeMeters: number | null
    speedMetersPerSecond: number | null
    heading: number | null
    onGround: boolean
    lastContact: number | null
    ageSeconds: number | null
  }
}

type FlightWatch = {
  source: string
  authenticatedProvider: boolean
  refreshAfterSeconds: number
  providerDataAt: string | null
  flights: TrackedFlight[]
}

const EMPTY_FLIGHTS: TrackedFlight[] = []

function formatAge(ageSeconds: number | null | undefined) {
  if (ageSeconds == null) return "position time not known"
  if (ageSeconds < 60) return `${ageSeconds} sec ago`
  return `${Math.floor(ageSeconds / 60)} min ago`
}

function flightMarker(heading: number | null, stale: boolean, selected: boolean) {
  const rotation = Number.isFinite(heading) ? Math.round(heading as number) : 0
  const color = stale ? "#4C5762" : "#06080B"
  const ring = selected ? "0 0 0 4px #E65500" : "none"
  return L.divIcon({
    className: "tcnp-flight-marker",
    iconSize: [38, 38],
    iconAnchor: [19, 19],
    popupAnchor: [0, -18],
    html: `<span style="display:grid;place-items:center;width:36px;height:36px;border:2px solid #fff;border-radius:50%;background:${color};box-shadow:${ring};color:#fff"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style="transform:rotate(${rotation}deg)"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg></span>`,
  })
}

function toFeet(meters: number | null) {
  return meters == null ? "Height not known" : `${Math.round(meters * 3.28084).toLocaleString()} ft high`
}

function toKnots(metersPerSecond: number | null) {
  return metersPerSecond == null ? "speed not known" : `${Math.round(metersPerSecond * 1.94384)} kts`
}

export default function CommandFlightMap() {
  const [watch, setWatch] = useState<FlightWatch | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true)
    try {
      const response = await fetch("/api/flights/watch", { cache: "no-store" })
      const result = await response.json()
      if (!response.ok) throw new UserFacingError(result?.error || "Live flights could not be loaded.")
      setWatch(result as FlightWatch)
      setSelectedId((current) => current && result.flights.some((flight: TrackedFlight) => flight.id === current)
        ? current
        : result.flights[0]?.id ?? null)
      setError(null)
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "Live flights could not be loaded."))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  // First load once on mount. It used to live in the polling effect below,
  // which re-runs when the first response changes refreshAfterSeconds — so
  // every visit fetched twice.
  useEffect(() => {
    void refresh()
  }, [refresh])

  const refreshAfterSeconds = watch?.refreshAfterSeconds ?? 30
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh()
    }, refreshAfterSeconds * 1000)
    return () => window.clearInterval(timer)
  }, [refresh, refreshAfterSeconds])

  const flights = watch?.flights ?? EMPTY_FLIGHTS
  const positionedFlights = useMemo(() => flights.filter((flight) =>
    flight.state?.latitude != null && flight.state.longitude != null
  ), [flights])
  const liveFlights = positionedFlights.filter((flight) => (flight.state?.ageSeconds ?? Infinity) <= 120)
  const selectedFlight = flights.find((flight) => flight.id === selectedId) ?? null

  return (
    <Section
      title="Papa flights on the map"
      actions={(
        <>
          {watch && <p className="text-caption tabular-nums text-muted-foreground">{flights.length} followed, {liveFlights.length} live now</p>}
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} pending={refreshing}>
            {!refreshing && <RefreshCw aria-hidden="true" />}
            Refresh
          </Button>
        </>
      )}
    >
      {error && watch && <PanelNotice className="mb-3">{error} Showing the last positions received.</PanelNotice>}

      <div className="overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)] lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className={cn("relative isolate h-64 bg-muted sm:h-[28rem]", LEAFLET_LOOK)} role="region" aria-label="Map of live Papa flight positions">
          {loading && !watch ? (
            <div role="status" className="absolute inset-0 z-[500] grid place-items-center bg-muted px-4 text-center text-row font-normal">Reading the flights…</div>
          ) : null}
          {/* On phones one finger scrolls the page instead of panning the map
              (pinch still zooms); otherwise a 16rem map traps the scroll. */}
          <MapContainer
            center={[20, 0]}
            zoom={2}
            minZoom={2}
            maxZoom={12}
            worldCopyJump
            dragging={!L.Browser.mobile}
            className="h-64 w-full sm:h-[28rem]"
          >
            <TileLayer
              attribution={OSM_ATTRIBUTION_HTML}
              url={OSM_TILE_URL}
              maxZoom={19}
            />
            <MapBounds positions={positionedFlights.map((flight) => [flight.state!.latitude!, flight.state!.longitude!] as [number, number])} />
            {positionedFlights.map((flight) => {
              const state = flight.state!
              const isStale = (state.ageSeconds ?? Infinity) > 120
              return (
                <Marker
                  key={flight.id}
                  position={[state.latitude!, state.longitude!]}
                  icon={flightMarker(state.heading, isStale, selectedId === flight.id)}
                  eventHandlers={{ click: () => setSelectedId(flight.id) }}
                >
                  <Popup>
                    <strong>{flight.papaTitle ? `${flight.papaTitle} ` : ""}{flight.papaName}</strong><br />
                    {flight.flightNumber}, {state.callsign || flight.callsign || "callsign not known"}<br />
                    {state.onGround ? "On the ground" : "In the air"}, {formatAge(state.ageSeconds)}
                  </Popup>
                </Marker>
              )
            })}
          </MapContainer>
        </div>

        <div className="flex min-w-0 flex-col border-t border-border lg:h-[28rem] lg:border-l lg:border-t-0">
          {error && !watch ? (
            <ErrorState title="We couldn't load Papa flights" description={error} onRetry={() => void refresh(true)} retrying={refreshing} />
          ) : flights.length === 0 && !loading ? (
            <EmptyState title="No Papa flights now" description="A flight appears here from six hours before it departs. Check the itinerary and callsign on the Papa's record." />
          ) : (
            <ul role="list" className="min-h-0 flex-1 lg:overflow-y-auto">
              {flights.map((flight) => {
                const state = flight.state
                const positioned = state?.latitude != null && state.longitude != null
                const stale = (state?.ageSeconds ?? Infinity) > 120
                const selected = selectedId === flight.id
                return (
                  <li key={flight.id} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                    <button
                      type="button"
                      aria-expanded={selected}
                      onClick={() => setSelectedId(flight.id)}
                      className={cn(
                        "block min-h-[60px] w-full px-3.5 py-3 text-left focus-visible:outline-offset-[-3px]",
                        selected ? "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))]" : "hover:bg-muted/50"
                      )}
                    >
                      <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                        <span className="min-w-0 break-words text-row">{flight.papaTitle ? `${flight.papaTitle} ` : ""}{flight.papaName}</span>
                        <Badge variant={!positioned || stale ? "warning" : "success"}>
                          {positioned ? (stale ? "Last known" : state.onGround ? "On the ground" : "Live") : "No contact"}
                        </Badge>
                      </span>
                      <span className="mt-0.5 block break-words text-[0.875rem] leading-[1.25rem]">
                        <span className="font-semibold tabular-nums">{flight.flightNumber}</span>, {flight.departureAirport || "origin not known"} to {flight.arrivalAirport || "destination not known"}
                      </span>
                      {selected && state && positioned && (
                        <span className="mt-1 block text-[0.875rem] leading-[1.25rem] tabular-nums">
                          {toFeet(state.altitudeMeters)}, {toKnots(state.speedMetersPerSecond)}{state.heading != null && `, heading ${Math.round(state.heading)}°`}
                        </span>
                      )}
                      {selected && <span className="block text-[0.875rem] leading-[1.25rem]">{state?.ageSeconds == null ? "Position time not known" : `Position ${formatAge(state.ageSeconds)}`}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-2 px-2 text-caption text-muted-foreground nav:px-0">
        {watch?.providerDataAt && `Positions as of ${formatLagosDateTime(watch.providerDataAt)}. `}
        Refreshes every {refreshAfterSeconds} seconds. A pin is the aircraft&apos;s own signal, matched by its address or callsign (BA 75 is BAW75), never a schedule. Coverage varies by route. Sources: <a className="font-semibold text-foreground underline underline-offset-4" href="https://adsb.lol/" target="_blank" rel="noreferrer">ADSB.lol</a>, then <a className="font-semibold text-foreground underline underline-offset-4" href="https://opensky-network.org/" target="_blank" rel="noreferrer">OpenSky Network</a>.
      </p>
    </Section>
  )
}
