import * as React from 'react'
import { cn } from '@/lib/utils'
import { crossPath, dashPath } from '@/lib/route/geometry'
import { routeSign, type RouteSign, type SignGlyph } from '@/lib/route/signs'

const FOREGROUND = 'hsl(var(--foreground))'
const INPUT = 'hsl(var(--input))'
const MARKER = 'hsl(var(--marker))'
/** What the drawing sits on. A card, the hood and the red band each set --sf. */
const SURFACE = 'hsl(var(--sf, var(--card)))'

const Line = ({ from, to }: { from: number; to: number }) => <path d={`M${from} 10H${to}`} stroke={FOREGROUND} strokeWidth="3.5" strokeLinecap="round" />
const Ahead = ({ from, to }: { from: number; to: number }) => <path d={dashPath(from, to, 10, 4, 3)} stroke={INPUT} strokeWidth="3.5" />
const Stop = ({ x }: { x: number }) => <circle cx={x} cy="10" r="3.6" fill={FOREGROUND} />
const Ring = ({ x }: { x: number }) => <circle cx={x} cy="10" r="3.3" fill={SURFACE} stroke={INPUT} strokeWidth="2.6" />
const Block = ({ x, width = 7, height = 13 }: { x: number; width?: number; height?: number }) => (
  <rect x={x} y={10 - height / 2} width={width} height={height} rx="1.5" fill={FOREGROUND} />
)
const Marker = ({ x, dir = 1 }: { x: number; dir?: 1 | -1 }) => (
  <>
    <circle cx={x} cy="10" r="6" fill={MARKER} stroke={SURFACE} strokeWidth="2" />
    <path d={`M${x - 1.4 * dir} 7.2l${2.8 * dir} 2.8l${-2.8 * dir} 2.8`} stroke="hsl(var(--primary-foreground))" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </>
)
const bend = { stroke: FOREGROUND, strokeWidth: 2.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Every drawing, on a grid of 44 by 20 with the road at 10. */
function drawing(glyph: SignGlyph, white: boolean): React.ReactNode {
  switch (glyph) {
    case 'planned': return <><Ring x={4.5} /><Ahead from={10} to={34} /><Ring x={39.5} /></>
    case 'vanguard': return <><Block x={1} width={3} /><circle cx="12" cy="10" r="4.6" stroke={MARKER} strokeWidth="3.4" /><Ahead from={20.5} to={34} /><Ring x={39.5} /></>
    case 'first_course': return <><Block x={1} /><Marker x={17} /><Ahead from={25.5} to={34} /><Ring x={39.5} /></>
    case 'cocktail': return <><Stop x={4.5} /><Line from={4.5} to={16} /><Marker x={22} /><Ahead from={30} to={35} /><Ring x={39.5} /></>
    case 'blue_cocktail': return <><Line from={2.5} to={10} /><Marker x={15} /><path d="M24 10q2.5-6 5 0t5 0t5 0" {...bend} /></>
    case 'red_cocktail': return <><Line from={2.5} to={9} /><Marker x={14} /><path d="M25 2.5V17.5M32.5 2.5V17.5M40 2.5V17.5" strokeWidth="4.6" className="stroke-[hsl(var(--warning-edge))] dark:stroke-[hsl(var(--warning))]" /></>
    case 're_order': return <><Line from={2.5} to={10} /><Marker x={15} /><path d="M24.5 15.5H31a3 3 0 0 0 3-3V4M29.3 8L34 3.3L38.7 8" {...bend} /></>
    case 'chapman': return <><Line from={2.5} to={25} /><Marker x={27} /><Block x={35.5} width={6} height={17} /></>
    case 'arrived': return <><Line from={2.5} to={27} /><circle cx="34.5" cy="10" r="7.4" stroke={FOREGROUND} strokeWidth="2.6" /><circle cx="34.5" cy="10" r="4" fill={MARKER} /></>
    case 'dessert': return <><Ring x={4.5} /><Ahead from={18.5} to={10} /><Marker x={27} dir={-1} /><Block x={36} /></>
    case 'broken_arrow': return <path d={`M2.5 6H13M31 14H41.5${crossPath(22, 10, 5.4)}`} stroke={white ? 'hsl(var(--destructive-foreground))' : 'hsl(var(--destructive-text))'} strokeWidth="3.8" strokeLinecap="round" />
    case 'completed': return <><Stop x={4.5} /><Line from={4.5} to={39} /><Stop x={39.5} /></>
    case 'cancelled': return <><Ring x={4.5} /><Ahead from={10} to={15} /><path d="M19 15L25 5" {...bend} stroke={INPUT} /><Ahead from={29} to={34} /><Ring x={39.5} /></>
  }
}

export interface CallSignGlyphProps {
  /** A journey status, a call sign key, or a call sign as the database stores it. */
  sign: string | null | undefined
  /** 44 in rows, 52 on Broken Arrow, 34 in a tag. The height follows. */
  width?: number
  /** On solid red: the Broken Arrow mark turns white. */
  white?: boolean
  className?: string
}

/**
 * The drawing of a call sign. It is hidden from screen readers, so the word has
 * to stand beside it (CallSignLabel does that) or be in the control's own name.
 * A status with no drawing leaves the same room empty, so columns stay level.
 */
export function CallSignGlyph({ sign, width = 44, white = false, className }: CallSignGlyphProps) {
  const { glyph } = routeSign(sign)
  return (
    <svg
      width={width} height={Math.round((width * 2000) / 44) / 100} viewBox="0 0 44 20" fill="none"
      aria-hidden="true" focusable="false" className={cn('block shrink-0 overflow-visible', className)}
    >
      {glyph && drawing(glyph, white)}
    </svg>
  )
}

const TONE: Record<RouteSign['tone'], string> = {
  plain: '',
  warning: 'text-warning-text',
  emergency: 'text-destructive-text',
}
export const signToneClass = (sign: RouteSign) => TONE[sign.tone]

export interface CallSignLabelProps extends CallSignGlyphProps {
  /** True for the short meaning under the word, or other words of your own ("Arrived at the venue"). */
  meaning?: boolean | string
}

/** The drawing with its word, and what the word means when asked. */
export function CallSignLabel({ sign, meaning, width, white, className }: CallSignLabelProps) {
  const details = routeSign(sign)
  const line = meaning === true ? details.meaning : meaning
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2.5', className)}>
      <CallSignGlyph sign={sign} width={width} white={white} />
      <span className="min-w-0">
        <span className={cn('block text-[0.9375rem] font-bold leading-5', white ? 'text-destructive-foreground' : signToneClass(details))}>{details.word}</span>
        {line && <span className={cn('block text-[0.875rem] leading-[1.125rem]', white ? 'text-destructive-foreground' : 'text-muted-foreground')}>{line}</span>}
      </span>
    </span>
  )
}
