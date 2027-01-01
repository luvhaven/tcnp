import type { SignGlyph } from '@/lib/route/signs'
import { STOPS, type Road, type StopKey } from '@/lib/route/road'

const round = (value: number) => Math.round(value * 100) / 100

// ── Dashes ───────────────────────────────────────────────────────────────────

export interface DashFit { count: number; on: number; off: number }

/** Dashes that fill a length exactly: it starts and ends with one, and none is cut. */
export function fitDashes(length: number, on: number, off: number): DashFit | null {
  if (!(length >= on * 0.8)) return null
  const count = Math.max(1, Math.round((length + off) / (on + off)))
  const scale = length / (count * on + (count - 1) * off)
  return { count, on: on * scale, off: off * scale }
}

/** The same, as path data for a level stretch from a to b, in either direction. */
export function dashPath(a: number, b: number, y: number, on: number, off: number): string {
  const fit = fitDashes(Math.abs(b - a), on, off)
  if (!fit) return ''
  const dir = b > a ? 1 : -1
  let path = ''
  for (let index = 0; index < fit.count; index += 1) path += `M${round(a + dir * index * (fit.on + fit.off))} ${y}h${round(dir * fit.on)}`
  return path
}

export const crossPath = (x: number, y: number, r: number) =>
  `M${round(x - r)} ${round(y - r)}L${round(x + r)} ${round(y + r)}M${round(x + r)} ${round(y - r)}L${round(x - r)} ${round(y + r)}`

// ── Where the marker sits ────────────────────────────────────────────────────

/** Where a call sign puts Papa on his stretch of road. `unknown` puts him nowhere. */
export type SignStage = 'start' | 'moving' | 'end' | 'incident' | 'finished' | 'cancelled' | 'unknown'

export function stageOf(glyph: SignGlyph | null): SignStage {
  switch (glyph) {
    case 'planned': case 'vanguard': return 'start'
    case 'first_course': case 'dessert': case 'cocktail': case 'blue_cocktail': case 'red_cocktail': case 're_order': return 'moving'
    case 'chapman': case 'arrived': return 'end'
    case 'broken_arrow': return 'incident'
    case 'completed': return 'finished'
    case 'cancelled': return 'cancelled'
    default: return 'unknown'
  }
}

/**
 * How far along his stretch the marker is drawn, 0 to 1. It is fixed by the
 * call sign and is not a measurement. Null when there is no marker: not
 * started, over, or a status that does not say.
 */
export function markerFraction(glyph: SignGlyph | null): number | null {
  if (glyph === 'vanguard') return 0
  if (glyph === 'first_course' || glyph === 'dessert') return 0.22
  if (glyph === 'chapman' || glyph === 'arrived') return 1
  const stage = stageOf(glyph)
  return stage === 'moving' || stage === 'incident' ? 0.5 : null
}

// ── By route: the monitor's columns ──────────────────────────────────────────

/** Eagle Square, the Nest and the Theatre across a cell of this width. */
export function stopColumns(width: number): Record<StopKey, number> {
  const from = 8, to = width - 20
  return { eagle_square: from, nest: Math.round(from + (to - from) * (168 / 328)), theatre: to }
}

export type StopMark = 'solid' | 'ring' | 'wait' | 'bar' | 'arrived'
export interface TrackPlan {
  /** 1 going out (left to right), -1 coming home. */
  dir: 1 | -1
  stops: { x: number; y: number; mark: StopMark }[]
  covered: { from: number; to: number; y: number } | null
  ahead: string
  marker: { x: number; y: number } | null
  cross: { x: number; y: number } | null
  slash: { x: number; y: number } | null
  /** Columns this trip does not touch. */
  faint: number[]
}

const RING_CLEAR = 11
const DROP = 4

