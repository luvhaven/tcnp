/**
 * The film. One number (how far the page has been scrolled, counted in
 * scenes) decides where the camera is, what time it is and where everything
 * has got to, so scrolling back runs the day backwards.
 */
import { FLIGHT, HALL, HOTEL, LEAD_START, ROUTE } from './city'
import { Path } from './mesh'

export const SCENES = ['hero', 'arrivals', 'road', 'rooms', 'seats', 'alert', 'phone'] as const

/** Look-at point, distance, compass and height of the camera, and where on the screen the subject sits. */
export interface Shot { x: number; y: number; z: number; d: number; az: number; el: number; ox: number; oy: number }
const FIELDS = ['x', 'y', 'z', 'd', 'az', 'el', 'ox', 'oy'] as const

type Key<T> = [number, T]
const shot = (x: number, y: number, z: number, d: number, az: number, el: number, ox = 0, oy = 0): Shot => ({ x, y, z, d, az, el, ox, oy })

/** Wide screens: words on the left, subject on the right. */
const WIDE: Key<Shot>[] = [
  [0, shot(-150, 15, -40, 92, -87, 5.5, 0, 0.1)],
  [0.22, shot(-146, 13, -36, 100, -70, 8, 0.05, 0.05)],
  [0.62, shot(-132, 6, -8, 104, 8, 20, 0.3, -0.1)],
  [1, shot(-143, 3, 0, 84, 24, 18, 0.42, -0.1)],
  [1.35, shot(-136, 2, 3, 70, 46, 17, 0.42, -0.08)],
  [1.7, shot(-34, 5, 6, 120, 44, 19, 0.4, -0.16)],
  [2.35, shot(6, 9, 6, 116, 12, 13, 0.4, -0.2)],
  [2.7, shot(HOTEL[0], 20, -10, 150, 34, 16, 0.34, -0.06)],
  [3.35, shot(HOTEL[0], 21, -12, 118, 14, 9, 0.36, -0.08)],
  [3.68, shot(HALL[0] + 2, 6, HALL[2] + 14, 128, -24, 13, 0.32, -0.12)],
  [4.35, shot(HALL[0] + 1, 2, HALL[2] - 2, 132, 16, 43, 0.34, -0.04)],
  [4.75, shot(40, 0, -4, 300, -14, 34, 0.18, -0.05)],
  [5.3, shot(18, 0, -4, 330, -40, 42, 0.22, 0)],
  [6, shot(6, 0, 0, 720, -90, 82)],
]

/** Tall screens: words on top, subject below. */
const TALL: Key<Shot>[] = [
  [0, shot(-150, 15, -40, 140, -87.5, 5.5, 0, 0.2)],
  [0.22, shot(-146, 13, -34, 150, -70, 9, 0, 0)],
  [0.62, shot(-134, 4, -6, 170, 12, 24, 0, -0.36)],
  [1.35, shot(-134, 2, 4, 112, 48, 21, 0, -0.38)],
  [1.7, shot(-22, 5, 6, 190, 50, 22, 0, -0.38)],
  [2.35, shot(4, 9, 6, 180, 22, 16, 0, -0.38)],
  [2.7, shot(HOTEL[0], 18, -10, 230, 32, 18, 0, -0.38)],
  [3.35, shot(HOTEL[0], 20, -12, 188, 16, 11, 0, -0.4)],
  [3.68, shot(HALL[0] + 2, 6, HALL[2] + 14, 250, -22, 17, 0, -0.4)],
  [4.35, shot(HALL[0] + 1, 2, HALL[2] - 2, 262, 12, 46, 0, -0.4)],
  [4.75, shot(40, 0, 0, 420, -30, 40, 0, -0.3)],
  [5.3, shot(16, 0, 0, 520, -62, 48, 0, -0.3)],
  [6, shot(6, 0, 0, 720, -90, 82)],
]

