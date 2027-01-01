"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import {
  formatLastContact,
  getFlightByIcao24,
  metersPerSecondToKnots,
  metersToFeet,
  searchFlightsByCallsign,
  type FlightState,
} from "@/lib/opensky-api"
import { Fact, Facts, Row, Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { PanelNotice } from "@/components/units/panel-parts"
import { Badge, type BadgeProps } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ErrorState } from "@/components/ui/error-state"
import { flightCallsignCandidates, normalizeFlightId } from "@/lib/flight-tracking"
import { formatLagosTime } from "@/lib/lagos-date"
import { friendlyErrorMessage } from "@/lib/notify"

const supabase = createClient()

type PapaRow = {
  id: string
  title: string | null
  full_name: string
  program_id: string | null
  flight_number: string | null
  airline: string | null
  flight_departure_time: string | null
  flight_arrival_time: string | null
  arrival_city: string | null
}

type FlightEntry = {
  key: string
  legId: string | null
  papaId: string
  papaName: string
  papaTitle: string | null
  programId: string | null
  programName: string
  flightNumber: string
  adsbCallsign: string | null
  icao24: string | null
  airline: string | null
  departureAirport: string | null
  arrivalAirport: string | null
  scheduledDeparture: string | null
  scheduledArrival: string | null
  operationalStatus: string
}

type LiveCheck = {
  state: FlightState | null
  checkedAt: string
  message: string | null
}

type Props = {
  title?: string
  description?: string
  className?: string
}

/** The table is not on this database yet, which is not a failed read. */
const isMissingTable = (error: { code?: string } | null | undefined) => error?.code === "42P01" || error?.code === "PGRST205"

