'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

/**
 * How a page's hood reaches the top of the screen.
 *
 * The frame around every signed-in page (AppShell) has one place for a hood. A
 * page renders its Hood or PageHood anywhere in its own markup and the hood
 * puts itself there, so a page's own width and spacing never touch it.
 *
 * What belongs to the app and not to the page (the bell, the account control,
 * Broken Arrow) is mounted once in the frame and drawn inside whichever hood is
 * showing. It is one element that moves, so an open count, a sound or a live
 * connection is not started again when the officer changes page.
 */

/* ── An element that moves ─────────────────────────────────────────────── */

export interface Host {
  node: HTMLElement
  /** Puts the element in this place until the returned function is called. A place `over` the page has it before any other. */
  adopt: (place: HTMLElement, over?: boolean) => () => void
}

export function createHost(className: string): Host {
  const node = document.createElement('div')
  node.className = className
  const places: { place: HTMLElement; over: boolean }[] = []
  const settle = () => {
    const place = (places.filter(entry => entry.over).pop() ?? places[places.length - 1])?.place
    if (place && node.parentNode !== place) place.appendChild(node)
  }
  return {
    node,
    adopt(place, over = false) {
      const entry = { place, over }
      places.push(entry)
      settle()
      return () => {
        const at = places.indexOf(entry)
        if (at >= 0) places.splice(at, 1)
        settle()
      }
    },
  }
}

/** The place in the page where a host is shown. The last one to appear has it. */
export function HostSlot({ host, over, ...props }: { host: Host; over?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const place = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => (place.current ? host.adopt(place.current, over) : undefined), [host, over])
  return <div ref={place} {...props} />
}

/* ── The frame ─────────────────────────────────────────────────────────── */

export interface HoodClaim {
  /** The hood is red from top to bottom. */
  red: boolean
  /** Something black stands under the title strip: tabs, a row of buttons, the route. */
  rest: boolean
}

export interface Shell {
  /** Where the page's hood goes. */
  hood: HTMLElement
  controls: Host
  bands: Host
  claim: (claim: HoodClaim) => () => void
  setBandOpen: (open: boolean) => void
}

export const ShellContext = React.createContext<Shell | null>(null)

/** Null outside the signed-in frame: a hood is then drawn where it is written, without the app's controls. */
export const useShell = () => React.useContext(ShellContext)

/**
 * Whether the window matches, and again whenever that changes. Before the app
 * runs, and where nothing can be asked, a wide window is assumed.
 */
export function useMedia(query: string) {
  const watch = React.useCallback((notify: () => void) => {
    const media = typeof window === 'undefined' ? undefined : window.matchMedia?.(query)
    media?.addEventListener?.('change', notify)
    return () => media?.removeEventListener?.('change', notify)
  }, [query])
  return React.useSyncExternalStore(watch, () => typeof window === 'undefined' || Boolean(window.matchMedia?.(query).matches), () => true)
}
/** True from the `nav` breakpoint, where the sidebar stands beside the page. */
export const useNavWide = () => useMedia('(min-width: 860px)')

/**
 * Pinned to the top while the page scrolls under it, except on a very low
 * screen (a phone on its side with the keyboard up), where it would take all of
 * it. Its height is kept in --strip-h for whatever sticks below it.
 */
export function TitleStrip({ className, children }: { className?: string; children?: React.ReactNode }) {
  const strip = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const node = strip.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const page = document.documentElement
    const measure = () => page.style.setProperty('--strip-h', `${getComputedStyle(node).position === 'sticky' ? node.offsetHeight : 0}px`)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(node)
    return () => watcher.disconnect()
  }, [])
  return (
    <div ref={strip} className={cn('sticky top-0 z-40 shrink-0 pt-[var(--safe-top,env(safe-area-inset-top,0px))] [@media(max-height:420px)]:static', className)}>
      {children}
    </div>
  )
}

/** Broken Arrow, directly under the title. It scrolls inside itself before it can take the whole screen. */
export function BandSlot() {
  const shell = useShell()
  if (!shell) return null
  return <HostSlot host={shell.bands} className="max-h-[calc(var(--app-h)*0.62)] overflow-y-auto overscroll-contain" />
}

/**
 * A dialog, the More menu or pocket mode covers the page, and Broken Arrow must
 * still be seen and answered. Dialogs and the menu mark <html>; anything else
 * that fills the screen stands directly under <body> with aria-modal.
 */
export function useOverlayOpen(watch: boolean) {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!watch) return
    const page = document.documentElement
    const read = () => setOpen(page.hasAttribute('data-dialog-open') || page.hasAttribute('data-menu-open') || Boolean(document.querySelector('body > [aria-modal="true"]')))
    read()
    const watcher = new MutationObserver(read)
    watcher.observe(page, { attributes: true, attributeFilter: ['data-dialog-open', 'data-menu-open'] })
    watcher.observe(document.body, { childList: true })
    return () => { watcher.disconnect(); setOpen(false) }
  }, [watch])
  return watch && open
}

export function BandOverDialogs({ bands }: { bands: Host }) {
  return createPortal(
    // pointer-events-auto: an open list switches touches off for the rest of the page.
    // z-[210]: above pocket mode (200). data-over-dialogs: Tab goes on into it from a dialog (keepTabIn, components/ui/dialog).
    <div data-over-dialogs="" className="pointer-events-auto fixed inset-x-0 top-0 z-[210] bg-destructive pt-[var(--safe-top)] shadow-elevation-xl">
      <HostSlot host={bands} over className="max-h-[calc(var(--app-h)*0.62)] overflow-y-auto overscroll-contain" />
    </div>,
    document.body,
  )
}
