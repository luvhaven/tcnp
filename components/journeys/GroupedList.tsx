import * as React from 'react'
import { cn } from '@/lib/utils'

/* The list Papas, Journeys and Programmes share. With room it is one card: the
   column names, then each group under a grey band. On a phone each group is a
   heading with a card of its own, and a row shows only what fits a line. */

export interface ListHeading {
  label: string
  /** The classes its cells have, e.g. `hidden min-[1300px]:block`. */
  className?: string
}

export function GroupedList({ headings, grid, children }: { headings: ListHeading[]; grid: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-5 nav:space-y-0 nav:overflow-hidden nav:rounded-xl nav:bg-card">
      <div aria-hidden="true" className={cn('hidden min-h-[38px] items-center gap-x-4 px-4 text-caption text-muted-foreground nav:grid', grid)}>
        {headings.map(({ label, className }) => <span key={label} className={cn('min-w-0', className)}>{label}</span>)}
      </div>
      {children}
    </div>
  )
}

export function ListGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="mb-2 px-2 text-title-sm font-extrabold nav:mb-0 nav:bg-muted nav:px-4 nav:py-2 nav:text-body nav:font-extrabold">
        {title} <span className="font-semibold tabular-nums text-muted-foreground">{count}</span>
      </h2>
      <ul role="list" className="min-w-0 overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)] nav:rounded-none">{children}</ul>
    </section>
  )
}

export interface ListRowProps {
  /** On the row itself, so a link can bring the page to it. */
  id?: string
  grid: string
  onOpen: () => void
  selected?: boolean
  /** Stands beside the part that opens the row: buttons of its own, 44 by 44. */
  menu?: React.ReactNode
  /** The columns. The first is the name; `hidden nav:block` leaves one out on a phone. */
  children: React.ReactNode
}

/** One row: the whole of it opens the thing it names. */
export function ListRow({ id, grid, onOpen, selected = false, menu, children }: ListRowProps) {
  return (
    <li
      id={id}
      aria-current={selected || undefined}
      className={cn(
        'relative flex min-w-0 scroll-mt-24 items-center before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden nav:before:inset-x-4',
        selected && 'bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)]',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'flex min-h-[64px] w-full min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left focus-visible:outline-offset-[-3px] nav:grid nav:min-h-[60px] nav:gap-x-4 nav:px-4 nav:py-2',
          !selected && 'hover:bg-muted/50 active:bg-muted',
          grid,
        )}
      >
        {children}
      </button>
      {menu && <div className="flex shrink-0 items-center pr-1.5">{menu}</div>}
    </li>
  )
}

/** The two lines of a cell. `missing` is amber: something that still has to be arranged. */
export function Cell({ title, detail, missing, selected = false, className }: { title?: React.ReactNode; detail?: React.ReactNode; missing?: string; selected?: boolean; className?: string }) {
  return (
    <span className={cn('min-w-0', className)}>
      {title && <span className="block break-words text-row">{title}</span>}
      {detail && <span className={cn('block break-words text-caption', selected ? 'text-foreground' : 'text-muted-foreground')}>{detail}</span>}
      {missing && <span className="block break-words text-caption font-bold text-warning-text">{missing}</span>}
    </span>
  )
}
