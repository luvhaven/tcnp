/**
 * The Command watch screen: Operations Monitor and the live map together.
 * Pure rules for which panes show, kept here so they can be tested.
 */
export type WatchPane = 'monitor' | 'map'
export type WatchView = 'split' | WatchPane
export type WatchOrigin = 'command' | 'dashboard'

export const WATCH_ROUTE = '/command/watch'

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)

/** The view asked for in the address. Without map clearance only the monitor shows. */
export function parseWatchView(value: unknown, canViewMap = true): WatchView {
  if (!canViewMap) return 'monitor'
  const view = first(value)
  return view === 'monitor' || view === 'map' ? view : 'split'
}

/**
 * The view that fits. Two panes on a phone leave about 130px each, too little
 * for the map to appear at all, so a narrow screen shows one at a time.
 */
export function fitWatchView(view: WatchView, wide: boolean): WatchView {
  return view === 'split' && !wide ? 'monitor' : view
}

/** Where the officer opened the screen from, so closing it returns them there. */
export function parseWatchOrigin(value: unknown): WatchOrigin | null {
  const origin = first(value)
  return origin === 'command' || origin === 'dashboard' ? origin : null
}

export function watchHref(view: WatchView = 'split', from?: WatchOrigin | null): string {
  const params = new URLSearchParams()
  if (view !== 'split') params.set('view', view)
  if (from) params.set('from', from)
  const query = params.toString()
  return query ? `${WATCH_ROUTE}?${query}` : WATCH_ROUTE
}

/** Closing one of two panes leaves the other full; closing the last one leaves the screen (null). */
export function closeWatchPane(view: WatchView, pane: WatchPane): WatchView | null {
  if (view === 'split') return pane === 'monitor' ? 'map' : 'monitor'
  return view === pane ? null : view
}

/** Back to where they came from; Command by default, the dashboard for anyone without Command access. */
export function watchExitHref(from: WatchOrigin | null, canOpenCommand: boolean): string {
  if (from === 'dashboard' || !canOpenCommand) return '/dashboard'
  return '/command'
}