/** The road between two points on one level. `from` null: we do not know where he started. */
function stretch(glyph: SignGlyph | null, a: number, b: number, y: number, startKnown: boolean): Omit<TrackPlan, 'faint'> {
  const dir = b > a ? 1 : -1
  const plan: Omit<TrackPlan, 'faint'> = { dir, stops: [], covered: null, ahead: '', marker: null, cross: null, slash: null }
  const start = (mark: StopMark, level = y) => { if (startKnown) plan.stops.push({ x: a, y: level, mark }) }
  const end = (mark: StopMark, level = y) => plan.stops.push({ x: b, y: level, mark })
  const fraction = markerFraction(glyph)

  switch (stageOf(glyph)) {
    case 'incident': {
      const middle = (a + b) / 2, gap = 15
      start('solid', y - DROP)
      plan.covered = { from: a, to: middle - dir * gap, y: y - DROP }
      plan.ahead = dashPath(middle + dir * (gap + 2), b - dir * RING_CLEAR, y + DROP, 9, 6)
      end('ring', y + DROP)
      plan.cross = { x: middle, y }
      break
    }
    case 'finished':
      start('solid'); end('solid')
      plan.covered = { from: a, to: b, y }
      break
    case 'cancelled': {
      const middle = (a + b) / 2
      start('ring'); end('ring')
      plan.ahead = dashPath(a + dir * RING_CLEAR, middle - dir * 10, y, 9, 6) + dashPath(middle + dir * 10, b - dir * RING_CLEAR, y, 9, 6)
      plan.slash = { x: middle, y }
      break
    }
    // Two rings and no road between them: the stops are known, his place is not.
    case 'unknown':
      start('ring'); end('ring')
      break
    case 'start':
      start(glyph === 'vanguard' ? 'wait' : 'ring'); end('ring')
      plan.ahead = dashPath(a + dir * (glyph === 'vanguard' ? 15 : RING_CLEAR), b - dir * RING_CLEAR, y, 9, 6)
      break
    case 'end':
      start('solid')
      plan.covered = { from: a, to: b - (glyph === 'arrived' ? dir * 9 : 0), y }
      end(glyph === 'arrived' ? 'arrived' : 'bar')
      if (glyph === 'chapman') plan.marker = { x: b - dir * 2, y }
      break
    case 'moving': {
      const x = round(a + (b - a) * (fraction ?? 0.5))
      start('solid')
      plan.covered = { from: a, to: round(x - dir * 8), y }
      plan.ahead = dashPath(x + dir * 14, b - dir * RING_CLEAR, y, 9, 6)
      end('ring')
      plan.marker = { x, y }
    }
  }
  return plan
}

/**
 * A trip drawn in the monitor's columns, right to left when he is going home.
 * Null when it cannot be drawn there: the place he is going to is not one of
 * the three stops, or is not recorded.
 */
export function trackPlan(road: Road | null | undefined, glyph: SignGlyph | null, width: number, height = 28): TrackPlan | null {
  const to = road?.to?.stop
  if (!to) return null
  const columns = stopColumns(width)
  const from = road?.from?.stop ?? null
  if (from === to) return null
  const b = columns[to]
  // Papa came by himself, or from an address with no column: the line starts short of the stop, with no dot.
  const a = from ? columns[from] : to === 'eagle_square' ? (columns.eagle_square + columns.nest) / 2
    : (columns[STOPS[STOPS.indexOf(to) - 1]] + b) / 2
  const low = Math.min(a, b), high = Math.max(a, b)
  return {
    ...stretch(glyph, a, b, height / 2, from !== null),
    faint: STOPS.map(stop => columns[stop]).filter(x => x < low || x > high),
  }
}

// ── By time ──────────────────────────────────────────────────────────────────

const MINUTE = 60_000

export interface TimeScale {
  width: number
  now: number
  /** The first and last time the cell can show. */
  from: number
  to: number
  at: (time: number) => number
  ticks: { time: number; x: number }[]
}

export interface TimedJourney {
  glyph: SignGlyph | null
  /** When he left, or is due to leave if he has not. */
  leftAt?: number | null
  reportedAt?: number | null
  plannedAt?: number | null
}

/**
 * One scale for every row, so one Now line runs down the table. It holds every
 * time the rows have, up to three hours either side of now; anything further
 * off is drawn from the edge. `text` is how much larger the words are than normal.
 */
export function timeScale(journeys: TimedJourney[], now: number, width: number, endRoom = 70, text = 1): TimeScale {
  const reach = 180 * MINUTE
  const clamp = (time: number) => Math.min(now + reach, Math.max(now - reach, time))
  const times = journeys.flatMap(({ leftAt, reportedAt, plannedAt }) => [leftAt, reportedAt, plannedAt])
    .filter((time): time is number => typeof time === 'number' && Number.isFinite(time)).map(clamp)
  let from = Math.min(now, ...times), to = Math.max(now, ...times)
  const short = 60 * MINUTE - (to - from)
  if (short > 0) { from -= short / 2; to += short / 2 }
  const x0 = 18 + 38 * text, x1 = Math.max(x0 + 40, width - endRoom)
  const perMs = (x1 - x0) / (to - from)
  const at = (time: number) => round(x0 + (time - from) * perMs)
  const step = [15, 30, 60, 120].map(minutes => minutes * MINUTE).find(size => size * perMs >= 72 * text) ?? 120 * MINUTE
  const ticks: TimeScale['ticks'] = []
  const first = from - (x0 - 20) / perMs, last = to + (endRoom - 20) / perMs
  for (let time = Math.ceil(first / step) * step; time <= last; time += step) {
    // The Now label takes this room at the top of the table.
    if (Math.abs(at(time) - at(now)) >= 64 * text) ticks.push({ time, x: at(time) })
  }
  return { width, now, from, to, at, ticks }
}

