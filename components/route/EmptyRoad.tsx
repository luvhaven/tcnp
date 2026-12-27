import * as React from 'react'
import { cn } from '@/lib/utils'
import { dashPath } from '@/lib/route/geometry'

const FOREGROUND = 'hsl(var(--foreground))'
const INPUT = 'hsl(var(--input))'
const SURFACE = 'hsl(var(--sf, var(--card)))'

const Ring = ({ x }: { x: number }) => <circle cx={x} cy="12" r="6" fill={SURFACE} stroke={INPUT} strokeWidth="2.6" />
const Dot = ({ x }: { x: number }) => <circle cx={x} cy="12" r="6.5" fill={FOREGROUND} />
const Ahead = ({ from, to }: { from: number; to: number }) => <path d={dashPath(from, to, 12, 11, 7)} stroke={INPUT} strokeWidth="4" />
const Covered = ({ to }: { to: number }) => <path d={`M8 12H${to}`} stroke={FOREGROUND} strokeWidth="4.5" strokeLinecap="round" />

/** `empty`: nothing yet. `failed`: a bar across the road. `finished`: all of it covered. `cancelled`: struck out. */
export type RoadState = 'empty' | 'failed' | 'finished' | 'cancelled'

/** A still road for a list or page with nothing on it. Hidden from screen readers: the sentence beside it says it. */
export function EmptyRoad({ state = 'empty', className }: { state?: RoadState; className?: string }) {
  return (
    <svg width="180" height="24" viewBox="0 0 180 24" fill="none" aria-hidden="true" focusable="false" className={cn('block max-w-full shrink-0', className)}>
      {state === 'empty' && <><Ring x={8} /><Ahead from={20} to={160} /><Ring x={172} /></>}
      {state === 'failed' && <><Dot x={8} /><Covered to={78} /><rect x="84" y="2" width="6" height="20" rx="1.5" fill={FOREGROUND} /><Ahead from={102} to={160} /><Ring x={172} /></>}
      {state === 'finished' && <><Dot x={8} /><Covered to={172} /><Dot x={172} /></>}
      {state === 'cancelled' && <><Ring x={8} /><Ahead from={20} to={78} /><path d="M85 20L95 4" stroke={INPUT} strokeWidth="4" strokeLinecap="round" /><Ahead from={102} to={160} /><Ring x={172} /></>}
    </svg>
  )
}

export interface RoadMessageProps {
  state?: RoadState
  /** What it is, in a few words: "No journeys today", "Journeys did not load". */
  title: React.ReactNode
  /** One sentence. */
  children?: React.ReactNode
  /** One button. */
  action?: React.ReactNode
  className?: string
}

/** The road, a sentence, then one button. A failure is announced as one, never as "nothing here". */
export function RoadMessage({ state = 'empty', title, children, action, className }: RoadMessageProps) {
  return (
    <div role={state === 'failed' ? 'alert' : undefined} className={cn('flex flex-col items-center px-4 pb-5 pt-6 text-center', className)}>
      <EmptyRoad state={state} />
      <p className="mt-3 text-[1.0625rem] font-extrabold leading-[1.375rem]">{title}</p>
      {children && <div className="mt-1 max-w-sm text-[0.9375rem] leading-5 text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
