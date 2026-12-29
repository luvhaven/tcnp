/**
 * The model city. West to east: an airfield, a lagoon with a cable-stayed
 * bridge, a hotel on the avenue, and the hall. One road joins them all.
 * The hall is modelled on The Covenant Place, Iganmu, where most programmes
 * are held, with the National Arts Theatre as its neighbour. The rest is invented.
 */
import { KIND, MAT, Mesh, Path, seeded, type V3 } from './mesh'

export interface City {
  ground: Mesh
  car: Mesh
  plane: Mesh
  roof: Mesh
  person: Mesh
  seat: Mesh
  /** x, y, z, yaw for each seat in the hall. */
  seats: Float32Array
  /** How many of them, from the front, are kept for guests. */
  held: number
  /** x, z of every street lamp, and of the runway edge lights. */
  lamps: [number, number, number][]
  runwayLights: [number, number, number][]
  footprints: { x: number; z: number; w: number; d: number; yaw: number }[]
}

export const PLANE_STAND: V3 = [-140, 2.55, -5]
export const HOTEL: V3 = [64, 0, -18]
export const HALL: V3 = [142, 0, -20]
export const HALL_SIZE = { half: 28, deep: 26, eaves: 8.4, ridge: 14.6 }
const NEIGHBOUR = [136, -112]
export const LEAD_START = 47
export const CAR_GAP = 8.4
/** Welcome team: two lines either side of the carpet. */
export const WELCOME: V3[] = [0, 1, 2, 3, 4].flatMap(i => [[-134.6, 0, 1.6 + i * 1.7], [-130.8, 0, 1.6 + i * 1.7]] as V3[])

const hill = (x: number) => { const k = Math.max(0, 1 - Math.pow((x + 2) / 48, 2)); return 7 * k * k }

/** The one road every guest travels. */
export const ROUTE = new Path([
  [-172, 0, 15], [-150, 0, 15], [-128, 0, 15], [-108, 0, 16], [-90, 0, 18], [-74, 0, 15], [-60, 0, 8], [-46, hill(-46), 6],
  [-32, hill(-32), 6], [-16, hill(-16), 6], [-2, hill(-2), 6], [12, hill(12), 6], [28, hill(28), 6], [44, hill(44), 6],
  [60, 0, 6], [78, 0, 7], [96, 0, 13], [112, 0, 18], [130, 0, 19], [146, 0, 19],
])

/** In over the lagoon, down, around, and on to the stand. */
export const FLIGHT = new Path([
  [150, 84, -50], [40, 56, -46], [-40, 41, -43], [-92, 27, -41], [-136, 9.5, -40], [-162, 2.55, -40], [-180, 2.55, -40], [-196, 2.55, -36], [-203, 2.55, -23],
  [-194, 2.55, -10], [-172, 2.55, -5], PLANE_STAND,
])

const shoreWest = (z: number) => -37 + 5 * Math.sin(z * 0.031) + 2.6 * Math.sin(z * 0.083 + 1)
const shoreEast = (z: number) => 33 + 6 * Math.sin(z * 0.027 + 2) + 2.4 * Math.sin(z * 0.09)

