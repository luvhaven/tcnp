import { createClient } from '@/lib/supabase/client'
import { createLocationSharingGuard } from '@/lib/location-sharing'

/**
 * Single path for publishing this device's position.
 *
 * - Sends a stable per-device id so the server keeps one live pin per phone:
 *   when a shared phone changes hands, the previous officer's pin there is
 *   retired instead of showing two people at the same spot.
 * - Coalesces: only one upload is in flight; newer fixes replace the queued one.
 * - On a poor network a stuck request times out and the latest unsent fix is
 *   retried in the background, so the map catches up when signal returns.
 */

export type LocationFix = {
  latitude: number
  longitude: number
  accuracy?: number | null
  altitude?: number | null
  heading?: number | null
  speed?: number | null
  batteryLevel?: number | null
}

const DEVICE_KEY = 'tcnp-device-id'
const UPLOAD_TIMEOUT_MS = 12000
const RETRY_MS = 15000

let deviceId: string | null = null
let deviceParamSupported = true
let inFlight = false
let pending: { userId: string; fix: LocationFix; queuedAt: number; canShare: () => boolean } | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null

export function getDeviceId(): string {
  if (deviceId) return deviceId
  try {
    deviceId = window.localStorage.getItem(DEVICE_KEY)
    if (!deviceId) {
      deviceId = crypto.randomUUID()
      window.localStorage.setItem(DEVICE_KEY, deviceId)
    }
  } catch {
    deviceId = deviceId || `session-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
  return deviceId
}

function isMissingDeviceParam(error: any) {
  // PostgREST answers PGRST202 when the database has not been migrated to the
  // device-aware upsert_user_location yet; fall back to the original signature.
  return error?.code === 'PGRST202' || /p_device_id/.test(String(error?.message ?? ''))
}

function isNetworkError(error: any) {
  const message = String(error?.message ?? error ?? '')
  return error?.name === 'AbortError' || /fetch|network|timed? ?out|load failed|abort/i.test(message)
}

async function send(userId: string, fix: LocationFix) {
  const supabase = createClient() as any
  const params: Record<string, unknown> = {
    p_user_id: userId,
    p_latitude: fix.latitude,
    p_longitude: fix.longitude,
    p_accuracy: fix.accuracy ?? null,
    p_altitude: fix.altitude ?? null,
    p_heading: fix.heading ?? null,
    p_speed: fix.speed ?? null,
    p_battery_level: fix.batteryLevel ?? null,
  }
  const call = (body: Record<string, unknown>) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS)
    return supabase.rpc('upsert_user_location', body).abortSignal(controller.signal)
      .then((result: any) => { clearTimeout(timer); return result }, (error: any) => { clearTimeout(timer); throw error })
  }

  if (deviceParamSupported) {
    const { error } = await call({ ...params, p_device_id: getDeviceId() })
    if (!error) return
    if (!isMissingDeviceParam(error)) throw error
    deviceParamSupported = false
  }
  const { error } = await call(params)
  if (error) throw error
}

function scheduleRetry() {
  if (retryTimer || typeof window === 'undefined') return
  retryTimer = setTimeout(() => {
    retryTimer = null
    void drain()
  }, RETRY_MS)
}

/**
 * At most one upload every 10 seconds per device, the cadence the native app
 * already uses. watchPosition can deliver a fix every second while walking:
 * sending each one cost a database write per officer per second and made
 * every open Command map reload on each write. The newest fix always wins, so
 * the map is never more than one interval behind.
 */
const MIN_UPLOAD_INTERVAL_MS = 10_000
let lastSendStartedAt = 0
let throttleTimer: ReturnType<typeof setTimeout> | null = null

async function drain() {
  if (inFlight || !pending || retryTimer !== null) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const wait = lastSendStartedAt + MIN_UPLOAD_INTERVAL_MS - Date.now()
  if (wait > 0) {
    if (!throttleTimer && typeof window !== 'undefined') {
      throttleTimer = setTimeout(() => { throttleTimer = null; void drain() }, wait)
    }
    return
  }
  const job = pending
  pending = null
  // Never re-label a pre-opt-out or long-offline position as a live fix.
  const { canShare } = job
  if (!canShare() || Date.now() - job.queuedAt > 60_000) return
  lastSendStartedAt = Date.now()
  inFlight = true
  try {
    await send(job.userId, job.fix)
    if (!canShare()) return
    // Lets the phone show the officer when their position last reached the server.
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('tcnp-location-sent'))
  } catch (error) {
    if (!canShare()) return
    if (isNetworkError(error)) {
      // Keep the newest position: a fresher fix that arrived meanwhile wins.
      if (!pending) pending = job
      scheduleRetry()
    } else {
      console.warn('📍 Location update failed (non-fatal):', (error as any)?.message ?? error)
      // The server refused the position (sharing switched off for this
      // account, or the account deactivated). Re-check sharing at once so the
      // phone stops claiming it is live instead of failing silently forever.
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('tcnp-location-rejected'))
    }
  } finally {
    inFlight = false
    // A new sharing session may already be waiting behind a cancelled one.
    if (pending) void drain()
  }
}

/** Queue this device's latest fix for upload. Resolves once it has been handed to the uploader. */
export function publishLocation(userId: string, fix: LocationFix) {
  pending = { userId, fix, queuedAt: Date.now(), canShare: createLocationSharingGuard() }
  void drain()
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    void drain()
  })
}