/** Where each unit's work happens; index matches UNITS in LandingPage. */
export const UNIT_SHOTS: { shot: Shot; time: number }[] = [
  { shot: shot(6, 0, 0, 720, -90, 82), time: 3 },
  { shot: shot(-138, 1, 0, 118, -52, 32), time: 0 },
  { shot: shot(0, 6, 6, 104, 58, 24), time: 0 },
  { shot: shot(HALL[0] - 6, 2, HALL[2] - 8, 200, -90, 60), time: 1 },
  { shot: shot(HOTEL[0], 27, -12, 190, 26, 9), time: 2 },
  { shot: shot(HOTEL[0] + 2, 5, -2, 92, -28, 24), time: 1 },
  { shot: shot(HALL[0], 5, HALL[2] - 16, 92, 24, 24), time: 2 },
  { shot: shot(HALL[0] + 8, 6, HALL[2] - 18, 70, -16, 17), time: 3 },
  { shot: shot(-132.6, 1.2, 5, 34, 24, 12), time: 0 },
  { shot: shot(HOTEL[0] + 13, 7, -8, 58, 40, 36), time: 0 },
  { shot: shot(HALL[0] + 2, 5, HALL[2] + 28, 104, -20, 10), time: 1 },
]

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
export const smooth = (v: number) => { const k = clamp(v); return k * k * (3 - 2 * k) }
export const mix = (a: number, b: number, k: number) => a + (b - a) * k

/** How fast a curve is going as it passes a mark, limited so it never overshoots one. */
const passing = (before: number, after: number) => before * after <= 0 ? 0
  : Math.sign(after) * Math.min(Math.abs(before + after) / 2, 3 * Math.abs(before), 3 * Math.abs(after))

/** One curve through every mark: it slows for a mark but only stops where the value holds. */
export function marks(t: number, keys: Key<number>[], ends: 'rest' | 'run' = 'rest') {
  const n = keys.length
  if (t <= keys[0][0]) return keys[0][1]
  if (t >= keys[n - 1][0]) return keys[n - 1][1]
  let i = 1
  while (keys[i][0] <= t) i++
  const slope = (j: number) => (keys[j][1] - keys[j - 1][1]) / (keys[j][0] - keys[j - 1][0])
  if (keys[i][1] === keys[i - 1][1]) return keys[i][1]
  const [ta, a] = keys[i - 1], [tb, b] = keys[i], span = tb - ta, k = (t - ta) / span, k2 = k * k, k3 = k2 * k
  const ma = i > 1 ? passing(slope(i - 1), slope(i)) : ends === 'run' ? slope(i) : 0
  const mb = i < n - 1 ? passing(slope(i), slope(i + 1)) : ends === 'run' ? slope(i) : 0
  return (2 * k3 - 3 * k2 + 1) * a + (k3 - 2 * k2 + k) * span * ma + (-2 * k3 + 3 * k2) * b + (k3 - k2) * span * mb
}

/** The camera never stops dead: a curve through every shot. */
function track(t: number, keys: Key<Shot>[]): Shot {
  const n = keys.length
  if (t <= keys[0][0]) return { ...keys[0][1] }
  if (t >= keys[n - 1][0]) return { ...keys[n - 1][1] }
  let i = 1
  while (keys[i][0] < t) i++
  const [ta, a] = keys[i - 1], [tb, b] = keys[i], span = tb - ta, k = (t - ta) / span
  const before = keys[i - 2], after = keys[i + 1]
  const out = {} as Shot
  for (const f of FIELDS) {
    const slope = (b[f] - a[f]) / span
    const ma = before ? passing((a[f] - before[1][f]) / (ta - before[0]), slope) : 0
    const mb = after ? passing(slope, (after[1][f] - b[f]) / (after[0] - tb)) : 0
    const k2 = k * k, k3 = k2 * k
    out[f] = (2 * k3 - 3 * k2 + 1) * a[f] + (k3 - 2 * k2 + k) * span * ma + (-2 * k3 + 3 * k2) * b[f] + (k3 - k2) * span * mb
  }
  return out
}

const onRoad = (x: number, z: number) => ROUTE.nearest(x, z)
const BRIDGE = onRoad(-12, 6), BRIDGE_END = onRoad(24, 6), PORCH = onRoad(68, 6), DOORS = onRoad(146, 19)
const OVERHEAD = FLIGHT.nearest(-105, -41), TOUCHDOWN = FLIGHT.nearest(-170, -40)

/** Out again at first light, once the day is done. */
export const DEPARTURE = new Path([[-300, 2.55, -40], [-190, 2.55, -40], [-140, 3.2, -40], [-90, 14, -38], [-20, 38, -30], [90, 76, -10]])