export function buildCity(detail: 'high' | 'low'): City {
  const rnd = seeded(20)
  const g = new Mesh()
  const footprints: City['footprints'] = []
  const lamps: City['lamps'] = []
  const runwayLights: City['runwayLights'] = []
  const stand = (x: number, z: number, w: number, d: number, yaw = 0) => footprints.push({ x, z, w, d, yaw })

  // ── Ground and water ────────────────────────────────────────
  const FAR = 620, NEAR_EDGE = 420
  for (let z = -NEAR_EDGE; z < NEAR_EDGE; z += 6) {
    const z1 = z + 6
    const w0 = shoreWest(z), w1 = shoreWest(z1), e0 = shoreEast(z), e1 = shoreEast(z1)
    g.paint(MAT.land)
    g.quad([-FAR, 0, z1], [w1, 0, z1], [w0, 0, z], [-FAR, 0, z])
    g.quad([e1, 0, z1], [FAR, 0, z1], [FAR, 0, z], [e0, 0, z])
    g.paint(MAT.roof)
    g.quad([w1, -2.4, z1], [w0, -2.4, z], [w0, 0, z], [w1, 0, z1])
    g.quad([e0, -2.4, z], [e1, -2.4, z1], [e1, 0, z1], [e0, 0, z])
  }
  g.paint(MAT.water).quad([-60, -1.9, NEAR_EDGE], [60, -1.9, NEAR_EDGE], [60, -1.9, -NEAR_EDGE], [-60, -1.9, -NEAR_EDGE])

  // ── Airfield ────────────────────────────────────────────────
  const flat = (x0: number, z0: number, x1: number, z1: number, y: number, mat: number) =>
    g.paint(mat).quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0])
  flat(-460, -50, -92, -30, 0.03, MAT.road)
  flat(-214, -30, -96, 24, 0.03, MAT.road)
  for (let x = -450; x < -100; x += 13) flat(x, -40.4, x + 7, -39.6, 0.06, MAT.mark)
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) flat(-108, -40 + s * (2.4 + i * 1.25) - 0.35, -96, -40 + s * (2.4 + i * 1.25) + 0.35, 0.06, MAT.mark)
  for (let x = -440; x <= -92; x += 11) { runwayLights.push([x, 0.5, -50.6], [x, 0.5, -29.4]) }
  // Lead-in line on the stand
  for (let i = 0; i < 26; i++) flat(-194 + i * 2.4, -5.15, -193 + i * 2.4, -4.85, 0.06, MAT.mark)

  // Terminal: a long low hall with a wave of roof fins
  const TX = -78, TZ = -20
  g.paint(MAT.blockB, KIND.windows, 40).box(TX, 0, TZ, 17, 7, 58, 0, MAT.roof)
  for (let i = 0; i < 15; i++) {
    const z = TZ - 28 + i * 4
    g.paint(MAT.blockA).box(TX, 7, z, 21, 0.9 + 1.5 * Math.abs(Math.sin(i * 0.52)), 2.3)
  }
  stand(TX, TZ, 17, 58)
  // Jet bridges
  for (const z of [-33, -14]) { g.paint(MAT.blockA).box(-92, 2.4, z, 12, 2.2, 2.4); g.paint(MAT.roof).box(-97, 0, z, 1, 2.6, 1); stand(-92, z, 12, 2.4) }
  // Control tower
  g.paint(MAT.blockB).cyl(-70, 0, -62, 3.2, 2.1, 27, 16)
  g.paint(MAT.glass).cyl(-70, 27, -62, 3.6, 5, 3.4, 16)
  g.paint(MAT.blockA).cyl(-70, 30.4, -62, 5.6, 5.2, 1.1, 16)
  g.paint(MAT.team).bar([-70, 31.5, -62], [-70, 38, -62], 0.14)
  g.paint(MAT.accent).box(-70, 38, -62, 0.7, 0.7, 0.7)
  stand(-70, -62, 7, 7)
  // Hangars
  for (const [x, z] of [[-212, -76], [-244, -76], [-276, -76]]) {
    g.paint(MAT.blockB).box(x, 0, z, 26, 7, 20)
    g.paint(MAT.blockA)
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * i / 7, b = Math.PI * (i + 1) / 7
      const p = (t: number, k: number): V3 => [x - Math.cos(t) * 13.4, 7 + Math.sin(t) * 5.4, z + k * 10.4]
      g.quad(p(a, 1), p(b, 1), p(b, -1), p(a, -1))
      g.tri([x, 7, z + 10.4], p(b, 1), p(a, 1)); g.tri([x, 7, z - 10.4], p(a, -1), p(b, -1))
    }
    g.paint(MAT.glass).box(x, 0, z + 10.1, 20, 6, 0.3)
    stand(x, z, 27, 21)
  }

  // Steps and carpet for the guest
  const [px, , pz] = PLANE_STAND
  g.paint(MAT.white)
  for (let i = 0; i < 8; i++) g.box(px + 7.3, 0.04, pz + 2 + i * 0.52, 1.9, 2.3 - i * 0.28, 0.52)
  g.paint(MAT.white).box(px + 7.3, 0.04, 6.4, 2, 0.05, 11.4)

  // ── The road ────────────────────────────────────────────────
  const strip = (half: number, lift: number, mat: number, from: number, to: number, step: number, dash = 0, side = 0) => {
    g.paint(mat)
    for (let s = from; s < to; s += step) {
      const e = Math.min(to, dash ? s + dash : s + step)
      const a = ROUTE.at(s), b = ROUTE.at(e)
      const [ya] = ROUTE.aim(s), [yb] = ROUTE.aim(e)
      const off = (p: V3, yaw: number, k: number): V3 => [p[0] + Math.sin(yaw) * k, p[1] + lift, p[2] + Math.cos(yaw) * k]
      g.quad(off(a, ya, side + half), off(b, yb, side + half), off(b, yb, side - half), off(a, ya, side - half))
    }
  }
  const carSide = ROUTE.nearest(-104, 16)
  strip(4.6, 0.05, MAT.road, carSide, ROUTE.length - 2, 2.2)
  strip(0.1, 0.09, MAT.mark, carSide, ROUTE.length - 2, 5.2, 2.4)
  // Bridge deck: sides, belly and rails that follow the climb
  const s0 = ROUTE.nearest(-50, 6), s1 = ROUTE.nearest(46, 6)
  for (let s = s0; s < s1; s += 2.4) {
    const a = ROUTE.at(s), b = ROUTE.at(Math.min(s1, s + 2.4))
    for (const k of [1, -1]) {
      const za = a[2] + k * 5.4, zb = b[2] + k * 5.4
      const lo = (p: V3, z: number): V3 => [p[0], Math.max(-2.2, p[1] - 1.1), z], hi = (p: V3, z: number): V3 => [p[0], p[1] + 0.75, z]
      g.paint(MAT.blockB)
      if (k > 0) g.quad(lo(a, za), lo(b, zb), hi(b, zb), hi(a, za)); else g.quad(lo(b, zb), lo(a, za), hi(a, za), hi(b, zb))
      const ia: V3 = [a[0], a[1], a[2] + k * 4.6], ib: V3 = [b[0], b[1], b[2] + k * 4.6]
      if (k > 0) g.quad(hi(a, za), hi(b, zb), ib, ia); else g.quad(hi(b, zb), hi(a, za), ia, ib)
    }
    g.paint(MAT.roof).quad([a[0], a[1] - 1.1, a[2] - 5.4], [b[0], b[1] - 1.1, b[2] - 5.4], [b[0], b[1] - 1.1, b[2] + 5.4], [a[0], a[1] - 1.1, a[2] + 5.4])
  }
  for (const x of [-31, -21, 17, 27]) { g.paint(MAT.blockB).box(x, -2.4, 6, 1.5, hill(x) + 1.4, 7.4); stand(x, 6, 2, 8) }
  // One tall mast, leaning legs, a fan of cables
  const mast: V3 = [-2, 47, 6]
  g.paint(MAT.white)
  for (const k of [1, -1]) {
    g.bar([-2, -2.4, 6 + k * 8.6], [-2, 24, 6 + k * 3.2], 0.85)
    g.bar([-2, 23.6, 6 + k * 3.2], [-2, 40, 6 + k * 0.5], 0.75)
  }
  g.box(-2, 38, 6, 1.7, 11, 1.7); g.box(-2, 5, 6, 1.5, 1.2, 14.6)
  for (let i = 1; i <= 10; i++) for (const d of [1, -1]) for (const k of [1, -1]) {
    const x = -2 + d * (5 + i * 3.5)
    g.bar([x, hill(x) + 0.6, 6 + k * 5], [mast[0], mast[1] - 8.4 + i * 0.75, mast[2] + k * 0.3], 0.075)
  }

  // ── Hotel ───────────────────────────────────────────────────
  const [hx, , hz] = HOTEL
  g.paint(MAT.blockB, KIND.windows, 90).box(hx, 0, hz + 2, 34, 6, 22, 0, MAT.roof)
  g.paint(MAT.white, KIND.hotel, 7).box(hx, 6, hz, 23, 45, 11, 0, MAT.roof)
  g.paint(MAT.blockA)
  for (const x of [-11.9, 11.9]) g.box(hx + x, 6, hz, 0.9, 47.4, 12)
  g.box(hx, 51, hz, 13, 3.4, 6)
  // Porch
  g.paint(MAT.white).box(hx, 4.4, hz + 16.4, 15, 0.55, 8)
  for (const x of [-6.6, 6.6]) g.box(hx + x, 0, hz + 19.4, 0.5, 4.4, 0.5)
  stand(hx, hz + 2, 34, 22); stand(hx, hz + 16.4, 15, 8)
  // Pool terrace on the podium
  g.paint(MAT.mark).box(hx + 13.6, 6, hz + 8, 4.6, 0.12, 6)

  // ── The hall: The Covenant Place ────────────────────────────
  const [vx, , vz] = HALL
  const { half: HX, deep: HZ, eaves, ridge } = HALL_SIZE
  const front = vz + HZ, rear = vz - HZ, floor = 0.6
  g.paint(MAT.blockB).box(vx, 0, vz + 1.5, HX * 2 + 6, 0.35, HZ * 2 + 9)
  g.paint(MAT.road).box(vx, 0.35, vz, HX * 2, floor - 0.35, HZ * 2)
  // Side walls: panels inside, dark doors between them
  for (const k of [1, -1]) {
    g.paint(MAT.blockA).box(vx + k * HX, 0, vz, 1, eaves, HZ * 2 + 1)
    for (let i = 0; i < 12; i++) {
      const z = rear + 7 + i * 3.9
      g.paint(i % 3 === 1 ? MAT.glass : MAT.blockB).box(vx + k * (HX - 0.62), floor, z, 0.24, i % 3 === 1 ? 3.4 : 4.4, 2.7)
      if (i % 3 === 1) g.paint(MAT.lamp).box(vx + k * (HX - 0.66), floor + 3.9, z, 0.2, 0.3, 1.2)
    }
    for (let i = 0; i < 9; i++) g.paint(MAT.roof).box(vx + k * (HX + 0.6), 0, rear + 4 + i * 5.6, 0.5, eaves - 0.4, 0.8)
  }
  // Stage end: a gable of night sky with small lights in it, and three screens
  const gable = (z: number, mat: number, face: number) => {
    g.paint(mat)
    const l: V3 = [vx - HX, 0, z], r: V3 = [vx + HX, 0, z], le: V3 = [vx - HX, eaves, z], re: V3 = [vx + HX, eaves, z], top: V3 = [vx, ridge, z]
    if (face > 0) { g.quad(l, r, re, le); g.tri(le, re, top) } else { g.quad(r, l, le, re); g.tri(re, le, top) }
  }
  gable(rear, MAT.blockA, -1); gable(rear + 0.8, MAT.glass, 1)
  g.paint(MAT.lamp)
  for (let i = 0; i < 230; i++) {
    const x = (rnd() * 2 - 1) * (HX - 1.5), y = 2.4 + rnd() * (eaves + (ridge - eaves) * (1 - Math.abs(x) / HX) - 3.2)
    const size = 0.1 + rnd() * 0.12
    g.box(vx + x, y, rear + 0.9, size, size, 0.06)
  }
  for (const [x, w, h] of [[0, 14, 6.2], [-18.6, 9, 6], [18.6, 9, 6]]) {
    g.paint(MAT.team).box(vx + x, 2.75, rear + 1.25, w + 0.6, h + 0.6, 0.3)
    g.paint(MAT.lamp).box(vx + x, 3.05, rear + 1.46, w, h, 0.2)
  }
  // The platform, its steps and the lectern
  g.paint(MAT.blockB).box(vx, floor, rear + 6, 41, 1.1, 10)
  g.paint(MAT.white).box(vx, floor + 1.1, rear + 6, 40.4, 0.12, 9.6)
  g.paint(MAT.blockA)
  for (const x of [-14, 14]) for (let i = 0; i < 3; i++) g.box(vx + x, floor, rear + 11.3 + i * 0.6, 5, 0.84 - i * 0.28, 0.6)
  g.paint(MAT.team).box(vx, floor + 1.2, rear + 8.6, 1.2, 1.5, 0.7)
  g.frustum(vx, floor + 2.7, rear + 8.6, 1.3, 0.8, 1.7, 1.1, 0.16)
  for (const x of [-11.4, 11.4]) { g.box(vx + x, floor + 1.2, rear + 5, 2, 2.5, 1.6); g.box(vx + x * 1.3, floor + 1.2, rear + 9.8, 1.5, 0.8, 1) }
  // Lighting truss over the platform, lamps along it, a speaker at each end
  g.paint(MAT.white)
  const ty = 11, tz = rear + 12
  for (const y of [ty, ty + 1]) for (const z of [tz - 0.5, tz + 0.5]) g.bar([vx - 15, y, z], [vx + 15, y, z], 0.08)
  for (let i = 0; i < 15; i++) for (const z of [tz - 0.5, tz + 0.5]) g.bar([vx - 15 + i * 2, i % 2 ? ty : ty + 1, z], [vx - 13 + i * 2, i % 2 ? ty + 1 : ty, z], 0.05)
  for (const x of [-15, 15]) g.bar([vx + x, floor, tz], [vx + x, ty + 1, tz], 0.16)
  for (let i = 0; i < 10; i++) { const x = vx - 12.6 + i * 2.8; g.paint(MAT.team).box(x, ty - 0.8, tz, 0.5, 0.7, 0.6); g.paint(MAT.lamp).box(x, ty - 0.92, tz, 0.36, 0.14, 0.42) }
  g.paint(MAT.team)
  for (const x of [-16.8, 16.8]) for (let i = 0; i < 4; i++) g.box(vx + x, 6.6 + i * 1.05, tz + i * 0.12, 1.7, 0.96, 1.2)

  // The front: a long wall, a dark band carrying the name, and the porch
  g.paint(MAT.blockA).box(vx, 0, front, HX * 2 + 1, 6.4, 1)
  g.paint(MAT.team).box(vx, 6.4, front, HX * 2 + 2.4, 3.8, 1.5)
  g.paint(MAT.white).box(vx, 10.2, front, HX * 2 + 3, 0.5, 2.1)
  g.paint(MAT.roof)
  for (let i = 0; i < 15; i++) g.box(vx - HX + 1 + i * 3.86, 0.35, front + 0.55, 0.14, 6, 0.14)
  g.paint(MAT.lamp)
  lettering(g, 'THE COVENANT * PLACE', vx + 2.4, 7.2, front + 0.86, 2.05)
  const porch = 6.2, wide = 19.5
  g.paint(MAT.white)
  g.box(vx + 2.4, 5, front + porch / 2, wide * 2, 0.9, porch + 0.4)
  for (let i = 0; i < 5; i++) g.box(vx + 2.4 - wide + 0.6 + i * (wide * 2 - 1.2) / 4, 0.35, front + porch - 0.5, 0.9, 4.65, 0.9)
  g.paint(MAT.blockB)
  for (let i = 0; i < 2; i++) g.box(vx + 2.4, 0, front + porch + 0.6 + i * 0.6, wide * 2, 0.36 - i * 0.18, 0.62)
  for (const x of [-13.5, -4.5, 4.5, 13.5]) {
    g.paint(MAT.glass).box(vx + 2.4 + x, 0.35, front + 0.56, 5, 3.9, 0.2)
    g.paint(MAT.lamp).box(vx + 2.4 + x, 4.86, front + 3, 2.2, 0.12, 0.6)
    g.paint(MAT.white).box(vx + 2.4 + x, 0.35, front + 0.7, 0.16, 3.9, 0.1)
  }
  // The faceted mural on the west wing
  const shards: [number, number][][] = [
    [[0, 0], [3.4, 1.6], [0.6, 4]], [[3.4, 1.6], [4.2, 5], [0.6, 4]], [[0, 0], [5.6, 0], [3.4, 1.6]], [[5.6, 0], [7.8, 2.6], [3.4, 1.6]],
    [[3.4, 1.6], [7.8, 2.6], [4.2, 5]], [[0.6, 4], [4.2, 5], [1.4, 6]], [[4.2, 5], [7.8, 2.6], [7, 6]], [[5.6, 0], [8.6, 0], [7.8, 2.6]], [[1.4, 6], [4.2, 5], [7, 6]],
  ]
  const tones = [MAT.white, MAT.team, MAT.accent, MAT.blockB, MAT.white, MAT.team, MAT.white, MAT.team, MAT.blockB]
  shards.forEach((shard, i) => {
    const at = ([x, y]: [number, number], lift: number): V3 => [vx - HX + 0.2 + x, 0.35 + y, front + 0.6 + lift]
    g.paint(tones[i]).tri(at(shard[0], 0.05 * (i % 3)), at(shard[1], 0.3), at(shard[2], 0.12 * (i % 2)))
  })
  stand(vx, vz, HX * 2 + 2, HZ * 2 + 2); stand(vx + 2.4, front + porch / 2, wide * 2, porch)

  // Straight rows on a flat floor, two aisles
  const seatList: number[] = []
  let held = 0
  for (let row = 0; row < 18; row++) {
    const z = rear + 16 + row * 1.92
    for (const [from, count] of [[-25.4, 13], [-7.5, 14], [11.4, 13]]) for (let i = 0; i < count; i++) {
      seatList.push(vx + from + i * 1.16, floor, z, Math.PI / 2)
      if (row < 2) held++
    }
  }

  // The National Arts Theatre next door: a drum that flares to a cap
  const [nx, nz] = NEIGHBOUR
  g.paint(MAT.blockB).cyl(nx, 0, nz, 36, 35, 1.6, 56)
  g.paint(MAT.glass).cyl(nx, 1.6, nz, 21, 21, 4, 48)
  g.paint(MAT.white).cyl(nx, 5.6, nz, 31, 31, 1.1, 56)
  const cap = (t: number, k: number): V3 => {
    const lift = Math.pow(Math.abs(Math.cos(t)), 2.4), r = 18.5 + 7 * k + 3 * k * lift
    return [nx + Math.cos(t) * r, 6.7 + k * (7.4 + 7.6 * lift), nz + Math.sin(t) * r]
  }
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2, b = ((i + 1) / 48) * Math.PI * 2
    g.paint(MAT.blockA).quad(cap(b, 0), cap(a, 0), cap(a, 1), cap(b, 1))
    g.paint(MAT.blockB).tri([nx, 11, nz], cap(b, 0.94), cap(a, 0.94))
    g.paint(MAT.white).bar(cap(a, 0), cap(a, 1.03), 0.34)
    g.bar(cap(a, 1), cap(b, 1), 0.4)
  }
  footprints.push({ x: nx, z: nz, w: -36, d: 0, yaw: 0 })

  // ── City blocks east of the lagoon ──────────────────────────
  const clear = (x: number, z: number, r: number) => {
    // Open grounds in front of the hall and around the theatre
    if (Math.abs(x - vx) < HX + 9 + r && z > rear - 6 - r && z < 84) return false
    if (Math.hypot(x - nx, z - nz) < 46 + r) return false
    if (Math.abs(x - hx) < 24 + r && z > hz - 14 - r && z < 34) return false
    const p = ROUTE.at(ROUTE.nearest(x, z))
    return Math.hypot(p[0] - x, p[2] - z) > 8.5 + r
  }
  for (let gx = 44; gx < 300; gx += 19) for (let gz = -230; gz < 200; gz += 19) {
    if (gx - 9 < shoreEast(gz) + 5) continue
    if (rnd() < 0.08) continue
    const south = gz > 12
    const core = Math.exp(-Math.pow((gx - 100) / 90, 2) - Math.pow((gz + 80) / 70, 2))
    const plots = rnd() < 0.45 ? 1 : 2
    for (let i = 0; i < plots; i++) {
      const w = plots === 1 ? 10 + rnd() * 4 : 5.4 + rnd() * 1.6, d = 9 + rnd() * 5
      const x = gx + (plots === 1 ? 0 : (i ? 3.9 : -3.9)), z = gz + (rnd() - 0.5) * 2
      if (!clear(x, z, Math.max(w, d) / 2)) continue
      const h = south ? 2.6 + rnd() * 5.5 : 4 + rnd() * 8 + core * (12 + rnd() * 48)
      building(g, x, z, w, h, d, rnd)
      stand(x, z, w, d)
    }
  }
  // ── Low houses on the airport side ──────────────────────────
  for (let gx = -200; gx < -46; gx += 13) for (let gz = 36; gz < 170; gz += 13) {
    if (gx + 8 > shoreWest(gz) - 4 || rnd() < 0.24) continue
    const w = 5 + rnd() * 4, d = 5 + rnd() * 4, h = 2 + rnd() * 3.4, x = gx + rnd() * 2, z = gz + rnd() * 2
    if (!clear(x, z, 5)) continue
    building(g, x, z, w, h, d, rnd); stand(x, z, w, d)
  }
  for (let gx = -112; gx < -46; gx += 14) for (let gz = -210; gz < -100; gz += 14) {
    if (gx + 8 > shoreWest(gz) - 4 || rnd() < 0.3) continue
    const w = 6 + rnd() * 5, d = 6 + rnd() * 5, h = 2.4 + rnd() * 7
    building(g, gx, gz, w, h, d, rnd); stand(gx, gz, w, d)
  }

  // ── Trees and lamps ─────────────────────────────────────────
  for (let s = carSide + 8; s < ROUTE.length - 4; s += 11) {
    const p = ROUTE.at(s), [yaw] = ROUTE.aim(s)
    for (const k of [6.6, -6.6]) {
      const x = p[0] + Math.sin(yaw) * k, z = p[2] + Math.cos(yaw) * k
      const onBridge = x > -50 && x < 46
      if (!onBridge) { if (!(Math.abs(x - hx) < 11 && z < 12) && Math.abs(x - vx) > HX) palm(g, x, z, 5.6 + rnd() * 2.4, rnd, detail) }
      else lamps.push([x, p[1] + 4.6, p[2] + Math.sign(k) * 5])
    }
    if (p[0] < -50 || p[0] > 46) lamps.push([p[0] + Math.sin(yaw) * 5.4, 5, p[2] + Math.cos(yaw) * 5.4])
  }
  g.paint(MAT.team)
  for (const [x, y, z] of lamps) { g.bar([x, y - 5, z], [x, y, z], 0.07); g.paint(MAT.lamp).box(x, y, z, 0.7, 0.16, 0.42); g.paint(MAT.team) }
  const grove = detail === 'high' ? 300 : 130
  for (let i = 0; i < grove; i++) {
    const west = rnd() < 0.42
    const z = -210 + rnd() * 400
    const x = west ? shoreWest(z) - 3 - rnd() * rnd() * 60 : shoreEast(z) + 2.4 + rnd() * rnd() * 90
    if (footprints.some(f => f.w > 0 && Math.abs(f.x - x) < f.w / 2 + 2 && Math.abs(f.z - z) < f.d / 2 + 2) || !clear(x, z, 0)) continue
    if (x < -92 && z > -54 && z < 26) continue
    if (rnd() < 0.4) palm(g, x, z, 4.4 + rnd() * 3, rnd, detail); else bush(g, x, z, 1.3 + rnd() * 1.5, rnd)
  }

  // Two boats
  for (const [x, z, yaw] of [[-14, 52, 1.2], [14, -48, -0.5], [4, 96, 1.7]]) {
    g.paint(MAT.white).frustum(x, -1.95, z, 5.6, 1.7, 7.2, 2.4, 1.1, yaw); g.paint(MAT.team).box(x, -0.85, z, 2.4, 1, 1.5, yaw)
  }

  return { ground: g, car: buildCar(), plane: buildPlane(detail), roof: buildRoof(), person: buildPerson(detail === 'high' ? 9 : 6), seat: buildSeat(), seats: new Float32Array(seatList), held, lamps, runwayLights, footprints }
}

