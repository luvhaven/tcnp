"use client"

import * as React from 'react'
import { Clock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatLagosTime } from '@/lib/lagos-date'
import { crossPath, stopColumns, timePlan, timeScale, trackPlan, type StopMark, type TimeScale } from '@/lib/route/geometry'
import { roadWords, STOPS, STOP_NAMES, type Road } from '@/lib/route/road'
import { standingSign, type RouteSign } from '@/lib/route/signs'
import { LARGE_TEXT, useSize } from '@/lib/route/use-size'
import { CallSignGlyph, CallSignLabel, signToneClass } from '@/components/route/CallSignGlyph'
import { FOCUS, RouteLink } from '@/components/route/ActionSign'
import { NumberPlate } from '@/components/route/NumberPlate'

const SECOND = 'text-[0.875rem] leading-[1.125rem]'
const FOREGROUND = 'hsl(var(--foreground))'
const INPUT = 'hsl(var(--input))'
const MARKER = 'hsl(var(--marker))'
const SURFACE = 'hsl(var(--sf, var(--card)))'

export type JourneyLayout = 'route' | 'time'

export interface JourneyRowData {
  id: string
  /** "Bishop Emeka Stonebridge" */
  papa: string
  /** Null says "No duty officer", in amber. */
  officer: string | null
  /** The Cheetah's call sign: "Cheetah 1". */
  cheetah?: string | null
  status: string | null | undefined
  /** A traffic or position report that still stands beside the status. */
  report?: string | null
  /** Replaces the short meaning, for example for a journey in another city. */
  meaning?: string
  /** From roadFor(journey). */
  road: Road | null
  /** Times in milliseconds. When he left, or is due to leave if he has not. */
  leftAt?: number | null
  /** The last report. */
  reportedAt?: number | null
  /** The planned arrival. */
  plannedAt?: number | null
  /** "2 min ago", "Waiting", "Leaves 19:10". */
  lastReport?: string | null
  /** The report is overdue: amber, with a clock. */
  late?: boolean
  /** Opens the journey. */
  href?: string
  onOpen?: () => void
  /** The row's own menu, 44 by 44. */
  menu?: React.ReactNode
  selected?: boolean
}

// ── The drawings ─────────────────────────────────────────────────────────────

function Stop({ x, y, mark, dir = 1 }: { x: number; y: number; mark: StopMark; dir?: 1 | -1 }) {
  switch (mark) {
    case 'solid': return <circle cx={x} cy={y} r="6" fill={FOREGROUND} />
    case 'ring': return <circle cx={x} cy={y} r="5.5" fill={SURFACE} stroke={INPUT} strokeWidth="2.6" />
    case 'wait': return <circle cx={x} cy={y} r="6.5" fill={SURFACE} stroke={MARKER} strokeWidth="4" />
    case 'bar': return <rect x={dir > 0 ? x + 7 : x - 13} y={y - 10} width="6" height="20" rx="1.5" fill={FOREGROUND} />
    case 'arrived': return <><circle cx={x} cy={y} r="8.5" fill={SURFACE} stroke={FOREGROUND} strokeWidth="3" /><circle cx={x} cy={y} r="4.6" fill={MARKER} /></>
  }
}
const Covered = ({ from, to, y }: { from: number; to: number; y: number }) => <path d={`M${from} ${y}H${to}`} stroke={FOREGROUND} strokeWidth="4" strokeLinecap="round" />
const Cross = ({ x, y }: { x: number; y: number }) => <path d={crossPath(x, y, 7)} stroke="hsl(var(--destructive-text))" strokeWidth="5" strokeLinecap="round" />
const Slash = ({ x, y }: { x: number; y: number }) => <path d={`M${x - 4} ${y + 7}l8-14`} stroke={INPUT} strokeWidth="3.2" strokeLinecap="round" />

