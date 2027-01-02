// The Android app's own push: what the phone code answers, how the pages use
// it in place of the browser's, and that older apps notice nothing. Delivery
// itself is proved on a virtual phone (mobile/e2e/push.mjs).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
function load(source, imports, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    module: mod, exports: mod.exports, Response, URL, console, setTimeout, clearTimeout, AbortController, Event, CustomEvent, ...globals,
    require: name => { if (name in imports) return imports[name]; throw new Error(`not expected: ${name}`) },
  })
  return mod.exports
}
const until = async check => { for (let i = 0; i < 600 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(check()) }
const KEY = Buffer.alloc(65, 1).toString('base64url')

// ── The phone ────────────────────────────────────────────────────────────────
function phone({ os = 'android', version = 34, allowed = false, answers = ['granted'], installed = true, fails = false } = {}) {
  const state = { allowed, asked: 0, settings: 0, calls: [], made: 0, device: null }
  const native = {
    allowed: () => state.allowed, prepare: () => state.calls.push('prepare'), current: () => state.device,
    subscribe: async key => { state.calls.push(['subscribe', key]); if (fails) throw new Error('native words'); return state.device = { endpoint: `https://fcm.googleapis.com/fcm/send/${++state.made}`, keys: { p256dh: 'p', auth: 'a' } } },
    unsubscribe: async () => { state.device = null }, setOwner: owner => { state.owner = owner }, setQuiet: quiet => { state.quiet = quiet }, setListening: on => { state.listening = on },
    close: tags => state.calls.push(['close', plain(tags)]), closeAll: () => state.calls.push('closeAll'), takeOpened: () => null, addListener: () => ({ remove() {} }),
  }
  const api = load('mobile/src/alerts.ts', {
    'react-native': {
      Platform: { OS: os, Version: version }, Linking: { openSettings: async () => { state.settings++ } },
      PermissionsAndroid: { request: async () => { state.asked++; const answer = answers.shift(); state.allowed = answer === 'granted'; return answer } },
    },
    expo: { requireOptionalNativeModule: () => installed ? native : null },
  })
  return Object.assign(state, { api })
}

test('the phone asks for permission, then points at its Settings, and never asks an old Android', async () => {
  const p = phone({ answers: ['denied', 'never_ask_again'] })
  assert.equal(p.api.getAlertPermission(), 'undetermined')
  assert.equal(await p.api.enableAlerts(), 'undetermined'); assert.equal(p.settings, 0)
  assert.equal(await p.api.enableAlerts(), 'denied'); assert.equal(p.settings, 1)
  assert.equal(await p.api.enableAlerts(), 'denied'); assert.equal(p.asked, 2); assert.equal(p.settings, 2)
  const yes = phone()
  assert.equal(await yes.api.enableAlerts(), 'granted'); assert.equal(yes.calls[0], 'prepare')
  const old = phone({ version: 31 })
  assert.equal(old.api.getAlertPermission(), 'denied'); await old.api.enableAlerts(); assert.equal(old.asked, 0); assert.equal(old.settings, 1)
})

test('only a real server key and real tags reach the phone', async () => {
  const p = phone({ allowed: true })
  for (const key of [undefined, 5, 'short', `${KEY}!`]) await assert.rejects(p.api.subscribe(key))
  assert.match((await p.api.subscribe(KEY)).endpoint, /^https:\/\/fcm/)
  p.api.closeAlerts(['tcnp-a', 7, null]); p.api.closeAlerts('tcnp-b')
  assert.deepEqual(p.calls.at(-1), ['close', ['tcnp-a']])
  p.api.setAlertOptions({ owner: 5, quiet: 'yes' }); assert.equal(p.owner, undefined); assert.equal(p.quiet, undefined)
  p.api.setAlertOptions({ owner: 'officer' }); p.api.setAlertOptions({ quiet: true }); assert.equal(p.owner, 'officer'); assert.equal(p.quiet, true)
  p.api.setAlertOptions({ owner: null }); assert.equal(p.owner, null)
  await p.api.unsubscribe(); assert.equal(p.calls.at(-1), 'closeAll')
  await assert.rejects(phone({ allowed: true, fails: true }).api.subscribe(KEY), /Google Play services/)
})

test('the phone sounds alerts itself until a signed-in page is up, and again once it is gone', () => {
  const p = phone(); p.api.setPageListening(true); assert.equal(p.listening, true)
  const app = fs.readFileSync('mobile/App.tsx', 'utf8')
  assert.match(app, /case 'alert:opened':[^]{0,160}setPageListening\(true\)/)
  assert.match(app, /setPageListening\(false\) \}, \[failed, attempt\]\)/)
  assert.match(app, /onRenderProcessGone=\{\(\) => \{ setPageListening\(false\)/)
  assert.match(app, /case 'alert:listening':[^]{0,140}if \(message\.on === false\) setPageListening\(false\)/)
  assert.match(fs.readFileSync('mobile/modules/tcnp-push/android/src/main/java/com/tcnp/push/TcnpPushModule.kt', 'utf8'), /inFront\(\) = listening &&/)
})

test('without the module, as on iPhone, the app starts and says it has no alerts', () => {
  for (const options of [{ os: 'ios' }, { installed: false }]) {
    const p = phone(options)
    assert.equal(p.api.ALERTS_SUPPORTED, false)
    p.api.setPageListening(true); p.api.closeAlerts(['tcnp-a']); p.api.subscribeToAlerts({})(); assert.equal(p.api.takeOpenedAlert(), null)
    assert.throws(() => p.api.getAlertPermission(), /update the app/)
  }
})

test('what the app is built from', () => {
  const at = 'mobile/modules/tcnp-push', read = file => fs.readFileSync(`${at}/${file}`, 'utf8')
  const manifest = read('android/src/main/AndroidManifest.xml')
  assert.match(manifest, /android:name="\.PushReceiver" android:exported="false"/)
  assert.equal(JSON.parse(read('expo-module.config.json')).android.modules[0], 'com.tcnp.push.TcnpPushModule')
  assert.ok(fs.existsSync(`${at}/android/src/main/res/drawable-xxxhdpi/tcnp_notification.png`))
  // The page and the server tag alerts; the phone must close by the same tag.
  assert.match(read('android/src/main/java/com/tcnp/push/PushAlerts.kt'), /manager\.notify\(tag, 0, notification\)/)
  assert.match(read('android/src/main/java/com/tcnp/push/TcnpPushModule.kt'), /manager\.cancel\(it, 0\)/)
  // Expo finds the tap catcher by its file name and this import; without either no tap would open anything.
  assert.match(read('android/src/main/java/com/tcnp/push/TcnpPushPackage.kt'), /import expo\.modules\.core\.interfaces\.Package\r?\n[^]*class TcnpPushPackage : Package/)
  const { expo } = JSON.parse(fs.readFileSync('mobile/app.json', 'utf8'))
  assert.equal(expo.android.package, 'com.tcnp.central'); assert.equal(expo.version, '1.0.3'); assert.equal(expo.android.versionCode, 4)
})

// ── The pages ────────────────────────────────────────────────────────────────
function pages({ alerts = true, permission = 'undetermined', answer = 'granted', post = () => null, offline = false } = {}) {
  const sent = [], requests = [], storage = new Map(), win = new EventTarget()
  const ctx = { permission, device: null, made: 0, opened: null, owner: undefined, offline }
  win.__TCNP_NATIVE__ = { version: '1.0.3', ...(alerts && { alerts: true }) }
  win.isSecureContext = true
  const reply = message => setTimeout(() => win.__tcnpNativeReceive?.(JSON.stringify(message)), 0)
  win.ReactNativeWebView = { postMessage(raw) {
    const { id, ...message } = JSON.parse(raw); sent.push(message)
    const say = payload => id && reply({ id, ...payload })
    switch (message.type) {
      case 'alert:status': return say({ permission: ctx.permission })
      case 'alert:enable': ctx.permission = answer; return say({ permission: answer })
      case 'alert:subscribe': ctx.device ??= { endpoint: `https://fcm.googleapis.com/fcm/send/${++ctx.made}`, keys: { p256dh: 'p', auth: 'a' } }; return say({ device: ctx.device })
      case 'alert:device': return say({ device: ctx.device })
      case 'alert:unsubscribe': ctx.device = null; ctx.owner = null; return say({ device: null })
      case 'alert:options': if ('owner' in message) ctx.owner = message.owner; if ('quiet' in message) ctx.quiet = message.quiet; return say({ saved: true })
      case 'alert:opened': say({ alert: ctx.opened }); ctx.opened = null
    }
  } }
  const fetch = async (_, options) => {
    const body = options.body && JSON.parse(options.body)
    requests.push([options.method, body])
    if (ctx.offline) throw new Error('offline')
    const status = options.method === 'POST' ? post(body, requests) : null
    return status ? Response.json({ error: 'no' }, { status }) : Response.json({ ready: true, publicKey: KEY, ok: true, userId: 'officer' })
  }
  const globals = {
    window: win, navigator: { userAgent: 'Android', serviceWorker: { getRegistration: () => assert.fail('the app has no worker') } }, document: { visibilityState: 'visible' }, fetch,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, ms >= 20_000 ? 2000 : 10)), atob,
  }
  const bridge = load('lib/native-shell.ts', {}, globals)
  return Object.assign(ctx, { bridge, push: load('lib/device-push.ts', { '@/lib/native-shell': bridge }, globals), sent, requests, reply, win, storage })
}

