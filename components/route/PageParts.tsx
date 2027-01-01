'use client'

import * as React from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input, type InputProps } from '@/components/ui/input'
import { RouteLink } from '@/components/route/ActionSign'
import { useMedia } from '@/components/route/shell'

/* The parts every page's sheet is put together from. They hold no data and no state. */

const SECOND = 'text-[0.875rem] leading-[1.125rem]'

/* ── Sections ─────────────────────────────────────────────────────────── */

export interface SectionProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title: React.ReactNode
  /** After the title, muted: "With us now 13". Leave it out while it is not known. */
  count?: number | null
  /** At the right end of the heading. */
  actions?: React.ReactNode
}

/** A heading on the page, then a panel (`Card`, `Rows`) or free content. */
export function Section({ title, count, actions, className, children, ...props }: SectionProps) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className={cn('min-w-0', className)} {...props}>
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 nav:px-0">
        <h2 id={id} className="min-w-0 break-words text-[1.0625rem] font-extrabold leading-[1.375rem]">
          {title}
          {typeof count === 'number' && <span className="font-semibold tabular-nums text-muted-foreground"> {count}</span>}
        </h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/* ── Search and filters above a list ──────────────────────────────────── */

/** Search first, then tabs or selects. On a phone the search takes a line of its own. */
export function Toolbar({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5', className)} {...props} />
}

/** The search box of a list. `label` is read out; the placeholder says what can be typed. */
export const SearchField = React.forwardRef<HTMLInputElement, InputProps & { label: string }>(
  ({ label, className, ...props }, ref) => (
    <div className={cn('relative w-full min-w-0 nav:w-[19rem]', className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden="true" />
      <Input ref={ref} type="search" aria-label={label} className="h-12 pl-11 sm:h-11" {...props} />
    </div>
  ),
)
SearchField.displayName = 'SearchField'

export interface SegmentedProps<Value extends string> {
  /** What is being chosen, for a screen reader: "Show journeys". */
  label: string
  value: Value
  onChange: (value: Value) => void
  options: { value: Value; label: React.ReactNode; icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: 'true' }> }[]
  className?: string
}

/** Two or three ways to see the same thing: "By route", "By time". For different things use tabs. */
export function Segmented<Value extends string>({ label, value, onChange, options, className }: SegmentedProps<Value>) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex max-w-full shrink-0 flex-wrap rounded-md border-[1.5px] border-input bg-card p-[3px]', className)}>
      {options.map(({ value: own, label: word, icon: Icon }) => (
        <button
          key={own} type="button" aria-pressed={own === value} onClick={() => onChange(own)}
          className={cn(
            'inline-flex min-h-11 min-w-fit max-w-full flex-1 items-center justify-center gap-2 rounded-[7px] px-3 text-[0.9375rem] font-bold leading-5',
            own === value ? 'bg-foreground text-card' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {Icon && <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
          {word}
        </button>
      ))}
    </div>
  )
}

/* ── Rows ─────────────────────────────────────────────────────────────── */

/** A panel of rows with a line between them. */
export function Rows({ className, ...props }: React.HTMLAttributes<HTMLUListElement>) {
  return <ul role="list" className={cn('min-w-0 overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]', className)} {...props} />
}

export interface RowProps {
  title: React.ReactNode
  /** The second line, muted. For something missing pass `<span className="font-semibold text-warning-text">`. */
  detail?: React.ReactNode
  /** An Avatar, 40 px. */
  leading?: React.ReactNode
  /** At the right end: a CallSignLabel, a time, a Badge. */
  trailing?: React.ReactNode
  /** Its own buttons, 44 by 44. They stand beside the part that opens the row, not inside it. */
  menu?: React.ReactNode
  /** One of the two makes the row open something. */
  href?: string
  onOpen?: () => void
  selected?: boolean
  className?: string
}

/** One person or thing: 15 px bold, then a muted line. Long names wrap; nothing is cut. */
export function Row({ title, detail, leading, trailing, menu, href, onOpen, selected = false, className }: RowProps) {
  const inside = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[0.9375rem] font-bold leading-5">{title}</span>
        {detail && <span className={cn('mt-0.5 block break-words', selected ? 'text-foreground' : 'text-muted-foreground', SECOND)}>{detail}</span>}
      </span>
      {trailing && <span className="flex max-w-[50%] shrink-0 items-center justify-end gap-2 text-right">{trailing}</span>}
    </>
  )
  const body = 'flex min-h-[60px] w-full min-w-0 flex-1 items-center gap-3 py-2.5 text-left'
  const opens = 'hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]'
  return (
    <li
      aria-current={selected || undefined}
      className={cn(
        'group/row relative flex min-w-0 items-center',
        // The line starts and ends with the text, as in the panels of the design.
        'before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden',
        selected && 'bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)]',
        className,
      )}
    >
      {href
        ? <RouteLink href={href} className={cn(body, opens, 'pl-3.5', menu ? 'pr-1' : 'pr-3.5')}>{inside}</RouteLink>
        : onOpen
          ? <button type="button" onClick={onOpen} className={cn(body, opens, 'pl-3.5', menu ? 'pr-1' : 'pr-3.5')}>{inside}</button>
          : <div className={cn(body, 'pl-3.5', menu ? 'pr-1' : 'pr-3.5')}>{inside}</div>}
      {menu && <div className="flex shrink-0 items-center pr-1.5">{menu}</div>}
    </li>
  )
}

/* ── Facts ────────────────────────────────────────────────────────────── */

/** Names on the left, what they are on the right: "Nest", "The Lantern House, room 9". */
export function Facts({ className, ...props }: React.HTMLAttributes<HTMLDListElement>) {
  return <dl className={cn('min-w-0 divide-y divide-border', className)} {...props} />
}

export function Fact({ name, detail, children }: { name: React.ReactNode; detail?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-[56px] items-center gap-3 py-2.5">
      <dt className={cn('w-24 shrink-0 break-words text-muted-foreground', SECOND)}>{name}</dt>
      <dd className="min-w-0 flex-1 break-words text-[0.9375rem] font-bold leading-5">
        {children}
        {detail && <span className={cn('mt-0.5 block font-normal text-muted-foreground', SECOND)}>{detail}</span>}
      </dd>
    </div>
  )
}

/* ── A list with a panel beside it ────────────────────────────────────── */

/** The list, and to its right a `SidePanel` while something is chosen. */
export function WithSidePanel({ panel, className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { panel?: React.ReactNode }) {
  return (
    <div className={cn('min-w-0 min-[1180px]:flex min-[1180px]:items-start min-[1180px]:gap-4', className)} {...props}>
      <div className="min-w-0 flex-1">{children}</div>
      {panel}
    </div>
  )
}

export interface SidePanelProps {
  /** The name of what is open: the panel's heading, or the sheet's on a phone. */
  title: React.ReactNode
  /** Under the title. */
  detail?: React.ReactNode
  /** An Avatar of 76 px (`h-[76px] w-[76px]`). */
  leading?: React.ReactNode
  onClose: () => void
  /** Its buttons, last: one `dark`, the others outline. */
  actions?: React.ReactNode
  children?: React.ReactNode
}

/**
 * What the chosen row holds. On a wide screen it stands beside the list and
 * stays in view; on a phone and a narrow window it is a sheet over the page.
 * Render it only while something is chosen.
 */
export function SidePanel({ title, detail, leading, onClose, actions, children }: SidePanelProps) {
  const beside = useMedia('(min-width: 1180px)')
  const id = React.useId()
  const heading = 'min-w-0 break-words text-[1.25rem] font-extrabold leading-6'
  const head = (Title: 'h2' | typeof DialogTitle) => (
    <div className="flex items-start gap-3.5 pr-9">
      {leading}
      <div className="min-w-0 flex-1 self-center">
        <Title id={beside ? id : undefined} className={heading}>{title}</Title>
        {detail && <p className={cn('mt-1 break-words text-muted-foreground', SECOND)}>{detail}</p>}
      </div>
    </div>
  )
  const foot = actions && <div className="mt-4 flex flex-wrap gap-2 [&>*]:flex-[1_1_8rem]">{actions}</div>

  if (!beside) {
    return (
      <Dialog open onOpenChange={open => { if (!open) onClose() }}>
        <DialogContent>{head(DialogTitle)}<div className="mt-4">{children}</div>{foot}</DialogContent>
      </Dialog>
    )
  }
  return (
    <aside
      aria-labelledby={id}
      className="sticky top-[calc(var(--strip-h)+1.25rem)] max-h-[calc(var(--app-h)-var(--strip-h)-2.5rem)] w-[332px] shrink-0 overflow-y-auto overscroll-contain rounded-xl bg-card p-4 text-card-foreground [--sf:var(--card)]"
    >
      {head('h2')}
      <button type="button" onClick={onClose} aria-label="Close" className="absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-md hover:bg-muted focus-visible:outline-offset-[-3px]">
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
      <div className="mt-4">{children}</div>
      {foot}
    </aside>
  )
}
