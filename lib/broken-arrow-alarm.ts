/**
 * When the Broken Arrow alarm sounds on this device, and when it stays quiet
 * because the officer already closed it. Kept apart from the component so the
 * rules can be tested.
 */

/** An emergency older than this no longer sounds on opening the app. It stays on the Operations Monitor. */
export const OPENING_ALARM_MAX_AGE_MS = 12 * 60 * 60 * 1000

/** The alarm the officer closed on this device, for one journey. */
export interface ClosedAlarm {
  /** The incident it was about, when that was known. */
  incidentId: string | null
  /** The journey's status_updated_at when it was closed. */
  declaredAt: string | null
  /** Who closed it: another officer on a shared device still hears it. */
  userId: string | null
}

/**
 * Resolves with the answer, or with `fallback` when it fails or takes too
 * long. Nothing the alarm asks the network may hold the alarm back.
 */
export function withinTime<T>(answer: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms)
    answer.then(value => { clearTimeout(timer); resolve(value) }, () => { clearTimeout(timer); resolve(fallback) })
  })
}

/**
 * On opening the app, coming back to it or reconnecting: does an emergency
 * already under way still need the alarm? Not once Command has it, once the
 * incident is resolved, or when it was left open long ago. When the server
 * cannot say (`undefined`), the alarm sounds.
 */
export function alarmOnOpening(
  emergency: { openedAt: string | null; acknowledgedAt: string | null } | null | undefined,
  declaredAt: string | null,
  now: number = Date.now(),
): boolean {
  if (emergency === null || emergency?.acknowledgedAt) return false
  const since = Date.parse(declaredAt ?? emergency?.openedAt ?? '')
  return Number.isNaN(since) || now - since <= OPENING_ALARM_MAX_AGE_MS
}

const key = (journeyId: string) => `tcnp_broken_arrow_closed_${journeyId}`
// Also kept in memory: private browsing can refuse storage.
const closedHere = new Map<string, ClosedAlarm>()

export function readClosedAlarm(journeyId: string, userId: string | null): ClosedAlarm | null {
  let closed = closedHere.get(journeyId) ?? null
  if (!closed) {
    try {
      const saved = JSON.parse(localStorage.getItem(key(journeyId)) ?? 'null')
      if (saved && typeof saved === 'object') {
        closed = { incidentId: saved.incidentId ?? null, declaredAt: saved.declaredAt ?? null, userId: saved.userId ?? null }
      }
    } catch { /* No storage: nothing was closed as far as this device knows. */ }
  }
  if (closed?.userId && userId && closed.userId !== userId) return null
  return closed
}

export function saveClosedAlarm(journeyId: string, closed: ClosedAlarm) {
  closedHere.set(journeyId, closed)
  try { localStorage.setItem(key(journeyId), JSON.stringify(closed)) } catch { /* Kept in memory. */ }
}

export function forgetClosedAlarm(journeyId: string) {
  closedHere.delete(journeyId)
  try { localStorage.removeItem(key(journeyId)) } catch { /* Nothing stored. */ }
}