function building(g: Mesh, x: number, z: number, w: number, h: number, d: number, rnd: () => number) {
  const mat = rnd() < 0.5 ? MAT.blockA : MAT.blockB
  g.paint(mat, KIND.windows, Math.floor(rnd() * 255)).box(x, 0, z, w, h, d, 0, MAT.roof)
  if (h > 20 && rnd() < 0.6) {
    const k = 0.6 + rnd() * 0.2, h2 = h * (0.16 + rnd() * 0.2)
    g.box(x, h, z, w * k, h2, d * k, 0, MAT.roof)
    if (rnd() < 0.5) g.paint(MAT.team).bar([x, h + h2, z], [x, h + h2 + 5, z], 0.09)
  } else {
    // Parapet and plant, so the roofs are not blank from above
    g.paint(mat)
    const t = 0.35, y = h, p = 0.55
    g.box(x, y, z + d / 2 - t / 2, w, p, t); g.box(x, y, z - d / 2 + t / 2, w, p, t)
    g.box(x + w / 2 - t / 2, y, z, t, p, d - t * 2); g.box(x - w / 2 + t / 2, y, z, t, p, d - t * 2)
    g.paint(MAT.roof).box(x + (rnd() - 0.5) * w * 0.4, y, z + (rnd() - 0.5) * d * 0.4, 1 + rnd() * 1.6, 0.8 + rnd(), 1 + rnd() * 1.4)
  }
}

