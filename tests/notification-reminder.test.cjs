const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
function compile(file, imports = {}, globals = {}) {
 const mod = { exports: {} }
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, { module: mod, exports: mod.exports, require: name => imports[name] || require(name), atob, Error, ...globals })
 return mod.exports
}
const session = (id, tokenVersion = 1) => ({ user: { id: 'officer' }, access_token: `header.${Buffer.from(JSON.stringify({ session_id: id, version: tokenVersion })).toString('base64url')}.signature` })
test('notification reminder is scoped to a login, not a permanent browser dismissal or token refresh', () => {
 const { notificationReminderSession: key, shouldShowNotificationReminder: show } = compile('lib/notification-reminder.ts')
 const first = key(session('login-one'), 'fallback'), second = key(session('login-two'), 'fallback')
 assert.equal(key(session('login-one', 2), 'other-fallback'), first)
 assert.notEqual(first, second)
 const options = { session: first, dismissedSession: first, disabled: false, permission: 'default', connected: false }
 assert.equal(show(options), false)
 assert.equal(show({ ...options, session: second }), true)
 assert.equal(show({ ...options, dismissedSession: null, disabled: true }), false)
 assert.equal(show({ ...options, session: null }), false)
 assert.equal(show({ ...options, dismissedSession: null, permission: 'granted', connected: true }), false)
 assert.equal(show({ ...options, dismissedSession: null, permission: 'granted', connected: false }), true)
 assert.equal(show({ ...options, dismissedSession: null, permission: 'denied' }), true)
 assert.equal(show({ ...options, dismissedSession: null, permission: 'unsupported' }), true)
 assert.notEqual(key({ user: { id: 'officer' }, access_token: 'invalid' }, 'mount-one'), key({ user: { id: 'officer' }, access_token: 'invalid' }, 'mount-two'))
})

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
test('actual login reminder returns after a new login and opens native permission only from Enable', { skip: !JSDOM }, async t => {
 const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example' })
 const saved = new Map()
 for (const name of ['window','document','navigator','HTMLElement','Notification','IS_REACT_ACT_ENVIRONMENT']) {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
 }
 const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
 let root = createRoot(document.getElementById('root'))
 let activeSession = session('login-one'), permission = 'default', connected = false, disabled = false, supported = true, nativeRequests = 0, testNotifications = 0
 const Notification = { get permission() { return permission } }
 let notificationApi = Notification
 let nativeApp = false, nativeAlerts = false, failTest = null
 let cryptoApi = require('node:crypto').webcrypto
 const reminders = compile('lib/notification-reminder.ts')
 const cache = new Map()
 const push = {
  pushSupport: () => supported ? 'supported' : 'ios-install', pushSupported: () => supported,
  pushSupportMessage: () => 'Open TCNP from your Home Screen to turn on notifications.',
  blockedHelp: () => 'Notifications are blocked in this browser. Allow them in the site settings.',
  pushDisabled: () => disabled, devicePushConnected: async () => connected, devicePermission: async () => permission,
  enableDevicePush: async onProgress => {
   nativeRequests++; permission = 'granted'
   onProgress?.('Connecting this device…')
   connected = true
   dom.window.dispatchEvent(new dom.window.Event('tcnp-push-change'))
  },
  disconnectDevicePush: async () => { disabled = true; connected = false },
  sendDeviceNotificationTest: async () => { testNotifications++; if (failTest) { connected = false; throw failTest } },
 }
 const originalTimeout = dom.window.setTimeout.bind(dom.window)
 dom.window.setTimeout = (callback, delay, ...args) => originalTimeout(callback, Math.min(delay, 5), ...args)
 function load(file) {
  if (!cache.has(file)) cache.set(file, compile(file, new Proxy({}, { get(_, name) {
   if (name === './DeviceNotificationControl') return load('components/notifications/DeviceNotificationControl.tsx')
   if (name === '@/components/ui/button') return load('components/ui/button.tsx')
   if (name === '@/lib/utils') return { cn: require('clsx').clsx }
   if (name === '@/lib/device-push') return push
   if (name === '@/lib/native-shell') return { isNativeShell: () => nativeApp, isDesktopShell: () => false, hasNativeAlerts: () => nativeAlerts }
   if (name === '@/lib/notification-reminder') return reminders
   if (name === '@/lib/supabase/client') return { createClient: () => ({ auth: { getSession: async () => ({ data: { session: activeSession } }) } }) }
  } }), { window: dom.window, document, navigator: dom.window.navigator, Notification: notificationApi, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, crypto: cryptoApi }))
  return cache.get(file)
 }
 const Banner = load('components/notifications/NotificationPermissionBanner.tsx').default
 const wrapper = () => document.querySelector('section[aria-label="Device notifications"]')?.parentElement
 const visible = () => Boolean(wrapper())
 const button = text => Array.from(document.querySelectorAll('button')).find(node => node.textContent.includes(text))
 async function mount(Component = Banner) {
  await act(async () => root.unmount())
  root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(Component)))
  await act(async () => new Promise(resolve => setTimeout(resolve, 20)))
 }
 t.after(async () => { await act(async () => root.unmount()); dom.window.close(); for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] } })
 await t.test('the old permanent Dismiss flag no longer suppresses an undecided login', async () => {
  dom.window.localStorage.setItem('notification-banner-dismissed', 'true')
  await mount()
  assert.equal(visible(), true)
  assert.equal(nativeRequests, 0)
  assert.equal(dom.window.localStorage.getItem('notification-banner-dismissed'), null)
 })
 await t.test('Not now hides this login, survives a reload, and returns for the next login', async () => {
  await act(async () => button('Not now').click())
  assert.equal(visible(), false)
  await mount()
  assert.equal(visible(), false)
  activeSession = session('login-two')
  await mount()
  assert.equal(visible(), true)
 })
 await t.test('Enable calls the native-permission path and the reminder leaves the screen at once', async () => {
  await act(async () => { button('Enable notifications').click(); await new Promise(resolve => setTimeout(resolve, 10)) })
  assert.equal(nativeRequests, 1)
  assert.equal(testNotifications, 0, 'no surprise test alert on enabling')
  assert.equal(connected, true)
  assert.equal(visible(), false)
 })
 await t.test('already-authorized devices reconnect without a redundant native prompt', async () => {
  await mount()
  assert.equal(visible(), false)
  assert.equal(nativeRequests, 1)
 })
 await t.test('the test button says what really happened, and a device found disconnected is no longer shown as on', async () => {
  const Control = load('components/notifications/DeviceNotificationControl.tsx').DeviceNotificationControl
  const until = async done => { for (let i = 0; i < 1000 && !done(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) }) }
  await mount(Control)
  await until(() => button('Send test notification'))
  await act(async () => button('Send test notification').click())
  await until(() => /should arrive within a few seconds/.test(document.body.textContent))
  assert.match(document.body.textContent, /should arrive within a few seconds/)
  failTest = new Error('The notification service did not accept the test.')
  await act(async () => button('Send test notification').click())
  await until(() => /did not accept the test/.test(document.body.textContent))
  assert.match(document.body.textContent, /did not accept the test/)
  assert.doesNotMatch(document.body.textContent, /Test sent/)
  assert.equal(button('Send test notification'), undefined)
  failTest = null; connected = true; testNotifications = 0
 })
 await t.test('blocked permission shows recovery guidance instead of silently disappearing', async () => {
  permission = 'denied'; connected = false; activeSession = session('login-three')
  await mount()
  assert.equal(visible(), true)
  assert.match(wrapper().textContent, /blocked in this browser.*site settings/)
  assert.equal(nativeRequests, 1)
 })
 await t.test('an explicit device opt-out is respected on a later login', async () => {
  disabled = true; permission = 'default'; activeSession = session('login-four')
  await mount()
  assert.equal(visible(), false)
  assert.equal(nativeRequests, 1)
 })
 await t.test('the Android app officers have now shows no notice on opening, and Settings says it in one line', async () => {
  nativeApp = true; supported = false
  const Notice = load('components/notifications/NativeAlertsNotice.tsx').NativeAlertsNotice
  await mount(Notice)
  assert.equal(document.querySelector('[role=dialog]'), null, 'nothing to do there, so nothing is shown')
  await mount(load('components/notifications/DeviceNotificationControl.tsx').DeviceNotificationControl)
  assert.match(document.body.textContent, /Alerts show while TCNP is open\. Update the app to get them when it is closed\./)
  // They chose the app: it never sends them to the website or another browser.
  for (const file of ['components/notifications/NativeAlertsNotice.tsx', 'components/notifications/DeviceNotificationControl.tsx']) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /vercel\.app|open Chrome|install TCNP from/)
  nativeApp = false; supported = true
  const layout = fs.readFileSync('app/(dashboard)/layout.tsx', 'utf8')
  assert.match(layout, /\{canMountTracker && nativeShell && <ErrorBoundary name="NativeAlertsNotice" fallback=\{null\}><NativeAlertsNotice \/>/)
 })
 await t.test('the newer Android app asks once, in two lines, to switch alerts on, and not when the phone already allows them', async () => {
  nativeApp = true; nativeAlerts = true; permission = 'default'; connected = false; disabled = false
  const before = nativeRequests
  const until = async done => { for (let i = 0; i < 1000 && !done(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) }) }
  const Notice = load('components/notifications/NativeAlertsNotice.tsx').NativeAlertsNotice
  const dialog = () => document.querySelector('[role=dialog]')
  await mount(Notice); await until(dialog)
  assert.equal(dialog().textContent, 'Turn on alertsGet TCNP alerts on this phone, even when the app is closed.Turn on')
  await act(async () => button('Turn on').click()); await until(() => !dialog())
  assert.equal(nativeRequests, before + 1)
  assert.equal(dialog(), null)
  await mount(load('components/notifications/DeviceNotificationControl.tsx').DeviceNotificationControl)
  await until(() => button('Send test notification'))
  assert.match(document.body.textContent, /even when TCNP is closed\.$|even when TCNP is closed\.Send test/)
  assert.ok(button('Send test notification')); assert.ok(button('Turn off on this device'))
  dom.window.localStorage.clear()
  await mount(Notice); for (let i = 0; i < 20; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  assert.equal(dialog(), null, 'allowed already')
  // A phone that was sent to Chrome by the older app is told once, briefly.
  dom.window.localStorage.setItem('tcnp-native-alerts-notice-seen', 'true')
  await mount(Notice); await until(dialog)
  assert.equal(dialog().textContent, 'Alerts now come from this appTurn off TCNP notifications in Chrome on this phone, or they come twice.Got it')
  await act(async () => button('Got it').click())
  await mount(Notice); assert.equal(dialog(), null, 'once only')
  dom.window.localStorage.clear()
  nativeApp = false; nativeAlerts = false; nativeRequests = before
 })
 await t.test('a browser without the Notification API safely displays Home Screen/support guidance', async () => {
  disabled = false; supported = false; notificationApi = undefined; cryptoApi = {}; activeSession = session('login-five')
  cache.clear()
  const UnsupportedBanner = load('components/notifications/NotificationPermissionBanner.tsx').default
  await mount(UnsupportedBanner)
  assert.equal(visible(), true)
  assert.match(wrapper().textContent, /Home Screen/)
  assert.equal(nativeRequests, 1)
 })
})
