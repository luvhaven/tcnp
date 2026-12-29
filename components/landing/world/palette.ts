/**
 * The light. By day the world is brand orange and the team is black; by night
 * the world is black and the team is orange. Nothing here is any other hue.
 */
import { unit, type V3 } from './mesh'

export interface Light {
  /** Sky, fog and the page behind the model. */
  sky: V3
  /** One colour per paint pot, in MAT order. */
  paint: V3[]
  /** What shadow does to a colour. */
  shade: V3
  sun: V3
  /** Lamps, headlights and lit windows. */
  glow: number
  /** The road line. */
  line: V3
  fog: number
}

const linear = (hex: string): V3 => [1, 3, 5].map(i => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}) as V3

//                land       water      block A    block B    roof       road       mark       team       glass      white      leaf       trunk      accent     lamp       seat       crowd
const DAY = ['#ff6d1f', '#f0560a', '#ff8440', '#ff9a5c', '#ff7c34', '#e4500a', '#ffd3b5', '#17100c', '#2b1710', '#fff3ea', '#dc4703', '#a83803', '#ffffff', '#ffe7d3', '#17100c', '#ffe2cb']
const GOLD = ['#f0540c', '#dd4404', '#f86f28', '#ff8b4a', '#ee651f', '#cc4102', '#ffc59c', '#130c09', '#240f07', '#ffe9da', '#c23a00', '#8d2d00', '#ffffff', '#ffd9b8', '#130c09', '#ffd9b8']
const DUSK = ['#a3310a', '#8a2705', '#b9410f', '#cc5118', '#a93a0e', '#7d2305', '#ff9d62', '#0d0806', '#1b0a04', '#ffd9c0', '#7a2003', '#5a1802', '#ff8a47', '#ffd2a8', '#120a07', '#ffc198']
const NIGHT = ['#1d1613', '#0f0b0a', '#2c221d', '#382b25', '#251d19', '#120e0c', '#5c473b', '#ff6d1f', '#160d09', '#a39287', '#231814', '#1a120f', '#ff6d1f', '#ffd2a8', '#080504', '#ff6d1f']

const light = (sky: string, paint: string[], shade: V3, sun: V3, glow: number, line: string, fog: number): Light =>
  ({ sky: linear(sky), paint: paint.map(linear), shade, sun: unit(sun), glow, line: linear(line), fog })

export const LIGHTS: Light[] = [
  light('#ff7426', DAY, [0.56, 0.3, 0.3], [-0.62, 0.62, 0.62], 0, '#ffffff', 0.0027),
  light('#f7601a', GOLD, [0.46, 0.24, 0.24], [0.86, 0.42, 0.62], 0.35, '#ffffff', 0.0029),
  light('#b53a0c', DUSK, [0.42, 0.26, 0.28], [0.9, 0.34, 0.4], 0.8, '#ffe9da', 0.0031),
  light('#0d0908', NIGHT, [0.5, 0.46, 0.46], [-0.45, 0.75, -0.4], 1, '#ff6d1f', 0.0024),
]

const mix3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

/** The light between two times of day: 0 day, 1 gold, 2 dusk, 3 night. */
export function lightAt(time: number): Light {
  const t = Math.max(0, Math.min(LIGHTS.length - 1, time)), i = Math.min(LIGHTS.length - 2, Math.floor(t)), k = t - i
  const a = LIGHTS[i], b = LIGHTS[i + 1]
  return {
    sky: mix3(a.sky, b.sky, k), paint: a.paint.map((c, n) => mix3(c, b.paint[n], k)), shade: mix3(a.shade, b.shade, k),
    sun: unit(mix3(a.sun, b.sun, k)), glow: a.glow + (b.glow - a.glow) * k, line: mix3(a.line, b.line, k), fog: a.fog + (b.fog - a.fog) * k,
  }
}
