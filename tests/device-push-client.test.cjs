const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

/** Exercise the real client library against a simulated browser. */
function device(options = {}) {
  const tray = [], badges = []
  let made = 0
  const data = new Map(), storage = new Map(), calls = [], notifications = [], events = []
  const cache = { put: async (key, value) => data.set(key, await value.text()), match: async key => data.has(key) ? new Response(data.get(key)) : undefined, delete: async key => data.delete(key) }
  const caches = { open: async () => { if (options.storageBlocked) throw Error('Storage unavailable'); return cache } }
  let permission = options.permission || 'default', subscribed = null, registered = false, legacy = true, subscribeFailures = options.subscribeFailures || 0
  const makeSub = endpoint => ({ endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys: { p256dh: 'key', auth: 'auth' } }), unsubscribe: async () => { subscribed = null; return true } })
  const worker = { state: 'activated', addEventListener() {}, removeEventListener() {} }
  const reg = {
    scope: 'https://tcnp.vercel.app/notifications/', active: options.installing ? null : worker, installing: options.installing ? worker : null, update: async () => {},
    pushManager: {
      getSubscription: async () => subscribed,
      subscribe: async () => {
        calls.push('subscribe')
        if (options.subscribeNever) return new Promise(() => {})
        if (subscribeFailures-- > 0) throw Object.assign(new Error('Registration failed - push service error'), { name: 'AbortError' })
        subscribed = makeSub(`https://fcm.googleapis.com/new${made++ || ''}`); return subscribed
      },
    },
    showNotification: async (title, payload) => notifications.push({ title, ...payload }),
    getNotifications: async () => tray,
  }
  const oldReg = { scope: 'https://tcnp.vercel.app/', pushManager: { getSubscription: async () => legacy ? { endpoint: 'https://fcm.googleapis.com/old', unsubscribe: async () => { legacy = false; return true } } : null } }
  const serviceWorker = {
    register: async (script, opts) => {
      calls.push({ script, ...opts }); registered = true
      if (options.installing) setTimeout(() => { reg.active = worker; reg.installing = null }, 5)
      return reg
    },
    getRegistration: async path => path === '/notifications/' ? (registered ? reg : oldReg) : oldReg,
    getRegistrations: async () => registered ? [reg, oldReg] : [oldReg],
  }
  const Notification = { get permission() { return permission }, requestPermission() { calls.push('permission'); permission = options.deny ? 'denied' : 'granted'; return Promise.resolve(permission) } }
  let fetchFailures = options.fetchFailures || 0
  const fetch = async (_, opts) => {
    calls.push({ method: opts.method, body: opts.body })
    if (fetchFailures-- > 0) throw Object.assign(new Error('Fetch is aborted'), { name: 'AbortError' })
    const answer = opts.method === 'POST' && options.answer?.(JSON.parse(opts.body))
    if (answer) return Response.json({ error: answer.error }, { status: answer.status })
    if (options.postFails && opts.method === 'POST') return Response.json({ error: 'Try again shortly' }, { status: 400 })
    return Response.json(opts.method === 'GET' ? { ready: true, publicKey: Buffer.alloc(65, 1).toString('base64url'), userId: 'officer' } : { ok: true, userId: 'officer' })
  }
  const window = { isSecureContext: true, Notification, PushManager: function () {}, dispatchEvent: event => events.push(event.type), matchMedia: () => ({ matches: false }) }
  const navigator = { serviceWorker, userAgent: options.userAgent || 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', maxTouchPoints: 0, standalone: options.standalone, setAppBadge: async count => { badges.push(count) }, clearAppBadge: async () => { badges.push(0) } }
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/device-push.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    require: () => ({ hasNativeAlerts: () => false }), module: mod, exports: mod.exports, window, navigator, Notification, caches, fetch, document: { visibilityState: 'visible' },
    localStorage: { getItem: key => storage.has(key) ? storage.get(key) : null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)), clearTimeout, AbortController, Response, Uint8Array, URL, Event, atob,
  })
  return { api: mod.exports, failNext: count => { fetchFailures = count }, tray, badges, get endpoint() { return subscribed?.endpoint }, calls, notifications, data, storage, events, get legacy() { return legacy } }
}

