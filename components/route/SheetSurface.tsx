'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { useShell } from '@/components/route/shell'

export interface SheetSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  /** No padding, for a map or a table that runs to the edges. */
  flush?: boolean
}

/**
 * The page under a hood. On desktop its top left corner is cut round, with the
 * hood showing behind the curve; on a phone it is the plain page background.
 * Directly under a red band or a red hood, pass `nav:rounded-tl-none`: the
 * curve would show black there.
 * It never clips its content, so a sticky header inside it keeps working.
 *
 * In the signed-in frame (AppShell) the page already lies on this sheet, so here
 * it adds nothing, or with `flush` runs its content out to the sheet's edges.
 */
export function SheetSurface({ flush = false, className, children, ...props }: SheetSurfaceProps) {
  if (useShell()) return <div className={cn('min-w-0', flush && 'sheet-bleed sheet-bleed-top', className)} {...props}>{children}</div>
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background nav:bg-hood">
      <div
        className={cn(
          'min-w-0 flex-1 bg-background text-foreground [--sf:var(--background)] nav:rounded-tl-[24px]',
          !flush && 'px-3 pb-6 pt-3 nav:pb-8 nav:pl-7 nav:pr-6 nav:pt-5',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </div>
  )
}
