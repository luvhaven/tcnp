import { markerFraction, stageOf } from '@/lib/route/geometry'
import { STOPS, STOP_NAMES, type Road, type StopKey } from '@/lib/route/road'
import { standingSign, type RouteSign } from '@/lib/route/signs'

export interface CircuitJourney {
  id: string
  /** The whole name, for a screen reader: "Pastor Seyi Brightwater". */
  papa: string
  /** Under the marker on desktop: "Brightwater". */
  shortName: string
  initials: string
  status: string | null | undefined
  /** A standing traffic or position report. */
  report?: string | null
  road: Road | null
  href?: string
}

/** A stop, or a stretch between two: `out:0` is Eagle Square to the Nest, `home:1` the Theatre to the Nest. */
export type CircuitSlot = `stop:${StopKey}` | `${'out' | 'home'}:${0 | 1}`

export interface CircuitMarker {
  key: string
  kind: 'stop' | 'moving' | 'incident'
  journeys: CircuitJourney[]
  /** The call sign, when the marker is one journey. */
  sign: RouteSign | null
  /** "between Eagle Square and the Nest", "at the Theatre". */
  where: string
  x: number
  y: number
  /** On the bottom edge: coming home. */
  home: boolean
  /** Another marker is close beside it on that edge, so its name and call sign take two lines. */
  tight: boolean
}

export interface CircuitLayout {
  width: number
  height: number
  top: number
  bottom: number
  pad: number
  stops: Record<StopKey, number>
  markers: CircuitMarker[]
  /** Under way or planned, but with no place on this picture. */
  missing: CircuitJourney[]
  /** Broken Arrow with no place on this picture: each one is said on its own, never in a count or a grey note. */
  missingIncidents: CircuitJourney[]
}

/**
 * Where a journey stands on the circuit, from its last report. Straight from
 * Eagle Square to the Theatre is drawn on the first stretch, the only part of
 * the road he is known to have reached. Null: over, or not a place shown here.
 */
export function circuitSlot(journey: Pick<CircuitJourney, 'status' | 'report' | 'road'>): CircuitSlot | null {
  const stage = stageOf(standingSign(journey.status, journey.report).glyph)
  const from = journey.road?.from?.stop ?? null, to = journey.road?.to?.stop ?? null
  if (stage === 'start') return from && `stop:${from}`
  if (stage === 'end') return to && `stop:${to}`
  if ((stage !== 'moving' && stage !== 'incident') || !to || from === to) return null
  const start = from ? STOPS.indexOf(from) : null, end = STOPS.indexOf(to)
  if (start === null) return end === 0 ? 'home:0' : `out:${(end - 1) as 0 | 1}`
  return end > start ? `out:${start as 0 | 1}` : `home:${(start - 1) as 0 | 1}`
}

const inWords = (stop: StopKey) => (stop === 'eagle_square' ? STOP_NAMES[stop] : stop === 'nest' ? 'the Nest' : 'the Theatre')
function slotWords(slot: CircuitSlot): string {
  const [edge, place] = slot.split(':')
  if (edge === 'stop') return `at ${inWords(place as StopKey)}`
  const near = inWords(STOPS[Number(place)]), far = inWords(STOPS[Number(place) + 1])
  return edge === 'out' ? `going from ${near} towards ${far}` : `coming back from ${far} towards ${near}`
}

const GAPS: CircuitSlot[] = ['out:0', 'out:1', 'home:1', 'home:0']
/** Below this there is only room for initials. */
export const CIRCUIT_NAMES_FROM = 620

/** The least room for a name between two markers. */
const NAME_ROOM = 88

