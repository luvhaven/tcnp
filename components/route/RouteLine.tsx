"use client"

import * as React from 'react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { crossPath, routeLayout, stageOf, type RouteForm, type RouteLayout } from '@/lib/route/geometry'
import { routeSign } from '@/lib/route/signs'
import { LARGE_TEXT, useSize } from '@/lib/route/use-size'

const SMALL = 'text-[0.875rem] leading-[1.125rem]'
const FOREGROUND = 'hsl(var(--foreground))'
const INPUT = 'hsl(var(--input))'
const MARKER = 'hsl(var(--marker))'
const HOOD = 'hsl(var(--hood))'

/** The room of "Last reported" under the marker, and of an ordinary bold letter at 14 px. */
const MARKER_WORDS = 92
const LETTER = 7.6

export interface RouteStop {
  /** "The Nest", or the place's own name. */
  name: string
  /** "18:32". When he left it, or for a planned journey when he is due to leave. */
  time?: string | null
}

export interface RouteLineProps {
  /** `tall` (146) where the page has room, `line` (68) everywhere else. See useRouteForm. */
  form: RouteForm
  /**
   * The call sign that stands: the status, or the traffic or position report
   * beside it. Change it only once the server has the report, because the marker
   * moves when it changes.
   */
  sign: string | null | undefined
  /** Stops behind him, oldest first, ending with the one he left last. A journey not started has the one it starts from. */
  stops: RouteStop[]
  destination: { name: string; /** "18:55" */ planned?: string | null }
  /** "18:34": when the last report was made. */
  reportedAt?: string | null
  /**
   * The orange action under it is the next call sign on this road, drawn with
   * end="ring". False when the action is anything else (start, complete, the
   * escort choice): the road then ends at its own stop.
   */
  intoAction?: boolean
  className?: string
}

/** True when the dashes should run down into the orange action. Give the action end="ring" only then. */
export const routeRunsIntoAction = (sign: string | null | undefined, nextIsCallSign: boolean) => nextIsCallSign && stageOf(routeSign(sign).glyph) === 'moving'

function StopDot({ stop, tall }: { stop: RouteLayout['stops'][number]; tall: boolean }) {
  const { x, y, r, mark } = stop
  switch (mark) {
    case 'solid': return <><circle cx={x} cy={y} r={r} fill={FOREGROUND} /><circle cx={x} cy={y} r={r * 0.4} fill={HOOD} /></>
    case 'ring': return <circle cx={x} cy={y} r={r - 1.5} fill={HOOD} stroke={INPUT} strokeWidth="4" />
    case 'wait': return <circle cx={x} cy={y} r={r - 0.5} fill={HOOD} stroke={MARKER} strokeWidth="5" />
    case 'bar': return <rect x={x} y={y - r} width={tall ? 12 : 10} height={r * 2} rx="2.5" fill={FOREGROUND} />
    case 'arrived': return <><circle cx={x} cy={y} r={r - 1} fill={HOOD} stroke={FOREGROUND} strokeWidth={tall ? 5 : 4} /><circle cx={x} cy={y} r={r * 0.5} fill={MARKER} /></>
  }
}

function Marker({ marker, moves }: { marker: NonNullable<RouteLayout['marker']>; moves: boolean }) {
  const { x, y, r } = marker
  return (
    <g style={{ transform: `translate(${x}px, ${y}px)` }} className={moves ? 'transition-transform duration-slow ease-out motion-reduce:transition-none' : undefined}>
      <circle r={r} fill={MARKER} stroke={HOOD} strokeWidth="4" />
      <path d="M-3-5.5l6 5.5l-6 5.5" stroke="hsl(var(--primary-foreground))" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  )
}

/**
 * The route on My Ops, in the hood and full width, directly above the orange
 * action. The words are HTML over the drawing. Where the marker sits is fixed
 * by the call sign and is not a measurement: it is the last report, not a live
 * position. No planned time is said in words. With enlarged text the words no
 * longer fit beside each other, so it becomes one line with a list under it.
 */
