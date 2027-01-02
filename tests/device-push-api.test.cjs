const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { timingSafeEqual } = require('node:crypto')
function load(file, imports, log = console) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, { module: mod, exports: mod.exports, require: name => imports[name], Buffer, URL, Response, setTimeout, console: log })
  return mod.exports
}
const json = (data, options) => Response.json(data, options)
const key = size => Buffer.alloc(size).toString('base64url')
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/one', keys: { p256dh: key(65), auth: key(16) } }
const request = (body = subscription, origin = 'https://tcnp.vercel.app') => new Request('https://tcnp.vercel.app/api/notifications/devices', { method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
test('device enrollment validates account, origin, endpoint, keys and session ownership', async () => {
  const writes = []
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }), upsert: async value => { writes.push(value); return {} } }) }
  const profile = { id: 'signed-in-officer' }
  let caller = { db, profile, auth: { auth: { getSession: async () => ({ data: { session: { access_token: `a.${Buffer.from(JSON.stringify({ session_id: '10000000-0000-4000-8000-000000000004' })).toString('base64url')}.c` } } }) } } }
  const validation = load('lib/push-validation.ts', {})
  const route = load('app/api/notifications/devices/route.ts', {
    'next/server': { NextResponse: { json } }, '@/lib/chat-server': { getChatCaller: async () => caller, chatError: (error, status) => json({ error }, { status }), CHAT_PRIVATE_HEADERS: { 'Cache-Control': 'private, no-store' } },
    '@/lib/push-validation': validation, '@/lib/security/rate-limit': { checkUserRateLimit: async () => ({ success: true }) }, 'web-push': {},
  })
  assert.equal((await route.POST(request(subscription, 'https://attacker.example'))).status, 403)
  assert.equal((await route.POST(request({ ...subscription, endpoint: 'https://127.0.0.1/' }))).status, 400)
  assert.equal((await route.POST(request({ ...subscription, keys: { auth: 'bad', p256dh: 'bad' } }))).status, 400)
  assert.equal(writes.length, 0)
  const result = await route.POST(request({ ...subscription, user_id: 'forged-officer' }))
  assert.equal(result.status, 200); assert.equal(writes[0].user_id, profile.id)
  assert.equal(writes[0].session_id, '10000000-0000-4000-8000-000000000004')
  caller = { error: json({ error: 'Sign in' }, { status: 401 }) }
  assert.equal((await route.POST(request())).status, 401)
})
test('public device config never includes private signing key or dispatcher token', async () => {
  const route = load('app/api/notifications/devices/route.ts', {
    'next/server': { NextResponse: { json } }, '@/lib/chat-server': { getChatCaller: async () => ({ profile: { id: 'officer' }, db: { rpc: async () => ({ data: { publicKey: 'public', privateKey: 'secret', dispatchSecret: 'token' } }) } }), CHAT_PRIVATE_HEADERS: { 'Cache-Control': 'private, no-store' } },
    '@/lib/push-validation': {}, '@/lib/security/rate-limit': {}, 'web-push': {},
  })
  const response = await route.GET()
  assert.deepEqual(await response.json(), { ready: true, publicKey: 'public', userId: 'officer' })
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
})
/** The real devices route over one table of devices, signed in as `officer`. */
function devices({ rows = [], limited = [], config = { publicKey: 'public', privateKey: 'private', subject: 'https://tcnp.vercel.app' }, readFails = false, pushAnswer } = {}) {
  const limits = [], sent = [], logged = []
  const session = `a.${Buffer.from(JSON.stringify({ session_id: '10000000-0000-4000-8000-000000000004' })).toString('base64url')}.c`
  const db = {
    rpc: async () => ({ data: config }),
    from: () => ({
      select: () => { const where = {}; const chain = { eq: (k, v) => { where[k] = v; return chain }, maybeSingle: async () => readFails ? { data: null, error: { message: 'down' } } : { data: rows.find(row => Object.entries(where).every(([k, v]) => row[k] === v)) ?? null, error: null } }; return chain },
      delete: () => ({ eq: async (k, v) => { rows = rows.filter(row => row[k] !== v); return {} } }),
      upsert: async value => { rows = [...rows.filter(row => row.endpoint !== value.endpoint), { id: 'new', ...value }]; return {} },
    }),
  }
  const route = load('app/api/notifications/devices/route.ts', {
    'next/server': { NextResponse: { json } },
    '@/lib/chat-server': { getChatCaller: async () => ({ db, profile: { id: 'officer' }, auth: { auth: { getSession: async () => ({ data: { session: { access_token: session } } }) } } }), chatError: (error, status) => json({ error }, { status }), CHAT_PRIVATE_HEADERS: { 'Cache-Control': 'private, no-store' } },
    '@/lib/push-validation': new Proxy(load('lib/push-validation.ts', {}), { get: (target, name) => name === 'NEW_ADDRESS_WAIT_MS' ? 5 : target[name] }),
    '@/lib/security/rate-limit': { checkUserRateLimit: async (userId, name) => { limits.push([userId, name]); return { success: !limited.includes(name) } } },
    'web-push': { sendNotification: async (to, payload, options) => { sent.push({ to, payload: JSON.parse(payload), options }); const answer = typeof pushAnswer === 'function' ? pushAnswer(sent.length) : pushAnswer; if (answer) throw answer } },
  }, { ...console, warn: line => logged.push(line), error: line => logged.push(line) })
  return { route, limits, sent, logged, get rows() { return rows } }
}
const mine = { id: 'device', user_id: 'officer', endpoint: subscription.endpoint, p256dh: key(65), auth_key: key(16) }
const ask = { action: 'test', endpoint: subscription.endpoint }

