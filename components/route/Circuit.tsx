"use client"

import * as React from 'react'
import { cn } from '@/lib/utils'
import { CIRCUIT_NAMES_FROM, circuitLayout, type CircuitJourney, type CircuitLayout, type CircuitMarker } from '@/lib/route/circuit'
import { crossPath } from '@/lib/route/geometry'
import { roadWords, STOPS, STOP_NAMES } from '@/lib/route/road'
import { useSize } from '@/lib/route/use-size'
import { FOCUS, RouteLink } from '@/components/route/ActionSign'
import { CallSignGlyph } from '@/components/route/CallSignGlyph'

const SECOND = 'text-[0.875rem] leading-[1.125rem]'
const LINE = 'hsl(var(--hood-line))'
/**
 * The picture keeps one size, like the drawings in it, so its words are in px.
 * They are inline because px sizes in a class follow the text size setting
 * (scripts/postcss/scalable-text.cjs). The label on each marker and the list
 * under it say the same.
 */
const PICTURE_TEXT = { fontSize: 14, lineHeight: '20px' }

export interface CircuitProps {
  /** Every live journey. Finished and cancelled ones are left out. */
  journeys: CircuitJourney[]
  /** A tap on one marker. A journey with an href is a link and calls this as well. */
  onOpen?: (journey: CircuitJourney) => void
  /** A tap on a count, or on the note about journeys with no place here. */
  onOpenGroup?: (journeys: CircuitJourney[]) => void
  /** Where a count goes when the list is a page of its own. */
  groupHref?: string
  className?: string
}

/** What a marker says to a screen reader. */
export function markerLabel({ journeys, sign, kind, where }: CircuitMarker): string {
  if (journeys.length > 1) return `${journeys.length} journeys ${where}: ${journeys.map(journey => journey.papa).join(', ')}`
  const place = sign?.glyph === 'planned' ? `to start ${where}` : `last reported ${where}`
  return `${kind === 'incident' ? 'Emergency. ' : ''}${journeys[0].papa}, ${sign?.word}, ${place}`
}

function Track({ layout, wide }: { layout: CircuitLayout; wide: boolean }) {
  const { width, height, top, bottom, pad, stops, markers } = layout
  const x = Object.values(stops), gap = wide ? 41 : 36
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" aria-hidden="true" focusable="false" className="absolute left-0 top-0">
      <rect x={pad} y={top} width={Math.max(0, width - pad * 2)} height={bottom - top} rx={(bottom - top) / 2} stroke={LINE} strokeWidth="7" />
      {!wide && <path d={x.map(stop => `M${stop} ${top + 2}v10M${stop} ${bottom - 12}v10`).join('')} stroke={LINE} strokeWidth="4" />}
      {/* The road is broken on both sides of an incident. */}
      {markers.filter(marker => marker.kind === 'incident' && (marker.y === top || marker.y === bottom)).map(marker => (
        <path key={marker.key} d={`M${marker.x - gap} ${marker.y}h${gap * 2}`} stroke="hsl(var(--hood))" strokeWidth="9" />
      ))}
    </svg>
  )
}

function Face({ marker }: { marker: CircuitMarker }) {
  if (marker.kind === 'incident') {
    return (
      <span className="grid h-[36px] w-[36px] place-items-center rounded-full bg-destructive">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><path d={crossPath(12, 12, 6)} stroke="hsl(var(--destructive-foreground))" strokeWidth="5" strokeLinecap="round" /></svg>
      </span>
    )
  }
  const count = marker.journeys.length
  return (
    <span
      className={cn(
        'grid place-items-center rounded-full font-extrabold leading-none tabular-nums',
        marker.kind === 'moving' ? 'h-[40px] w-[40px] border-4 border-hood bg-marker bg-clip-padding text-primary-foreground' : 'h-[39px] w-[39px] border-[3px] border-hood-foreground bg-hood text-hood-foreground',
      )}
      style={{ fontSize: count > 1 ? 18 : 14 }}
    >
      {count > 1 ? count : marker.journeys[0].initials || marker.journeys[0].shortName.charAt(0)}
    </span>
  )
}

/** Name and call sign under a marker, no wider than the room up to its neighbours. */
function Name({ marker, room }: { marker: CircuitMarker; room: number }) {
  const { journeys, sign, home, tight, kind } = marker
  const name = journeys.length > 1 ? `${journeys.length} Papas` : journeys[0].shortName
  const word = sign?.word ?? (kind === 'moving' ? 'Under way' : 'At this stop')
  return (
    <span aria-hidden="true" className="absolute left-1/2 w-max -translate-x-1/2 text-center" style={{ ...PICTURE_TEXT, top: home ? 44 : 48, maxWidth: room }}>
      <b className={cn('truncate', home && !tight ? 'inline' : 'block')}>{name}</b>{' '}
      <span className={cn('leading-[18px]', home && !tight ? 'inline' : 'block', kind === 'incident' ? 'text-destructive-text' : 'text-hood-muted')}>{word}</span>
    </span>
  )
}

