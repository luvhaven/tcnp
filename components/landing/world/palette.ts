/**
 * The light. The city is a white model with black cars, and the only colour in
 * it is orange: the line every guest follows, tail lights, and a call for help.
 */
import { unit, type V3 } from './mesh'

export interface Light {
  /** The air at the horizon, which is also the fog, and the sky overhead. */
  sky: V3
  top: V3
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
const DAY = ['#bfbcb8', '#2b2f33', '#e2dfdb', '#f4f2ef', '#c9c5c0', '#85827f', '#ffffff', '#0b0b0c', '#16181b', '#ffffff', '#8f8c86', '#5f5b56', '#ff5a00', '#fff6ea', '#141415', '#e9e6e2']
const GOLD = ['#c4bcb3', '#24272b', '#dcd3c8', '#f1e8dd', '#bdb3a8', '#706b66', '#fff8ee', '#0a0a0b', '#131417', '#fff7ec', '#7f796f', '#4d4842', '#ff5a00', '#fff0dc', '#121213', '#ebe2d7']
const DUSK = ['#57534f', '#15171a', '#75706a', '#8b857e', '#5e5a55', '#34322f', '#d8cec2', '#08080a', '#0b0c0e', '#d9d1c7', '#3a3733', '#262321', '#ff5a00', '#ffe9cd', '#0e0e0f', '#d5ccc1']
const NIGHT = ['#17181a', '#08090b', '#25272a', '#313337', '#1d1f22', '#0f1012', '#76777a', '#101113', '#0a0b0d', '#a5a7ab', '#141517', '#0f1011', '#ff5a00', '#ffe4c2', '#0b0b0c', '#b9b5af']

const light = (sky: string, top: string, paint: string[], shade: V3, sun: V3, glow: number, line: string, fog: number): Light =>
  ({ sky: linear(sky), top: linear(top), paint: paint.map(linear), shade, sun: unit(sun), glow, line: linear(line), fog })

export const LIGHTS: Light[] = [
  light('#e6e4e1', '#aeb4bb', DAY, [0.25, 0.29, 0.36], [-0.62, 0.55, 0.62], 0, '#ff5a00', 0.0024),
  light('#e3d7c9', '#a2a2a5', GOLD, [0.25, 0.27, 0.34], [0.86, 0.36, 0.62], 0.35, '#ff5a00', 0.0027),
  light('#5b5047', '#1c1d20', DUSK, [0.34, 0.37, 0.45], [0.9, 0.3, 0.4], 0.85, '#ff5a00', 0.0031),
  light('#16171a', '#030304', NIGHT, [0.42, 0.46, 0.54], [-0.45, 0.75, -0.4], 1, '#ff5a00', 0.0022),
]

const mix3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

/** The light between two times of day: 0 day, 1 gold, 2 dusk, 3 night. */
export function lightAt(time: number): Light {
  const t = Math.max(0, Math.min(LIGHTS.length - 1, time)), i = Math.min(LIGHTS.length - 2, Math.floor(t)), k = t - i
  const a = LIGHTS[i], b = LIGHTS[i + 1]
  return {
    sky: mix3(a.sky, b.sky, k), top: mix3(a.top, b.top, k), paint: a.paint.map((c, n) => mix3(c, b.paint[n], k)), shade: mix3(a.shade, b.shade, k),
    sun: unit(mix3(a.sun, b.sun, k)), glow: a.glow + (b.glow - a.glow) * k, line: mix3(a.line, b.line, k), fog: a.fog + (b.fog - a.fog) * k,
  }
}