test('the limit on connecting a device is each officer\'s own, not shared by a venue\'s address', async () => {
  const app = devices({ limited: ['push-device'] })
  assert.equal((await app.route.POST(request())).status, 429)
  assert.deepEqual(app.limits, [['officer', 'push-device']])
})

test('a dead address is not saved again: the device is asked for a new one, and that one is saved', async () => {
  const app = devices()
  assert.equal((await app.route.POST(request({ ...subscription, relink: true }))).status, 409)
  assert.equal(app.rows.length, 0)
  const fresh = { ...subscription, endpoint: 'https://fcm.googleapis.com/fcm/send/two' }
  assert.equal((await app.route.POST(request(fresh))).status, 200)
  // Still registered here: linking again is the ordinary daily case. A page
  // from the version before sends no mark and is treated as it always was.
  assert.equal((await app.route.POST(request({ ...fresh, relink: true }))).status, 200)
  assert.equal((await devices().route.POST(request())).status, 200)
})

test('a test is one real push to the device that asked, heard with TCNP open and marked as a test', async () => {
  const app = devices({ rows: [mine] })
  assert.equal((await app.route.POST(request(ask))).status, 200)
  assert.equal(app.sent.length, 1)
  assert.equal(app.sent[0].to.endpoint, subscription.endpoint)
  assert.equal(app.sent[0].payload.test, true)
  assert.equal(app.sent[0].payload.targetUserId, 'officer')
  assert.equal(app.sent[0].options.urgency, 'high')
  assert.ok(app.limits.some(([user, name]) => user === 'officer' && name === 'push-test'))
  assert.equal(app.rows.length, 1)
})

test('a test that was not sent says so', async () => {
  const status = async options => { const app = devices(options); const answer = await app.route.POST(request(ask)); return { app, status: answer.status, text: (await answer.json()).error } }
  assert.equal((await status({ rows: [mine], limited: ['push-test'] })).status, 429)
  assert.equal((await status({ rows: [mine], config: null })).status, 503)
  assert.equal((await status({ rows: [mine], readFails: true })).status, 503)
  const other = await status({ rows: [{ ...mine, user_id: 'someone-else' }] })
  assert.equal(other.status, 410); assert.equal(other.app.sent.length, 0); assert.equal(other.app.rows.length, 1)
  const refused = await status({ rows: [mine], pushAnswer: { statusCode: 500, endpoint: subscription.endpoint } })
  assert.equal(refused.status, 502); assert.equal(refused.app.rows.length, 1)
  const gone = await status({ rows: [mine], pushAnswer: { statusCode: 410, endpoint: subscription.endpoint } })
  assert.equal(gone.status, 410); assert.equal(gone.app.rows.length, 0, 'the dead address is forgotten')
  assert.equal([...refused.app.logged, ...gone.app.logged].join(' ').includes('fcm.googleapis.com'), false)
  assert.equal(gone.app.logged.length, 1)
  // Google can refuse an address it handed out seconds ago. One just saved is
  // tried again, and never forgotten for it.
  const fresh = { ...mine, updated_at: new Date().toISOString() }, refuse = { statusCode: 410, endpoint: subscription.endpoint }
  const soon = await status({ rows: [fresh], pushAnswer: n => n < 3 ? refuse : null })
  assert.equal(soon.status, 200); assert.equal(soon.app.sent.length, 3); assert.equal(soon.app.rows.length, 1)
  const never = await status({ rows: [fresh], pushAnswer: refuse })
  assert.equal(never.status, 502); assert.equal(never.app.sent.length, 4); assert.equal(never.app.rows.length, 1, 'kept: it may only be early')
  const old = await status({ rows: [{ ...mine, updated_at: new Date(Date.now() - 10 * 60_000).toISOString() }], pushAnswer: refuse })
  assert.equal(old.status, 410); assert.equal(old.app.sent.length, 1); assert.equal(old.app.rows.length, 0)
})

