'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { BandSlot, HostSlot, TitleStrip, createHost, useNavWide, useShell } from '@/components/route/shell'

/**
 * The hood is the same near-black in both themes. It carries the real class
 * `dark`, so everything inside it follows the dark theme, and `hood`, which
 * points the surface colours at the hood's own (app/globals.css). A menu or
 * dialog opened from it renders in a portal and keeps the page's theme.
 */
export const HOOD_SURFACE = 'hood dark bg-hood text-hood-foreground'

/**
 * Solid red, for Broken Arrow only. Everything drawn on it is white: lines,
 * rings, second lines and the focus ring. `--sf` is the colour a marker or a
 * hollow stop is filled with, so the line seems to pass behind it. `--card` and
 * `--accent` are set too, or a button here would be white on white.
 */
export const EMERGENCY_SURFACE = 'bg-destructive text-destructive-foreground [--accent-foreground:0_0%_100%] [--accent:var(--destructive-deep)] [--border:0_0%_100%] [--card:var(--destructive)] [--destructive-text:0_0%_100%] [--foreground:0_0%_100%] [--input:0_0%_100%] [--muted-foreground:0_0%_100%] [--muted:var(--destructive-deep)] [--ring:0_0%_100%] [--sf:var(--destructive)]'

export interface HoodBarProps {
  title: React.ReactNode
  /** On the h1, for `aria-labelledby`. */
  titleId?: string
  /** One line: under the title on a phone, beside it on desktop. */
  description?: React.ReactNode
  /** Right beside the title: "Live", "Offline, 1 saved". */
  status?: React.ReactNode
  /** Before the title, usually a back button of 44 px. */
  leading?: React.ReactNode
  /** Beside the title on desktop. On a phone they stand in a row of their own under it. */
  actions?: React.ReactNode
  /**
   * Phone only: one or two icon buttons of 44 px beside the title, in place of
   * the row of `actions`. Give each an aria-label.
   */
  quick?: React.ReactNode
  /** `page` 19 px, `short` 17 px (My Ops), `tall` 21 px (dashboard). All are 24 px on desktop. */
  size?: 'page' | 'short' | 'tall'
}

const TITLE_SIZE = {
  page: 'text-[1.1875rem] leading-6 tracking-[-0.01em]',
  short: 'text-[1.0625rem] leading-[1.375rem]',
  tall: 'text-[1.3125rem] leading-[1.625rem] tracking-[-0.015em]',
} as const

interface BarProps extends HoodBarProps {
  /** The frame's own title for a page that has none is not a heading of that page. */
  plain?: boolean
}

/**
 * The title strip inside a hood: 48 high on My Ops, 52 elsewhere, 56 with a
 * second line, 68 on desktop. In the signed-in frame the bell and the account
 * control stand at its right end.
 */
