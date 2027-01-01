import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { checkUserRateLimit } from '@/lib/security/rate-limit'
import { newDeviceToken } from '@/lib/location-device-token'
import { COMPANION_PLATFORM, companionDeviceId, type CompanionStatus } from '@/lib/location-companion'

export const runtime = 'nodejs'

const headers = { 'Cache-Control': 'private, no-store' }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers })

/**
 * The signed-in officer connects (POST), checks (GET) or disconnects (DELETE)
 * the tracker app that reports their location in the background
 * (lib/location-companion.ts). It reuses the native app's device tokens: the
 * tracker is simply one more device, with a fixed id per officer, so
 * connecting again replaces the previous tracker's token.
 */
async function caller(request: Request, sameOrigin: boolean) {
  if (sameOrigin && request.headers.get('origin') !== new URL(request.url).origin) return { error: reply({ error: 'Open TCNP to manage your background tracker.' }, 403) }
  const db = await createClient()
  const { data: { user }, error } = await db.auth.getUser()
  if (error && isServerFault(error)) return { error: reply({ error: ACCESS_NOT_CHECKED }, 503) }
  if (error || !user) return { error: reply({ error: 'Sign in to manage your background tracker.' }, 401) }
  return { user }
}

export async function GET(request: Request) {
  const auth = await caller(request, false)
  if ('error' in auth) return auth.error
  // The table is closed to every signed-in role; the server reads only this officer's own row.
  const { data, error } = await (createAdminClient() as any)
    .from('location_device_tokens')
    .select('last_used_at')
    .eq('user_id', auth.user.id)
    .eq('device_id', companionDeviceId(auth.user.id))
    .is('revoked_at', null)
    .maybeSingle()
  if (error) return reply({ error: 'Could not check your background tracker. Please retry.' }, 503)
  const lastSentAt = data?.last_used_at ? Date.parse(data.last_used_at) : NaN
  const status: CompanionStatus = { connected: Boolean(data), lastSentAt: Number.isFinite(lastSentAt) ? lastSentAt : null }
  return reply(status)
}

export async function POST(request: Request) {
  const auth = await caller(request, true)
  if ('error' in auth) return auth.error
  // Per officer: at a muster everyone is on one Wi-Fi, which is one address.
  if (!(await checkUserRateLimit(auth.user.id, 'location-companion', 20, 60_000)).success) return reply({ error: 'Please wait a moment before trying again.' }, 429)
  const { token, hash } = newDeviceToken()
  const { error } = await (createAdminClient() as any).rpc('issue_location_device_token', {
    p_user_id: auth.user.id, p_device_id: companionDeviceId(auth.user.id), p_token_hash: hash, p_platform: COMPANION_PLATFORM,
  })
  if (error) return reply({ error: 'Could not connect a background tracker. Please retry.' }, 503)
  // Shown to this officer once, to hand to the tracker app. Only its hash is kept.
  return reply({ token })
}

export async function DELETE(request: Request) {
  const auth = await caller(request, true)
  if ('error' in auth) return auth.error
  const { error } = await (createAdminClient() as any).rpc('revoke_location_device_tokens', {
    p_user_id: auth.user.id, p_device_id: companionDeviceId(auth.user.id),
  })
  return error ? reply({ error: 'Could not disconnect the tracker. Please retry.' }, 503) : reply({ ok: true })
}
