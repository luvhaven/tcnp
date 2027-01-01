"use client"

import { cn } from '@/lib/utils'
import { crossPath, dashPath } from '@/lib/route/geometry'
import { useSize } from '@/lib/route/use-size'

const WHITE = 'hsl(var(--destructive-foreground))'
const RED = 'hsl(var(--destructive))'

/**
 * The road broken by an incident, white on the red band. It fills its box, so
 * let it run edge to edge: the covered road comes in from the left edge. The
 * places go under it in words.
 */
export function SnappedLine({ className }: { className?: string }) {
  const [ref, { width }] = useSize({ width: 390, height: 44 })
  const x = Math.round(width * 0.47)
  return (
    <div ref={ref} aria-hidden="true" className={cn('h-11 w-full overflow-hidden', className)}>
      <svg width={width} height="44" viewBox={`0 0 ${width} 44`} fill="none" focusable="false" className="block">
        <path d={`M-6 15H${x - 26}`} stroke={WHITE} strokeWidth="7" strokeLinecap="round" />
        <circle cx="34" cy="15" r="8.5" fill={WHITE} />
        <circle cx="34" cy="15" r="3.4" fill={RED} />
        <path d={crossPath(x, 22, 11)} stroke={WHITE} strokeWidth="8" strokeLinecap="round" />
        <path d={dashPath(x + 28, width - 50, 29, 14, 9)} stroke={WHITE} strokeWidth="7" />
        <circle cx={width - 34} cy="29" r="8" fill={RED} stroke={WHITE} strokeWidth="4.5" />
      </svg>
    </div>
  )
}

/** The desktop band: the same road from stop to stop, with nothing running to the edge. */
export function SnappedLineBetweenStops({ className }: { className?: string }) {
  const [ref, { width }] = useSize({ width: 430, height: 40 })
  const x = Math.round(width * 0.493)
  return (
    <div ref={ref} aria-hidden="true" className={cn('h-10 w-full', className)}>
      <svg width={width} height="40" viewBox={`0 0 ${width} 40`} fill="none" focusable="false" className="block">
        <path d={`M20 13H${x - 26}`} stroke={WHITE} strokeWidth="8" strokeLinecap="round" />
        <circle cx="18" cy="13" r="9" fill={WHITE} />
        <circle cx="18" cy="13" r="3.6" fill={RED} />
        <path d={crossPath(x, 20, 12)} stroke={WHITE} strokeWidth="9" strokeLinecap="round" />
        <path d={dashPath(x + 28, width - 22, 27, 15, 9)} stroke={WHITE} strokeWidth="8" />
        <circle cx={width - 11} cy="27" r="8.5" fill={RED} stroke={WHITE} strokeWidth="5" />
      </svg>
    </div>
  )
}

/** Beside the clock once Broken Arrow is sent from My Ops: two broken ends and the cross, no stops. */
export function SnappedMark({ className }: { className?: string }) {
  const [ref, { width }] = useSize({ width: 240, height: 40 })
  return (
    <div ref={ref} aria-hidden="true" className={cn('h-10 w-full overflow-hidden', className)}>
      <svg width={width} height="40" viewBox={`0 0 ${width} 40`} fill="none" focusable="false" className="block">
        <path d={`M-4 12H88M150 28H${Math.max(158, width - 4)}${crossPath(119, 20, 12)}`} stroke={WHITE} strokeWidth="8" strokeLinecap="round" />
      </svg>
    </div>
  )
}