export function HoodBar({ title, titleId, description, status, leading, actions, quick, size = 'page', plain = false }: BarProps) {
  const shell = useShell()
  const Title = plain ? 'p' : 'h1'
  return (
    <div
      className={cn(
        'flex items-start gap-x-1 pl-5 pr-2.5 nav:gap-x-3 nav:py-3 nav:pl-7 nav:pr-6',
        description ? 'py-1.5' : size === 'short' ? 'py-0.5 [@media(max-height:749px)]:py-0' : 'py-1',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-h-11 min-w-0 flex-[1_1_9rem] items-center nav:flex-[1_1_20rem]">
          {leading && <div className="-ml-4 flex shrink-0 items-center nav:-ml-3">{leading}</div>}
          <div className="min-w-0 flex-1 nav:flex nav:flex-wrap nav:items-baseline nav:gap-x-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 nav:max-w-full nav:shrink-0">
              <Title id={titleId} className={cn('min-w-0 break-words font-extrabold', TITLE_SIZE[size], 'nav:text-[1.5rem] nav:leading-[1.875rem] nav:tracking-[-0.02em]')}>
                {title}
              </Title>
              {status}
            </div>
            {description && (
              <p className="line-clamp-2 break-words text-[0.875rem] leading-[1.125rem] text-hood-muted nav:min-w-0 nav:flex-[1_1_12rem] nav:text-[0.9375rem] nav:leading-5">
                {description}
              </p>
            )}
          </div>
        </div>
        {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 nav:gap-x-3">{actions}</div>}
      </div>
      {quick && <div className="flex shrink-0 items-center gap-1 nav:hidden">{quick}</div>}
      {shell && <HostSlot host={shell.controls} className={cn('flex min-h-11 shrink-0 items-center', quick && '[&_[data-account]]:hidden')} />}
    </div>
  )
}

export interface HoodFrameProps extends BarProps, Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  red?: boolean
  /** Only the space under the status bar: a phone screen that has no hood of its own. */
  bare?: boolean
  /** On what stands under the title strip. */
  restClassName?: string
}

/**
 * What Hood and PageHood share: a title strip that stays in place while the
 * page scrolls, Broken Arrow under it, then the part that scrolls away.
 * The header itself takes no box (`contents`), or the strip could not outlast it.
 */
export function HoodFrame({
  title, titleId, description, status, leading, actions, quick, size, plain, red = false, bare = false, restClassName, className, children, ...props
}: HoodFrameProps) {
  const shell = useShell()
  const wide = useNavWide()
  // The buttons live in one element that is moved, not drawn twice: a dialog
  // opened from one of them keeps what was typed when the phone is turned.
  const [host] = React.useState(() => (typeof document === 'undefined' ? null : createHost('contents')))
  const row = Boolean(actions) && !wide && !quick
  const rest = Boolean(children) || row
  const claim = shell?.claim
  React.useLayoutEffect(() => (plain ? undefined : claim?.({ red, rest })), [claim, plain, red, rest])

  const colour = red ? 'bg-destructive' : 'bg-hood'
  const frame = (
    <header
      className={cn(
        red
          // A count on the bell is orange on the hood. Orange on red cannot be read, so here it is white.
          ? [EMERGENCY_SURFACE, '[--hood-muted:0_0%_100%] [--primary-foreground:var(--destructive-deep)] [--primary:0_0%_100%]']
          : HOOD_SURFACE,
        'contents',
        className,
      )}
      {...props}
    >
      <TitleStrip className={colour}>
        {!bare && (
          <HoodBar
            title={title} titleId={titleId} description={description} status={status} leading={leading} quick={quick} size={size} plain={plain}
            actions={actions && wide ? (host ? <HostSlot host={host} className="contents" /> : actions) : undefined}
          />
        )}
        <BandSlot />
      </TitleStrip>
      {rest && (
        <div className={cn('shrink-0', colour, restClassName)}>
          {/* The space below belongs to each button, so a row that turns out empty takes no height. */}
          {row && host && <HostSlot host={host} className="flex flex-wrap items-center gap-x-2 px-3 [&>div>*]:mb-2.5" />}
          {children}
        </div>
      )}
      {host && actions && createPortal(actions, host.node)}
    </header>
  )
  return shell ? createPortal(frame, shell.hood) : frame
}

export interface HoodProps extends HoodBarProps, Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  /** `emergency` turns the whole hood red once Broken Arrow is sent. It then follows the page's theme. */
  tone?: 'hood' | 'emergency'
  /** The route or the circuit, then the orange action. */
  children?: React.ReactNode
}

/**
 * The tall hood: My Ops and the dashboard only. Its lower corners are round on
 * a phone; on desktop the page sheet below it has the curve.
 */
export function Hood({ size, tone = 'hood', children, ...props }: HoodProps) {
  return (
    <HoodFrame
      {...props}
      size={size ?? (props.description ? 'tall' : 'short')}
      red={tone === 'emergency'}
      restClassName="rounded-b-[28px] pb-3 nav:rounded-b-none"
    >
      {children}
    </HoodFrame>
  )
}
