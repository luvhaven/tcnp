import { createLocationSharingGuard, isLocationSharingEnabled, setLocationSharingEnabled } from '@/lib/location-sharing'
import { isDesktopShell, isNativeShell, requestNativeLocationPermission } from '@/lib/native-shell'
import { createClient } from '@/lib/supabase/client'

const PENDING_KEY = 'tcnp-location-unpublish-pending'
const IDLE = { pending: false, requested: false, error: null as string | null }
let status = IDLE
let intent = 0
let currentUserId: string | null = null
let pendingOff = false
let queue: Promise<unknown> = Promise.resolve()
const listeners = new Set<() => void>()
/**
 * What the server says about this officer's sharing, which can differ from
 * this device: sharing switched on from another phone, or a reinstalled Home
 * Screen app (iPhone gives it fresh storage) whose local switch reads "off".
 * null until the first successful check.
 */
let serverSharing: boolean | null = null
const serverListeners = new Set<() => void>()
export const getServerSharing = () => serverSharing
export const getServerSharingSnapshot = () => null
export function subscribeToServerSharing(listener: () => void) { serverListeners.add(listener); return () => { serverListeners.delete(listener) } }
function setServerSharing(value: boolean | null) {
  if (value === serverSharing) return
  serverSharing = value
  serverListeners.forEach(listener => listener())
}
export const getLocationSharingStatus = () => status
export const getServerLocationSharingStatus = () => IDLE
export function subscribeToLocationSharingStatus(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } }
function updateStatus(next: typeof status) { status = next; listeners.forEach(listener => listener()) }
function markPendingOff(value: boolean) {
  pendingOff = value
  try {
    if (value && currentUserId) window.localStorage.setItem(PENDING_KEY, currentUserId)
    else if (!value && window.localStorage.getItem(PENDING_KEY) === currentUserId) window.localStorage.removeItem(PENDING_KEY)
  } catch { /* Retry remains available for this session. */ }
}
export function setLocationSharingUser(userId: string) {
  if (currentUserId === userId) return
  const unboundPendingOff = !currentUserId && pendingOff
  if (currentUserId) { intent++; setLocationSharingEnabled(false); updateStatus(IDLE); setServerSharing(null) }
  currentUserId = userId
  try { pendingOff = unboundPendingOff || window.localStorage.getItem(PENDING_KEY) === userId } catch {}
  if (pendingOff) markPendingOff(true)
}
async function serverRequest(method: 'GET' | 'POST', enabled?: boolean, userId = currentUserId) {
  const response = await fetch('/api/location-sharing', { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify({ enabled, userId }) } : {}), signal: AbortSignal.timeout(10000) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Could not update location sharing. Please retry.')
  return body as { enabled: boolean; userId: string }
}
/**
 * Ask Supabase directly whether this officer shares their location. Every open
 * app checks about once a minute; going through /api/location-sharing made
 * each check a Vercel function call (plus an auth-server lookup), which alone
 * could use most of the free Vercel plan during a busy programme. The
 * function only answers for the signed-in officer's own id here, and turning
 * sharing on or off still goes through the server route.
 */