test('Enable in the app asks the phone, then registers it with the server like any browser', async () => {
  const p = pages()
  assert.equal(p.push.pushSupport(), 'supported')
  assert.equal(await p.push.devicePushConnected(), false)
  await p.push.enableDevicePush()
  assert.deepEqual(plain(p.requests.find(([method]) => method === 'POST')), ['POST', { endpoint: 'https://fcm.googleapis.com/fcm/send/1', keys: { p256dh: 'p', auth: 'a' } }])
  assert.equal(p.owner, 'officer', 'the phone knows whose alerts to show')
  assert.equal(await p.push.devicePushConnected(), true)
  await p.push.sendDeviceNotificationTest()
  assert.deepEqual(plain(p.requests.at(-1)), ['POST', { action: 'test', endpoint: 'https://fcm.googleapis.com/fcm/send/1' }])
  await p.push.closeDeviceNotifications(['tcnp-a', 'chat-b'])
  assert.deepEqual(plain(p.sent.at(-1)), { type: 'alert:close', tags: ['tcnp-a', 'chat-b'] })
  await p.push.syncPushFeedback({ vibration: false, sound: false }); assert.equal(p.quiet, true)
  await p.push.syncPushFeedback({ vibration: false, sound: true }); assert.equal(p.quiet, false)
})