test('Enable asks permission inside the tap, enrols, marks the account and stays connected across reloads', async () => {
  const d = device()
  const setup = d.api.enableDevicePush()
  assert.equal(d.calls[0], 'permission', 'browser permission must be requested synchronously within the tap')
  await setup
  const registration = d.calls.find(call => call.script)
  assert.equal(registration.script, '/notification-worker.js')
  assert.equal(registration.scope, '/notifications/')
  assert.equal(d.data.get('/__tcnp_push_owner__'), 'officer')
  assert.equal(await d.api.devicePushConnected(), true)
  assert.ok(d.events.includes('tcnp-push-change'))
  // Connected state is persisted, not held in memory.
  assert.match(d.storage.get('tcnp-device-push-state'), /fcm\.googleapis\.com\/new/)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(d.legacy, false, 'old root-worker subscription is retired')
  await d.api.sendDeviceNotificationTest()
  assert.deepEqual(JSON.parse(d.calls.at(-1).body), { action: 'test', endpoint: 'https://fcm.googleapis.com/new' })
  assert.equal(d.notifications.length, 0, 'the server sends the test; the page never shows one itself')
  await d.api.disconnectDevicePush()
  assert.equal(await d.api.devicePushConnected(), false)
  assert.equal(d.data.has('/__tcnp_push_owner__'), false)
  assert.equal(d.api.pushDisabled(), true)
})

test('an aborted or dropped request is retried instead of showing "Fetch is aborted"', async () => {
  const d = device({ fetchFailures: 2 })
  await d.api.enableDevicePush()
  assert.equal(await d.api.devicePushConnected(), true)
})

test('a flaky push service registration is retried once', async () => {
  const d = device({ subscribeFailures: 1 })
  await d.api.enableDevicePush()
  assert.equal(d.calls.filter(call => call === 'subscribe').length, 2)
  assert.equal(await d.api.devicePushConnected(), true)
})

test('first-time installation waits for the worker to activate', async () => {
  const d = device({ installing: true })
  await d.api.enableDevicePush()
  assert.equal(await d.api.devicePushConnected(), true)
})

test('permission refusal is actionable and does not register a worker or claim enabled', async () => {
  const d = device({ deny: true })
  await assert.rejects(d.api.enableDevicePush(), /blocked/)
  assert.equal(d.calls.some(call => call.script), false)
  assert.equal(await d.api.devicePushConnected(), false)
})