export function circuitLayout(journeys: CircuitJourney[], width: number): CircuitLayout {
  const wide = width >= CIRCUIT_NAMES_FROM
  const placed = new Map<CircuitSlot, CircuitJourney[]>(), broken = new Map<CircuitSlot, CircuitJourney[]>()
  const missing: CircuitJourney[] = [], missingIncidents: CircuitJourney[] = []
  for (const journey of journeys) {
    const stage = stageOf(standingSign(journey.status, journey.report).glyph)
    if (stage === 'finished' || stage === 'cancelled') continue
    const slot = circuitSlot(journey)
    if (!slot) { (stage === 'incident' ? missingIncidents : missing).push(journey); continue }
    const map = stage === 'incident' ? broken : placed
    map.set(slot, [...(map.get(slot) ?? []), journey])
  }

  const anyBroken = broken.size > 0
  const crowded = (slot: CircuitSlot) => (broken.get(slot)?.length ?? 0) + (placed.has(slot) ? 1 : 0) > 1
  const edge = wide ? 70 : anyBroken ? 56 : 62
  // On a phone the Nest gives a little room to the side that holds the emergency.
  const lean = wide || !anyBroken ? 0 : crowded('out:0') && !crowded('out:1') ? 11 : crowded('out:1') && !crowded('out:0') ? -11 : 0
  const stops: CircuitLayout['stops'] = { eagle_square: edge, nest: Math.round(width / 2) + lean, theatre: width - edge }
  const top = wide ? 30 : 22, bottom = wide ? 138 : anyBroken ? 96 : 110

  // Two in one stretch can stand side by side only where both names fit: on a phone they are a count.
  const stretch = (width - edge * 2) / 2
  const singles = new Map<CircuitSlot, number>(GAPS.map(slot => [slot, wide && stretch / ((broken.get(slot)?.length ?? 0) + 3) >= NAME_ROOM ? 2 : 1]))
  const unitsIn = (slot: CircuitSlot) => { const size = placed.get(slot)?.length ?? 0; return size <= (singles.get(slot) ?? 1) ? size : 1 }
  const total = () => STOPS.reduce((sum, stop) => sum + (placed.has(`stop:${stop}`) ? 1 : 0), 0) + GAPS.reduce((sum, slot) => sum + unitsIn(slot), 0)
  if (wide) for (const slot of ['home:0', 'home:1', 'out:0', 'out:1'] as CircuitSlot[]) if (total() > 8) singles.set(slot, 1)
  // Seven places and six markers: both stretches home become one count.
  const mergedHome = !wide && total() > 6 && placed.has('home:0') && placed.has('home:1')

  const markers: CircuitMarker[] = []
  const add = (slot: CircuitSlot, kind: CircuitMarker['kind'], group: CircuitJourney[], x: number, y: number, where = slotWords(slot)) => markers.push({
    // One journey keeps its key as it moves along the road, so the marker keeps the keyboard's place.
    key: group.length === 1 ? group[0].id : `${slot}:${kind}:count`, kind, journeys: group,
    sign: group.length === 1 ? standingSign(group[0].status, group[0].report) : null, where, x: Math.round(x), y, home: slot.startsWith('home'), tight: false,
  })
  for (const stop of STOPS) {
    const group = placed.get(`stop:${stop}`)
    if (group) add(`stop:${stop}`, 'stop', group, stops[stop], top)
  }
  for (const slot of GAPS) {
    const home = slot.startsWith('home'), index = Number(slot.split(':')[1])
    const a = stops[STOPS[index]], b = stops[STOPS[index + 1]], y = home ? bottom : top
    const group = mergedHome && home ? [] : placed.get(slot) ?? []
    const groups = group.length <= (singles.get(slot) ?? 1) ? group.map(journey => [journey]) : [group]
    // Broken Arrow is never part of a count. On a phone one stands on the road and a second in the same stretch just inside it.
    const incidents = broken.get(slot) ?? []
    const onRoad = wide ? incidents : incidents.slice(0, 1), rest = incidents.slice(onRoad.length)
    const units = [...onRoad.map(journey => ({ kind: 'incident' as const, group: [journey] })), ...groups.map(own => ({ kind: 'moving' as const, group: own }))]
    // First Course and Dessert have only just left, so they stand nearer the stop behind them.
    const along = ({ group: [journey] }: { group: CircuitJourney[] }) => markerFraction(standingSign(journey.status, journey.report).glyph) ?? 0.5
    units.sort((one, other) => (along(one) - along(other)) * (home ? -1 : 1))
    units.forEach((unit, position) => add(slot, unit.kind, unit.group, a + ((b - a) * (position + 1)) / (units.length + 1), y))
    rest.forEach((journey, position) => add(slot, 'incident', [journey], (a + b) / 2 + (position - (rest.length - 1) / 2) * 44, home ? y - 44 : y + 44))
  }
  if (mergedHome) add('home:1', 'moving', [...(placed.get('home:1') ?? []), ...(placed.get('home:0') ?? [])], stops.nest, bottom, 'coming back from the Theatre')

  const below = markers.filter(marker => marker.home)
  for (const marker of below) marker.tight = below.some(other => other !== marker && Math.abs(other.x - marker.x) < 170)
  const names = below.some(marker => marker.tight) ? 62 : below.length ? 44 : 32
  return { width, height: bottom + (wide ? names : 24), top, bottom, pad: wide || !anyBroken ? 10 : 5, stops, markers, missing, missingIncidents }
}
