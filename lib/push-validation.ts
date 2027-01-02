/** Restrict outbound Web Push to browser vendors; never fetch arbitrary client URLs. */
export function validPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096) return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false
    const host = url.hostname.toLowerCase()
    return host === 'fcm.googleapis.com' || host.endsWith('.push.services.mozilla.com') || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com')
  } catch { return false }
}
export function validPushKey(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, 'base64url').length === bytes
}
export function safeNotificationUrl(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\r\n]/.test(value) ? value : '/dashboard'
}

// A push service can answer "gone" for an address it handed out seconds ago
// (seen with Google on Android, for up to ten seconds). A device saved this
// recently is tried again before it is forgotten.
export const NEW_ADDRESS_WAIT_MS = 3000
const NEW_ADDRESS_MS = 2 * 60_000
export function justSaved(savedAt: unknown, now = Date.now()): boolean {
  const at = typeof savedAt === 'string' ? Date.parse(savedAt) : NaN
  return Number.isFinite(at) && Math.abs(now - at) < NEW_ADDRESS_MS
}
