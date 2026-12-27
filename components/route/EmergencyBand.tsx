'use client'

import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FOCUS, PRESS, RouteLink } from '@/components/route/ActionSign'
import { EMERGENCY_SURFACE } from '@/components/route/Hood'
import { NumberPlate } from '@/components/route/NumberPlate'
import { EmergencyTrail } from '@/components/route/Receipt'
import { SnappedLine, SnappedLineBetweenStops } from '@/components/route/SnappedLine'

/* ── The clock ─────────────────────────────────────────────────────────── */

// One timer for every clock on the screen. It runs only while a clock is
// mounted and the page is in front; coming back shows the right time at once.
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null

const tick = () => {
  timer = null
  listeners.forEach(listener => listener())
  schedule()
}
function schedule() {
  if (timer !== null || !listeners.size || document.visibilityState === 'hidden') return
  timer = setTimeout(tick, 1_000 - (Date.now() % 1_000))
}
const onVisibility = () => {
  if (timer !== null) clearTimeout(timer)
  timer = null
  if (document.visibilityState !== 'hidden') tick()
}
function subscribe(listener: () => void) {
  if (!listeners.size) document.addEventListener('visibilitychange', onVisibility)
  listeners.add(listener)
  schedule()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    document.removeEventListener('visibilitychange', onVisibility)
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
}
const nowInSeconds = () => Math.floor(Date.now() / 1_000)
const noClock = () => () => {}

