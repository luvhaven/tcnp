'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { HoodFrame } from '@/components/route/Hood'
import { BandOverDialogs, ShellContext, createHost, useNavWide, useOverlayOpen, type HoodClaim, type Shell } from '@/components/route/shell'

export interface AppShellProps {
  /** The page's address. A new one starts at the top. */
  pathname: string
  /** The page's name, for a page that has no hood of its own yet. */
  title: string
  /** A phone screen that uses the whole height (chat, the live map). Without a hood of its own it gets no title. */
  immersive?: boolean
  /** The bell and the account control, for every hood. */
  controls: React.ReactNode
  /** Broken Arrow. It draws itself under the title strip. */
  bands: React.ReactNode
  /** Something every page must say first. */
  notice?: React.ReactNode
  children: React.ReactNode
}

/** The scrolling part of every signed-in page: the hood, then the sheet the page's content lies on. */
export function AppShell({ pathname, title, immersive = false, controls, bands, notice, children }: AppShellProps) {
  const main = React.useRef<HTMLElement>(null)
  const [slot, setSlot] = React.useState<HTMLElement | null>(null)
  const [hosts] = React.useState(() => (typeof document === 'undefined' ? null : { controls: createHost('flex items-center'), bands: createHost('') }))
  const [claims, setClaims] = React.useState<HoodClaim[]>([])
  const [bandOpen, setBandOpen] = React.useState(false)
  const claim = React.useCallback((entry: HoodClaim) => {
    setClaims(current => [...current, entry])
    return () => setClaims(current => current.filter(other => other !== entry))
  }, [])
  const shell = React.useMemo<Shell | null>(() => (slot && hosts ? { hood: slot, ...hosts, claim, setBandOpen } : null), [slot, hosts, claim])
  const wide = useNavWide()
  const covered = useOverlayOpen(bandOpen)
  const hood = claims[claims.length - 1]

  React.useLayoutEffect(() => {
    // An address that names a place on the page goes to that place.
    if (main.current && !window.location.hash) main.current.scrollTop = 0
  }, [pathname])

  // The curve shows the hood behind the sheet. Straight under red it would show black.
  const curved = !hood?.red && !(bandOpen && !hood?.rest)
  return (
    <main
      ref={main}
      id="main-content"
      tabIndex={-1}
      data-hooded={hood ? '' : undefined}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-y-contain bg-background outline-none [scroll-padding-bottom:calc(var(--bottom-nav-h)+var(--pinned-h)+var(--safe-bottom)+1rem)] [scroll-padding-top:calc(var(--strip-h)+0.75rem)]"
    >
      <div ref={setSlot} className="contents" />
      <ShellContext.Provider value={shell}>
        {shell && (
          <>
            {!hood && <HoodFrame title={title} plain bare={immersive && !wide} />}
            {createPortal(controls, shell.controls.node)}
            {createPortal(bands, shell.bands.node)}
            {covered && <BandOverDialogs bands={shell.bands} />}
            <div className={cn('flex min-w-0 flex-[1_0_auto] flex-col', curved && 'nav:bg-hood')}>
              <div className={cn('page-sheet min-w-0 flex-1 bg-background text-foreground [--sf:var(--background)]', curved && 'nav:rounded-tl-[24px]')}>
                <div className="min-w-0 max-w-[88rem] space-y-6">
                  {notice}
                  {children}
                </div>
              </div>
            </div>
          </>
        )}
      </ShellContext.Provider>
    </main>
  )
}