/** One trip in the Eagle Square, Nest and Theatre columns. In words where it cannot be drawn there. */
export function RouteTrack({ road, sign, width }: { road: Road | null; sign: RouteSign; width: number }) {
  const plan = trackPlan(road, sign.glyph, width)
  if (!plan) return <span className={cn('block break-words text-muted-foreground', SECOND)}>{roadWords(road)}</span>
  const { dir, marker, cross, slash } = plan
  return (
    <>
      <span className="sr-only">{roadWords(road)}</span>
      <svg width={width} height="28" viewBox={`0 0 ${width} 28`} fill="none" aria-hidden="true" focusable="false" className="block overflow-visible">
        {plan.faint.map(x => <circle key={x} cx={x} cy="14" r="2" fill={INPUT} opacity=".55" />)}
        {plan.ahead && <path d={plan.ahead} stroke={INPUT} strokeWidth="4" />}
        {plan.covered && <Covered {...plan.covered} />}
        {plan.stops.map(stop => <Stop key={stop.x} {...stop} dir={dir} />)}
        {slash && <Slash {...slash} />}
        {cross && <Cross {...cross} />}
        {marker && (
          <>
            <circle cx={marker.x} cy={marker.y} r="8.5" fill={MARKER} stroke={SURFACE} strokeWidth="2" />
            <path d={`M${marker.x - 1.8 * dir} ${marker.y - 3.6}l${3.6 * dir} 3.6l${-3.6 * dir} 3.6`} stroke="hsl(var(--primary-foreground))" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
      </svg>
    </>
  )
}

/** The words cover the Now line where it would run through them. */
const ON_THE_LINE = 'absolute top-1/2 z-[1] -translate-y-1/2 bg-[hsl(var(--sf,var(--card)))]'

/** One trip against the clock: when he left, his last report, and the planned time if there is one. */
export function TimeTrack({ journey, sign, scale, nowTick = false }: { journey: JourneyRowData; sign: RouteSign; scale: TimeScale; nowTick?: boolean }) {
  const plan = timePlan({ glyph: sign.glyph, ...journey }, scale)
  const to = journey.road?.to
  const place = to?.stop === 'nest' ? 'Nest' : to?.stop ? STOP_NAMES[to.stop] : to?.name
  const leftWord = sign.glyph === 'planned' || sign.glyph === 'cancelled' ? 'Leaves' : sign.glyph === 'vanguard' ? 'Since' : 'Left'
  const now = scale.at(scale.now)
  if (plan.stops.length === 0 && !plan.marker && !plan.cross) {
    return <span className={cn('block text-muted-foreground', SECOND)}>{place ? `To ${place}, no times recorded` : 'No times recorded'}</span>
  }
  return (
    <div className={cn('relative h-[30px] tabular-nums text-muted-foreground', SECOND)} style={{ width: scale.width }}>
      <svg width={scale.width} height="30" viewBox={`0 0 ${scale.width} 30`} fill="none" aria-hidden="true" focusable="false" className="absolute left-0 top-0 overflow-visible">
        {nowTick && <path d={`M${now} 0V30`} stroke={MARKER} strokeWidth="2" />}
        {plan.ahead && <path d={plan.ahead} stroke={INPUT} strokeWidth="4" />}
        {plan.covered && <Covered {...plan.covered} />}
        {plan.stops.map((stop, index) => stop.mark === 'bar' ? <Stop key={index} {...stop} x={stop.x - 7} /> : <Stop key={index} {...stop} />)}
        {plan.slash && <Slash {...plan.slash} />}
        {plan.cross && <Cross {...plan.cross} />}
        {plan.marker && <circle cx={plan.marker.x} cy={plan.marker.y} r="8.5" fill={MARKER} stroke={SURFACE} strokeWidth="2" />}
      </svg>
      {plan.startLabel !== null && (
        <span className={cn(ON_THE_LINE, 'whitespace-nowrap')} style={{ right: scale.width - plan.startLabel }}><span className="sr-only">{leftWord} </span>{formatLagosTime(journey.leftAt)}</span>
      )}
      {plan.endLabel !== null && place && (
        <span className={cn(ON_THE_LINE, 'truncate')} style={{ left: plan.endLabel, maxWidth: Math.max(48, scale.width - plan.endLabel) }}><span className="sr-only">To </span>{place}</span>
      )}
    </div>
  )
}

// ── The rows ─────────────────────────────────────────────────────────────────

const PapaName = ({ journey }: { journey: JourneyRowData }) => {
  // The name is the way in, and its tap area is the height of the row.
  const classes = cn('block break-words text-left text-[0.9375rem] font-bold leading-5 after:absolute after:inset-y-0 after:left-0 after:w-full after:content-[""]', FOCUS)
  if (journey.href) return <RouteLink href={journey.href} onClick={journey.onOpen} className={classes}>{journey.papa}</RouteLink>
  if (journey.onOpen) return <button type="button" onClick={journey.onOpen} className={cn(classes, 'w-full')}>{journey.papa}</button>
  return <span className="block break-words text-[0.9375rem] font-bold leading-5">{journey.papa}</span>
}

const LastReport = ({ journey, small = false }: { journey: JourneyRowData; small?: boolean }) => (
  <span className={cn('inline-flex min-w-0 items-center gap-1.5 tabular-nums', small ? SECOND : 'text-[0.9375rem] leading-5', journey.late ? 'text-[0.875rem] font-bold leading-[1.125rem] text-warning-text' : small && 'text-muted-foreground')}>
    {journey.late && <><Clock className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="sr-only">Late: </span></>}
    <span className="min-w-0">{journey.lastReport || 'No report yet'}</span>
  </span>
)

const RULE = 'before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border before:content-[""]'
const SELECTED = 'bg-primary-wash [--sf:var(--primary-wash)] after:pointer-events-none after:absolute after:inset-y-0 after:left-0 after:w-1 after:bg-marker after:content-[""]'

/** The widths of the desktop table at a given width of the table itself. `text` is the reader's text size: the gaps grow with it, the columns do not. */
export function journeyColumns(width: number, text = 1) {
  const spare = width - 1152
  // On a laptop the line, the name and the last report each give up a little. 244 still holds the three headings.
  const squeeze = Math.max(0, Math.min(1, -spare / (1152 - JOURNEY_TABLE_FROM)))
  const line = Math.round(spare > 0 ? 356 + Math.min(200, spare * 0.6) : 356 - 112 * squeeze)
  const name = Math.round(200 + Math.max(0, Math.min(80, spare * 0.2)) - 28 * squeeze)
  return { line, lineLeft: name + 92 + (20 + 14 + 14) * text, template: `${name}px 92px ${line}px 186px 60px minmax(0,1fr) 44px` }
}
/** Under this the table is a list: name and time, then the drawing, the word and the plate. */
export const JOURNEY_TABLE_FROM = 1000

export interface JourneyRowProps {
  journey: JourneyRowData
  by: JourneyLayout
  /** The width of the table. */
  width: number
  /** A list instead of columns. Left out, the width decides. */
  list?: boolean
  /** Needed for `by="time"`: the one scale the whole table shares. */
  scale?: TimeScale | null
}

/**
 * One journey in the monitor. JourneyTable draws the headings, the shared scale
 * and the Now line. A row is drawn again only when its own facts change, so
 * keep the same object for a journey that has not changed.
 */
export const JourneyRow = React.memo(function JourneyRow({ journey, by, width, scale, list = width < JOURNEY_TABLE_FROM }: JourneyRowProps) {
  const sign = standingSign(journey.status, journey.report)
  const planned = formatLagosTime(journey.plannedAt)
  const track = by === 'time' && scale
  const officer = journey.officer
    ? <span className={cn('block break-words', SECOND, journey.selected ? 'text-foreground' : 'text-muted-foreground')}>{journey.officer}</span>
    : <span className={cn('block font-bold text-warning-text', SECOND)}>No duty officer</span>

  if (list) {
    return (
      <div role="listitem" aria-current={journey.selected || undefined} className={cn('relative flex min-h-[76px] items-center gap-2 px-3.5 py-2 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border before:content-[""] first:before:hidden', journey.selected && SELECTED)}>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0"><PapaName journey={journey} />{!journey.officer && officer}</div>
            {planned
              ? <span className="shrink-0 text-[1.125rem] font-extrabold leading-5 tabular-nums"><span className="sr-only">Planned </span>{planned}</span>
              : <span className={cn('min-w-min text-right text-muted-foreground', SECOND)}>No time planned</span>}
          </div>
          {/* Large words that leave the plate no room send it to a line of its own. */}
          <div className="mt-1.5 flex items-center gap-x-[9px] large-text:flex-wrap large-text:gap-y-1">
            {!track && <span className="sr-only">{roadWords(journey.road)}</span>}
            <CallSignGlyph sign={sign.key} />
            {/* The time of the report goes under the word where they do not fit side by side. */}
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[9px] large-text:min-w-min large-text:basis-32">
              <span className={cn('text-[0.9375rem] font-bold leading-5', signToneClass(sign))}>{sign.word}</span>
              {journey.meaning && <span className={cn('min-w-min', SECOND)}>{journey.meaning}</span>}
              <LastReport journey={journey} small />
            </span>
            <NumberPlate callSign={journey.cheetah} className="ml-auto" />
          </div>
          {track && <div className="mt-1.5"><TimeTrack journey={journey} sign={sign} scale={track} nowTick /></div>}
        </div>
        {journey.menu && <div className="relative z-[2] -mr-2 shrink-0">{journey.menu}</div>}
      </div>
    )
  }

  const { line, template } = journeyColumns(width)
  return (
    <div role="row" aria-current={journey.selected || undefined} className={cn('relative grid min-h-[60px] items-center gap-x-3.5 py-1 pl-5 pr-2', RULE, journey.selected && SELECTED)} style={{ gridTemplateColumns: template }}>
      <div role="cell" className="min-w-0 self-stretch"><div className="flex h-full flex-col justify-center"><PapaName journey={journey} />{officer}</div></div>
      <div role="cell">{journey.cheetah ? <NumberPlate callSign={journey.cheetah} /> : <span className={cn('text-muted-foreground', SECOND)}>No Cheetah</span>}</div>
      <div role="cell">{track ? <TimeTrack journey={journey} sign={sign} scale={track} /> : <RouteTrack road={journey.road} sign={sign} width={line} />}</div>
      <div role="cell" className="min-w-0"><CallSignLabel sign={sign.key} meaning={journey.meaning ?? true} /></div>
      <div role="cell">{planned ? <span className="text-[1.125rem] font-extrabold leading-5 tabular-nums">{planned}</span> : <span className={cn('block text-muted-foreground', SECOND)}>No time planned</span>}</div>
      <div role="cell" className="min-w-0"><LastReport journey={journey} /></div>
      <div role="cell" className="relative z-[2]">{journey.menu}</div>
    </div>
  )
})

export interface JourneyTableProps {
  journeys: JourneyRowData[]
  by: JourneyLayout
  /** Milliseconds. The caller's own clock, so the table starts no timer. Only a new minute draws the rows again. */
  now: number
  /** "Live journeys" */
  label: string
  className?: string
}

/**
 * The monitor's table. By route the stops are the columns and a trip home runs
 * right to left. By time every line runs from the time he left to the planned
 * time, with one Now line down the table.
 */
export function JourneyTable({ journeys, by, now: clock, label, className }: JourneyTableProps) {
  const [ref, { width, text = 1 }] = useSize({ width: 1152, height: 0 }, 'width')
  // Words that have grown need the room of a wider table.
  const list = width < (text >= LARGE_TEXT ? JOURNEY_TABLE_FROM * text : JOURNEY_TABLE_FROM)
  const now = Math.floor(clock / 60_000) * 60_000
  const { line, lineLeft, template } = journeyColumns(width, text)
  const track = list ? Math.max(0, width - 28 - (journeys.some(journey => journey.menu) ? 44 : 0)) : line
  const longest = journeys.some(({ road }) => road?.to && road.to.stop !== 'nest' && road.to.stop !== 'theatre')
  const scale = React.useMemo(() => by === 'time'
    ? timeScale(journeys.map(({ status, report, ...times }) => ({ ...times, glyph: standingSign(status, report).glyph })), now, track, (longest ? 98 : 70) * text, text)
    : null, [by, journeys, now, track, longest, text])
  const columns = stopColumns(line)
  const nowLabel = `Now ${formatLagosTime(now)}`
  const pill = 'absolute z-[1] h-5 -translate-x-1/2 whitespace-nowrap rounded-[5px] bg-marker px-2 text-[0.875rem] font-bold leading-5 tabular-nums text-primary-foreground'
  const ticks = scale?.ticks.map(({ time, x }) => <span key={time} aria-hidden="true" className="absolute top-0 -translate-x-1/2 tabular-nums" style={{ left: x }}>{formatLagosTime(time)}</span>)

  return (
    <div ref={ref} className={cn('relative isolate overflow-hidden rounded-[16px] bg-card text-card-foreground [--sf:var(--card)]', className)}>
      {list ? (
        <>
          {scale && (
            <div className={cn('relative mx-3.5 h-8 text-muted-foreground', SECOND)}>
              <div className="absolute inset-x-0 top-2">{ticks}</div>
              <span className={cn(pill, 'top-[7px]')} style={{ left: Math.max(44 * text, scale.at(now)) }}>{nowLabel}</span>
            </div>
          )}
          <div role="list" aria-label={label}>{journeys.map(journey => <JourneyRow key={journey.id} journey={journey} by={by} width={width} list scale={scale} />)}</div>
        </>
      ) : (
        <div role="table" aria-label={label}>
          <div role="row" className={cn('relative grid min-h-[38px] items-center gap-x-3.5 pl-5 pr-2 text-muted-foreground', SECOND)} style={{ gridTemplateColumns: template }}>
            <span role="columnheader">Papa and duty officer</span>
            <span role="columnheader">Cheetah</span>
            <span role="columnheader" aria-label={scale ? `By time. ${nowLabel}` : 'Route'} className="relative h-[1.125rem]">
              {scale ? ticks : STOPS.map((stop, index) => (
                <span key={stop} aria-hidden="true" className="absolute top-0 whitespace-nowrap" style={{ left: columns[stop], transform: `translateX(${['-8px', '-50%', '-82%'][index]})` }}>{STOP_NAMES[stop]}</span>
              ))}
            </span>
            <span role="columnheader">Last call sign</span>
            <span role="columnheader">Planned</span>
            <span role="columnheader">Last report</span>
            <span role="columnheader"><span className="sr-only">More</span></span>
          </div>
          {journeys.map(journey => <JourneyRow key={journey.id} journey={journey} by={by} width={width} list={false} scale={scale} />)}
        </div>
      )}
      {!list && scale && (
        <div aria-hidden="true" className="pointer-events-none">
          <span className="absolute bottom-0 top-2 w-0.5 -translate-x-1/2 bg-marker" style={{ left: lineLeft + scale.at(now) }} />
          <span className={cn(pill, 'top-[9px]')} style={{ left: lineLeft + scale.at(now) }}>{nowLabel}</span>
        </div>
      )}
    </div>
  )
}