test('iPhone Safari outside the Home Screen app gets install guidance, not a failure', async () => {
  const d = device({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1' })
  assert.equal(d.api.pushSupport(), 'ios-install')
  await assert.rejects(d.api.enableDevicePush(), /Add to Home Screen/)
  assert.equal(d.calls.includes('permission'), false)
  const installed = device({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: true })
  assert.equal(installed.api.pushSupport(), 'supported')
})

test('server rejection never produces a connected marker', async () => {
  const d = device({ postFails: true })
  await assert.rejects(d.api.enableDevicePush(), /Try again shortly/)
  assert.equal(d.data.has('/__tcnp_push_owner__'), false)
  assert.equal(await d.api.devicePushConnected(), false)
})

test('blocked site storage does not stop a device from enrolling', async () => {
  const d = device({ storageBlocked: true })
  await d.api.enableDevicePush()
  assert.equal(await d.api.devicePushConnected(), true)
})

test('a stalled push service fails with a clear message and can be retried', async () => {
  const d = device({ subscribeNever: true })
  await assert.rejects(d.api.enableDevicePush(), /Could not reach the device notification service/)
  assert.equal(await d.api.devicePushConnected(), false)
})

test('logout during setup cancels enrolment', async () => {
  const d = device({ installing: true })
  const connecting = d.api.enableDevicePush()
  await d.api.disconnectDevicePush(false)
  await assert.rejects(connecting, /cancelled/)
  assert.equal(d.data.has('/__tcnp_push_owner__'), false)
  assert.equal(await d.api.devicePushConnected(), false)
})

test('an already-allowed device re-links silently without a prompt', async () => {
  const d = device({ permission: 'granted' })
  assert.equal(await d.api.resumeDevicePush(), true)
  assert.equal(d.calls.includes('permission'), false)
  assert.equal(await d.api.devicePushConnected(), true)
})

const posts = d => d.calls.filter(call => call.method === 'POST').map(call => JSON.parse(call.body))

test('a device whose address the push service dropped takes a new one by itself, once', async () => {
  let known = new Set()
  const d = device({ permission: 'granted', answer: body => {
    if (body.relink && !known.has(body.endpoint)) return { status: 409, error: 'Refresh' }
    known.add(body.endpoint)
  } })
  await d.api.enableDevicePush()
  assert.equal(posts(d)[0].relink, undefined, 'a first connection is not a relink')
  await d.api.enableDevicePush()
  assert.equal(posts(d)[1].relink, true); assert.equal(d.endpoint, 'https://fcm.googleapis.com/new', 'still registered: nothing changes')
  known = new Set()
  await d.api.enableDevicePush()
  assert.deepEqual(posts(d).slice(2).map(body => [body.endpoint, body.relink]), [['https://fcm.googleapis.com/new', true], ['https://fcm.googleapis.com/new1', undefined]])
  assert.match(d.storage.get('tcnp-device-push-state'), /new1/)
  assert.equal(await d.api.devicePushConnected(), true)
})

test('a test on a device the server no longer knows connects it afresh and tests that', async () => {
  const dead = 'https://fcm.googleapis.com/new'
  const d = device({ answer: body => body.action === 'test' && body.endpoint === dead ? { status: 410, error: 'No longer connected' } : undefined })
  await d.api.enableDevicePush()
  await d.api.sendDeviceNotificationTest()
  assert.deepEqual(posts(d).filter(body => body.action === 'test').map(body => body.endpoint), [dead, `${dead}1`])
})

test('a failed test is reported, never shown as sent', async () => {
  const d = device({ answer: body => body.action === 'test' ? { status: 502, error: 'The notification service did not accept the test.' } : undefined })
  await assert.rejects(d.api.sendDeviceNotificationTest(), /Enable device notifications first/)
  await d.api.enableDevicePush()
  await assert.rejects(d.api.sendDeviceNotificationTest(), /did not accept the test/)
  const offline = device()
  await offline.api.enableDevicePush()
  offline.failNext(1)
  await assert.rejects(offline.api.sendDeviceNotificationTest(), /no test was sent\. Please try again in a moment\.$/)
  assert.equal(posts(offline).filter(body => body.action === 'test').length, 1)
  assert.equal(offline.notifications.length + d.notifications.length, 0)
})

test('read alerts are closed by name and the others stay', async () => {
  const d = device()
  await d.api.enableDevicePush()
  const closed = []
  for (const tag of ['tcnp-one', 'tcnp-two', 'chat-three']) d.tray.push({ tag, close: () => closed.push(tag) })
  await d.api.closeDeviceNotifications(['tcnp-one', 'chat-three'])
  assert.deepEqual(closed, ['tcnp-one', 'chat-three'])
})

test('the alert that opened TCNP is handed over once, and an old one not at all', async () => {
  const d = device()
  const note = at => d.data.set('/__tcnp_push_opened__', JSON.stringify({ id: 'notice', at }))
  assert.equal(await d.api.takeOpenedNotification(), null)
  note(Date.now())
  assert.equal(await d.api.takeOpenedNotification(), 'notice')
  assert.equal(await d.api.takeOpenedNotification(), null)
  note(Date.now() - 60 * 60_000)
  assert.equal(await d.api.takeOpenedNotification(), null)
})

test('signing out clears the number on the app icon; turning alerts off on a device does not', async () => {
  const d = device()
  await d.api.enableDevicePush()
  await d.api.syncAppBadge(4)
  await d.api.disconnectDevicePush()
  assert.deepEqual(d.badges, [4])
  await d.api.disconnectDevicePush(false)
  assert.deepEqual(d.badges, [4, 0])
})
