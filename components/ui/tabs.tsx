"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { cn } from "@/lib/utils"

const Tabs = TabsPrimitive.Root

/** Moves the row sideways only. scrollIntoView would also move the page under the officer's thumb. */
function showChosen(list: HTMLElement, smooth: boolean) {
  const tab = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
  if (!tab || list.scrollWidth <= list.clientWidth) return
  const left = Math.max(0, tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2)
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  list.scrollTo?.({ left, behavior: smooth && !still ? 'smooth' : 'auto' })
}

/**
 * The row of tabs: one line under all of them, and the marker under the chosen
 * one. The row scrolls sideways and never shrinks or wraps; the chosen tab is
 * brought into view. The rules marked `!` hold against a caller's classes,
 * because many pages still ask for a grid or a wrapping row of pills.
 */
const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & {
    /** Adds the hood's side margins, for a row that runs edge to edge. */
    gutters?: boolean
  }
>(({ className, gutters = false, ...props }, forwarded) => {
  const list = React.useRef<HTMLDivElement | null>(null)
  const setList = React.useCallback((node: HTMLDivElement | null) => {
    list.current = node
    if (typeof forwarded === 'function') forwarded(node)
    else if (forwarded) forwarded.current = node
  }, [forwarded])

  React.useEffect(() => {
    const node = list.current
    if (!node) return
    showChosen(node, false)
    if (typeof MutationObserver === 'undefined') return
    // Radix marks the chosen tab on the tab itself. Watching that mark also
    // catches a tab chosen by the address bar or by the page. Watching the row
    // catches tabs that come later, once the officer's permissions have loaded.
    const watcher = new MutationObserver(() => showChosen(node, true))
    watcher.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
    return () => watcher.disconnect()
  }, [])

  return (
    // The line belongs to the frame, so it stays put while the tabs scroll over it.
    <div className={cn('relative min-w-0 before:absolute before:inset-x-0 before:bottom-2 before:h-0.5 before:bg-border', !gutters && 'max-w-full')}>
      <TabsPrimitive.List
        ref={setList}
        className={cn(
          // The 8 px under the tabs hold the lower half of the marker, which a scrolling row would cut off.
          'relative !flex !h-auto !w-full !max-w-none !flex-nowrap items-stretch !justify-start !gap-x-[22px] overflow-x-auto !rounded-none !border-0 !bg-transparent !py-0 !pb-2 text-muted-foreground [scrollbar-width:none] nav:!gap-x-6 [&::-webkit-scrollbar]:hidden',
          gutters ? '!px-5 nav:!px-7' : '!px-0',
          className,
        )}
        {...props}
      />
    </div>
  )
})
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'relative inline-flex !min-h-11 !min-w-11 !flex-none items-center justify-center gap-1.5 !whitespace-nowrap !rounded-none !border-0 !bg-transparent !px-0 !py-0 !text-[0.9375rem] font-semibold !leading-5 text-muted-foreground !shadow-none transition-none hover:text-foreground disabled:pointer-events-none disabled:opacity-60',
      'data-[state=active]:font-extrabold data-[state=active]:!text-foreground',
      'data-[state=active]:before:absolute data-[state=active]:before:inset-x-0 data-[state=active]:before:bottom-0 data-[state=active]:before:h-0.5 data-[state=active]:before:bg-foreground',
      'data-[state=active]:after:absolute data-[state=active]:after:bottom-[-5px] data-[state=active]:after:left-1/2 data-[state=active]:after:ml-[-6px] data-[state=active]:after:h-3 data-[state=active]:after:w-3 data-[state=active]:after:rounded-full data-[state=active]:after:bg-marker data-[state=active]:after:shadow-[0_0_0_3px_hsl(var(--sf,var(--background)))]',
      // Inside the tab, because the scrolling row would cut a ring drawn outside it.
      'focus-visible:outline-offset-[-3px]',
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn("mt-4", className)} {...props} />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
