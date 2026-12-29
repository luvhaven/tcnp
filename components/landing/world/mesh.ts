/**
 * A tiny model-making kit: boxes, cylinders, extrusions and turned shapes that
 * all land in one vertex buffer. The whole city is cut from these, so the page
 * downloads no 3D models.
 */

export type V3 = [number, number, number]

/** Paint pots. Each one changes colour with the time of day (palette.ts). */
export const MAT = {
  land: 0, water: 1, blockA: 2, blockB: 3, roof: 4, road: 5, mark: 6, team: 7,
  glass: 8, white: 9, leaf: 10, trunk: 11, accent: 12, lamp: 13, seat: 14, crowd: 15,
} as const

/** How the surface behaves: plain, walls with windows, or the hotel's windows. */
export const KIND = { plain: 0, windows: 1, hotel: 2 } as const

/** x y z | normal (4 x i8) | material, kind, seed, spare (4 x u8) */
export const STRIDE = 20

export class Mesh {
  private pos: number[] = []
  private nor: number[] = []
  private dat: number[] = []
  mat = 0
  kind = 0
  seed = 0

  get count() { return this.pos.length / 3 }

  paint(mat: number, kind = 0, seed = 0) { this.mat = mat; this.kind = kind; this.seed = seed; return this }

  private vert(p: V3, n: V3) {
    this.pos.push(p[0], p[1], p[2])
    this.nor.push(n[0], n[1], n[2])
    this.dat.push(this.mat, this.kind, this.seed)
  }

  /** Counter-clockwise from outside. Flat unless corner normals are given. */
  tri(a: V3, b: V3, c: V3, na?: V3, nb?: V3, nc?: V3) {
    const n = na ?? normal(a, b, c)
    this.vert(a, n); this.vert(b, nb ?? n); this.vert(c, nc ?? n)
  }

  quad(a: V3, b: V3, c: V3, d: V3) { this.tri(a, b, c); this.tri(a, c, d) }