export interface TimePlan extends Omit<TrackPlan, 'faint' | 'dir'> {
  /** Where the "left" time stands: its right edge. */
  startLabel: number | null
  /** Where the place he is going to stands: its left edge. */
  endLabel: number | null
}

/** One row against the clock: from the time he left, to his last report, to the planned time. */
export function timePlan({ glyph, leftAt, reportedAt, plannedAt }: TimedJourney, scale: TimeScale, height = 30): TimePlan {
  const y = height / 2
  const plan: TimePlan = { stops: [], covered: null, ahead: '', marker: null, cross: null, slash: null, startLabel: null, endLabel: null }
  const given = (time: number | null | undefined): time is number => typeof time === 'number' && Number.isFinite(time)
  const place = (time: number) => scale.at(Math.min(scale.to, Math.max(scale.from, time)))
  const inside = (time: number) => time >= scale.from && time <= scale.to
  const stage = stageOf(glyph)
  const start = given(leftAt) ? place(leftAt) : null
  const planned = given(plannedAt) ? place(plannedAt) : null
  if (start !== null) plan.startLabel = start - 14

  if (stage === 'start' || stage === 'cancelled') {
    const first = start ?? (glyph === 'vanguard' && given(reportedAt) ? place(reportedAt) : null)
    if (first !== null) plan.stops.push({ x: first, y, mark: glyph === 'vanguard' ? 'wait' : 'ring' })
    if (planned !== null && (first === null || planned - first >= 16)) {
      plan.stops.push({ x: planned, y, mark: 'ring' })
      if (first !== null) {
        const from = first + (glyph === 'vanguard' ? 16 : RING_CLEAR), to = planned - RING_CLEAR, middle = (first + planned) / 2
        // A cancelled trip is struck out here as well, or it would look like one that is still to run.
        if (stage === 'cancelled') { plan.slash = { x: middle, y }; plan.ahead = dashPath(from, middle - 10, y, 9, 6) + dashPath(middle + 10, to, y, 9, 6) }
        else plan.ahead = dashPath(from, to, y, 9, 6)
      }
    }
    const last = plan.stops[plan.stops.length - 1]
    if (last) plan.endLabel = last.x + 13
    return plan
  }

  const seen = given(reportedAt) ? place(reportedAt) : null
  // Without the time of a report there is no point on this scale to put him at.
  if (seen === null || stage === 'unknown') {
    if (start !== null) plan.stops.push({ x: start, y, mark: stage === 'unknown' ? 'ring' : 'solid' })
    if (planned !== null && (start === null || planned - start >= 16)) plan.stops.push({ x: planned, y, mark: 'ring' })
    const last = plan.stops[plan.stops.length - 1]
    if (last) plan.endLabel = last.x + 13
    return plan
  }

  const incident = stage === 'incident'
  const lift = incident ? DROP : 0
  const begun = start !== null && seen - start > 10
  if (begun) {
    plan.covered = { from: start, to: seen - (incident ? 14 : stage === 'moving' ? 8 : 0), y: y - lift }
    if (plan.covered.to <= plan.covered.from) plan.covered = null
    if (inside(leftAt as number)) plan.stops.push({ x: start, y: y - lift, mark: 'solid' })
  }
  if (incident) plan.cross = { x: seen, y }
  else if (stage === 'finished') plan.stops.push({ x: seen, y, mark: 'solid' })
  else if (glyph === 'arrived') plan.stops.push({ x: seen, y, mark: 'arrived' })
  else plan.marker = { x: seen, y }
  if (glyph === 'chapman') plan.stops.push({ x: seen + 8, y, mark: 'bar' })

  plan.endLabel = seen + (glyph === 'chapman' ? 21 : incident ? 17 : 16)
  // The road ahead runs only to a planned time that is still ahead of the report.
  if (planned !== null && (stage === 'moving' || incident) && planned - seen >= 17) {
    plan.ahead = dashPath(seen + (incident ? 15 : 14), planned - RING_CLEAR, y + lift, 9, 6)
    plan.stops.push({ x: planned, y: y + lift, mark: 'ring' })
    plan.endLabel = planned + 13
  }
  return plan
}