test('a refusal is explained with the phone’s own Settings, and nothing is registered', async () => {
  const p = pages({ answer: 'denied' })
  await assert.rejects(p.push.enableDevicePush(), /Settings → Apps → TCNP Central → Notifications/)
  assert.equal(p.requests.length, 0)
  assert.equal(await p.push.resumeDevicePush(), false)
})

test('a dead address is replaced, and a phone Android already allows is connected without a question', async () => {
  const p = pages({ permission: 'granted', post: (body, all) => body.relink ? 409 : null })
  assert.equal(await p.push.resumeDevicePush(), true)
  assert.equal(await p.push.resumeDevicePush(), true)
  assert.equal(p.device.endpoint, 'https://fcm.googleapis.com/fcm/send/2')
  assert.equal(p.sent.some(message => message.type === 'alert:enable'), false)
  assert.equal(await p.push.devicePushConnected(), true)
})

test('signing out stops alerts on the phone first, even with no connection', async () => {
  const p = pages({ permission: 'granted' })
  await p.push.resumeDevicePush()
  p.offline = true
  await p.push.disconnectDevicePush(false)
  assert.equal(p.device, null); assert.equal(p.owner, null)
  assert.deepEqual(plain(p.requests.at(-1)), ['DELETE', { endpoint: 'https://fcm.googleapis.com/fcm/send/1' }])
  assert.equal(await p.push.devicePushConnected(), false)
  p.offline = false
  await p.push.resumeDevicePush()
  assert.equal(p.device.endpoint, 'https://fcm.googleapis.com/fcm/send/2', 'the next officer gets another address')
})

test('the page opens the tapped alert: the one that started the app, and later ones', async () => {
  const p = pages(), opened = [], arrived = []
  p.opened = { id: 'a', url: '/chat' }
  const stop = p.bridge.onNativeAlertOpened(value => opened.push(value.id)), stopArrived = p.bridge.onNativeAlertArrived(id => arrived.push(id))
  await until(() => opened.length === 1)
  p.opened = { id: 'b', url: '/journeys' }
  p.reply({ type: 'alert:open' }); p.reply({ type: 'alert:arrived', notificationId: 'c' })
  await until(() => opened.length === 2 && arrived.length === 1)
  assert.deepEqual([opened, arrived], [['a', 'b'], ['c']])
  stop(); stopArrived(); const before = p.sent.length
  p.win.__tcnpNativeReceive(JSON.stringify({ type: 'alert:open' })); p.win.__tcnpNativeReceive(JSON.stringify({ type: 'alert:arrived', notificationId: 'd' }))
  assert.equal(p.sent.length, before); assert.equal(arrived.length, 1)
})