function palm(g: Mesh, x: number, z: number, h: number, rnd: () => number, detail: string) {
  const lean = (rnd() - 0.5) * 0.9, turn = rnd() * 6.28
  g.paint(MAT.trunk).bar([x, 0, z], [x + lean, h, z + lean * 0.4], 0.15)
  g.paint(MAT.leaf)
  const n = detail === 'high' ? 8 : 6
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), L = 2.5 + rnd() * 0.7
    const O: V3 = [x + lean, h, z + lean * 0.4]
    const at = (r: number, y: number, k: number): V3 => [O[0] + c * r - s * k, O[1] + y, O[2] + s * r + c * k]
    const A = at(L * 0.5, 0.62, 0.42), B = at(L * 0.5, 0.62, -0.42), T = at(L, -0.55, 0)
    // Both faces, since a leaf is seen from below too
    g.tri(O, A, B); g.tri(A, T, B); g.tri(O, B, A); g.tri(A, B, T)
  }
}

function bush(g: Mesh, x: number, z: number, r: number, rnd: () => number) {
  g.paint(MAT.trunk).bar([x, 0, z], [x, r * 1.1, z], 0.13)
  g.paint(MAT.leaf)
  const k = 0.9 + rnd() * 0.3
  g.turnY([[r * 0.7, 0.01], [r * 0.95, r * 0.72], [r * 1.6, r * k], [r * 2.25, r * 0.74], [r * 2.7, 0.01]], 7, x, z)
}

