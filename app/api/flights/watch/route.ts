import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessCommandCentre, isAdmin } from '@/lib/utils'
import { fetchActiveUnitMemberships, unitAccess } from '@/lib/unit-access'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { findOpenSkyFlightState, isWithinFlightTrackingWindow, type OpenSkyVector } from '@/lib/flight-tracking'
import { lookupLiveFlight } from '@/lib/live-flight-feed'

export const dynamic = 'force-dynamic'

const OPENSKY_API = 'https://opensky-network.org/api/states/all'
const OPENSKY_TOKEN_URL = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token'
const ANONYMOUS_REFRESH_SECONDS = 15 * 60
const AUTHENTICATED_REFRESH_SECONDS = 2 * 60
// The per-flight live feed is cheap, so screens refresh every 30 seconds.
const LIVE_REFRESH_SECONDS = 30
const TRACKING_WINDOW_MS = 6 * 60 * 60 * 1000

type FlightWatchTarget = {
  id: string
  papaName: string
  papaTitle: string | null
  flightNumber: string
  callsign: string | null
  icao24: string | null
  airline: string | null
  departureAirport: string | null
  arrivalAirport: string | null
  scheduledDeparture: string | null
  scheduledArrival: string | null
  itineraryStatus: string
}

let cachedToken: { value: string; expiresAt: number } | null = null
// One world-wide OpenSky snapshot shared by every viewer, used only for flights
// the live feed cannot see, so the small anonymous quota is not spent every
// 30 seconds.
let openSkySnapshot: { at: number; ttlMs: number; time: number | null; states: OpenSkyVector[] } | null = null

async function getOpenSkyToken() {
  const clientId = process.env.OPENSKY_CLIENT_ID
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET
  if (!clientId || !clientSecret) return null
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value

  const response = await fetch(OPENSKY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`OpenSky authentication failed (${response.status})`)
  const result = await response.json() as { access_token?: string; expires_in?: number }
  if (!result.access_token) throw new Error('OpenSky did not return an access token')
  cachedToken = {
    value: result.access_token,
    expiresAt: Date.now() + Math.max(60, result.expires_in ?? 1800) * 1000,
  }
  return cachedToken.value
}