test('the app officers have now is never sent a message it does not know', async () => {
  const p = pages({ alerts: false })
  p.bridge.onNativeAlertOpened(() => assert.fail())(); p.bridge.onNativeAlertArrived(() => assert.fail())()
  assert.notEqual(p.push.pushSupport(), 'supported')
  assert.equal(await p.push.resumeDevicePush(), false); await p.push.prepareDevicePush()
  assert.equal(await p.push.devicePushConnected(), false); assert.equal(await p.push.devicePermission(), 'denied')
  assert.deepEqual(p.sent, [])
})

test('the page knows the app has alerts from its first moment, and never takes an older app for a new one', () => {
  const shell = (userAgent, injected, inApp = true) => load('lib/native-shell.ts', {}, {
    window: { ...(inApp && { ReactNativeWebView: { postMessage() {} } }), ...(injected && { __TCNP_NATIVE__: injected }) }, navigator: { userAgent },
  }).hasNativeAlerts()
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile'
  // What the app injects can arrive after the page's first script; its name is there from the start.
  assert.equal(shell(`${ANDROID} TCNPApp/1.0.3 TCNPAlerts/1`), true)
  assert.equal(shell(`${ANDROID} TCNPApp/1.0.3`, { alerts: true }), true)
  assert.equal(shell(`${ANDROID} TCNPApp/1.0.2`), false, 'the app officers have now')
  assert.equal(shell(`${ANDROID} TCNPApp/1.0.2`, { version: '1.0.2' }), false)
  assert.equal(shell(`${ANDROID} TCNPApp/1.0.3 TCNPAlerts/1`, undefined, false), false, 'not in the app at all')
  assert.match(fs.readFileSync('mobile/App.tsx', 'utf8'), /TCNPApp\/\$\{APP_VERSION\}\$\{ALERTS_SUPPORTED \? ' TCNPAlerts\/1' : ''\}/)
})

test('nothing is asked of the activity while Android is still making it', () => {
  // Doing so stopped the app from opening at all (found on the virtual phones).
  const source = fs.readFileSync('mobile/modules/tcnp-push/android/src/main/java/com/tcnp/push/TcnpPushPackage.kt', 'utf8')
  const made = source.slice(source.indexOf('createReactActivityLifecycleListeners'), source.indexOf('private class'))
  assert.equal(/activityContext[?.]/.test(made.replace(/activityContext: Context\?/, '')), false)
  assert.match(source, /override fun onCreate\(activity: Activity\?[^]*?activity\?\.applicationContext/)
})

test('the app is told when the page that sounds alerts stops or is replaced', async () => {
  // Otherwise an alert arriving over a reloading page, the sign-in page or an
  // error page would make no sound: the app would still leave it to the page.
  const stopped = p => p.sent.filter(message => message.type === 'alert:listening')
  const p = pages()
  const first = p.bridge.onNativeAlertOpened(() => {}), second = p.bridge.onNativeAlertOpened(() => {})
  await until(() => p.sent.filter(message => message.type === 'alert:opened').length === 2)
  first(); first(); assert.deepEqual(stopped(p), [], 'another part of the page still listens')
  second(); assert.deepEqual(stopped(p), [{ type: 'alert:listening', on: false }])

  const reloading = pages()
  const stop = reloading.bridge.onNativeAlertOpened(() => {})
  reloading.win.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(stopped(reloading), [{ type: 'alert:listening', on: false }])
  const asked = () => reloading.sent.filter(message => message.type === 'alert:opened').length
  await until(() => asked() === 1)
  reloading.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  await until(() => asked() === 2)
  stop()
})

test('a tapped alert is opened once, however Android hands it back', () => {
  const folder = 'mobile/modules/tcnp-push/android/src/main/java/com/tcnp/push/'
  const alerts = fs.readFileSync(folder + 'PushAlerts.kt', 'utf8'), store = fs.readFileSync(folder + 'PushStore.kt', 'utf8')
  const tapped = alerts.slice(alerts.indexOf('fun tapped('), alerts.indexOf('fun takeOpened('))
  // Every tap is remembered, also one on the running app: Android starts TCNP
  // with that one again from the list of recent apps.
  assert.match(tapped, /val fresh = PushStore\(context\)\.addHandled\(intent\.getLongExtra\(EXTRA_AT, 0L\)\)\r?\n\s+if \(started && \(!fresh \|\| intent\.flags and Intent\.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0\)\) return/)
  assert.match(store, /if \(value in known\) return false/)
  assert.match(store, /takeLast\(TAPS_KEPT\)/)
  // Signing out does not forget them.
  assert.match(store, /fun clear\(\) \{[^]*?keepTaps[^]*?putString\("taps", keepTaps\)/)
})
