import * as React from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Distance from the button's right edge to the middle of the ring: where the route line has to come down. */
export const ACTION_RING_INSET = 36

/** The press every route control shares: colour and a 2% dip in 120 ms. */
export const PRESS = 'transition-[background-color,transform] [transition-duration:120ms] ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100'
export const FOCUS = 'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-ring'

export interface RouteLinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: string
}

/** A page of the app opens in place; tel:, maps and other outside addresses are plain links. */
export function RouteLink({ href, ...props }: RouteLinkProps) {
  return /^\/(?!\/)/.test(href) ? <Link href={href} {...props} /> : <a href={href} {...props} />
}

export interface ActionSignProps {
  /** The large line: the call sign, or what the press does. "Chapman", "Complete duty". */
  label: string
  /** The small line: the situation and the verb. "At the Theatre gate? Report". */
  situation?: string
  onClick?: () => void
  /** Makes it a link instead of a button. */
  href?: string
  /** `ring` only where the route line enters from above, `chevron` everywhere else. */
  end?: 'chevron' | 'ring'
  busy?: boolean
  /** Replaces the small line while `busy`. */
  busyLabel?: string
  disabled?: boolean
  /** Short-phone sizes. Left out, a page under 750 px high gets them. */
  short?: boolean
  className?: string
}

/** The end of the road: two dashes crossing the button's outline, then the ring. */
function RingEnd({ short, disabled, className }: { short: boolean; disabled: boolean; className?: string }) {
  const height = short ? 76 : 88
  const y = short ? 44 : 51
  return (
    <svg
      width="50" height={height} viewBox={`0 0 50 ${height}`} fill="none" aria-hidden="true" focusable="false"
      className={cn('pointer-events-none absolute top-0', className)}
      style={{ right: ACTION_RING_INSET - 25 }}
    >
      <path d="M25 0V9" strokeWidth="8" className={disabled ? 'stroke-muted' : 'stroke-primary group-active:stroke-primary-press'} />
      <path d={`M25 3V12M25 18V${y - 17}`} stroke="currentColor" strokeWidth="8" />
      <circle cx="25" cy={y} r="14.5" stroke="currentColor" strokeWidth="5" />
      <circle cx="25" cy={y} r="5.5" fill="currentColor" />
    </svg>
  )
}

/** Still, because nothing in the app loops: a stop, the road, and where the report is going. */
function BusyEnd() {
  return (
    <svg width="44" height="14" viewBox="0 0 44 14" fill="none" stroke="currentColor" aria-hidden="true" focusable="false" className="shrink-0">
      <circle cx="4" cy="7" r="3.5" fill="currentColor" stroke="none" />
      <path d="M11 7h4.9M18.55 7h4.9M26.1 7h4.9" strokeWidth="3.5" />
      <circle cx="39.5" cy="7" r="3.2" strokeWidth="2.4" />
    </svg>
  )
}

/**
 * The orange action: the next thing to do, once per screen. It sits in the
 * hood. While `busy` it keeps the focus and ignores presses, so a second tap
 * cannot send a call sign twice.
 */