export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: caller, error: callerError } = await supabase
      .from('users')
      .select('role, has_admin_access, activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()

    if (callerError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
      return NextResponse.json({ error: 'Active account required' }, { status: 403 })
    }
    // Command, administrators and Alpha (the Eagle Square unit) follow Papa
    // flights. Role or Alpha unit membership only: an Oscar label grants nothing.
    let allowed = canAccessCommandCentre(caller.role, null, caller.has_admin_access)
      || isAdmin(caller.role, caller.has_admin_access)
    if (!allowed) {
      const { memberships } = await fetchActiveUnitMemberships(supabase as any, user.id)
      allowed = unitAccess(memberships, 'alpha', { role: caller.role, hasAdminAccess: caller.has_admin_access }).isMember
    }
    if (!allowed) {
      return NextResponse.json({ error: 'Command, Alpha or administrator access required' }, { status: 403 })
    }
    // Per officer, so a room of officers on one Wi-Fi network does not lock each other out.
    const rateLimit = await checkRateLimit(request, `command-flight-watch:${user.id}`, 8, 60_000)
    if (!rateLimit.success) {
      return NextResponse.json({ error: 'Flight watch is refreshing too often. Try again shortly.' }, { status: 429 })
    }

    const admin = createAdminClient() as any
    const { data: itineraries, error: itineraryError } = await admin
      .from('flight_itineraries')
      .select('id, papa_id, status')
      .neq('status', 'cancelled')
    if (itineraryError) throw itineraryError

    const itineraryRows = itineraries ?? []
    const itineraryIds = itineraryRows.map((row: any) => row.id)
    const papaIds = Array.from(new Set(itineraryRows.map((row: any) => row.papa_id).filter(Boolean)))
    if (!itineraryIds.length || !papaIds.length) {
      return NextResponse.json({
        source: 'OpenSky Network',
        authenticatedProvider: Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET),
        refreshAfterSeconds: LIVE_REFRESH_SECONDS,
        providerDataAt: null,
        flights: [],
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    const [papasResult, legsResult] = await Promise.all([
      admin.from('papas').select('id, title, full_name, is_deleted, arrival_country').in('id', papaIds),
      admin.from('flight_legs')
        .select('id, itinerary_id, flight_number, adsb_callsign, icao24, airline, departure_airport, arrival_airport, scheduled_departure, scheduled_arrival, status')
        .in('itinerary_id', itineraryIds)
        .neq('status', 'cancelled'),
    ])
    if (papasResult.error) throw papasResult.error
    if (legsResult.error) throw legsResult.error

    const papaById = new Map((papasResult.data ?? [])
      .filter((papa: any) => !papa.is_deleted)
      .map((papa: any) => [papa.id, papa]))
    const itineraryById = new Map(itineraryRows.map((row: any) => [row.id, row]))
    const now = Date.now()
    const flights: FlightWatchTarget[] = (legsResult.data ?? []).flatMap((leg: any) => {
      const itinerary = itineraryById.get(leg.itinerary_id) as any
      const papa = itinerary ? papaById.get(itinerary.papa_id) as any : null
      if (!papa || !isWithinFlightTrackingWindow(leg.scheduled_departure, leg.scheduled_arrival, itinerary.status, now, TRACKING_WINDOW_MS)) return []
      return [{
        id: leg.id,
        papaName: papa.full_name,
        papaTitle: papa.title,
        flightNumber: leg.flight_number,
        callsign: leg.adsb_callsign || leg.flight_number,
        icao24: leg.icao24?.toLowerCase() ?? null,
        airline: leg.airline,
        // The Papa-form sync writes the arrival country into departure_airport;
        // show "Origin pending" rather than a wrong origin.
        departureAirport: leg.departure_airport && leg.departure_airport !== papa.arrival_country ? leg.departure_airport : null,
        arrivalAirport: leg.arrival_airport,
        scheduledDeparture: leg.scheduled_departure,
        scheduledArrival: leg.scheduled_arrival,
        itineraryStatus: itinerary.status,
      }]
    })

    if (!flights.length) {
      return NextResponse.json({
        source: 'OpenSky Network',
        authenticatedProvider: Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET),
        refreshAfterSeconds: LIVE_REFRESH_SECONDS,
        providerDataAt: null,
        flights: [],
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    const live = await Promise.all(flights.map((flight) => lookupLiveFlight({
      icao24: flight.icao24, callsign: flight.callsign, flightNumber: flight.flightNumber,
    })))

    let vectors: OpenSkyVector[] = []
    let providerTime: number | null = null
    let token: string | null = null
    let openSkyError: { status: number; retryAfter: string | null } | null = null
    if (live.some((state) => !state)) {
      token = await getOpenSkyToken().catch(() => null)
      const ttlMs = (token ? AUTHENTICATED_REFRESH_SECONDS : ANONYMOUS_REFRESH_SECONDS) * 1000
      if (openSkySnapshot && Date.now() - openSkySnapshot.at < openSkySnapshot.ttlMs) {
        vectors = openSkySnapshot.states
        providerTime = openSkySnapshot.time
      } else {
        const headers = new Headers({ 'User-Agent': 'TCNP-Protocol-Central-Application/4.4' })
        if (token) headers.set('Authorization', `Bearer ${token}`)
        const response = await fetch(OPENSKY_API, { headers, cache: 'no-store', signal: AbortSignal.timeout(12_000) })
          .catch(() => null)
        if (response?.ok) {
          const data = await response.json() as { time?: number; states?: OpenSkyVector[] | null }
          vectors = data.states ?? []
          providerTime = data.time ?? null
          openSkySnapshot = { at: Date.now(), ttlMs, time: providerTime, states: vectors }
        } else {
          // Keep the last snapshot rather than blanking the map.
          if (openSkySnapshot) { vectors = openSkySnapshot.states; providerTime = openSkySnapshot.time }
          openSkyError = {
            status: response?.status ?? 502,
            retryAfter: response?.headers.get('x-rate-limit-retry-after-seconds') || response?.headers.get('retry-after') || null,
          }
        }
      }
    }

    if (openSkyError && live.every((state) => !state) && !vectors.length) {
      const { status, retryAfter } = openSkyError
      return NextResponse.json({
        error: status === 429
          ? 'Flight data providers are rate limiting us. The last known positions are retained.'
          : 'Flight positions are temporarily unavailable. Try again shortly.',
        retryAfterSeconds: retryAfter ? Number(retryAfter) : null,
      }, {
        status: status === 429 ? 429 : 502,
        headers: { 'Cache-Control': 'private, no-store', ...(retryAfter ? { 'Retry-After': retryAfter } : {}) },
      })
    }

    const flightsWithState = flights.map((flight: FlightWatchTarget, index: number) => {
      const state = live[index] ?? findOpenSkyFlightState(vectors, flight)
      const lastContact = state?.[4] ?? null
      return {
        ...flight,
        source: live[index] ? 'ADSB.lol' : state ? 'OpenSky Network' : null,
        state: state ? {
          icao24: state[0],
          callsign: state[1]?.trim() || null,
          latitude: state[6],
          longitude: state[5],
          altitudeMeters: state[7],
          speedMetersPerSecond: state[9],
          heading: state[10],
          onGround: state[8],
          lastContact,
          ageSeconds: lastContact ? Math.max(0, Math.floor(Date.now() / 1000) - lastContact) : null,
        } : null,
      }
    })
    const newestLive = live.reduce<number | null>((latest, state) => state && (!latest || state[4] > latest) ? state[4] : latest, null)
    const dataAt = newestLive ?? providerTime

    return NextResponse.json({
      source: live.some(Boolean) ? 'ADSB.lol live feed (OpenSky fallback)' : 'OpenSky Network',
      authenticatedProvider: Boolean(token),
      refreshAfterSeconds: LIVE_REFRESH_SECONDS,
      providerDataAt: dataAt ? new Date(dataAt * 1000).toISOString() : null,
      flights: flightsWithState,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Command flight watch failed:', error)
    return NextResponse.json({ error: 'Flight tracking is temporarily unavailable. Try again later.' }, {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
}