/** A big square four-by-four, nose along +x. */
function buildCar() {
  const c = new Mesh()
  c.paint(MAT.team)
  c.frustum(0, 0.52, 0, 5.3, 2.16, 5.44, 2.24, 0.5)
  c.frustum(0, 1.02, 0, 5.44, 2.24, 5.2, 2.12, 0.42)
  c.paint(MAT.glass).frustum(-0.55, 1.44, 0, 3.9, 2.02, 3.35, 1.76, 0.72, 0, MAT.team, -0.12)
  c.paint(MAT.team).box(-0.67, 2.16, 0, 3.42, 0.1, 1.82)
  for (const x of [-2.3, -0.75, 0.75]) for (const k of [1, -1]) c.bar([x, 1.44, k * 1.0], [x * 0.86 - 0.12, 2.18, k * 0.88], 0.055)
  for (const k of [0.72, -0.72]) c.box(-0.67, 2.26, k, 3, 0.07, 0.07)
  c.box(-2.86, 0.86, 0, 0.24, 0.72, 0.72)
  for (const x of [-1.68, 1.72]) for (const k of [1, -1]) {
    c.paint(MAT.glass); wheel(c, x, 0.47, k * 1.02, 0.47, 0.3)
    c.paint(MAT.mark); wheel(c, x, 0.47, k * 1.15, 0.23, 0.1)
  }
  c.paint(MAT.lamp)
  for (const k of [0.78, -0.78]) c.box(2.68, 0.92, k, 0.12, 0.26, 0.42)
  c.paint(MAT.accent)
  for (const k of [0.92, -0.92]) c.box(-2.7, 0.98, k, 0.08, 0.36, 0.2)
  return c
}