  /** A box standing on y0, turned about its own middle. */
  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, yaw = 0, topMat?: number) {
    this.frustum(cx, y0, cz, w, d, w, d, h, yaw, topMat)
  }

  /** A box whose top may be a different size: cabins, plinths, roofs. */
  frustum(cx: number, y0: number, cz: number, w0: number, d0: number, w1: number, d1: number, h: number, yaw = 0, topMat?: number, shiftX = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw)
    const at = (x: number, y: number, z: number): V3 => [cx + x * c + z * s, y, cz - x * s + z * c]
    const y1 = y0 + h
    const b = [at(-w0 / 2, y0, d0 / 2), at(w0 / 2, y0, d0 / 2), at(w0 / 2, y0, -d0 / 2), at(-w0 / 2, y0, -d0 / 2)]
    const t = [at(shiftX - w1 / 2, y1, d1 / 2), at(shiftX + w1 / 2, y1, d1 / 2), at(shiftX + w1 / 2, y1, -d1 / 2), at(shiftX - w1 / 2, y1, -d1 / 2)]
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(b[i], b[j], t[j], t[i]) }
    const { mat, kind } = this
    if (topMat !== undefined) this.mat = topMat
    this.kind = 0
    this.quad(t[0], t[1], t[2], t[3])
    this.mat = mat; this.kind = kind
  }

  /** Upright cylinder or cone with rounded shading. */
  cyl(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, seg = 12, cap = true) {
    const slope = (r0 - r1) / h
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b)
      const na = unit([ca, slope, sa]), nb = unit([cb, slope, sb])
      const p0: V3 = [cx + ca * r0, y0, cz + sa * r0], p1: V3 = [cx + cb * r0, y0, cz + sb * r0]
      const p2: V3 = [cx + cb * r1, y0 + h, cz + sb * r1], p3: V3 = [cx + ca * r1, y0 + h, cz + sa * r1]
      this.tri(p1, p0, p3, nb, na, na); this.tri(p1, p3, p2, nb, na, nb)
      if (cap && r1 > 0) this.tri([cx, y0 + h, cz], p2, p3)
    }
  }

  /** Turn a profile of [position along x, radius, lift] around the x axis. */
  turnX(profile: [number, number, number][], seg = 18, squash = 1) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [x0, r0, y0] = profile[i], [x1, r1, y1] = profile[i + 1]
      const slope = (r0 - r1) / Math.max(1e-4, x1 - x0)
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2, b = ((j + 1) / seg) * Math.PI * 2
        const p = (x: number, r: number, y: number, t: number): V3 => [x, y + Math.cos(t) * r, Math.sin(t) * r * squash]
        const n = (t: number) => unit([slope, Math.cos(t), Math.sin(t)])
        const A = p(x0, r0, y0, a), B = p(x0, r0, y0, b), C = p(x1, r1, y1, b), D = p(x1, r1, y1, a)
        this.tri(A, B, C, n(a), n(b), n(b)); this.tri(A, C, D, n(a), n(b), n(a))
      }
    }
  }

  /** Turn a profile of [height, radius] around the upright axis. */
  turnY(profile: [number, number][], seg = 8, cx = 0, cz = 0) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [y0, r0] = profile[i], [y1, r1] = profile[i + 1]
      const slope = (r0 - r1) / Math.max(1e-4, y1 - y0)
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2, b = ((j + 1) / seg) * Math.PI * 2
        const p = (y: number, r: number, t: number): V3 => [cx + Math.cos(t) * r, y, cz + Math.sin(t) * r]
        const n = (t: number) => unit([Math.cos(t), slope, Math.sin(t)])
        const A = p(y0, r0, a), B = p(y0, r0, b), C = p(y1, r1, b), D = p(y1, r1, a)
        this.tri(B, A, D, n(b), n(a), n(a)); this.tri(B, D, C, n(b), n(a), n(b))
      }
    }
  }

  /** A thin slab between four corners, both faces: wings, fins and leaves. */
  fin(a: V3, b: V3, c: V3, d: V3, thick: number, axis: 0 | 1 | 2) {
    const off = (p: V3, k: number): V3 => { const q: V3 = [p[0], p[1], p[2]]; q[axis] += k * thick / 2; return q }
    const t = [a, b, c, d].map(p => off(p, 1)), u = [a, b, c, d].map(p => off(p, -1))
    const n = normal(t[0], t[1], t[2])
    const face = n[axis] > 0
    if (face) { this.quad(t[0], t[1], t[2], t[3]); this.quad(u[3], u[2], u[1], u[0]) }
    else { this.quad(t[3], t[2], t[1], t[0]); this.quad(u[0], u[1], u[2], u[3]) }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      if (face) this.quad(u[i], u[j], t[j], t[i]); else this.quad(t[i], t[j], u[j], u[i])
    }
  }

  /** A square bar between two points: cables, poles, handrails. */
  bar(a: V3, b: V3, r: number) {
    const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
    const side = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), up = cross(side, d)
    const at = (p: V3, i: number, j: number): V3 => [0, 1, 2].map(k => p[k] + (side[k] * i + up[k] * j) * r) as V3
    const ring: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    for (let k = 0; k < 4; k++) {
      const [i, j] = ring[k], [m, n] = ring[(k + 1) % 4]
      this.quad(at(b, i, j), at(b, m, n), at(a, m, n), at(a, i, j))
    }
  }

  build(): ArrayBuffer {
    const count = this.count
    const buffer = new ArrayBuffer(count * STRIDE)
    const f = new Float32Array(buffer), i8 = new Int8Array(buffer), u8 = new Uint8Array(buffer)
    for (let i = 0; i < count; i++) {
      const w = i * 5, b = i * STRIDE
      f[w] = this.pos[i * 3]; f[w + 1] = this.pos[i * 3 + 1]; f[w + 2] = this.pos[i * 3 + 2]
      for (let k = 0; k < 3; k++) {
        i8[b + 12 + k] = Math.round(this.nor[i * 3 + k] * 127)
        u8[b + 16 + k] = this.dat[i * 3 + k]
      }
    }
    this.pos = []; this.nor = []; this.dat = []
    return buffer
  }
}

export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const normal = (a: V3, b: V3, c: V3): V3 => unit(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]))

/** The same city every visit: a small seeded random. */
export function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A smooth road or flight path through points, measured along its length. */
export class Path {
  readonly length: number
  private pts: V3[] = []
  private dist: number[] = [0]

  constructor(points: V3[], step = 24) {
    const P = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))]
    for (let i = 0; i < points.length - 1; i++) {
      for (let j = 0; j < step; j++) this.pts.push(catmull(P(i - 1), P(i), P(i + 1), P(i + 2), j / step))
    }
    this.pts.push(points[points.length - 1])
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i]
      this.dist.push(this.dist[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    }
    this.length = this.dist[this.dist.length - 1]
  }

  /** Position at a distance along the path. */
  at(s: number): V3 {
    const d = Math.max(0, Math.min(this.length, s))
    let lo = 0, hi = this.dist.length - 1
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.dist[mid] <= d) lo = mid; else hi = mid }
    const span = this.dist[hi] - this.dist[lo] || 1, k = (d - this.dist[lo]) / span
    const a = this.pts[lo], b = this.pts[hi]
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
  }

  /** Heading (about y) and climb at a distance along the path. */
  aim(s: number, reach = 1.5): [number, number] {
    const a = this.at(s - reach), b = this.at(s + reach)
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    return [Math.atan2(-dz, dx), Math.atan2(dy, Math.hypot(dx, dz))]
  }

  /** The distance along the path that passes closest to a point on the ground. */
  nearest(x: number, z: number): number {
    let best = 0, near = Infinity
    this.pts.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[2] - z); if (d < near) { near = d; best = this.dist[i] } })
    return best
  }
}

function catmull(a: V3, b: V3, c: V3, d: V3, t: number): V3 {
  const t2 = t * t, t3 = t2 * t
  return [0, 1, 2].map(k => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)) as V3
}
