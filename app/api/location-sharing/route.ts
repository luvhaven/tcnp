import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { checkUserRateLimit } from '@/lib/security/rate-limit'

const headers = { 'Cache-Control': 'private, no-store' }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers })
async function caller() {
  const db = await createClient()
  const { data: { user }, error } = await db.auth.getUser()
  if (error && isServerFault(error)) return { error: reply({ error: ACCESS_NOT_CHECKED }, 503) }
  if (error || !user) return { error: reply({ error: 'Sign in to manage your location sharing.' }, 401) }
  return { db: db as any, user }
}
// Kept for apps still running older code; current apps read the status from
// Supabase directly (lib/location-toggle.ts) so the check costs no Vercel call.
export async function GET() {
  const auth = await caller()
  if ('error' in auth) return auth.error
  const { data, error } = await auth.db.rpc('location_sharing_is_enabled', { target_user_id: auth.user.id })
  return error ? reply({ error: 'Could not check location sharing. Please retry.' }, 503) : reply({ enabled: data === true, userId: auth.user.id })
}
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return reply({ error: 'Open TCNP to manage location sharing.' }, 403)
  const auth = await caller()
  if ('error' in auth) return auth.error
  const body = await request.json().catch(() => null)
  if (typeof body?.enabled !== 'boolean') return reply({ error: 'Choose whether to share your location.' }, 400)
  // Counted per officer, as those on one Wi-Fi share an address. Turning
  // sharing off is a privacy choice and is never limited.
  if (body.enabled && !(await checkUserRateLimit(auth.user.id, 'location-sharing', 40, 60_000)).success) return reply({ error: 'Please wait a moment before trying again.' }, 429)
  if (body.userId && body.userId !== auth.user.id) return reply({ error: 'Your signed-in account changed. Please retry.' }, 409)
  const { data, error } = await auth.db.rpc('set_location_sharing', { sharing_enabled: body.enabled })
  return error ? reply({ error: 'Could not update location sharing on the server. Please retry.' }, 503) : reply({ enabled: data === true, userId: auth.user.id })
}
