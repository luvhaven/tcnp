export type OpenSkyVector = [
  string, string | null, string, number | null, number, number | null, number | null,
  number | null, boolean, number | null, number | null, number | null, number[] | null,
  number | null, string | null, boolean, number,
]

export function normalizeFlightId(value: string | null | undefined) {
  return (value ?? '').replace(/\s+/g, '').toUpperCase()
}

/**
 * Airline codes as printed on a ticket (IATA, two characters) mapped to the
 * code the aircraft broadcasts (ICAO, three letters). A Papa's form holds the
 * ticket number ("BA 75"), but the aircraft transmits "BAW75", so matching the
 * ticket number alone finds nothing for most airlines.
 */
export const IATA_TO_ICAO_AIRLINE: Readonly<Record<string, string>> = {
  AA: 'AAL', AF: 'AFR', AT: 'RAM', AZ: 'ITY', BA: 'BAW', DL: 'DAL', EK: 'UAE', ET: 'ETH',
  EY: 'ETD', IB: 'IBE', KL: 'KLM', KQ: 'KQA', LH: 'DLH', LX: 'SWR', MS: 'MSR', P4: 'APK',
  QR: 'QTR', SA: 'SAA', SN: 'BEL', SV: 'SVA', TK: 'THY', TP: 'TAP', UA: 'UAL', VS: 'VIR',
  W3: 'ARA', WB: 'RWD', LO: 'LOT', AC: 'ACA', DT: 'DTA', HF: 'VRE', KP: 'SKK',
}

/**
 * Every callsign an aircraft flying this flight number could broadcast: the
 * number as typed, the ICAO form ("BA075" -> "BAW75" and "BAW075"), with and
 * without leading zeros. An ICAO callsign typed directly is kept as it is.
 */
export function flightCallsignCandidates(...values: Array<string | null | undefined>) {
  const out: string[] = []
  const add = (value: string) => { if (value && /^[A-Z0-9]{2,8}$/.test(value) && !out.includes(value)) out.push(value) }
  for (const raw of values) {
    const value = normalizeFlightId(raw)
    if (!value) continue
    add(value)
    const iata = value.match(/^([A-Z][A-Z0-9]|[0-9][A-Z])(\d{1,4})([A-Z]?)$/)
    if (iata) {
      const icao = IATA_TO_ICAO_AIRLINE[iata[1]]
      const digits = iata[2], suffix = iata[3]
      const trimmed = digits.replace(/^0+(?=\d)/, '')
      if (icao) { add(`${icao}${trimmed}${suffix}`); add(`${icao}${digits}${suffix}`) }
      add(`${iata[1]}${trimmed}${suffix}`)
      continue
    }
    const icaoWithZeros = value.match(/^([A-Z]{3})0+(\d+[A-Z]?)$/)
    if (icaoWithZeros) add(`${icaoWithZeros[1]}${icaoWithZeros[2]}`)
  }
  return out
}

export function isWithinFlightTrackingWindow(
  departure: string | null,
  arrival: string | null,
  itineraryStatus: string,
  now: number,
  windowMs = 6 * 60 * 60 * 1000,
) {
  const departureMs = departure ? new Date(departure).getTime() : Number.NaN
  const arrivalMs = arrival ? new Date(arrival).getTime() : Number.NaN
  if (Number.isFinite(departureMs) && now < departureMs - windowMs) return false
  if (Number.isFinite(arrivalMs) && now > arrivalMs + windowMs) return false
  // One time missing: no flight here lasts 18 hours, so the other end cannot be
  // further away. A whole day would let in the same number flown a day apart.
  const longest = 18 * 60 * 60 * 1000
  if (!Number.isFinite(arrivalMs) && now > departureMs + longest) return false
  if (!Number.isFinite(departureMs) && now < arrivalMs - longest) return false
  if (!Number.isFinite(departureMs) && !Number.isFinite(arrivalMs) && itineraryStatus !== 'active') return false
  return true
}

export function findOpenSkyFlightState(
  states: OpenSkyVector[],
  identifier: { icao24: string | null; callsign: string | null },
) {
  const expected = new Set(flightCallsignCandidates(identifier.callsign))
  return states
    .filter((state) => identifier.icao24
      ? state[0]?.toLowerCase() === identifier.icao24.toLowerCase()
      : Boolean(expected.size && expected.has(normalizeFlightId(state[1]))))
    .sort((a, b) => b[4] - a[4])[0] ?? null
}