function formatMoment(value: string | null) {
  if (!value) return "Not supplied"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString([], {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function scheduleState(entry: FlightEntry, live: LiveCheck | undefined): { key: string; label: string; detail: string; tone: BadgeProps["variant"] } {
  if (entry.operationalStatus === "cancelled") {
    return {
      key: "cancelled",
      label: "Cancelled",
      detail: "This itinerary leg is marked as cancelled",
      tone: "warning",
    }
  }

  if (live?.state) {
    const ageSeconds = Math.max(0, Math.floor(Date.now() / 1000) - live.state.last_contact)
    if (ageSeconds <= 300) {
      return {
        key: "live",
        label: live.state.on_ground ? "Live, on the ground" : "Live, in the air",
        detail: `Last signal ${formatLastContact(live.state.last_contact)}`,
        tone: "success",
      }
    }
  }

  if (entry.operationalStatus === "delayed") {
    return {
      key: "delayed",
      label: "Delayed, no live signal",
      detail: "The itinerary is marked delayed and the aircraft is not transmitting",
      tone: "warning",
    }
  }

  const now = Date.now()
  const departure = entry.scheduledDeparture ? new Date(entry.scheduledDeparture).getTime() : Number.NaN
  const arrival = entry.scheduledArrival ? new Date(entry.scheduledArrival).getTime() : Number.NaN

  if (Number.isFinite(departure) && now < departure) {
    return {
      key: "scheduled",
      label: "Scheduled",
      detail: "Departure time has not passed",
      tone: "secondary",
    }
  }
  if (Number.isFinite(departure) && Number.isFinite(arrival) && now >= departure && now <= arrival) {
    return {
      key: "unavailable",
      label: "No live signal",
      detail: "Currently inside the scheduled flight window",
      tone: "warning",
    }
  }
  if (Number.isFinite(arrival) && now > arrival) {
    return {
      key: "schedule-passed",
      label: "Scheduled arrival passed",
      detail: "This is not confirmation that the flight landed",
      tone: "secondary",
    }
  }
  return {
    key: "unavailable",
    label: "No live signal",
    detail: live?.message || "No aircraft is transmitting under this flight number",
    tone: "secondary",
  }
}

export default function PapaFlightMonitor({
  title = "Papa flights",
  description = "Live from the aircraft where there is a signal; otherwise from the schedule, and it says so.",
  className,
}: Props) {
  const [entries, setEntries] = useState<FlightEntry[]>([])
  const [programs, setPrograms] = useState<Array<{ id: string; name: string }>>([])
  const [loading, setLoading] = useState(true)
  const [loadWarning, setLoadWarning] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // When the list on screen was read; null until the first successful read.
  const [loadedAt, setLoadedAt] = useState<number | null>(null)
  const [query, setQuery] = useState("")
  const [programFilter, setProgramFilter] = useState("all")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [liveChecks, setLiveChecks] = useState<Record<string, LiveCheck>>({})
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLElement>(null)

  // On phones the detail panel sits below the list, so a tap would otherwise
  // change content the officer cannot see. Side-by-side layouts are left alone.
  const selectFlight = useCallback((key: string) => {
    setSelectedKey(key)
    window.requestAnimationFrame(() => {
      const list = listRef.current
      const detail = detailRef.current
      if (!list || !detail) return
      const panelIsBelowList = detail.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1
      if (panelIsBelowList) detail.scrollIntoView({ behavior: "smooth", block: "start" })
    })
  }, [])

  const loadFlights = useCallback(async () => {
    setLoading(true)
    try {
      const [papasResult, programsResult, itineraryResult] = await Promise.all([
        (supabase as any)
          .from("papas")
          .select("id,title,full_name,program_id,flight_number,airline,flight_departure_time,flight_arrival_time,arrival_city,is_deleted")
          .eq("is_deleted", false)
          .order("full_name"),
        (supabase as any).from("programs").select("id,name").order("name"),
        (supabase as any).from("flight_itineraries").select("*").order("created_at", { ascending: false }),
      ])

      if (papasResult.error) throw papasResult.error
      // A list without its itineraries would look complete when it is not.
      if (itineraryResult.error && !isMissingTable(itineraryResult.error)) throw itineraryResult.error
      const papaRows = (papasResult.data ?? []) as PapaRow[]
      const activePapaIds = new Set(papaRows.map((p) => p.id))
      const papaById = new Map(papaRows.map((p) => [p.id, p]))
      const programRows = (programsResult.data ?? []) as Array<{ id: string; name: string }>
      const programById = new Map(programRows.map((program) => [program.id, program.name]))
      setPrograms(programRows)

      const itineraries = itineraryResult.error
        ? []
        : (itineraryResult.data ?? []).filter((item: any) => activePapaIds.has(item.papa_id))
      const itineraryById = new Map(itineraries.map((item: any) => [item.id, item]))
      let legs: any[] = []

      if (itineraries.length > 0) {
        const legResult = await (supabase as any)
          .from("flight_legs")
          .select("*")
          .in("itinerary_id", itineraries.map((item: any) => item.id))
          .order("scheduled_departure", { ascending: true })
        if (legResult.error && !isMissingTable(legResult.error)) throw legResult.error
        legs = legResult.data ?? []
      }

      const normalizedEntries: FlightEntry[] = legs.flatMap((leg: any) => {
        const itinerary = itineraryById.get(leg.itinerary_id) as any
        const papa = itinerary ? papaById.get(itinerary.papa_id) : null
        if (!papa || !leg.flight_number) return []
        const programId = itinerary.program_id ?? papa.program_id ?? null
        return [{
          key: `leg:${leg.id}`,
          legId: leg.id,
          papaId: papa.id,
          papaName: papa.full_name,
          papaTitle: papa.title,
          programId,
          programName: programId ? (programById.get(programId) ?? "Programme without a name") : "No programme",
          flightNumber: leg.flight_number,
          adsbCallsign: leg.adsb_callsign ?? null,
          icao24: leg.icao24 ?? null,
          airline: leg.airline ?? papa.airline ?? null,
          departureAirport: leg.departure_airport ?? null,
          arrivalAirport: leg.arrival_airport ?? papa.arrival_city ?? null,
          scheduledDeparture: leg.scheduled_departure ?? null,
          scheduledArrival: leg.scheduled_arrival ?? null,
          operationalStatus: itinerary.status === "cancelled" ? "cancelled" : (leg.status ?? "scheduled"),
        }]
      })

      const papasWithNormalizedLegs = new Set(normalizedEntries.map((entry) => entry.papaId))
      const legacyEntries: FlightEntry[] = papaRows
        .filter((papa) => papa.flight_number && !papasWithNormalizedLegs.has(papa.id))
        .map((papa) => ({
          key: `legacy:${papa.id}`,
          legId: null,
          papaId: papa.id,
          papaName: papa.full_name,
          papaTitle: papa.title,
          programId: papa.program_id,
          programName: papa.program_id ? (programById.get(papa.program_id) ?? "Programme without a name") : "No programme",
          flightNumber: papa.flight_number!,
          adsbCallsign: null,
          icao24: null,
          airline: papa.airline,
          departureAirport: null,
          arrivalAirport: papa.arrival_city,
          scheduledDeparture: papa.flight_departure_time,
          scheduledArrival: papa.flight_arrival_time,
          operationalStatus: "scheduled",
        }))

      const nextEntries = [...normalizedEntries, ...legacyEntries].sort((a, b) => {
        const aTime = a.scheduledDeparture ? new Date(a.scheduledDeparture).getTime() : Number.MAX_SAFE_INTEGER
        const bTime = b.scheduledDeparture ? new Date(b.scheduledDeparture).getTime() : Number.MAX_SAFE_INTEGER
        return aTime - bTime
      })

      setEntries(nextEntries)
      setSelectedKey((current) => {
        if (current && nextEntries.some((entry) => entry.key === current)) return current
        const now = Date.now()
        const active = nextEntries.find((entry) => {
          if (entry.operationalStatus === "cancelled") return false
          const dep = entry.scheduledDeparture ? new Date(entry.scheduledDeparture).getTime() : Number.NaN
          const arr = entry.scheduledArrival ? new Date(entry.scheduledArrival).getTime() : Number.NaN
          return Number.isFinite(dep) && Number.isFinite(arr) && now >= dep && now <= arr
        })
        const upcoming = nextEntries.find((entry) => entry.operationalStatus !== "cancelled" && (!entry.scheduledDeparture || new Date(entry.scheduledDeparture).getTime() >= now))
        return active?.key ?? upcoming?.key ?? nextEntries[0]?.key ?? null
      })

      setLoadWarning(itineraryResult.error ? "Full itineraries are not available yet. Showing the flight on each Papa's record." : null)
      setLoadError(null)
      setLoadedAt(Date.now())
    } catch (error) {
      // What is on screen stays, with the time it was read.
      setLoadError(friendlyErrorMessage(error, "Flight records could not be loaded."))
    } finally {
      setLoading(false)
    }
  }, [])

  useReloadOnDeletion(['programs', 'papas'], () => { void loadFlights() })

  useEffect(() => {
    void loadFlights()
  }, [loadFlights])

  const selectedEntry = useMemo(
    () => entries.find((entry) => entry.key === selectedKey) ?? null,
    [entries, selectedKey]
  )

  const refreshLive = useCallback(async (entry: FlightEntry, silent = false) => {
    if (!silent) setRefreshingKey(entry.key)
    try {
      if (entry.operationalStatus === "cancelled") {
        setLiveChecks((current) => ({
          ...current,
          [entry.key]: { state: null, checkedAt: new Date().toISOString(), message: "Cancelled flights are not polled." },
        }))
        return
      }
      const now = Date.now()
      const departure = entry.scheduledDeparture ? new Date(entry.scheduledDeparture).getTime() : Number.NaN
      const arrival = entry.scheduledArrival ? new Date(entry.scheduledArrival).getTime() : Number.NaN
      const trackingStart = Number.isFinite(departure) ? departure - 6 * 60 * 60 * 1000 : Number.NEGATIVE_INFINITY
      const trackingEnd = Number.isFinite(arrival)
        ? arrival + 6 * 60 * 60 * 1000
        : Number.isFinite(departure) ? departure + 24 * 60 * 60 * 1000 : Number.POSITIVE_INFINITY

      // Callsigns are reused. Never attach today's aircraft state to a future or
      // historic itinerary occurrence simply because the text happens to match.
      if (now < trackingStart || now > trackingEnd) {
        setLiveChecks((current) => ({
          ...current,
          [entry.key]: {
            state: null,
            checkedAt: new Date().toISOString(),
            message: now < trackingStart
              ? "Live matching opens six hours before the scheduled departure."
              : "This itinerary is outside its live tracking window.",
          },
        }))
        return
      }

      let state: FlightState | null = null
      if (entry.icao24) {
        state = await getFlightByIcao24(entry.icao24)
      } else {
        const lookup = entry.adsbCallsign || entry.flightNumber
        const results = await searchFlightsByCallsign(lookup)
        // A ticket says BA75 and the aircraft says BAW75. The server matches
        // either form, so the answer is checked against both as well.
        const expected = new Set(flightCallsignCandidates(lookup))
        state = results.find((candidate) => expected.has(normalizeFlightId(candidate.callsign))) ?? null
      }

      if (state && entry.legId) {
        // Persist only against this itinerary leg. The legacy shared
        // `flight_tracking` table is intentionally not read or written because
        // recurring callsigns can otherwise leak yesterday's state into today.
        try {
          await (supabase as any).from("flight_legs").update({
            telemetry_source: "opensky",
            telemetry_confidence: "matched",
            last_seen_at: new Date(state.last_contact * 1000).toISOString(),
            current_latitude: state.latitude,
            current_longitude: state.longitude,
            altitude: state.baro_altitude,
            velocity: state.velocity,
            heading: state.true_track,
          }).eq("id", entry.legId)
        } catch (persistenceError) {
          console.warn("Flight leg telemetry could not be persisted:", persistenceError)
        }
      }

      setLiveChecks((current) => ({
        ...current,
        [entry.key]: {
          state,
          checkedAt: new Date().toISOString(),
          message: state
            ? null
            : entry.adsbCallsign || entry.icao24
              ? "No current ADS-B contact for the configured aircraft."
              : "No aircraft is transmitting under this flight number. If it flies under another callsign, add that to the itinerary.",
        },
      }))
    } catch {
      setLiveChecks((current) => ({
        ...current,
        [entry.key]: {
          state: null,
          checkedAt: new Date().toISOString(),
          message: "The live flight service did not answer. It will be asked again shortly.",
        },
      }))
    } finally {
      if (!silent) setRefreshingKey(null)
    }
  }, [])

  useEffect(() => {
    if (!selectedEntry) return
    void refreshLive(selectedEntry, true)
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshLive(selectedEntry, true)
    }, 90_000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, refreshLive, selectedEntry])

  const filteredEntries = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return entries.filter((entry) => {
      if (programFilter !== "all" && entry.programId !== programFilter) return false
      if (!needle) return true
      return [
        entry.papaName,
        entry.papaTitle,
        entry.flightNumber,
        entry.adsbCallsign,
        entry.airline,
        entry.departureAirport,
        entry.arrivalAirport,
        entry.programName,
      ].filter(Boolean).join(" ").toLowerCase().includes(needle)
    })
  }, [entries, programFilter, query])

  const liveCount = entries.filter((entry) => scheduleState(entry, liveChecks[entry.key]).key === "live").length
  const selectedLive = selectedEntry ? liveChecks[selectedEntry.key] : undefined
  const selectedStatus = selectedEntry ? scheduleState(selectedEntry, selectedLive) : null

  return (
    <Section
      title={title}
      count={loadedAt !== null ? entries.length : undefined}
      className={className}
      actions={(
        <>
          {liveCount > 0 && <Badge variant="success">{`${liveCount} live`}</Badge>}
          <Button type="button" size="sm" variant="outline" aria-pressed={autoRefresh} onClick={() => setAutoRefresh((value) => !value)}>
            Auto refresh {autoRefresh ? "on" : "off"}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadFlights()} pending={loading && loadedAt !== null}>
            {!loading && <RefreshCw aria-hidden="true" />}
            Refresh records
          </Button>
        </>
      )}
    >
      <p className="mb-3 px-2 text-caption text-muted-foreground nav:px-0">{description}</p>

      {(loadWarning || (loadError && loadedAt !== null)) && (
        <PanelNotice className="mb-3">
          {loadError && loadedAt !== null ? `Could not refresh. Showing the flights as read at ${formatLagosTime(loadedAt)}.` : loadWarning}
        </PanelNotice>
      )}

      {loadError && loadedAt === null ? (
        <ErrorState title="We couldn't load Papa flights" description={loadError} onRetry={() => void loadFlights()} retrying={loading} />
      ) : loadedAt === null ? (
        <div role="status" aria-label="Loading Papa flights" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="skeleton h-72 rounded-xl" />
          <div className="skeleton h-72 rounded-xl" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState title="No Papa flights recorded" description="Add a flight to a Papa's record and it appears here." />
      ) : (
        <>
          <Toolbar className="mb-3">
            <SearchField
              label="Search flights by Papa, flight, airline or airport"
              placeholder="Papa, flight, airline or airport"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Select value={programFilter} onValueChange={setProgramFilter}>
              <SelectTrigger className="w-full sm:w-[15rem]" aria-label="Filter by programme"><SelectValue placeholder="Programme" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All programmes</SelectItem>
                {programs.map((program) => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Toolbar>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div ref={listRef} className="min-w-0">
              {filteredEntries.length === 0 ? (
                <EmptyState
                  title="No flights match"
                  action={<Button type="button" variant="outline" onClick={() => { setQuery(""); setProgramFilter("all") }}>Show every flight</Button>}
                />
              ) : (
                <Rows>
                  {filteredEntries.map((entry) => {
                    const status = scheduleState(entry, liveChecks[entry.key])
                    return (
                      <Row
                        key={entry.key}
                        onOpen={() => selectFlight(entry.key)}
                        selected={selectedKey === entry.key}
                        title={`${entry.papaTitle ? `${entry.papaTitle} ` : ""}${entry.papaName}`}
                        detail={(
                          <>
                            <span className="font-semibold tabular-nums text-foreground">{entry.flightNumber}</span>
                            {entry.adsbCallsign && ` (${entry.adsbCallsign})`}, {entry.departureAirport || "origin not known"} to {entry.arrivalAirport || "destination not known"}
                            <span className="block">{entry.programName}</span>
                          </>
                        )}
                        trailing={<Badge variant={status.tone} className="whitespace-normal text-left">{status.label}</Badge>}
                      />
                    )
                  })}
                </Rows>
              )}
            </div>

            <aside ref={detailRef} aria-label="The chosen flight" className="min-w-0 scroll-mt-[calc(var(--strip-h)+1rem)] rounded-xl bg-card p-4 text-card-foreground [--sf:var(--card)]">
              {selectedEntry && selectedStatus ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-[1.25rem] font-extrabold leading-6 tabular-nums">{selectedEntry.flightNumber}</h3>
                      <p className="mt-0.5 break-words text-caption text-muted-foreground">{selectedEntry.papaTitle ? `${selectedEntry.papaTitle} ` : ""}{selectedEntry.papaName}</p>
                    </div>
                    <Badge variant={selectedStatus.tone} className="whitespace-normal text-left">{selectedStatus.label}</Badge>
                  </div>
                  <p className="mt-2 text-caption text-muted-foreground">{selectedStatus.detail}</p>
                  <Facts className="mt-1">
                    <Fact name="Airline">{selectedEntry.airline || <span className="font-normal text-muted-foreground">Not supplied</span>}</Fact>
                    <Fact name="Departs">{formatMoment(selectedEntry.scheduledDeparture)}</Fact>
                    <Fact name="Arrives">{formatMoment(selectedEntry.scheduledArrival)}</Fact>
                    {selectedLive?.state && (
                      <>
                        <Fact name="Last signal">{formatLastContact(selectedLive.state.last_contact)}</Fact>
                        <Fact name="Height">{metersToFeet(selectedLive.state.baro_altitude) != null ? `${metersToFeet(selectedLive.state.baro_altitude)!.toLocaleString()} ft` : "Not known"}</Fact>
                        <Fact name="Speed">{metersPerSecondToKnots(selectedLive.state.velocity) != null ? `${metersPerSecondToKnots(selectedLive.state.velocity)!.toLocaleString()} kts` : "Not known"}</Fact>
                        <Fact name="Heading">{selectedLive.state.true_track != null ? `${Math.round(selectedLive.state.true_track)}°` : "Not known"}</Fact>
                        {selectedLive.state.latitude != null && selectedLive.state.longitude != null && (
                          <Fact name="Position"><span className="select-all tabular-nums">{selectedLive.state.latitude.toFixed(4)}, {selectedLive.state.longitude.toFixed(4)}</span></Fact>
                        )}
                      </>
                    )}
                  </Facts>
                  {!selectedLive?.state && (selectedLive?.message || "The live signal has not been checked yet.") !== selectedStatus.detail && (
                    <p className="mt-2 rounded-lg bg-muted px-3.5 py-2.5 text-caption">{selectedLive?.message || "The live signal has not been checked yet."}</p>
                  )}
                  <Button type="button" variant="outline" className="mt-3 w-full" onClick={() => void refreshLive(selectedEntry)} pending={refreshingKey === selectedEntry.key}>
                    Check live signal
                  </Button>
                </>
              ) : (
                <p className="py-8 text-center text-row font-normal text-muted-foreground">Choose a flight to see its times and live signal.</p>
              )}
            </aside>
          </div>
        </>
      )}
    </Section>
  )
}
