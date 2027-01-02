import { timingSafeEqual } from 'node:crypto'
import webPush from 'web-push'
import { createAdminClient } from '@/lib/supabase/admin'
import { justSaved, validPushEndpoint, safeNotificationUrl } from '@/lib/push-validation'
import { resolveNotificationRoute, describeNotificationForDevice, notificationOfficerIds, pushUrgency } from '@/lib/notification-route'

export const runtime = 'nodejs'
export const maxDuration = 60
export async function POST(request: Request) {
  const db = createAdminClient() as any
  const { data: config, error } = await db.rpc('get_device_push_config')
  const supplied = Buffer.from(request.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${config?.dispatchSecret || ''}`)
  if (error || !config?.dispatchSecret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response('Unauthorized', { status: 401 })
  const { data: jobs, error: claimError } = await db.rpc('claim_notification_push', { batch_size: 25 })
  if (claimError) return new Response('Retry later', { status: 503 })
  let sent = 0
  const gone: Record<string, number> = {}
  // Who each notification is about, so the device can say whose location is
  // offline or which duty officer reported. One small lookup per officer per
  // run; a notice going to many devices reuses it. A failed lookup only means
  // the device shows the wording without a name.
  const nameOf = new Map<string, Promise<string | null>>()
  const officerName = (id: string) => {
    let pending = nameOf.get(id)
    if (!pending) {
      pending = Promise.resolve(db.from('users').select('full_name').eq('id', id).maybeSingle())
        .then(({ data }: any) => (typeof data?.full_name === 'string' ? data.full_name : null), () => null)
      nameOf.set(id, pending)
    }
    return pending
  }
  // An open page also shows an answer in chat, under this name: with the same
  // one here the two replace each other, and the officer is alerted once.
  const pushTag = (notice: any) => notice.metadata?.kind === 'reply' && typeof notice.metadata.message_id === 'string'
    ? `chat-${notice.metadata.message_id}` : `tcnp-${notice.id}`
  async function deliver(job: any) {
    let delivered = false, code: string | null = null, retry: number | null = null
    const { data: sub, error: subError } = await db.from('device_push_subscriptions').select('*').eq('id', job.subscription_id).maybeSingle()
    const { data: notice, error: noticeError } = await db.from('notifications').select('id,user_id,title,type,metadata,journey_id').eq('id', job.notification_id).maybeSingle()
    const { data: user, error: userError } = sub ? await db.from('users').select('is_active,activation_status').eq('id', sub.user_id).maybeSingle() : { data: null, error: null }
    if (subError || noticeError || userError) { code = 'lookup_failed'; retry = 60 }
    else if (!sub || !notice || sub.user_id !== notice.user_id || !user?.is_active || user.activation_status !== 'active' || !validPushEndpoint(sub.endpoint)) code = 'recipient_unavailable'
    else {
      try {
        const about = notificationOfficerIds(notice as any)
        const names = await Promise.all(about.ids.map(officerName))
        await webPush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } }, JSON.stringify({
          // What happened, who it is about and what to do, derived from type/kind
          // and the officer's name only: never the stored title or message,
          // which can name a Papa.
          ...describeNotificationForDevice(notice as any, { names, total: about.total }), tag: pushTag(notice), targetUserId: sub.user_id,
          notificationId: notice.id, critical: notice.type === 'broken_arrow',
          url: safeNotificationUrl(resolveNotificationRoute(notice as any) ?? (typeof notice.metadata?.url === 'string' ? notice.metadata.url : '/dashboard')),
        }), { vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }, TTL: 86400, timeout: 5000, urgency: pushUrgency(notice as any) })
        delivered = true; sent++
      } catch (error: any) {
        const status = Number(error?.statusCode || 0)
        code = status ? `push_${status}` : 'network_failure'
        // A push service can answer "gone" for an address it handed out seconds
        // ago (seen with Google, for up to ten seconds). One just saved is tried
        // again, not forgotten.
        if ((status === 404 || status === 410) && justSaved(sub.updated_at)) retry = 30
        else if (status === 404 || status === 410) {
          gone[status] = (gone[status] ?? 0) + 1
          await db.from('device_push_subscriptions').delete().eq('id', sub.id)
        } else if (!status || status === 429 || status >= 500) retry = Math.min(3600, 30 * 2 ** job.attempts)
      }
    }
    await db.rpc('settle_notification_push', { job_id: job.id, delivery_lease: job.lease_id, delivered, error_code: code, retry_seconds: retry })
  }
  // Five bounded batches fit the dispatch lease and serverless execution window.
  for (let offset = 0; offset < (jobs?.length || 0); offset += 5) await Promise.all(jobs.slice(offset, offset + 5).map(deliver))
  // The device row takes its delivery record with it, so this line is the only
  // trace of how often phones drop off. Counts only, never whose or which.
  if (Object.keys(gone).length) console.warn(`[push] Devices no longer registered with their push service: ${Object.entries(gone).map(([status, count]) => `${count} (${status})`).join(', ')}.`)
  return Response.json({ processed: jobs?.length || 0, sent }, { headers: { 'Cache-Control': 'no-store' } })
}
