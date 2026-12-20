import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/security/rate-limit'
import { MAX_FIX_AGE_MS, hashDeviceToken, parseDeviceFix, validDeviceToken } from '@/lib/location-device-token'
import { parseTrackerUpload } from '@/lib/location-companion'

export const runtime = 'nodejs'

const headers = { 'Cache-Control': 'no-store' }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers })

/** The tracker app is set to report every 15 seconds; anything much faster is a changed setting. */
const MIN_GAP_MS = 8_000
const MAX_BODY_BYTES = 2_000

/**
 * One position from the tracker app an officer paired with TCNP
 * (lib/location-companion.ts), sent while their phone is locked or another
 * app is in front. There is no session: the upload carries the token issued
 * by /api/location/companion, which can only publish a position for the
 * officer it was issued to, and only while their location sharing is on.
 *
 * The tracker app treats any answer outside 200-299 as a failure and, when
 * its offline buffer is on, sends the same position again and again. So a
 * position TCNP chooses not to record (sharing switched off, too old, too
 * soon after the last one) is answered with 200 and dropped. Only a token
 * that will never work again is refused, so the app's status screen shows it.
 */
export async function POST(request: Request) {
  const text = await request.text().catch(() => '')
  if (text.length > MAX_BODY_BYTES) return reply({ error: 'Invalid location.' }, 400)
  const { token, fix: raw } = parseTrackerUpload(text)
  if (!validDeviceToken(token)) return reply({ error: 'This tracker is not connected to TCNP. Open TCNP and connect it again.' }, 401)
  const hash = hashDeviceToken(token)

  const fix = raw && parseDeviceFix(raw)
  // A heartbeat with no position, or one the phone could not fix.
  if (!fix) return reply({ ok: true, ignored: 'no_position' })
  if (fix.recordedAt !== null && Date.now() - fix.recordedAt > MAX_FIX_AGE_MS) return reply({ ok: true, ignored: 'stale' })
  // Same ceiling as the web and native uploaders: about one write every 10 seconds per phone.
  if (!rateLimit(`location-track:${hash}`, 1, MIN_GAP_MS).success) return reply({ ok: true, ignored: 'too_soon' })

  const { data, error } = await (createAdminClient() as any).rpc('ingest_device_location', {
    p_token_hash: hash,
    p_latitude: fix.latitude,
    p_longitude: fix.longitude,
    p_accuracy: fix.accuracy,
    p_altitude: fix.altitude,
    p_heading: fix.heading,
    p_speed: fix.speed,
    p_battery_level: fix.batteryLevel,
  })
  if (error) return reply({ error: 'Could not record the location.' }, 503)
  if (data === 'invalid') return reply({ error: 'This tracker is no longer connected to TCNP. Open TCNP and connect it again.' }, 401)
  if (data === 'sharing_off') return reply({ ok: true, ignored: 'sharing_off' })
  return reply({ ok: true })
}