// ── My Ops: the route into the button ────────────────────────────────────────

/** From the right edge of the hood to the middle of the ring in the orange action. */
export const ROUTE_END_INSET = 48
/** The room at the right edge when the road ends at a stop instead. */
const END_STOP_INSET = 34

type Segment = { d: string; length: number }
const across = (from: number, to: number): Segment => ({ d: `H${round(to)}`, length: Math.abs(to - from) })

/** The rise from the first stop to the second: 60 across and 54 up. */
const CLIMB = 60
function climb(x: number, low: number, high: number): Segment {
  const points = [[x, low], [x + 32, low], [x + 26, high], [x + CLIMB, high]]
  let length = 0, [px, py] = points[0]
  for (let step = 1; step <= 40; step += 1) {
    const t = step / 40, u = 1 - t
    const [nx, ny] = [0, 1].map(axis => u * u * u * points[0][axis] + 3 * u * u * t * points[1][axis] + 3 * u * t * t * points[2][axis] + t * t * t * points[3][axis])
    length += Math.hypot(nx - px, ny - py); px = nx; py = ny
  }
  return { d: `C${points.slice(1).map(point => point.join(' ')).join(' ')}`, length }
}

export type RouteForm = 'tall' | 'line'

export interface RouteLayoutInput {
  form: RouteForm
  width: number
  height: number
  glyph: SignGlyph | null
  /** Stops behind him: 0, 1 or 2. Only the tall form draws two, and with none the road comes in from the edge. */
  past: number
  /** The road runs on into the orange action. Ignored when he is not moving. */
  intoAction: boolean
  hasPlannedTime: boolean
}

export interface RouteLayout {
  stage: SignStage
  intoAction: boolean
  stroke: number
  covered: string
  ahead: string
  aheadDash: string
  stops: { x: number; y: number; r: number; mark: StopMark }[]
  marker: { x: number; y: number; r: number } | null
  cross: { x: number; y: number; r: number } | null
  slash: { x: number; y: number } | null
  /** Left edge and top of each stop's words; the first belongs to stops[0]. */
  stopLabels: { left: number; top: number }[]
  markerLabel: { left: number; top: number } | null
  /** From the right edge. */
  endLabelRight: number
}