test('dispatcher requires secret, sends generic payload, and expires rejected subscriptions', async () => {
  let extra = {}
  const calls = [], sent = [], deleted = [], logged = []
  const config = { dispatchSecret: 'valid-secret', publicKey: 'public', privateKey: 'private', subject: 'https://tcnp.vercel.app' }
  const db = {
    rpc: async (name, args) => { calls.push({ name, args }); return { data: name === 'get_device_push_config' ? config : name === 'claim_notification_push' ? [{ id: 'job', lease_id: 'lease', notification_id: 'notice', subscription_id: 'device', attempts: 1 }] : null } },
    from: table => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'device_push_subscriptions' ? { id: 'device', user_id: 'officer', ...subscription, p256dh: key(65), auth_key: key(16), updated_at: savedAt } : table === 'notifications' ? { id: 'notice', user_id: 'officer', title: 'Sensitive name', metadata: { ...extra, url: '/chat?programId=program' } } : { is_active: true, activation_status: 'active' } }) }) }), delete: () => ({ eq: async (_, id) => { deleted.push(id); return {} } }) }),
  }
  let expired = false, savedAt = '2026-12-01T00:00:00Z'
  const route = load('app/api/notifications/dispatch/route.ts', {
    'node:crypto': { timingSafeEqual }, '@/lib/supabase/admin': { createAdminClient: () => db }, '@/lib/push-validation': load('lib/push-validation.ts', {}),
    '@/lib/notification-route': load('lib/notification-route.ts', {}),
    'web-push': { sendNotification: async (_, payload) => { sent.push(JSON.parse(payload)); if (expired) throw { statusCode: 410 } } },
  }, { ...console, warn: line => logged.push(line) })
  const req = token => new Request('https://tcnp.vercel.app/api/notifications/dispatch', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
  assert.equal((await route.POST(req('wrong'))).status, 401)
  assert.equal(calls.some(call => call.name === 'claim_notification_push'), false)
  assert.equal((await route.POST(req('valid-secret'))).status, 200)
  // Describes the kind of event and the action, without the stored title.
  assert.equal(sent[0].title, 'Chat update'); assert.match(sent[0].body, /read and reply/)
  assert.equal(JSON.stringify(sent[0]).includes('Sensitive name'), false)
  assert.equal(sent[0].url, '/chat?programId=program')
  assert.equal(sent[0].tag, 'tcnp-notice')
  extra = { kind: 'reply', message_id: 'message-one' }
  await route.POST(req('valid-secret'))
  assert.equal(sent[1].tag, 'chat-message-one', 'the name the open page uses, so an answer alerts once')
  extra = {}
  assert.deepEqual(logged, [])
  expired = true
  await route.POST(req('valid-secret'))
  assert.deepEqual(deleted, ['device'])
  assert.deepEqual(logged, ['[push] Devices no longer registered with their push service: 1 (410).'], 'counts only: no address, no officer')
  assert.equal(calls.filter(call => call.name === 'settle_notification_push').at(-1).args.retry_seconds, null)
  // Saved a moment ago: Google may only be early with its "gone". Tried again, and kept.
  savedAt = new Date().toISOString(); deleted.length = 0; logged.length = 0
  await route.POST(req('valid-secret'))
  assert.deepEqual([deleted, logged], [[], []])
  assert.equal(calls.filter(call => call.name === 'settle_notification_push').at(-1).args.retry_seconds, 30)
})
