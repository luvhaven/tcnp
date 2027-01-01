import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { canAccessCommandCentre, isAdmin } from '@/lib/utils'
import { fetchActiveUnitMemberships, unitAccess } from '@/lib/unit-access'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { flightCallsignCandidates, normalizeFlightId } from '@/lib/flight-tracking'
import { lookupLiveFlight } from '@/lib/live-flight-feed'

export const dynamic = 'force-dynamic'

const OPENSKY_BASE_URL = 'https://opensky-network.org/api'

export async function GET(request: Request) {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
    if (authError || !user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const { data: profile, error: profileError } = await supabase
        .from('users')
        .select('role, has_admin_access, activation_status, is_active')
        .eq('id', user.id)
        .maybeSingle()
    if (profileError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
    if (!profile || profile.activation_status !== 'active' || profile.is_active === false) {
        return NextResponse.json({ error: 'Active account required' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
    }
    // Command and administrators, Delta Oscars on duty, and members of Alpha
    // (flight search is a read). Alpha membership comes from unit_memberships;
    // the Oscar label is not read (it grants nothing).
    let allowed = canAccessCommandCentre(profile.role, null, profile.has_admin_access)
        || isAdmin(profile.role, profile.has_admin_access)
        || profile.role === 'delta_oscar'
    if (!allowed) {
        const { memberships } = await fetchActiveUnitMemberships(supabase as any, user.id)
        allowed = unitAccess(memberships, 'alpha', { role: profile.role, hasAdminAccess: profile.has_admin_access }).isMember
    }
    if (!allowed) {
        return NextResponse.json({ error: 'Alpha, Command, or administrator access required' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })
    }
    // Per officer, so officers sharing one Wi-Fi network do not lock each other out.
    const rateLimit = await checkRateLimit(request, `flight-search:${user.id}`, 30, 60_000)
    if (!rateLimit.success) {
        return NextResponse.json({ error: 'Too many flight searches. Try again shortly.' }, {
            status: 429,
            headers: { 'Cache-Control': 'private, no-store' },
        })
    }

    const { searchParams } = new URL(request.url)
    const icao24 = searchParams.get('icao24')
    const callsign = searchParams.get('callsign')
    const bounds = searchParams.get('bounds') // lamin,lomin,lamax,lomax
    if (icao24 && !/^[a-f0-9]{6}$/i.test(icao24)) return NextResponse.json({ error: 'Invalid aircraft address.' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } })
    if (callsign && !/^[a-z0-9\s]{2,12}$/i.test(callsign)) return NextResponse.json({ error: 'Invalid callsign.' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } })
    if (bounds) {
        const coordinates = bounds.split(',').map(Number)
        if (coordinates.length !== 4 || coordinates.some(value => !Number.isFinite(value)) ||
            Math.abs(coordinates[0]) > 90 || Math.abs(coordinates[2]) > 90 ||
            Math.abs(coordinates[1]) > 180 || Math.abs(coordinates[3]) > 180 ||
            coordinates[0] >= coordinates[2] || coordinates[1] >= coordinates[3]) {
            return NextResponse.json({ error: 'Invalid map bounds.' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } })
        }
    }

    try {
        // A single flight comes from the live per-flight feed first (seconds
        // old, no daily quota); OpenSky is the fallback.
        if ((callsign || icao24) && !bounds) {
            const live = await lookupLiveFlight({ icao24, callsign })
            if (live) {
                return NextResponse.json({ time: Math.floor(Date.now() / 1000), states: [live], source: 'ADSB.lol' }, { headers: { 'Cache-Control': 'private, no-store' } })
            }
        }

        let apiUrl = `${OPENSKY_BASE_URL}/states/all`

        if (icao24) {
            apiUrl += `?icao24=${icao24}`
        } else if (bounds) {
            const [lamin, lomin, lamax, lomax] = bounds.split(',')
            apiUrl += `?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`
        }

        // Next.js will cache this fetch on the server side for 60 seconds
        const response = await fetch(apiUrl, {
            headers: {
                // Required by OpenSky to identify traffic, anonymous is fine but custom is better
                'User-Agent': 'TCNP-Journey-Management/1.0'
            },
            next: { revalidate: 60 },
            signal: AbortSignal.timeout(10000)
        })

        if (!response.ok) {
            console.warn(`OpenSky API error (Route Handler): ${response.status} - ${response.statusText}`)
            return NextResponse.json(
                { error: `OpenSky API error: ${response.status}`, states: null },
                { status: response.status, headers: { 'Cache-Control': 'private, no-store' } }
            )
        }

        const data = await response.json()

        // If client requested a specific callsign, we filter it server-side to avoid sending 30MB of data
        if (callsign && data.states) {
            // The ticket number ("BA75") and the broadcast callsign ("BAW75") both match.
            const candidates = new Set(flightCallsignCandidates(callsign))
            const matchingStates = data.states.filter((state: any[]) =>
                state[1] !== null && candidates.has(normalizeFlightId(state[1]))
            )
            return NextResponse.json({
                time: data.time,
                states: matchingStates
            }, { headers: { 'Cache-Control': 'private, no-store' } })
        }

        return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
    } catch (error) {
        console.error('Failed to fetch from OpenSky:', error)
        return NextResponse.json(
            { error: 'Failed to fetch flight data', states: null },
            { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        )
    }
}
