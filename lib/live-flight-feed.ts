import { flightCallsignCandidates, normalizeFlightId, type OpenSkyVector } from '@/lib/flight-tracking'

/**
 * Live aircraft positions for one flight at a time, from the free ADSB.lol
 * feed (no key, positions a few seconds old). OpenSky's anonymous quota is
 * about 100 world-wide refreshes a day, which cannot follow a Papa's flight in
 * real time; this asks only for the flights we watch.
 *
 * Only the flight's callsign or aircraft address leaves the server, never a
 * Papa's name. Results are cached briefly so every open screen shares one
 * lookup.
 */
const ADSB_LOL = 'https://api.adsb.lol/v2'
const CACHE_MS = 10_000
const FEET_TO_METERS = 0.3048
const KNOTS_TO_MPS = 0.514444

type AdsbAircraft = {
  hex?: string; flight?: string; r?: string; t?: string
  lat?: number; lon?: number; alt_baro?: number | 'ground'; alt_geom?: number
  gs?: number; track?: number; baro_rate?: number; squawk?: string
  seen?: number; seen_pos?: number
}

const cache = new Map<string, { at: number; value: Promise<{ now: number; ac: AdsbAircraft[] } | null> }>()

function fetchAdsb(path: string) {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const value = fetch(`${ADSB_LOL}${path}`, {
    headers: { 'User-Agent': 'TCNP-Protocol-Flight-Watch/1.0' },
    cache: 'no-store',
    signal: AbortSignal.timeout(6_000),
  })
    .then(async (response) => {
      if (!response.ok) return null
      const body = await response.json() as { now?: number; ac?: AdsbAircraft[] }
      return { now: body.now ?? Date.now(), ac: Array.isArray(body.ac) ? body.ac : [] }
    })
    .catch(() => null)
  cache.set(path, { at: Date.now(), value })
  if (cache.size > 300) for (const [key, entry] of cache) if (Date.now() - entry.at > CACHE_MS) cache.delete(key)
  return value
}

/** The ADSB.lol record in OpenSky's state-vector layout, which the screens already read. */
export function adsbToOpenSkyVector(ac: AdsbAircraft, nowMs: number): OpenSkyVector | null {
  if (!ac.hex || typeof ac.lat !== 'number' || typeof ac.lon !== 'number') return null
  const nowSeconds = Math.floor(nowMs / 1000)
  const onGround = ac.alt_baro === 'ground'
  const baro = typeof ac.alt_baro === 'number' ? ac.alt_baro * FEET_TO_METERS : onGround ? 0 : null
  return [
    ac.hex.toLowerCase(),
    ac.flight ? ac.flight.padEnd(8, ' ') : null,
    '',
    nowSeconds - Math.round(ac.seen_pos ?? 0),
    nowSeconds - Math.round(ac.seen ?? ac.seen_pos ?? 0),
    ac.lon,
    ac.lat,
    baro,
    onGround,
    typeof ac.gs === 'number' ? ac.gs * KNOTS_TO_MPS : null,
    typeof ac.track === 'number' ? ac.track : null,
    typeof ac.baro_rate === 'number' ? (ac.baro_rate * FEET_TO_METERS) / 60 : null,
    null,
    typeof ac.alt_geom === 'number' ? ac.alt_geom * FEET_TO_METERS : null,
    ac.squawk ?? null,
    false,
    0,
  ]
}

/**
 * Live state for a flight: by aircraft address when known, otherwise by every
 * callsign the flight number could be broadcast as. Null when the aircraft is
 * not transmitting (not yet departed, landed and switched off) or the feed is
 * unreachable; callers fall back to OpenSky.
 */
export async function lookupLiveFlight(identifier: { icao24?: string | null; callsign?: string | null; flightNumber?: string | null }) {
  const icao24 = identifier.icao24?.trim().toLowerCase()
  if (icao24 && /^[a-f0-9]{6}$/.test(icao24)) {
    const result = await fetchAdsb(`/hex/${icao24}`)
    const vector = result?.ac.map((ac) => adsbToOpenSkyVector(ac, result.now)).find(Boolean)
    if (vector) return vector
  }
  for (const callsign of flightCallsignCandidates(identifier.callsign, identifier.flightNumber)) {
    const result = await fetchAdsb(`/callsign/${encodeURIComponent(callsign)}`)
    const vector = result?.ac
      .filter((ac) => normalizeFlightId(ac.flight) === callsign)
      .map((ac) => adsbToOpenSkyVector(ac, result.now))
      .filter((state): state is OpenSkyVector => Boolean(state))
      .sort((a, b) => b[4] - a[4])[0]
    if (vector) return vector
  }
  return null
}