/** "4:12", "1:04:12", then "2 days" once seconds no longer mean anything. */
export function elapsed(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  if (s >= 172_800) return `${Math.floor(s / 86_400)} days`
  if (s >= 3_600) return `${Math.floor(s / 3_600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
  return `${Math.floor(s / 60)}:${two(s % 60)}`
}

export interface ElapsedClockProps {
  /** When Broken Arrow was reported, as an ISO time. Nothing is shown without a real one. */
  since: string | null | undefined
  className?: string
}

/**
 * Time since Broken Arrow was reported. It is a timer, which a screen reader
 * reads when asked and never announces by itself.
 */
export function ElapsedClock({ since, className }: ElapsedClockProps) {
  const from = Date.parse(since ?? '')
  const known = !Number.isNaN(from)
  const now = React.useSyncExternalStore<number | null>(known ? subscribe : noClock, known ? nowInSeconds : () => null, () => null)
  if (now === null) return null
  return (
    <span role="timer" aria-live="off" aria-atomic="true" className={cn('whitespace-nowrap tabular-nums', className)}>
      {elapsed(now - Math.floor(from / 1_000))}
    </span>
  )
}

/* ── The band ──────────────────────────────────────────────────────────── */

/**
 * One open Broken Arrow. The first group is what BrokenArrowAlert already
 * holds for each emergency, under the same names; the rest is shown only where
 * the page has it.
 */
export interface EmergencyIncident {
  journeyId: string
  /** The journey's status_updated_at: when this Broken Arrow was declared. */
  declaredAt: string | null
  /** Leave a name out until it is known. "Loading…" would be read out as his name. */
  papaName?: string | null
  cheetahCallSign?: string | null
  /** The duty officer, or officers. */
  officer?: string | null
  acknowledgedAt?: string | null
  acknowledgedBy?: string | null

  /** Where the officer said they were. Never a live position. */
  place?: string | null
  /** The officer's own words. */
  note?: string | null
  /** The last stop he left, and when, ready to show. */
  from?: { name: string; leftTime?: string | null } | null
  /** Where he was going, and the planned time, ready to show. */
  to?: { name: string; plannedTime?: string | null } | null
  /** Only where the app has the record of the alerts it sent. */
  alerts?: { time?: string | null; count?: number | null } | null
}

export interface EmergencyAction {
  /** Say who: "Call Adéṣínà", "Acknowledge", "Open incident". */
  label: string
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  onClick?: () => void
  /** A page of the app, or tel:. */
  href?: string
  busy?: boolean
  /** Replaces the label while `busy`. "Recording". */
  busyLabel?: string
  disabled?: boolean
}

export interface EmergencyBandProps {
  incident: EmergencyIncident
  /** White, first. */
  primary?: EmergencyAction | null
  /** Outlined, second. */
  secondary?: EmergencyAction | null
  /** Leaves out the names under the line on a phone, where the page itself needs the room. */
  compact?: boolean
  /** The row of three steps. The dashboard leaves it out. */
  trail?: boolean
  /** How many more are open. Shows a row that leads to the list of incidents. */
  more?: { count: number; href: string } | null
  /** Quiet controls in a row under the band: mute, close, the map. */
  footer?: React.ReactNode
  className?: string
}

const timeOf = (iso: string | null | undefined) => {
  const at = new Date(iso ?? '')
  return !iso || Number.isNaN(at.getTime()) ? null : at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function BandButton({ action, tone }: { action: EmergencyAction; tone: 'white' | 'outline' }) {
  const { label, icon: Icon, onClick, href, busy = false, busyLabel, disabled = false } = action
  const inactive = busy || disabled
  const classes = cn(
    // fit-content: a long name moves the button to its own row, and wraps there. It never leaves the screen.
    'flex min-h-14 min-w-fit items-center justify-center gap-2 rounded-[12px] px-3 py-2 text-center text-[1.0625rem] font-bold leading-[1.375rem] xl:min-h-12 xl:rounded-[10px] xl:px-2',
    tone === 'white'
      ? 'flex-[1.3_1_0%] bg-destructive-foreground text-destructive-deep xl:text-[1rem]'
      // Drawn as a shadow, because a browser may round a 1.5 px border down to 1.
      : 'flex-[1_1_0%] text-destructive-foreground shadow-[inset_0_0_0_1.5px_hsl(var(--destructive-foreground)/0.85)] xl:text-[0.9375rem]',
    !inactive && (tone === 'white' ? 'active:bg-destructive-wash' : 'active:bg-destructive-deep'),
    !inactive && PRESS,
    busy && 'cursor-progress',
    disabled && 'cursor-not-allowed opacity-60',
    FOCUS,
  )
  const content = (
    <>
      {Icon && !busy && <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{busy ? busyLabel ?? label : label}</span>
    </>
  )
  if (href !== undefined && !inactive) return <RouteLink href={href} onClick={() => onClick?.()} className={classes}>{content}</RouteLink>
  return (
    <button type="button" disabled={disabled} aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={inactive ? undefined : () => onClick?.()} className={classes}>
      {content}
    </button>
  )
}

/**
 * Broken Arrow, edge to edge, above everything except the title strip.
 *
 * One order in the page for both layouts, which is also the reading order:
 * title and clock, line, person and plate, receipt, buttons. From 1280 px the
 * same parts stand in three columns with the receipt under them.
 *
 * What is announced is one sentence, kept apart from the clock so that a
 * passing second is never read out.
 */
export function EmergencyBand({ incident, primary, secondary, compact = false, trail = true, more, footer, className }: EmergencyBandProps) {
  const titleId = React.useId()
  const { cheetahCallSign, officer, declaredAt, place, note, from, to, alerts, acknowledgedAt, acknowledgedBy } = incident
  const papaName = incident.papaName || 'Papa'
  // The browser's clock and time zone: the same on the server only by luck.
  const mounted = React.useSyncExternalStore(noClock, () => true, () => false)
  const reported = mounted ? timeOf(declaredAt) : null
  const acknowledged = acknowledgedAt ? { by: acknowledgedBy, time: mounted ? timeOf(acknowledgedAt) : null } : null
  const where = [place, reported && `reported\u00a0${reported}`].filter(Boolean).join(', ')
  const upperFirst = where.charAt(0).toUpperCase() + where.slice(1)
  const stops = Boolean(from || to)

  return (
    <section aria-labelledby={titleId} className={cn(EMERGENCY_SURFACE, 'overflow-hidden', className)}>
      <p role="alert" className="sr-only">
        {acknowledged
          ? `Broken Arrow, ${papaName}: acknowledged${acknowledgedBy ? ` by ${acknowledgedBy}` : ''}.`
          : `Broken Arrow. ${[papaName, cheetahCallSign, place].filter(Boolean).join(', ')}.`}
      </p>
      <div
        className={cn(
          'grid grid-cols-[minmax(0,1fr)] pb-4 pt-3.5',
          'xl:grid-cols-[minmax(240px,316fr)_minmax(0,480fr)_minmax(310px,326fr)] xl:gap-x-7 xl:pb-[18px] xl:pl-7 xl:pr-6 xl:pt-4',
          "xl:[grid-template-areas:'title_line_clock'_'who_line_act'_'trail_trail_trail']",
        )}
      >
        {/* On desktop the two stand in different columns, so this box is taken away. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 px-5 xl:contents">
          <h2
            id={titleId}
            className={cn(
              'font-extrabold tracking-[-0.02em] xl:self-start xl:text-[2rem] xl:[grid-area:title] xl:leading-9 xl:tracking-[-0.025em]',
              // Small enough at 320 px to stay on one line with a clock past the hour.
              compact ? 'text-[1.625rem] leading-[1.875rem]' : 'text-[1.75rem] leading-8',
              '[@media(max-width:359px)]:text-[1.5rem]',
            )}
          >
            Broken Arrow
          </h2>
          <div className="ml-auto flex items-center gap-3.5 xl:-mt-1.5 xl:ml-0 xl:h-12 xl:[grid-area:clock]">
            <ElapsedClock since={declaredAt} className="text-[2rem] font-extrabold leading-8 tracking-[-0.03em] xl:text-[3.25rem] xl:leading-[3.25rem] xl:tracking-[-0.04em]" />
            {reported && <span className="sr-only xl:not-sr-only xl:text-[0.9375rem] xl:leading-5">since it<br />was sent</span>}
          </div>
        </div>

        <div className="min-w-0 xl:pt-0.5 xl:[grid-area:line]">
          <SnappedLine className={cn('xl:hidden', compact ? 'mt-1.5' : 'mt-2')} />
          <SnappedLineBetweenStops className="hidden overflow-hidden xl:block" />
          {stops && (
            <div className={cn('grid-cols-2 gap-x-3 px-5 text-[0.875rem] leading-[1.125rem] xl:mt-1 xl:grid xl:grid-cols-3 xl:px-0 xl:text-[0.9375rem] xl:leading-5', compact ? 'hidden' : 'grid')}>
              <p className="min-w-0 break-words">
                <span className="xl:font-bold">{from?.name}</span>
                {from?.leftTime && <span className="hidden tabular-nums xl:block">Left {from.leftTime}</span>}
              </p>
              <p className="hidden min-w-0 break-words text-center xl:block">
                {place && <span className="font-bold">{place}</span>}
                {reported && <span className="block tabular-nums">Last reported {reported}</span>}
              </p>
              <p className="min-w-0 break-words text-right">
                <span className="xl:font-bold">{to?.name}</span>
                {to && <span className="hidden tabular-nums xl:block">{to.plannedTime ? `Planned ${to.plannedTime}` : 'No time planned'}</span>}
              </p>
            </div>
          )}
        </div>

        <div className={cn('min-w-0 px-5 xl:mt-1 xl:px-0 xl:[grid-area:who]', stops && !compact ? 'mt-2.5' : 'mt-1.5')}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 xl:flex-row-reverse xl:justify-end">
            <div className="min-w-0 flex-[1_1_8rem]">
              <p className="break-words text-[1.0625rem] font-bold leading-[1.375rem]">{papaName}</p>
              {where && <p className={cn('break-words text-[0.9375rem] leading-5 tabular-nums', stops && 'xl:hidden')}>{upperFirst}</p>}
              {officer && <p className="break-words text-[0.9375rem] leading-5">Duty officer {officer}</p>}
            </div>
            <NumberPlate callSign={cheetahCallSign} className="max-w-full shrink-0 whitespace-normal" />
          </div>
          {note && <p className="mt-2 line-clamp-3 break-words text-[1rem] leading-[1.375rem]">“{note}”</p>}
        </div>

        {trail && <EmergencyTrail reportedTime={reported} alerts={alerts} acknowledged={acknowledged} className="mt-3 px-5 xl:mt-3.5 xl:px-0 xl:[grid-area:trail]" />}

        {(primary || secondary) && (
          <div className="mt-3.5 flex flex-wrap gap-2 px-3 xl:self-start xl:px-0 xl:[grid-area:act]">
            {primary && <BandButton action={primary} tone="white" />}
            {secondary && <BandButton action={secondary} tone="outline" />}
          </div>
        )}
      </div>
      {footer && <div className="flex flex-wrap items-center gap-x-5 border-t border-destructive-foreground/40 px-5 xl:pl-7 xl:pr-6">{footer}</div>}
      {more && more.count > 0 && (
        <RouteLink
          href={more.href}
          className="flex min-h-11 items-center justify-between gap-3 border-t border-destructive-foreground/40 px-5 py-2 text-[0.9375rem] font-bold leading-5 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring active:bg-destructive-deep xl:pl-7 xl:pr-6"
        >
          <span><span className="tabular-nums">{more.count} more</span><span className="font-normal"> in Incidents</span></span>
          <ChevronRight className="shrink-0" size={20} strokeWidth={2} aria-hidden="true" />
        </RouteLink>
      )}
    </section>
  )
}

export interface EmergencyBandsProps {
  /** Every open Broken Arrow, in any order. */
  incidents: EmergencyIncident[]
  /** The two buttons for one of them, and what stands in the row under it. */
  actionsFor: (incident: EmergencyIncident) => Pick<EmergencyBandProps, 'primary' | 'secondary' | 'footer'>
  /** Where "2 more" leads. */
  incidentsHref?: string
  compact?: boolean
  trail?: boolean
  className?: string
}

/**
 * One band for each open Broken Arrow: those Command has not answered, newest
 * first, then the rest. From three on, the first and "2 more".
 */
export function EmergencyBands({ incidents, actionsFor, incidentsHref = '/incidents', compact, trail, className }: EmergencyBandsProps) {
  if (!incidents.length) return null
  const at = (incident: EmergencyIncident) => Date.parse(incident.declaredAt ?? '') || 0
  const newest = [...incidents].sort((a, b) => Number(Boolean(a.acknowledgedAt)) - Number(Boolean(b.acknowledgedAt)) || at(b) - at(a))
  const shown = newest.length > 2 ? newest.slice(0, 1) : newest
  return (
    <div className={cn('divide-y-2 divide-destructive-deep', className)}>
      {shown.map(incident => (
        <EmergencyBand
          key={incident.journeyId}
          incident={incident}
          {...actionsFor(incident)}
          compact={compact}
          trail={trail}
          more={newest.length > shown.length ? { count: newest.length - shown.length, href: incidentsHref } : null}
        />
      ))}
    </div>
  )
}
