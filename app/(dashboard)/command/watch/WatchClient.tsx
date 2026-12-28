'use client'

import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Columns2, Map as MapIcon, Maximize2, Radar, X, type LucideIcon } from 'lucide-react'
import JourneyStatusTable from '@/components/operations/JourneyStatusTable'
import LiveTrackingMap from '@/components/tracking/LiveTrackingMap'
import { PageHood } from '@/components/route/PageHood'
import { Segmented } from '@/components/route/PageParts'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
import { useNavWide } from '@/components/route/shell'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { canAccessCommandCentre, canViewLiveTracking, cn } from '@/lib/utils'
import {
  closeWatchPane,
  fitWatchView,
  watchExitHref,
  watchHref,
  type WatchOrigin,
  type WatchPane,
  type WatchView,
} from '@/lib/watch-view'

const PANES: Record<WatchPane, string> = {
  monitor: 'Ops Monitor',
  map: 'Live map',
}

const VIEWS: Array<{ view: WatchView; label: string; icon: LucideIcon }> = [
  { view: 'split', label: 'Both', icon: Columns2 },
  { view: 'monitor', label: 'Monitor', icon: Radar },
  { view: 'map', label: 'Map', icon: MapIcon },
]

// Tailwind's lg: from here the two panes sit side by side.
const WIDE = '(min-width: 1024px)'
const watchWidth = (changed: () => void) => {
  const query = window.matchMedia(WIDE)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

export default function WatchClient({ initialView, from }: { initialView: WatchView; from: WatchOrigin | null }) {
  const router = useRouter()
  const { data: currentUser, isLoading, isError, refetch, isFetching } = useCurrentUser()
  const [asked, setAsked] = useState<WatchView>(initialView)
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE).matches, () => true)
  const chosen = fitWatchView(asked, wide)

  // Same checks the two pages apply on their own, so nothing here opens a
  // screen the officer could not open directly.
  const canViewMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
  const canOpenCommand = Boolean(currentUser && canAccessCommandCentre(currentUser.role, null, currentUser.has_admin_access))
  const view: WatchView = canViewMap ? chosen : 'monitor'

  const show = (next: WatchView) => {
    setAsked(next)
    // Keeps the address in step so a refresh or a shared link opens the same view.
    window.history.replaceState(null, '', watchHref(next, from))
  }
  const leave = () => router.push(watchExitHref(from, canOpenCommand))
  const close = (pane: WatchPane) => {
    const next = closeWatchPane(view, pane)
    if (next) show(next)
    else leave()
  }

  if (isLoading) {
    return (
      <>
        <PageHood title="Command Watch" />
        <div className="grid h-[60vh] gap-3 lg:grid-cols-2" role="status" aria-label="Loading Command Watch">
          <div className="skeleton rounded-xl" />
          <div className="skeleton hidden rounded-xl lg:block" />
        </div>
      </>
    )
  }

  // The profile did not load, so clearance for the map was never checked. A
  // failed refresh keeps the profile already held, and both panes with it.
  if (isError && !currentUser) {
    return (
      <>
        <PageHood title="Command Watch" />
        <ErrorState
          title="We couldn't confirm your clearance"
          description="This screen needs your profile, and it did not load. Check your connection and try again."
          onRetry={() => { void refetch() }}
          retrying={isFetching}
        />
      </>
    )
  }

  return (
    <WatchFrame
      view={view}
      canViewMap={canViewMap}
      canSplit={wide}
      exitLabel={canOpenCommand && from !== 'dashboard' ? 'Close and return to Command' : 'Close and return to Dashboard'}
      onShow={show}
      onClose={close}
      onLeave={leave}
      renderPane={(pane, split) => pane === 'monitor' ? (
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-background p-3 [--sf:var(--background)]">
          <JourneyStatusTable />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden nav:p-2.5">
          {/* The officer list starts closed in a half-width pane so the map has room. */}
          <LiveTrackingMap startListClosed={split} />
        </div>
      )}
    />
  )
}

/** The frame alone: the view switch, the two panes and their controls. */
export function WatchFrame({ view, canViewMap, canSplit, exitLabel, onShow, onClose, onLeave, renderPane }: {
  view: WatchView
  canViewMap: boolean
  /** The screen is wide enough for both panes. */
  canSplit: boolean
  exitLabel: string
  onShow: (view: WatchView) => void
  onClose: (pane: WatchPane) => void
  onLeave: () => void
  renderPane: (pane: WatchPane, split: boolean) => ReactNode
}) {
  const split = view === 'split'
  // A closed pane is unmounted, so it stops loading in the background.
  const navWide = useNavWide()
  const choice = canViewMap ? (
    <Segmented
      label="What to show"
      value={view}
      onChange={onShow}
      className={cn(!navWide && 'flex w-full shrink-0')}
      options={VIEWS.filter(({ view: option }) => canSplit || option !== 'split').map(({ view: option, label, icon }) => ({ value: option, label, icon }))}
    />
  ) : undefined
  const panes: WatchPane[] = split ? ['monitor', 'map'] : [view]

  return (
    <>
      <PageHood
        title="Command Watch"
        description={canViewMap ? undefined : 'The live map is available to Command and leadership.'}
        actions={navWide ? choice : undefined}
        // Closing returns to where they came from, so it stands where a back button does.
        leading={(
          <Button variant="ghost" size="icon" aria-label={exitLabel} title={exitLabel} onClick={onLeave}>
            <ChevronLeft className="!size-6" aria-hidden="true" />
          </Button>
        )}
      />
      {/* What is left under the title strip. The least height keeps the panes
          usable while Broken Arrow stands above them; the page then scrolls. */}
      <div className="sheet-bleed sheet-bleed-top !mb-[-1.5rem] h-[calc(var(--app-h)-var(--strip-h)-var(--bottom-nav-h)-var(--safe-bottom))] min-h-[26rem] flex flex-col gap-2 px-2 py-2 sm:px-3">
        {/* On a phone the choice belongs to this screen's own height, or the panes would run under the tab bar. */}
        {!navWide && choice}
        <div
          className={cn(
            'grid min-h-0 flex-1 gap-2',
            split && 'grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]',
          )}
        >
          {panes.map((pane) => {
            const title = PANES[pane]
            return (
              <section key={pane} aria-label={title} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card [--sf:var(--card)]">
                {split && (
                  <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border py-1 pl-3.5 pr-1.5">
                    <h2 className="min-w-0 truncate text-[1.0625rem] font-extrabold leading-[1.375rem]">{title}</h2>
                    <div className="flex shrink-0 items-center">
                      <Button variant="ghost" size="icon" aria-label={`Show only ${title}`} title="Full screen" onClick={() => onShow(pane)}>
                        <Maximize2 aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Close ${title}`} title="Close" onClick={() => onClose(pane)}>
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  </header>
                )}
                {renderPane(pane, split)}
              </section>
            )
          })}
        </div>
      </div>
    </>
  )
}