function wheel(c: Mesh, x: number, y: number, z: number, r: number, w: number) {
  const n = 12
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832
    const p = (t: number, k: number): V3 => [x + Math.cos(t) * r, y + Math.sin(t) * r, z + k * w / 2]
    c.quad(p(b, -1), p(a, -1), p(a, 1), p(b, 1))
    c.tri([x, y, z + w / 2], p(a, 1), p(b, 1)); c.tri([x, y, z - w / 2], p(b, -1), p(a, -1))
  }
}

/** A twin-engine business jet, nose along +x, wheels at y = -2.55. */
function buildPlane(detail: string) {
  const p = new Mesh(), seg = detail === 'high' ? 24 : 14
  p.paint(MAT.white)
  p.turnX([[-14.6, 0.02, 1.15], [-13.4, 0.36, 1], [-11, 0.82, 0.62], [-8, 1.26, 0.2], [-5, 1.5, 0], [6.5, 1.5, 0], [8.6, 1.42, -0.05], [10.4, 1.16, -0.2], [11.8, 0.78, -0.42], [12.8, 0.38, -0.6], [13.3, 0.02, -0.68]], seg)
  // Cabin windows and windscreen
  p.paint(MAT.glass)
  for (let i = 0; i < 8; i++) for (const k of [1, -1]) p.box(-4.2 + i * 1.32, 0.22, k * 1.43, 0.56, 0.56, 0.14)
  for (const k of [1, -1]) {
    p.quad([9.0, 0.62, k * 1.16], [10.5, 0.4, k * 0.78], [10.05, 0.98, k * 0.42], [8.95, 1.28, k * 0.5])
    p.quad([8.95, 1.28, k * 0.5], [10.05, 0.98, k * 0.42], [10.5, 0.4, k * 0.78], [9.0, 0.62, k * 1.16])
  }
  p.paint(MAT.glass)
  p.quad([10.12, 0.98, 0.4], [10.6, 0.46, 0.7], [10.6, 0.46, -0.7], [10.12, 0.98, -0.4])
  p.quad([10.12, 0.98, -0.4], [10.6, 0.46, -0.7], [10.6, 0.46, 0.7], [10.12, 0.98, 0.4])
  // Door, open on the south side
  p.box(7.3, -0.75, 1.34, 1.15, 1.95, 0.2)
  // Wings, winglets, tail
  for (const k of [1, -1]) {
    p.paint(MAT.white)
    p.fin([2.6, -0.85, k * 1.1], [-3.0, -0.85, k * 1.1], [-5.6, -0.15, k * 13], [-4.1, -0.15, k * 13], 0.24, 1)
    p.fin([-4.1, -0.15, k * 13], [-5.6, -0.15, k * 13], [-6.7, 1.75, k * 13.5], [-6, 1.75, k * 13.5], 0.12, 2)
    p.fin([-12.3, 5.1, k * 0.1], [-14.7, 5.1, k * 0.1], [-15.7, 5.2, k * 5], [-14.6, 5.2, k * 5], 0.16, 1)
    // Engines on the rear body
    const e = new Mesh().paint(MAT.white)
    e.turnX([[-9.9, 0.5, 0], [-9, 0.78, 0], [-6.6, 0.88, 0], [-5.9, 0.8, 0]], 16)
    graft(p, e, 0.85, k * 2.45)
    p.paint(MAT.glass)
    disc(p, -5.92, 0.85, k * 2.45, 0.74, 1); disc(p, -9.88, 0.85, k * 2.45, 0.48, -1)
    p.paint(MAT.white).box(-7.8, 0.7, k * 1.5, 2.2, 0.24, 1.1)
  }
  p.paint(MAT.team).fin([-8.6, 1.0, 0], [-13.6, 1.1, 0], [-15, 5.2, 0], [-12.3, 5.2, 0], 0.26, 2)
  // Wheels
  p.paint(MAT.roof)
  p.box(9, -2.2, 0, 0.16, 1.4, 0.16); p.box(-1.6, -2.2, 2, 0.2, 1.4, 0.2); p.box(-1.6, -2.2, -2, 0.2, 1.4, 0.2)
  p.paint(MAT.glass)
  wheel(p, 9, -2.2, 0, 0.35, 0.5); wheel(p, -1.6, -2.12, 2, 0.43, 0.6); wheel(p, -1.6, -2.12, -2, 0.43, 0.6)
  return p
}

