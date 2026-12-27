'use client'

import * as React from 'react'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * The row of tabs in a hood. The look, the sideways scrolling and the keys are
 * the app's own Tabs (components/ui/tabs.tsx, Radix); this adds the hood's
 * margins and the counts. It must sit inside a `Tabs` root.
 */
export const HoodTabsList = React.forwardRef<
  React.ElementRef<typeof TabsList>,
  Omit<React.ComponentPropsWithoutRef<typeof TabsList>, 'gutters'> & {
    /** Drops the 20 px gutters, for tabs that start at the content's own edge. */
    flush?: boolean
  }
>(({ flush = false, ...props }, ref) => <TabsList ref={ref} gutters={!flush} {...props} />)
HoodTabsList.displayName = 'HoodTabsList'

export interface HoodTabProps extends React.ComponentPropsWithoutRef<typeof TabsTrigger> {
  /** A count after the word. Zero is shown; leave it out while it is not known. */
  count?: number | null
}

/** One tab, with its count after the word. */
export const HoodTab = React.forwardRef<React.ElementRef<typeof TabsTrigger>, HoodTabProps>(
  ({ count, children, ...props }, ref) => (
    <TabsTrigger ref={ref} {...props}>
      {children}
      {typeof count === 'number' && <span className="font-semibold tabular-nums text-muted-foreground"> {count}</span>}
    </TabsTrigger>
  ),
)
HoodTab.displayName = 'HoodTab'

export interface HoodTabItem {
  value: string
  label: React.ReactNode
  count?: number | null
  disabled?: boolean
}

export interface HoodTabsProps {
  items: HoodTabItem[]
  /** What the row is, for a screen reader: "Tango sections". */
  label: string
  flush?: boolean
  className?: string
}

/** The usual case: a list of tabs inside a `Tabs` root. */
export function HoodTabs({ items, label, flush, className }: HoodTabsProps) {
  return (
    <HoodTabsList aria-label={label} flush={flush} className={className}>
      {items.map(item => (
        <HoodTab key={item.value} value={item.value} count={item.count} disabled={item.disabled}>{item.label}</HoodTab>
      ))}
    </HoodTabsList>
  )
}
