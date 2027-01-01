/**
 * The one rule for how fresh a pin on the live map is. The list, the legend,
 * the pin and its popup all use it.
 *
 * Ages come from the server (age_seconds at the moment of the read) and then
 * keep counting on the viewer's clock, as a difference only. A viewer whose
 * clock is wrong, or whose feed has stopped, therefore still sees a dead phone
 * go stale.
 */

/** Uploads arrive at most every 10 s; two minutes without one is no longer live. */
export const LIVE_MAX_MS = 2 * 60 * 1000
export const STALE_MAX_MS = 10 * 60 * 1000
/** The map reads every 10 s; three missed reads means the viewer's own feed is behind. */
export const FEED_DELAY_MS = 30 * 1000

export type Freshness = 'active' | 'stale' | 'offline'

/**
 * The marks on the map: the orange marker is where somebody is now, amber is an
 * old position, grey a lost one. The word always stands beside the mark. The
 * hexes are for the pins, which are plain HTML: --marker, --warning-edge, --input.
 */
export const FRESHNESS: Record<Freshness, { label: string; range: string; colorClass: string; hex: string }> = {
  active: { label: 'Active', range: 'under 2 min', colorClass: 'bg-marker', hex: '#e65500' },
  stale: { label: 'Stale', range: '2 to 10 min', colorClass: 'bg-warning-edge', hex: '#946700' },
  offline: { label: 'Offline', range: 'over 10 min', colorClass: 'bg-input', hex: '#7b8590' },
}

/**
 * When the position was reported, on the viewer's clock. With the server's
 * age it is "the read time minus that age", so the viewer's clock error
 * cancels out. Without it (an older database), the reported timestamp.
 */
export function seenAt(location: { age_seconds?: number | null; updated_at?: string | null }, readAtMs: number): number {
  if (typeof location.age_seconds === 'number' && Number.isFinite(location.age_seconds)) {
    return readAtMs - Math.max(0, location.age_seconds) * 1000
  }
  const reported = location.updated_at ? Date.parse(location.updated_at) : NaN
  // Unknown age is never shown as live.
  return Number.isFinite(reported) ? Math.min(reported, readAtMs) : readAtMs - STALE_MAX_MS
}

export function freshnessOf(seenAtMs: number, now: number): Freshness {
  const age = Math.max(0, now - seenAtMs)
  if (age < LIVE_MAX_MS) return 'active'
  if (age < STALE_MAX_MS) return 'stale'
  return 'offline'
}

/** "just now", "45 s ago", "3 min ago". */
export function ageLabel(seenAtMs: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - seenAtMs) / 1000))
  if (seconds < 15) return 'just now'
  if (seconds < 90) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m ago`
}

/** The viewer's own feed is behind: positions shown may be older than they look. */
export function feedDelayed(lastConfirmedMs: number | null, now: number): boolean {
  return lastConfirmedMs !== null && now - lastConfirmedMs > FEED_DELAY_MS
}
