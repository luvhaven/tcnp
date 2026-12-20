import { companionSetupLink, type CompanionStatus } from '@/lib/location-companion'

/**
 * Browser side of the background tracker (lib/location-companion.ts): the
 * calls the setup card makes, and a note of which officer paired a tracker
 * app from this phone so signing out here can disconnect it.
 */

const PAIRED_KEY = 'tcnp-companion-paired'
const TIMEOUT_MS = 12_000

async function request(method: 'GET' | 'POST' | 'DELETE', timeoutMs = TIMEOUT_MS) {
  const response = await fetch('/api/location/companion', {
    method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Could not reach TCNP. Check your connection and try again.')
  return body
}

function markPaired(userId: string | null) {
  try {
    if (userId) window.localStorage.setItem(PAIRED_KEY, userId)
    else window.localStorage.removeItem(PAIRED_KEY)
  } catch { /* storage blocked: sign-out simply cannot disconnect the tracker */ }
}

/** The officer who paired a tracker app from this phone, if any. */
export function companionPairedBy(): string | null {
  try { return window.localStorage.getItem(PAIRED_KEY) } catch { return null }
}

export async function getCompanionStatus(): Promise<CompanionStatus> {
  const body = await request('GET')
  return { connected: body.connected === true, lastSentAt: typeof body.lastSentAt === 'number' ? body.lastSentAt : null }
}

export type CompanionSetup = {
  /** Opens the tracker app with TCNP's settings filled in. */
  link: string
  /** The same settings, for an officer who has to type them in. */
  trackUrl: string
  token: string
}

/**
 * Issues this officer a new tracker token and returns what the tracker app
 * needs. Any tracker connected earlier stops being accepted.
 */
export async function connectCompanion(userId: string): Promise<CompanionSetup> {
  const body = await request('POST')
  if (typeof body.token !== 'string' || !body.token) throw new Error('Could not connect a background tracker. Please retry.')
  const trackUrl = new URL('/api/location/track', window.location.origin).href
  markPaired(userId)
  return { link: companionSetupLink(trackUrl, body.token), trackUrl, token: body.token }
}

export async function disconnectCompanion(): Promise<void> {
  await request('DELETE')
  markPaired(null)
}

/**
 * Signing out on the phone that paired the tracker: stop accepting its
 * positions, as signing out of the native app stops its tracking. Needs the
 * session, so it runs before the session ends, and never holds sign-out up.
 */
export async function disconnectCompanionOnSignOut(userId: string | null | undefined): Promise<void> {
  if (typeof window === 'undefined' || !userId || companionPairedBy() !== userId) return
  try { await request('DELETE', 2500) } catch { /* the officer can disconnect it from another device */ }
  markPaired(null)
}
