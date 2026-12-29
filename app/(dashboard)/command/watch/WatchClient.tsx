'use client'

import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, Columns2, MapPin, Maximize2, X } from 'lucide-react'
import JourneyStatusTable from '@/components/operations/JourneyStatusTable'
import LiveTrackingMap from '@/components/tracking/LiveTrackingMap'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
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

const PANES: Record<WatchPane, { title: string; icon: typeof Activity }> = {
  monitor: { title: 'Operations Monitor', icon: Activity },
  map: { title: 'Live Tracking', icon: MapPin },
}

const VIEWS: Array<{ view: WatchView; label: string; icon: typeof Activity }> = [
  { view: 'split', label: 'Side by side', icon: Columns2 },
  { view: 'monitor', label: 'Monitor', icon: Activity },
  { view: 'map', label: 'Map', icon: MapPin },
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
      <div className="space-y-3" aria-busy="true">
        <div className="h-10 w-72 max-w-full animate-pulse rounded-lg bg-muted" />
        <div className="h-[60dvh] animate-pulse rounded-xl border bg-muted" />
      </div>
    )
  }

  // The profile did not load, so clearance for the map was never checked. A
  // failed refresh keeps the profile already held, and both panes with it.
  if (isError && !currentUser) {
    return (
      <ErrorState
        title="We couldn't confirm your clearance"
        description="This screen needs your profile, and it did not load. Check your connection and try again."
        onRetry={() => { void refetch() }}
        retrying={isFetching}
      />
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
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-3">
          <JourneyStatusTable />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden p-2">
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
  const panes: WatchPane[] = split ? ['monitor', 'map'] : [view]

  return (
    <div className="-mx-3 -mb-4 flex h-[calc(var(--app-h)-4rem-var(--safe-top)-var(--bottom-nav-h)-var(--safe-bottom)-1.5rem)] flex-col gap-2 overflow-hidden bg-background px-2 pb-2 sm:-mx-4 sm:-mb-6 sm:px-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {canViewMap ? (
          <div role="group" aria-label="What to show" className="inline-flex rounded-lg border border-border bg-card p-0.5">
            {VIEWS.filter(({ view: option }) => canSplit || option !== 'split').map(({ view: option, label, icon: Icon }) => (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                onClick={() => onShow(option)}
                className={cn(
                  'inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  view === option ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">The live map is available to Command and leadership.</p>
        )}
        <Button variant="outline" size="sm" className="min-h-10 max-sm:min-w-11" aria-label={exitLabel} onClick={onLeave}>
          <X aria-hidden="true" />
          <span className="max-sm:hidden">{exitLabel}</span>
        </Button>
      </div>

      <div
        className={cn(
          'grid min-h-0 flex-1 gap-2',
          split && 'grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]',
        )}
      >
        {panes.map((pane) => {
          const { title, icon: Icon } = PANES[pane]
          return (
            <section key={pane} aria-label={title} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
              <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
                <h2 className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold">
                  <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {title}
                </h2>
                <div className="flex shrink-0 items-center gap-1">
                  {split ? (
                    <Button variant="ghost" size="sm" className="min-h-9" onClick={() => onShow(pane)}>
                      <Maximize2 aria-hidden="true" />
                      Full screen
                    </Button>
                  ) : canViewMap && canSplit && (
                    <Button variant="ghost" size="sm" className="min-h-9" onClick={() => onShow('split')}>
                      <Columns2 aria-hidden="true" />
                      Side by side
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className="min-h-9 px-2" aria-label={`Close ${title}`} onClick={() => onClose(pane)}>
                    <X aria-hidden="true" />
                  </Button>
                </div>
              </header>
              {renderPane(pane, split)}
            </section>
          )
        })}
      </div>
    </div>
  )
}