/** Copy a small mesh into another at an offset (turned shapes sit on the x axis). */
function graft(into: Mesh, part: Mesh, dy: number, dz: number) {
  const bytes = part.build(), f = new Float32Array(bytes), i8 = new Int8Array(bytes)
  const at = (i: number): V3 => [f[i * 5], f[i * 5 + 1] + dy, f[i * 5 + 2] + dz]
  const n = (i: number): V3 => [i8[i * 20 + 12] / 127, i8[i * 20 + 13] / 127, i8[i * 20 + 14] / 127]
  for (let i = 0; i < bytes.byteLength / 20; i += 3) into.tri(at(i), at(i + 1), at(i + 2), n(i), n(i + 1), n(i + 2))
}

function disc(m: Mesh, x: number, y: number, z: number, r: number, face: number) {
  const n = 14
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832
    const p = (t: number): V3 => [x, y + Math.cos(t) * r, z + Math.sin(t) * r]
    if (face > 0) m.tri([x, y, z], p(a), p(b)); else m.tri([x, y, z], p(b), p(a))
  }
}

/** The hall's lid, ceiling and all: two long slopes, beams and chandeliers. It lifts away in one piece. */
function buildRoof() {
  const r = new Mesh(), { half, deep, eaves, ridge } = HALL_SIZE
  const [vx, , vz] = HALL, W = half + 1.2, z0 = vz - deep - 0.8, z1 = vz + deep - 0.8
  const at = (k: number, z: number, drop = 0): V3 => [vx + k * W, eaves + (ridge - eaves) * (1 - Math.abs(k)) + 0.5 - drop, z]
  for (const k of [1, -1]) {
    const top: [V3, V3, V3, V3] = [at(0, z1), at(k, z1), at(k, z0), at(0, z0)], under: [V3, V3, V3, V3] = [at(0, z0, 0.6), at(k, z0, 0.6), at(k, z1, 0.6), at(0, z1, 0.6)]
    r.paint(MAT.blockB)
    if (k > 0) r.quad(...top); else r.quad(top[3], top[2], top[1], top[0])
    r.paint(MAT.white)
    if (k > 0) r.quad(...under); else r.quad(under[3], under[2], under[1], under[0])
    // Gable ends and eaves
    if (k > 0) { r.quad(at(0, z1, 0.6), at(1, z1, 0.6), at(1, z1), at(0, z1)); r.quad(at(1, z0, 0.6), at(0, z0, 0.6), at(0, z0), at(1, z0)); r.quad(at(1, z1, 0.6), at(1, z0, 0.6), at(1, z0), at(1, z1)) }
    else { r.quad(at(-1, z1, 0.6), at(0, z1, 0.6), at(0, z1), at(-1, z1)); r.quad(at(0, z0, 0.6), at(-1, z0, 0.6), at(-1, z0), at(0, z0)); r.quad(at(-1, z0, 0.6), at(-1, z1, 0.6), at(-1, z1), at(-1, z0)) }
    r.paint(MAT.blockA)
    for (let i = 0; i <= 17; i++) { const z = z0 + 0.4 + i * (z1 - z0 - 0.8) / 17; r.bar(at(0, z, -0.08), at(k, z, -0.08), 0.1) }
    // Dark beams and small lights across the ceiling
    r.paint(MAT.team)
    for (const at2 of [0.2, 0.62]) r.bar(at(k * at2, z0, 0.9), at(k * at2, z1, 0.9), 0.4)
    r.paint(MAT.lamp)
    for (let i = 0; i < 8; i++) for (const q of [0.4, 0.82]) { const p = at(k * q, z0 + 4 + i * 6.2, 0.78); r.box(p[0], p[1], p[2], 0.5, 0.12, 0.5) }
  }
  r.paint(MAT.team).bar(at(0, z0, -0.2), at(0, z1, -0.2), 0.34)
  for (let i = 0; i < 4; i++) {
    const z = z0 + 18 + i * 9
    r.paint(MAT.team).bar([vx, ridge - 0.2, z], [vx, ridge - 2.4, z], 0.05)
    r.paint(MAT.lamp).cyl(vx, ridge - 3.3, z, 0.25, 0.95, 0.9, 10)
  }
  return r
}

