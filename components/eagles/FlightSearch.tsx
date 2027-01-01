"use client"

import { useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelRow, WarningText } from "@/components/units/panel-parts"
import { flightSignal } from "@/components/eagles/flight-signal"
import { formatLagosTime } from "@/lib/lagos-date"
import { cn } from "@/lib/utils"
import { OSM_ATTRIBUTION_HTML, OSM_TILE_URL } from "@/lib/maps/basemap-sources"
import { RefreshCw, Search } from "lucide-react"
import {
  searchFlightsByCallsign,
  metersPerSecondToKnots,
  metersToFeet,
  formatLastContact,
  type FlightState,
} from "@/lib/opensky-api"

// Dynamic imports for Leaflet (SSR-unsafe)
const MapContainer = dynamic(() => import("react-leaflet").then(m => m.MapContainer), { ssr: false })
const TileLayer = dynamic(() => import("react-leaflet").then(m => m.TileLayer), { ssr: false })
const Marker = dynamic(() => import("react-leaflet").then(m => m.Marker), { ssr: false })
const Popup = dynamic(() => import("react-leaflet").then(m => m.Popup), { ssr: false })

const nameOf = (flight: FlightState) => flight.callsign?.trim() || flight.icao24.toUpperCase()

function FlightRow({ flight, isTracked, onToggle }: { flight: FlightState; isTracked: boolean; onToggle: () => void }) {
  const knots = metersPerSecondToKnots(flight.velocity)
  const feet = metersToFeet(flight.baro_altitude)
  return (
    <PanelRow className="px-0">
      <button
        type="button"
        aria-pressed={isTracked}
        onClick={onToggle}
        className="flex min-h-[60px] w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words text-row">{nameOf(flight)}</span>
          <span className="mt-0.5 block break-words text-caption tabular-nums text-muted-foreground">
            {[
              flight.origin_country,
              feet != null && !flight.on_ground ? `${feet.toLocaleString()} ft` : null,
              knots != null ? `${knots} knots` : null,
              flight.true_track != null ? `heading ${Math.round(flight.true_track)}°` : null,
            ].filter(Boolean).join(", ")}
          </span>
          <span className="mt-0.5 block text-caption text-muted-foreground">Heard {formatLastContact(flight.last_contact)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-row">{flight.on_ground ? "On ground" : "In air"}</span>
          <span className={cn("text-caption", isTracked ? "font-semibold text-foreground" : "text-muted-foreground underline underline-offset-4")}>{isTracked ? "Following" : "Follow"}</span>
        </span>
      </button>
    </PanelRow>
  )
}

/** The aircraft being followed, and how the last check for it went. */
type Tracked = { flight: FlightState; callsign: string; failed: boolean; missing: boolean }

/**
 * Ad-hoc live flight tracker: search any flight number / callsign (e.g. BA75,
 * ET900) and follow its live position, altitude, speed and heading.
 */
export default function FlightSearch() {
  const [query, setQuery] = useState("")
  /** What the results on screen were searched with; the box may have moved on. */
  const [searched, setSearched] = useState("")
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<FlightState[]>([])
  const [tracked, setTracked] = useState<Tracked | null>(null)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const searchId = useRef(0)

  const runSearch = async (text: string) => {
    const callsign = text.trim()
    if (!callsign) { toast.error("Enter a flight number or callsign, for example BA75"); return }
    const id = ++searchId.current
    setSearching(true)
    try {
      const states = await searchFlightsByCallsign(callsign)
      if (id !== searchId.current) return
      setResults(states)
      setSearched(callsign)
      setLastUpdated(new Date())
      if (states.length === 0) {
        toast.info("No aircraft is reporting that callsign right now. It may not be airborne yet, or it is out of range of the receivers.")
      }
      setTracked((current) => {
        const updated = current && states.find((state) => state.icao24 === current.flight.icao24)
        return updated ? { flight: updated, callsign, failed: false, missing: false } : current
      })
    } catch (err: any) {
      if (id === searchId.current) notifyError(err, "The flight search did not work")
    } finally {
      if (id === searchId.current) setSearching(false)
    }
  }

  // Follow the tracked aircraft every 30s by its own callsign, whatever is in
  // the search box, and remember when a check finds nothing or does not work.
  const trackedId = tracked?.flight.icao24
  const trackedCallsign = tracked?.callsign
  useEffect(() => {
    if (!trackedId || !trackedCallsign) return
    let stopped = false
    const check = async () => {
      if (document.visibilityState !== "visible") return
      let found: FlightState | undefined
      let failed = false
      try {
        found = (await searchFlightsByCallsign(trackedCallsign)).find((state) => state.icao24 === trackedId)
      } catch {
        failed = true
      }
      if (stopped) return
      setNow(Date.now())
      setTracked((current) => current?.flight.icao24 === trackedId ? { ...current, flight: found ?? current.flight, failed, missing: failed ? current.missing : !found } : current)
      if (found) {
        const latest = found
        setResults((current) => current.map((state) => state.icao24 === trackedId ? latest : state))
      }
    }
    const timer = setInterval(() => void check(), 30_000)
    const onVisible = () => { setNow(Date.now()); void check() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [trackedId, trackedCallsign])

  const toggle = (flight: FlightState) => {
    setNow(() => Date.now())
    setTracked(trackedId === flight.icao24 ? null : { flight, callsign: searched, failed: false, missing: false })
  }

  const signal = tracked ? flightSignal(tracked.flight, tracked, now) : null
  const heardAt = tracked ? tracked.flight.time_position ?? tracked.flight.last_contact : 0
  const lastSeen = tracked ? formatLagosTime(new Date(heardAt * 1000)) : ""

  return (
    <Section title="Track any flight">
      <div className="space-y-4">
        <div className="rounded-xl bg-card p-4 [--sf:var(--card)]">
          <form
            onSubmit={(e) => { e.preventDefault(); void runSearch(query) }}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="min-w-0 max-w-xs flex-[1_1_12rem] space-y-1.5">
              <Label htmlFor="flight-search">Flight number or callsign</Label>
              <Input
                id="flight-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="BA75"
                autoComplete="off"
                autoCapitalize="characters"
              />
            </div>
            <Button type="submit" variant="dark" pending={searching}>
              {!searching && <Search aria-hidden="true" />}
              Search
            </Button>
            {results.length > 0 && (
              <Button aria-label={`Refresh ${searched}`} type="button" variant="outline" size="icon" disabled={searching} onClick={() => void runSearch(searched)}>
                <RefreshCw aria-hidden="true" />
              </Button>
            )}
          </form>
          <p className="mt-2 text-caption text-muted-foreground">Positions come from public aircraft receivers and refresh every 30 seconds while you follow a flight.</p>
        </div>

        {results.length > 0 && (
          <div>
            {lastUpdated && (
              <p className="mb-2 px-2 text-caption text-muted-foreground nav:px-0">
                {results.length} aircraft for {searched.toUpperCase()}, searched at {formatLagosTime(lastUpdated)}
              </p>
            )}
            <Rows>
              {results.slice(0, 6).map(f => <FlightRow key={f.icao24} flight={f} isTracked={trackedId === f.icao24} onToggle={() => toggle(f)} />)}
            </Rows>
          </div>
        )}

        {/* Where the tracked aircraft is, or was last seen */}
        {tracked && (
          <div className="overflow-hidden rounded-xl bg-card [--sf:var(--card)]">
            {tracked.flight.latitude != null && tracked.flight.longitude != null ? (
              <div className="h-[320px] w-full">
                {/* One map per aircraft: the marker moves, so the officer keeps their zoom. */}
                <MapContainer
                  key={tracked.flight.icao24}
                  center={[tracked.flight.latitude, tracked.flight.longitude]}
                  zoom={6}
                  style={{ height: "100%", width: "100%" }}
                >
                  <TileLayer
                    attribution={OSM_ATTRIBUTION_HTML}
                    url={OSM_TILE_URL}
                  />
                  <Marker position={[tracked.flight.latitude, tracked.flight.longitude]}>
                    <Popup>
                      <strong>{nameOf(tracked.flight)}</strong>
                      <br />
                      {tracked.flight.on_ground ? "On ground" : "In air"}, {formatLastContact(heardAt)}
                    </Popup>
                  </Marker>
                </MapContainer>
              </div>
            ) : (
              <p className="px-4 pt-4 text-body text-muted-foreground">This aircraft is reporting, but not where it is.</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <p role="status" className="min-w-0 text-caption text-muted-foreground">
                {signal === "live"
                  ? `${nameOf(tracked.flight)}: position from ${lastSeen}`
                  : <WarningText>{nameOf(tracked.flight)}: {signal === "lost" ? `signal lost, last seen ${lastSeen}` : `could not check just now, last seen ${lastSeen}`}</WarningText>}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setTracked(null)}>Stop tracking</Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  )
}
