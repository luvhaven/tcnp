import { NextResponse } from 'next/server'
import webPush from 'web-push'
import { getChatCaller, chatError, CHAT_PRIVATE_HEADERS } from '@/lib/chat-server'
import { justSaved, NEW_ADDRESS_WAIT_MS, validPushEndpoint, validPushKey } from '@/lib/push-validation'
import { checkUserRateLimit } from '@/lib/security/rate-limit'

export const runtime = 'nodejs'
export async function GET() {
  const caller = await getChatCaller()
  if ('error' in caller) return caller.error
  const { data, error } = await caller.db.rpc('get_device_push_config')
  return NextResponse.json({ ready: !error && Boolean(data?.publicKey), publicKey: data?.publicKey ?? null, userId: caller.profile.id }, { headers: CHAT_PRIVATE_HEADERS })
}

type Caller = Exclude<Awaited<ReturnType<typeof getChatCaller>>, { error: unknown }>

/**
 * "Send test notification": one real push, through the push service, to the
 * device that asked. A 410 means this device is no longer registered, and the
 * page then connects it afresh and asks once more.
 */
async function sendTest(caller: Caller, endpoint: string) {
  if (!(await checkUserRateLimit(caller.profile.id, 'push-test', 6, 60_000)).success) return chatError('Please wait a minute before sending another test.', 429)
  const { data: config, error: configError } = await caller.db.rpc('get_device_push_config')
  if (configError || !config?.publicKey || !config?.privateKey) return chatError('Could not send a test just now. Please try again in a few minutes.', 503)
  const { data: device, error } = await caller.db.from('device_push_subscriptions').select('id,endpoint,p256dh,auth_key,updated_at').eq('endpoint', endpoint).eq('user_id', caller.profile.id).maybeSingle()
  if (error) return chatError('Could not send a test just now. Please try again in a few minutes.', 503)
  const gone = () => chatError('This device is no longer connected. Tap “Turn off on this device”, then Enable notifications.', 410)
  if (!device) return gone()
  const send = () => webPush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth_key } }, JSON.stringify({
      title: 'TCNP notifications are working',
      body: 'This is a test. TCNP updates will reach this device like this, even when the app is closed.',
      // `test`: sounds although TCNP is open in front, and is not counted on the app icon.
      test: true, tag: 'tcnp-device-test', targetUserId: caller.profile.id, url: '/settings',
    }), { vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }, TTL: 300, timeout: 8000, urgency: 'high' })
  const statusOf = (failure: unknown) => Number((failure as { statusCode?: number })?.statusCode || 0)
  try {
    // A push service can answer "gone" for an address it handed out seconds ago
    // (seen with Google, for up to ten seconds): an officer who tests straight
    // after enabling is given that time, and the device is not forgotten for it.
    const fresh = justSaved(device.updated_at)
    for (let attempt = 0; ; attempt++) {
      try { await send(); break }
      catch (failure) {
        const status = statusOf(failure)
        if (!fresh || (status !== 404 && status !== 410)) throw failure
        if (attempt === 3) throw Object.assign(new Error('not ready'), { statusCode: 503 })
        await new Promise(resolve => setTimeout(resolve, NEW_ADDRESS_WAIT_MS))
      }
    }
  } catch (failure) {
    const status = statusOf(failure)
    console.warn(`[push] Test notification was not accepted (${status || 'no answer'}).`)
    if (status !== 404 && status !== 410) return chatError('The notification service did not accept the test. Please try again in a few minutes.', 502)
    await caller.db.from('device_push_subscriptions').delete().eq('id', device.id)
    return gone()
  }
  return NextResponse.json({ ok: true }, { headers: CHAT_PRIVATE_HEADERS })
}

async function change(request: Request, remove: boolean) {
  // Cookie authentication is same-origin only; reject cross-site registration and deletion.
  if (request.headers.get('origin') !== new URL(request.url).origin) return chatError('Open TCNP to manage device notifications.', 403)
  const caller = await getChatCaller()
  if ('error' in caller) return caller.error
  // Per officer, not per address: everyone at one venue shares an address, and
  // at call time they kept each other from connecting.
  if (!(await checkUserRateLimit(caller.profile.id, 'push-device', 30, 60_000)).success) return chatError('Please wait before trying again.', 429)
  const body = await request.json().catch(() => null)
  if (!validPushEndpoint(body?.endpoint)) return chatError('Invalid notification subscription.', 400)
  if (remove) {
    const { error } = await caller.db.from('device_push_subscriptions').delete().eq('endpoint', body.endpoint).eq('user_id', caller.profile.id)
    return error ? chatError('Could not disconnect notifications. Please retry.', 503) : NextResponse.json({ ok: true }, { headers: CHAT_PRIVATE_HEADERS })
  }
  if (body.action === 'test') return sendTest(caller, body.endpoint)
  if (!validPushKey(body?.keys?.p256dh, 65) || !validPushKey(body?.keys?.auth, 16)) return chatError('Invalid notification keys.', 400)
  // getUser above validates the JWT before its session claim is used.
  const { data: { session } } = await caller.auth.auth.getSession()
  let sessionId: string | undefined
  try { sessionId = JSON.parse(Buffer.from(session!.access_token.split('.')[1], 'base64url').toString()).session_id } catch {}
  if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) return chatError('Sign in again to enable device notifications.', 401)
  const { data: existing, error: readError } = await caller.db.from('device_push_subscriptions').select('p256dh,auth_key').eq('endpoint', body.endpoint).maybeSingle()
  if (readError) return chatError('Device notifications are being set up. Please retry shortly.', 503)
  if (existing && (existing.p256dh !== body.keys.p256dh || existing.auth_key !== body.keys.auth)) return chatError('Refresh your device notification subscription.', 409)
  // This device says it was connected with this address before, yet the address
  // is gone here: the push service had stopped accepting it. Saving it again
  // would show "On" and deliver nothing, so the device must take a new one. It
  // sends that one without `relink`, so this can never repeat.
  if (body.relink === true && !existing) return chatError('Refresh your device notification subscription.', 409)
  const { error } = await caller.db.from('device_push_subscriptions').upsert({ endpoint: body.endpoint, user_id: caller.profile.id, session_id: sessionId, p256dh: body.keys.p256dh, auth_key: body.keys.auth, updated_at: new Date().toISOString() }, { onConflict: 'endpoint' })
  // The account id lets the device mark itself for this officer without another round trip.
  return error ? chatError('Could not enable device notifications. Please retry.', 503) : NextResponse.json({ ok: true, userId: caller.profile.id }, { headers: CHAT_PRIVATE_HEADERS })
}
export const POST = (request: Request) => change(request, false)
export const DELETE = (request: Request) => change(request, true)