export function ActionSign({
  label, situation, onClick, href, end = 'chevron', busy = false, busyLabel = 'Sending', disabled = false, short, className,
}: ActionSignProps) {
  const ring = end === 'ring'
  const over = busy ? busyLabel : situation
  const inactive = busy || disabled
  const classes = cn(
    'group relative flex w-full items-center gap-3 rounded-[16px] px-5 py-3 text-left',
    short === undefined ? 'min-h-[88px] [@media(max-height:749px)]:min-h-[76px]' : short ? 'min-h-[76px]' : 'min-h-[88px]',
    disabled ? 'cursor-not-allowed bg-muted text-muted-foreground' : 'bg-primary text-primary-foreground',
    busy && 'cursor-progress',
    !inactive && 'active:bg-primary-press',
    !inactive && PRESS,
    FOCUS,
    className,
  )
  const content = (
    <>
      <span aria-hidden="true" className="pointer-events-none absolute inset-1 rounded-[12px] border-2 border-current" />
      <span className={cn('min-w-0 flex-1', ring && 'pr-[52px]')}>
        {over && (
          <span
            className={cn(
              'block font-semibold',
              short === undefined
                ? 'text-[0.9375rem] leading-5 [@media(max-height:749px)]:text-[0.875rem] [@media(max-height:749px)]:leading-[1.125rem]'
                : short ? 'text-[0.875rem] leading-[1.125rem]' : 'text-[0.9375rem] leading-5',
            )}
          >
            {over}{' '}
          </span>
        )}
        <span
          className={cn(
            'block break-words font-extrabold tracking-[-0.02em]',
            !ring ? 'text-[1.6875rem] leading-8'
              : short === undefined
                ? 'text-[2rem] leading-9 [@media(max-height:749px)]:text-[1.8125rem] [@media(max-height:749px)]:leading-8'
                : short ? 'text-[1.8125rem] leading-8' : 'text-[2rem] leading-9',
          )}
        >
          {label}
        </span>
      </span>
      {!ring && (busy ? <BusyEnd /> : <ChevronRight className="shrink-0" size={28} strokeWidth={2.8} aria-hidden="true" />)}
      {ring && short !== undefined && <RingEnd short={short} disabled={disabled} />}
      {ring && short === undefined && (
        <>
          <RingEnd short={false} disabled={disabled} className="[@media(max-height:749px)]:hidden" />
          <RingEnd short disabled={disabled} className="hidden [@media(max-height:749px)]:block" />
        </>
      )}
    </>
  )

  if (href !== undefined) {
    // A link that cannot be followed yet has no address, and still says it is a link.
    if (inactive) return <a role="link" aria-disabled="true" aria-busy={busy || undefined} tabIndex={0} className={classes}>{content}</a>
    return <RouteLink href={href} onClick={() => onClick?.()} className={classes}>{content}</RouteLink>
  }
  return (
    <button
      type="button"
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      // Not passed on as it is: a report function must never take the click for its first argument.
      onClick={inactive ? undefined : () => onClick?.()}
      className={classes}
    >
      {content}
    </button>
  )
}

export interface ActionChoice {
  key: string
  /** "Escort back to Nest". */
  label: string
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  onClick: () => void
  busy?: boolean
}

export interface ActionChoicesProps {
  /** What is being chosen, for a screen reader. "Where are you escorting Papa?" */
  label: string
  choices: [ActionChoice, ActionChoice]
  disabled?: boolean
  busyLabel?: string
  className?: string
}

/** Two next steps of equal weight, in place of the one orange action. No outline and no line into them. */
export function ActionChoices({ label, choices, disabled = false, busyLabel = 'Sending', className }: ActionChoicesProps) {
  const sending = choices.some(choice => choice.busy)
  return (
    <div role="group" aria-label={label} className={cn('grid grid-cols-2 gap-2', className)}>
      {choices.map(({ key, label: text, icon: Icon, onClick, busy = false }) => {
        const waiting = sending && !busy
        return (
          <button
            key={key}
            type="button"
            disabled={disabled || waiting}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            onClick={disabled || sending ? undefined : () => onClick()}
            className={cn(
              'flex min-h-[88px] min-w-0 flex-col items-center justify-center gap-2 rounded-[16px] px-2.5 py-2 text-center text-[1.0625rem] font-bold leading-[1.375rem]',
              disabled || waiting ? 'cursor-not-allowed bg-muted text-muted-foreground' : 'bg-primary text-primary-foreground',
              busy && 'cursor-progress',
              !disabled && !sending && 'active:bg-primary-press',
              !disabled && !sending && PRESS,
              FOCUS,
            )}
          >
            {busy ? <BusyEnd /> : Icon && <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />}
            <span className="max-w-full break-words">{busy ? `${busyLabel}: ${text}` : text}</span>
          </button>
        )
      })}
    </div>
  )
}