export interface Scene {
  shot: Shot
  time: number
  /** Distances along the road and the flight path. */
  lead: number
  flight: number
  /** The guest's walk from the aircraft steps to the car. */
  walk: number
  hotel: number
  roof: number
  crowd: number
  /** Width of the road line: a thread on the ground, a ribbon on the map. */
  line: number
  /** How shallow the lens is: 1 makes everything look like a miniature. */
  soft: number
  /** How far this has become a map. */
  map: number
  /** Rain on the runway, and how far the headline has sunk into it. */
  wet: number
  sink: number
}

/** The shots are framed for a 16:9 window. On a squarer one, step back and further right, clear of the words. */
function fit(shot: Shot, aspect: number, how = 1): Shot {
  const square = clamp((1.8 - aspect) / 0.6) * how
  return { ...shot, d: shot.d * (1 + square * 0.2), ox: shot.ox + square * 0.1 }
}

/** `aspect` is width over height; words sit beside the picture when `wide`, above it when not. */
export function sceneAt(t: number, wide: boolean, aspect = 1.8): Scene {
  return {
    shot: wide ? fit(track(t, WIDE), aspect, clamp(6 - t)) : track(t, TALL),
    time: marks(t, [[0.12, 3], [0.8, 0], [2.4, 0], [2.85, 1], [3.45, 1], [3.8, 2], [4.4, 2], [4.75, 3]]),
    lead: marks(t, [[1.42, LEAD_START], [2, BRIDGE], [2.45, BRIDGE_END], [2.95, PORCH], [3.4, PORCH], [4, DOORS]]),
    flight: marks(t, [[0, OVERHEAD], [0.36, TOUCHDOWN], [0.86, FLIGHT.length]]),
    walk: marks(t, [[0.95, 0], [1.4, 1]]),
    hotel: marks(t, [[2.5, 0.06], [3.3, 0.8]]),
    roof: marks(t, [[3.68, 0], [3.98, 1]]),
    crowd: marks(t, [[3.8, 0], [4.18, 1]]),
    line: marks(t, [[4.4, 0.34], [5, 1.5], [5.4, 1.5], [6, 2.6]]),
    soft: marks(t, [[2.4, 1], [2.9, 0.4], [3.4, 0.4], [3.9, 0.8], [4.4, 0.8], [5, 0.5], [6, 0]]),
    wet: marks(t, [[0.45, 1], [0.85, 0]]), sink: marks(t, [[0.1, 0], [0.42, 1]]),
    map: marks(t, [[4.6, 0], [5, 0.6], [5.4, 0.6], [6, 1]]),
  }
}

/** The last picture answers the first: the same runway, and the jet climbing away from you. */
export function closingScene(k: number, wide: boolean, aspect = 1.8): Scene {
  const end = sceneAt(4.3, wide, aspect)
  return {
    ...end, roof: 0, crowd: 0, line: 0.34, map: 0, soft: 0.7, time: mix(3, 2.92, k), hotel: 0.5, wet: 1, sink: 1, walk: 1, lead: LEAD_START, flight: 0,
    shot: wide ? shot(-150, 17, -40, mix(96, 106, k), mix(-84, -92, k), mix(8, 5, k), 0.16, -0.1) : shot(-150, 17, -40, mix(150, 170, k), mix(-86, -91, k), mix(8, 5, k), 0, -0.1),
  }
}

/** Follow towards a goal at the same speed on every screen. */
export const chase = (from: number, to: number, dt: number, rate: number) => to + (from - to) * Math.exp(-dt * rate)

/** A value with weight: it gathers speed and settles, so a jump in its goal is never felt as a jolt. */
export interface Weight { at: number; speed: number }
export function follow(from: Weight, goal: number, dt: number, rate: number): Weight {
  const gap = from.at - goal, pull = (from.speed + rate * gap) * dt, fade = Math.exp(-rate * dt)
  return { at: goal + (gap + pull) * fade, speed: (from.speed - rate * pull) * fade }
}

export function chaseShot(from: Shot, to: Shot, dt: number, rate: number): Shot {
  const out = {} as Shot
  for (const f of FIELDS) out[f] = chase(from[f], to[f], dt, rate)
  return out
}

export function mixShot(a: Shot, b: Shot, k: number): Shot {
  const out = {} as Shot
  for (const f of FIELDS) out[f] = mix(a[f], b[f], k)
  return out
}