async function readServerSharing() {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  const userId = session?.user?.id
  if (!userId) throw new Error('Sign in to check location sharing.')
  const { data, error } = await (supabase as any)
    .rpc('location_sharing_is_enabled', { target_user_id: userId })
    .abortSignal(AbortSignal.timeout(10000))
  if (error) throw new Error('Could not check location sharing. Please retry.')
  return { enabled: data === true, userId }
}
function saveChoice(enabled: boolean) {
  const owner = currentUserId
  const work = queue.catch(() => undefined).then(() => serverRequest('POST', enabled, owner))
  queue = work
  return work
}
const OFF_ERROR = 'Tracking has stopped on this device, but your shared map position could not be removed. Retry to hide it from other users.'
async function unpublish(version: number, onError: (message: string) => void) {
  try {
    await saveChoice(false)
    if (version !== intent) return
    setServerSharing(false)
    markPendingOff(false)
    updateStatus(IDLE)
  } catch {
    if (version !== intent) return
    updateStatus({ pending: false, requested: false, error: OFF_ERROR })
    onError(OFF_ERROR)
  }
}
/** Explicit switch action: stop locally first; only show a confirmed server opt-in. */
export function toggleLocationSharing(value: boolean, onError: (message: string) => void) {
  // The program for Windows and Mac is never given a location, and a refusal
  // ends in `fail`, which switches sharing off for the whole account: the
  // officer's phone stopped too, and they left Command's map. So nothing is
  // started here. Turning sharing off works from anywhere.
  if (value && isDesktopShell()) {
    onError('Location sharing is for phones. Turn it on in TCNP on your phone.')
    return
  }
  const version = ++intent
  if (!value) {
    setLocationSharingEnabled(false)
    markPendingOff(true)
    updateStatus({ pending: true, requested: false, error: null })
    void unpublish(version, onError)
    return
  }
  updateStatus({ pending: true, requested: true, error: null })
  const fail = (message: string) => {
    if (version !== intent) return
    setLocationSharingEnabled(false)
    markPendingOff(true)
    updateStatus({ pending: true, requested: false, error: null })
    onError(message)
    // A denied/unavailable GPS request must not leave an earlier pin published.
    void unpublish(version, () => onError(OFF_ERROR))
  }
  // The phone has agreed to give its location: record the choice on the server.
  const confirm = async () => {
    if (version !== intent) return
    try {
      await saveChoice(true)
      if (version !== intent) return
      setServerSharing(true)
      markPendingOff(false)
      setLocationSharingEnabled(true)
      updateStatus(IDLE)
      if (createLocationSharingGuard()()) window.dispatchEvent(new Event('tcnp-location-ready'))
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not start location sharing. Please try again.')
    }
  }
  if (isNativeShell()) {
    // Inside the native TCNP app the app asks for permission (including
    // "Always", which keeps sharing with the phone locked) and does the tracking.
    requestNativeLocationPermission().then(
      permission => {
        if (permission === 'always' || permission === 'foreground') void confirm()
        else fail('Location is blocked. Allow location for TCNP in your phone settings, then turn tracking on again.')
      },
      error => fail(error instanceof Error ? error.message : 'Location could not start. Please try again.'),
    )
    return
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) { fail('Location is unavailable on this device.'); return }
  // The first request stays inside the switch gesture. Indoors, a failed
  // precise fix can still be followed by a fresh network-assisted position.
  const requestFix = (precise: boolean) => {
    if (version !== intent) return
    try {
      navigator.geolocation.getCurrentPosition(
        () => { void confirm() },
        error => {
          if (error.code === 1) fail('Location is blocked. Allow location for TCNP in your browser or device settings, then turn tracking on again.')
          else if (precise) requestFix(false)
          else fail('Could not get your location. Check device location is on, then try again.')
        },
        { enableHighAccuracy: precise, timeout: precise ? 10000 : 15000, maximumAge: 0 }
      )
    } catch { fail('Location could not start. Check your browser location settings and try again.') }
  }
  requestFix(true)
}
/** Resume a failed opt-out on reconnect; never opt a device in from a background refresh. */
export async function refreshLocationSharing() {
  const version = intent
  if (status.pending) return
  if (pendingOff) {
    updateStatus({ pending: true, requested: false, error: null })
    await unpublish(version, () => {})
    if (pendingOff || version !== intent) return
  }
  try {
    const remote = await readServerSharing()
    if (version !== intent || (currentUserId && remote.userId !== currentUserId)) return
    if (!currentUserId) setLocationSharingUser(remote.userId)
    setServerSharing(remote.enabled)
    if (!remote.enabled && isLocationSharingEnabled()) setLocationSharingEnabled(false)
  } catch { /* A failed check never enables sharing; the server still rejects opted-out uploads. */ }
}