export function routeLayout({ form, width, height, glyph, past, intoAction, hasPlannedTime }: RouteLayoutInput): RouteLayout {
  const tall = form === 'tall'
  const stage = stageOf(glyph)
  const enters = intoAction && stage === 'moving'
  const low = tall ? 88 : 12, high = tall ? 34 : 12
  const r = tall ? 14.5 : 12.5, stopR = tall ? 9 : 8, turn = tall ? 34 : 24
  const [on, off] = tall ? [15, 9] : [13, 8]
  const cx = width - ROUTE_END_INSET, endX = width - END_STOP_INSET, endY = high
  const two = tall && past > 1 && (stage === 'moving' || stage === 'incident' || stage === 'end')
  const justOff = glyph === 'first_course' || glyph === 'dessert'
  const layout: RouteLayout = {
    stage, intoAction: enters, stroke: tall ? 8 : 7, covered: '', ahead: '', aheadDash: '',
    stops: [], marker: null, cross: null, slash: null, stopLabels: [{ left: 20, top: low + (tall ? 16 : 14) }], markerLabel: null,
    endLabelRight: enters ? ROUTE_END_INSET + (tall ? 20 : 16) : 20,
  }
  const FIRST = 46
  // With one stop behind him and just off it, he is still on the lower level, so the rise starts later.
  const lowMarker = tall && justOff && !two
  const riseAt = 72 + (lowMarker ? 66 : 0)
  const rise = tall ? climb(riseAt, low, high) : null
  const levelTo = (x: number) => (rise ? `H${riseAt}${rise.d}H${round(x)}` : `H${round(x)}`)

  const dashed = (fromX: number, fromY: number) => {
    const parts: Segment[] = []
    let x = fromX
    if (rise && fromY === low) { parts.push(across(x, riseAt), rise); x = riseAt + CLIMB }
    if (enters) {
      parts.push(across(x, cx - turn), { d: `a${turn} ${turn} 0 0 1 ${turn} ${turn}`, length: (Math.PI * turn) / 2 }, { d: `V${round(height)}`, length: Math.max(0, height - high - turn) })
    } else {
      parts.push(across(x, endX - stopR - 9))
    }
    const fit = fitDashes(parts.reduce((sum, part) => sum + part.length, 0), on, off)
    if (!fit) return
    layout.ahead = `M${round(fromX)} ${fromY}${parts.map(part => part.d).join('')}`
    layout.aheadDash = `${round(fit.on)} ${round(fit.off)}`
  }

  const firstStop = (mark: StopMark) => { if (past > 0) layout.stops.push({ x: FIRST, y: low, r: stopR, mark }) }
  const lastStop = (mark: StopMark, y = endY) => layout.stops.push({ x: endX, y, r: stopR, mark })
  const secondStop = () => {
    layout.stops.push({ x: 146, y: high, r: stopR, mark: 'solid' })
    layout.stopLabels.push({ left: 128, top: high + 18 })
  }

  switch (stage) {
    case 'moving': {
      let x: number, y = high
      if (lowMarker) { x = FIRST + 50; y = low }
      else if (tall) {
        const stop = two ? 146 : riseAt + CLIMB
        x = justOff ? stop + 44 : Math.max(stop + 44, Math.min((width * 232) / 390, cx - turn - r - 24))
      } else {
        // Keep the words apart: "Planned" needs 50 beside the marker's 92, "No time planned" needs 108.
        const room = cx - 16 - (hasPlannedTime ? 50 : 108) - 54
        x = justOff ? 142 : Math.max(142, Math.min(Math.max(196, width * 0.5), room))
      }
      layout.covered = lowMarker ? `M-12 ${low}H${round(x)}` : `M-12 ${low}${levelTo(x)}`
      firstStop('solid')
      if (two) secondStop()
      layout.marker = { x: round(x), y, r }
      dashed(x + r + 6.5, y)
      if (!enters) lastStop('ring')
      layout.markerLabel = { left: lowMarker ? 20 : round(x - (tall ? 34 : 46)), top: tall ? y - 40 : low + 14 }
      break
    }
    case 'incident': {
      const x = Math.max(tall ? (two ? 190 : 176) : 142, (width * 232) / 390), arm = tall ? 12 : 8, fall = tall ? 8 : 6
      layout.covered = `M-12 ${low}${levelTo(x - arm - 16)}`
      firstStop('solid')
      if (two) secondStop()
      layout.cross = { x: round(x), y: high + fall / 2, r: arm }
      const from = x + arm + 15, to = endX - stopR - 9
      const fit = fitDashes(to - from, on, off)
      if (fit) { layout.ahead = `M${round(from)} ${high + fall}H${round(to)}`; layout.aheadDash = `${round(fit.on)} ${round(fit.off)}` }
      lastStop('ring', high + fall)
      layout.markerLabel = { left: round(x - (tall ? 34 : 46)), top: tall ? high - 40 : low + 14 }
      break
    }
    case 'end': {
      firstStop('solid')
      if (two) secondStop()
      if (glyph === 'chapman') {
        const barLeft = endX - 6
        layout.stops.push({ x: barLeft, y: high, r: tall ? 20 : 12, mark: 'bar' })
        layout.marker = { x: barLeft - r - 1, y: high, r }
        layout.covered = `M-12 ${low}${levelTo(barLeft - r - 4)}`
      } else {
        const ring = tall ? 16 : 11
        layout.stops.push({ x: endX - 4, y: high, r: ring, mark: 'arrived' })
        layout.covered = `M-12 ${low}${levelTo(endX - 4 - ring)}`
      }
      break
    }
    case 'start':
      firstStop(glyph === 'vanguard' ? 'wait' : 'ring')
      dashed(past > 0 ? FIRST + stopR + 9 : 20, low)
      lastStop('ring')
      break
    case 'finished':
      layout.covered = `M${past > 0 ? FIRST : -12} ${low}${levelTo(endX)}`
      firstStop('solid'); lastStop('solid')
      break
    case 'cancelled': {
      // One level: a road that will not run does not climb anywhere.
      const middle = (FIRST + endX) / 2
      firstStop('ring')
      layout.stops.push({ x: endX, y: low, r: stopR, mark: 'ring' })
      const length = middle - 18 - (FIRST + stopR + 9)
      const fit = fitDashes(length, on, off)
      if (fit) {
        layout.ahead = `M${round(middle - 18)} ${low}h${round(-length)}M${round(middle + 18)} ${low}h${round(length)}`
        layout.aheadDash = `${round(fit.on)} ${round(fit.off)}`
      }
      layout.slash = { x: round(middle), y: low }
      break
    }
    case 'unknown':
      firstStop('ring')
      layout.stops.push({ x: endX, y: low, r: stopR, mark: 'ring' })
  }
  return layout
}