/**
 * Where every Papa was last reported: along the top going out, along the bottom
 * coming home. It is a picture of the last reports, not a map. It sits in the
 * hood, and the list under it holds the same facts.
 */
export function Circuit({ journeys, onOpen, onOpenGroup, groupHref, className }: CircuitProps) {
  const [ref, { width }] = useSize({ width: 390, height: 134 }, 'width')
  const layout = React.useMemo(() => circuitLayout(journeys, width), [journeys, width])
  const { top, bottom, stops, missing, missingIncidents } = layout
  const wide = width >= CIRCUIT_NAMES_FROM
  // Read, and tab, in the order of the road: out, then home.
  const markers = [...layout.markers].sort((a, b) => Number(a.home) - Number(b.home) || (a.home ? b.x - a.x : a.x - b.x))

  const room = (marker: CircuitMarker) => {
    const beside = layout.markers.filter(other => other !== marker && other.home === marker.home).map(other => Math.abs(other.x - marker.x) - 6)
    const labels = marker.home ? STOPS.map(stop => (Math.abs(stops[stop] - marker.x) - 46) * 2) : []
    return Math.max(56, Math.min(200, marker.x * 2, (width - marker.x) * 2, ...beside, ...labels))
  }

  const tap = (key: string, label: string, group: CircuitJourney[], props: { className: string; style?: React.CSSProperties; children: React.ReactNode }) => {
    const single = group.length === 1 && key !== 'missing' ? group[0] : null
    const href = single ? single.href : groupHref
    const open = single ? onOpen && (() => onOpen(single)) : onOpenGroup && (() => onOpenGroup(group))
    if (href) return <RouteLink key={key} href={href} onClick={open} aria-label={label} {...props} className={cn(props.className, FOCUS)} />
    if (open) return <button key={key} type="button" onClick={open} aria-label={label} {...props} className={cn(props.className, FOCUS)} />
    return <span key={key} role="img" aria-label={label} {...props} />
  }

  return (
    <div ref={ref} role="group" aria-label="Where every Papa was last reported" className={cn('w-full text-hood-foreground', className)}>
      <div className="relative" style={{ height: layout.height }}>
        <Track layout={layout} wide={wide} />
        {STOPS.map(stop => (
          <span
            key={stop} aria-hidden="true"
            className={cn('absolute -translate-x-1/2 whitespace-nowrap font-semibold text-hood-muted', wide && 'bg-hood px-2.5')}
            style={{ ...PICTURE_TEXT, left: stops[stop], top: wide ? bottom + 10 : (top + bottom) / 2 - 10 }}
          >
            {STOP_NAMES[stop]}
          </span>
        ))}
        {markers.map(marker => tap(marker.key, markerLabel(marker), marker.journeys, {
          className: cn('absolute grid h-[44px] w-[44px] place-items-center rounded-full', marker.kind === 'incident' && 'z-[1]'),
          style: { left: marker.x - 22, top: marker.y - 22 },
          children: <><Face marker={marker} />{wide && <Name marker={marker} room={room(marker)} />}</>,
        }))}
      </div>
      {missingIncidents.map(journey => tap(journey.id, `Emergency. ${journey.papa}, Broken Arrow, not on this road. ${roadWords(journey.road)}`, [journey], {
        className: 'mx-auto flex min-h-[44px] w-fit max-w-full items-center gap-2.5 px-5 text-[0.9375rem] font-bold leading-5 text-destructive-text',
        children: <><CallSignGlyph sign="broken_arrow" /><span className="min-w-0 break-words">Broken Arrow, {journey.shortName}</span></>,
      }))}
      {missing.length > 0 && tap(
        'missing',
        `${missing.length === 1 ? '1 journey is' : `${missing.length} journeys are`} not on this road: ${missing.map(journey => journey.papa).join(', ')}`,
        missing,
        {
          className: cn('mx-auto flex min-h-[44px] w-fit max-w-full items-center px-5 text-center text-hood-muted', SECOND),
          children: missing.length === 1 ? `${missing[0].shortName} is not on this road` : `${missing.length} journeys are not on this road`,
        },
      )}
    </div>
  )
}