/** Capital letters as strokes in a box 0.62 wide and 1 tall. */
const STROKES: Record<string, [number, number, number, number][]> = {
  T: [[0, 1, 0.62, 1], [0.31, 1, 0.31, 0]], H: [[0, 0, 0, 1], [0.62, 0, 0.62, 1], [0, 0.5, 0.62, 0.5]],
  E: [[0, 0, 0, 1], [0, 1, 0.58, 1], [0, 0.5, 0.5, 0.5], [0, 0, 0.58, 0]], C: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0, 0, 0.6, 0]],
  O: [[0, 0, 0, 1], [0.62, 0, 0.62, 1], [0, 1, 0.62, 1], [0, 0, 0.62, 0]], V: [[0, 1, 0.31, 0], [0.31, 0, 0.62, 1]],
  N: [[0, 0, 0, 1], [0, 1, 0.62, 0], [0.62, 0, 0.62, 1]], A: [[0, 0, 0.31, 1], [0.31, 1, 0.62, 0], [0.12, 0.34, 0.5, 0.34]],
  P: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0.6, 1, 0.6, 0.48], [0, 0.48, 0.6, 0.48]], L: [[0, 0, 0, 1], [0, 0, 0.56, 0]],
}

/** Raised letters along x, centred on cx. A star stands for the round crest. */
function lettering(g: Mesh, words: string, cx: number, y: number, z: number, size: number) {
  const step = size * 0.92, left = cx - (words.length * step - size * 0.3) / 2
  Array.from(words).forEach((letter, i) => {
    const x = left + i * step
    if (letter === '*') {
      const mid: V3 = [x + size * 0.31, y + size / 2, z + 0.12]
      for (let j = 0; j < 20; j++) {
        const p = (t: number): V3 => [mid[0] + Math.cos(t) * size * 0.56, mid[1] + Math.sin(t) * size * 0.56, mid[2]]
        g.tri(mid, p(j / 20 * Math.PI * 2), p((j + 1) / 20 * Math.PI * 2))
      }
      return
    }
    const r = size * 0.075, k = size - r * 2
    for (const [x0, y0, x1, y1] of STROKES[letter] ?? []) g.bar([x + r + x0 * k, y + r + y0 * k, z], [x + r + x1 * k, y + r + y1 * k, z], r)
  })
}

/** A maquette figure: a tapered body and a round head, 1.9 tall. */
export function buildPerson(seg: number) {
  const m = new Mesh()
  m.paint(MAT.crowd).turnY([[0, 0.26], [0.5, 0.3], [1.12, 0.36], [1.34, 0.22], [1.38, 0.02]], seg)
  m.turnY([[1.4, 0.02], [1.47, 0.17], [1.62, 0.23], [1.78, 0.17], [1.86, 0.02]], seg)
  return m
}

function buildSeat() {
  const m = new Mesh().paint(MAT.seat)
  m.box(0.05, 0.28, 0, 0.62, 0.16, 0.86)
  m.box(-0.3, 0.3, 0, 0.14, 0.82, 0.86)
  return m
}