export function RouteLine({ form: asked, sign, stops, destination, reportedAt, intoAction = false, className }: RouteLineProps) {
  const [ref, { width, height, text = 1 }] = useSize({ width: 390, height: asked === 'tall' ? 146 : 68 })
  const large = text >= LARGE_TEXT
  const form = large ? 'line' : asked
  // The marker slides only when the call sign changes on screen, never on load.
  const [seen, setSeen] = useState({ sign, moved: false })
  if (seen.sign !== sign) setSeen({ sign, moved: true })

  const { glyph, word, meaning } = routeSign(sign)
  const tall = form === 'tall'
  const planned = destination.planned || null
  // Two stops behind him need the width that a long place name with no time would take.
  const roomForTwo = tall && (planned !== null || destination.name.length <= 14)
  const past = stops.slice(roomForTwo ? -2 : -1)
  const place = (hasPlannedTime: boolean) => routeLayout({ form, width, height, glyph, past: past.length, intoAction, hasPlannedTime })
  const beside = place(planned !== null)
  // On one line, a name with no time that would not fit beside the marker in two lines of whole words gets a row of its own.
  const besideRoom = beside.markerLabel ? width - beside.markerLabel.left - MARKER_WORDS - 8 - beside.endLabelRight : Infinity
  const longestWord = Math.max(...destination.name.split(/[\s-]+/).map(part => part.length))
  const below = form === 'line' && !large && planned === null && (destination.name.length * LETTER > besideRoom * 2 || longestWord * LETTER > besideRoom)
  const layout = below ? place(true) : beside
  const { stage } = layout
  const shown = layout.stopLabels.length === 1 ? past.slice(-1) : past

  const reported = reportedAt ? `Last reported ${reportedAt}` : 'Report time not known'
  const stopLine = (stop: RouteStop) => stage === 'start'
    ? glyph === 'vanguard' ? reported : stop.time ? `Leaves ${stop.time}` : null
    // A cancelled road is not said to have been left.
    : stop.time && stage !== 'cancelled' ? `Left ${stop.time}` : null
  const stopWords = (stop: RouteStop) => <><b className="block break-words">{stop.name}</b><span className="block text-hood-muted">{stopLine(stop)}</span></>

  // He is there, or the road is over: his place is the news and the plan is not.
  const settled = stage === 'end' ? reported : stage === 'finished' || stage === 'cancelled' ? (reportedAt ? `${word} ${reportedAt}` : word) : stage === 'unknown' ? `${word}. ${meaning}` : null
  const namedEnd = (line: string) => <><b className={cn('block break-words', tall && 'text-[1rem] leading-5')}>{destination.name}</b><span className="block text-hood-muted">{line}</span></>
  const markerShown = layout.markerLabel !== null
  const spoken = (first: React.ReactNode, second: React.ReactNode) => <p className="break-words"><b>{first}</b>{second && <> <span className="text-hood-muted">{second}</span></>}</p>

  return (
    <div ref={ref} role="group" aria-label="Route" className={cn('relative w-full tabular-nums text-hood-foreground', SMALL, tall ? 'h-[calc(110px+2.25rem)]' : 'min-h-[68px]', className)}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" aria-hidden="true" focusable="false" className="absolute left-0 top-0 overflow-visible">
        {layout.covered && <path d={layout.covered} stroke={FOREGROUND} strokeWidth={layout.stroke} strokeLinecap="round" />}
        {layout.ahead && <path d={layout.ahead} stroke={INPUT} strokeWidth={layout.stroke} strokeDasharray={layout.aheadDash} />}
        {layout.stops.map((stop, index) => <StopDot key={index} stop={stop} tall={tall} />)}
        {layout.cross && <path d={crossPath(layout.cross.x, layout.cross.y, layout.cross.r)} stroke="hsl(var(--destructive-text))" strokeWidth={layout.stroke + 1} strokeLinecap="round" />}
        {layout.slash && <path d={`M${layout.slash.x - 6} ${layout.slash.y + 10}l12-20`} stroke={INPUT} strokeWidth="5" strokeLinecap="round" />}
        {layout.marker && <Marker marker={layout.marker} moves={seen.moved} />}
      </svg>

      {tall ? (
        <>
          {shown.map((stop, index) => (
            <p key={index} className="absolute" style={{ left: layout.stopLabels[index].left, top: layout.stopLabels[index].top, maxWidth: shown.length > 1 ? 104 : 140 }}>{stopWords(stop)}</p>
          ))}
          {layout.markerLabel && <p className="absolute whitespace-nowrap text-hood-muted" style={layout.markerLabel}>{reported}</p>}
          <div
            className="absolute text-right"
            style={{
              right: layout.endLabelRight,
              maxWidth: Math.max(150, Math.min(220, width - 190)),
              ...(layout.intoAction ? { bottom: planned ? 12 : 14 } : { top: stage === 'cancelled' || stage === 'unknown' ? 104 : stage === 'incident' ? 66 : 60 }),
            }}
          >
            {settled !== null ? namedEnd(settled) : planned ? (
              <><b className="block text-[1.625rem] font-extrabold leading-7 tracking-[-0.02em]">{planned}</b><span className="block text-hood-muted">Planned, {destination.name}</span></>
            ) : namedEnd('No time planned')}
          </div>
        </>
      ) : large ? (
        <div className="relative space-y-1 pb-3 pl-5 pt-[30px]" style={{ paddingRight: layout.endLabelRight }}>
          {shown[0] && spoken(shown[0].name, stopLine(shown[0]))}
          {markerShown && spoken(reported, null)}
          {spoken(destination.name, settled ?? (planned ? `Planned ${planned}` : 'No time planned'))}
        </div>
      ) : (
        <div className="relative min-h-[68px] pb-1.5 pt-[26px]">
          <div className="flex items-start">
            <p className="min-w-0 pl-5 pr-1.5" style={markerShown ? { flex: 'none', width: layout.markerLabel!.left } : { flex: '1 1 0%' }}>{shown[0] && stopWords(shown[0])}</p>
            {markerShown && (
              <p className="w-[92px] flex-none text-center">
                {reportedAt ? <><b className="block">{reportedAt}</b><span className="block whitespace-nowrap text-hood-muted">Last reported</span></> : <span className="block text-hood-muted">Report time not known</span>}
              </p>
            )}
            {!below && <div className="min-w-0 flex-1 pl-2 text-right" style={{ paddingRight: layout.endLabelRight }}>
              {settled !== null ? namedEnd(settled) : planned && markerShown ? <><b className="block">{planned}</b><span className="block text-hood-muted">Planned<span className="sr-only">, {destination.name}</span></span></> : planned ? <><b className="block break-words">{destination.name}</b><span className="block text-hood-muted">Planned {planned}</span></> : namedEnd('No time planned')}
            </div>}
          </div>
          {below && <div className="mt-1 pl-5 text-right" style={{ paddingRight: layout.endLabelRight }}>{spoken(destination.name, 'No time planned')}</div>}
        </div>
      )}
    </div>
  )
}
