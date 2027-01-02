const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function compile(path, globals) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { module: loaded, exports: loaded.exports, ...globals })
  return loaded.exports
}

function preference(initial = 'on', storageBlocked = false) {
  const values = new Map([['tcnp-location-sharing', initial]])
  const events = new Map()
  const window = {
    location: { protocol: 'https:', hostname: 'example.test' },
    localStorage: {
      getItem: key => { if (storageBlocked) throw Error('Unavailable'); return values.get(key) ?? null },
      setItem: (key, value) => { if (storageBlocked) throw Error('Unavailable'); values.set(key, value) },
      removeItem: key => { if (storageBlocked) throw Error('Unavailable'); values.delete(key) },
    },
    addEventListener: (type, callback) => events.set(type, callback),
    removeEventListener: type => events.delete(type),
  }
  return { store: compile('lib/location-sharing.ts', { window }), window, values, events }
}

test('location sharing is safe during server rendering', () => {
  const store = compile('lib/location-sharing.ts', {})
  assert.equal(store.isLocationSharingEnabled(), false)
  assert.doesNotThrow(() => store.setLocationSharingEnabled(true))
})

test('fresh signups and unavailable storage default to location off without an opt-in', () => {
  for (const initial of [null, '', 'invalid']) assert.equal(preference(initial).store.isLocationSharingEnabled(), false)
  assert.equal(preference(null, true).store.isLocationSharingEnabled(), false)
  const p = preference('on')
  p.store.subscribeToLocationSharing(() => {})
  p.events.get('storage')({ key: null, newValue: null })
  assert.equal(p.store.isLocationSharingEnabled(), false)
})

function toggleDevice(config = {}) {
  const p = preference('off')
  const requests = [], errors = [], readyEvents = []
  const serverRequests = [], statusChecks = []
  let serverEnabled = false, failServer = false
  let releaseOn
  p.window.dispatchEvent = event => readyEvents.push(event.type)
  const navigator = { geolocation: { getCurrentPosition: (success, error) => requests.push({ success, error }) } }
  const toggleModule = compile('lib/location-toggle.ts', {
    window: p.window, navigator, Event: class { constructor(type) { this.type = type } },
    AbortSignal,
    fetch: async (_, options) => {
      serverRequests.push(options)
      if (failServer) throw Error('Offline')
      if (options.method === 'POST' && JSON.parse(options.body).enabled === true && config.holdOn) await new Promise(resolve => { releaseOn = resolve })
      if (options.method === 'POST') serverEnabled = JSON.parse(options.body).enabled
      return { ok: true, json: async () => ({ enabled: serverEnabled, userId: 'officer' }) }
    },
    require: name => {
      if (name === '@/lib/native-shell') return { isNativeShell: () => Boolean(config.native), isDesktopShell: () => Boolean(config.desktop), requestNativeLocationPermission: async () => config.native }
      // The status check reads Supabase directly, not /api/location-sharing.
      if (name === '@/lib/supabase/client') return { createClient: () => ({
        auth: { getSession: async () => ({ data: { session: { user: { id: 'officer' } } } }) },
        rpc: (fn, args) => ({ abortSignal: async () => {
          statusChecks.push({ fn, args })
          if (failServer) return { data: null, error: { message: 'Offline' } }
          return { data: serverEnabled, error: null }
        } }),
      }) }
      assert.equal(name, '@/lib/location-sharing'); return p.store
    },
  })
  toggleModule.setLocationSharingUser('officer')
  return { ...p, requests, errors, readyEvents, serverRequests, statusChecks, toggleModule, setOffline: value => { failServer = value }, releaseOn: () => releaseOn?.(), serverEnabled: () => serverEnabled, toggle: value => toggleModule.toggleLocationSharing(value, message => errors.push(message)) }
}

test('the profile toggle requests GPS synchronously on opt-in and stays off after denial', async () => {
  const p = toggleDevice()
  assert.equal(p.requests.length, 0)
  p.toggle(true)
  assert.equal(p.requests.length, 1)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.equal(p.toggleModule.getLocationSharingStatus().pending, true)
  p.requests[0].error({ code: 1 })
  await settle()
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.match(p.errors[0], /blocked/)
})

test('a successful toggle wakes the tracker, but delayed results cannot undo off or a newer opt-in', async () => {
  const p = toggleDevice()
  p.toggle(true)
  p.requests[0].success({})
  await settle()
  assert.deepEqual(p.readyEvents, ['tcnp-location-ready'])
  p.toggle(false)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  p.toggle(true)
  p.requests[0].error({ code: 1 })
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.equal(p.toggleModule.getLocationSharingStatus().requested, true)
  p.toggle(false)
  p.requests[1].success({})
  await settle()
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.equal(p.readyEvents.length, 1)
})

test('off unpublishes on the server and retries a failed privacy change after reconnect', async () => {
  const p = toggleDevice()
  p.toggle(true); p.requests[0].success({}); await settle()
  assert.equal(p.serverEnabled(), true)
  p.setOffline(true)
  p.toggle(false)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  await settle()
  assert.match(p.toggleModule.getLocationSharingStatus().error, /could not be removed/)
  assert.equal(p.values.get('tcnp-location-unpublish-pending'), 'officer')
  p.setOffline(false)
  await p.toggleModule.refreshLocationSharing()
  assert.equal(p.serverEnabled(), false)
  assert.equal(p.toggleModule.getLocationSharingStatus().error, null)
  assert.equal(p.values.has('tcnp-location-unpublish-pending'), false)
})

test('off wins over an already-running enable request and never starts its delayed GPS watcher', async () => {
  const p = toggleDevice({ holdOn: true })
  p.toggle(true); p.requests[0].success({}); await settle()
  assert.equal(p.serverRequests.length, 1)
  p.toggle(false)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  p.releaseOn()
  await settle()
  assert.equal(p.serverEnabled(), false)
  assert.deepEqual(p.serverRequests.filter(request => request.method === 'POST').map(request => JSON.parse(request.body).enabled), [true, false])
  assert.equal(p.readyEvents.length, 0)
})

test('a server opt-out stops another device locally without silently enabling it again', async () => {
  const p = toggleDevice()
  p.toggle(true); p.requests[0].success({}); await settle()
  p.store.setLocationSharingEnabled(false)
  p.toggle(false); await settle()
  p.store.setLocationSharingEnabled(true)
  await p.toggleModule.refreshLocationSharing()
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.equal(p.serverEnabled(), false)
})

test('a phone whose account shares but whose own switch is off is told, never silently enabled', async () => {
  // A reinstalled iPhone Home Screen app gets fresh storage: the account still
  // says "share", this phone says off. The map would show a frozen pin.
  const p = toggleDevice()
  p.toggle(true); p.requests[0].success({}); await settle()
  assert.equal(p.toggleModule.getServerSharing(), true)
  p.store.setLocationSharingEnabled(false)
  const seen = []
  p.toggleModule.subscribeToServerSharing(() => seen.push(p.toggleModule.getServerSharing()))
  await p.toggleModule.refreshLocationSharing()
  assert.equal(p.toggleModule.getServerSharing(), true, 'the mismatch is visible to the resume prompt')
  assert.equal(p.store.isLocationSharingEnabled(), false, 'but the phone is not opted in without a tap')
  p.toggle(false); await settle()
  assert.equal(p.toggleModule.getServerSharing(), false)
  assert.deepEqual(seen, [false])
  p.toggleModule.setLocationSharingUser('another-officer')
  assert.equal(p.toggleModule.getServerSharing(), null, 'a new sign-in forgets the previous account')
})

test('the periodic sharing check asks Supabase for the signed-in officer, never a Vercel function', async () => {
  const p = toggleDevice()
  await p.toggleModule.refreshLocationSharing()
  // The module runs in its own vm context, so compare by value, not prototype.
  assert.equal(JSON.stringify(p.statusChecks), JSON.stringify([{ fn: 'location_sharing_is_enabled', args: { target_user_id: 'officer' } }]))
  assert.equal(p.serverRequests.length, 0, 'no /api/location-sharing call')
  assert.equal(p.toggleModule.getServerSharing(), false)
  p.setOffline(true)
  p.store.setLocationSharingEnabled(true)
  await p.toggleModule.refreshLocationSharing()
  assert.equal(p.store.isLocationSharingEnabled(), true, 'a failed check never changes this device')
  assert.equal(p.toggleModule.getServerSharing(), false, 'and keeps the last known answer')
})

test('a rejected upload makes the phone re-check sharing instead of failing silently', () => {
  const upload = fs.readFileSync('lib/location-upload.ts', 'utf8')
  assert.match(upload, /window\.dispatchEvent\(new Event\('tcnp-location-rejected'\)\)/)
  const sync = fs.readFileSync('components/tracking/LocationSharingSync.tsx', 'utf8')
  assert.match(sync, /addEventListener\('tcnp-location-rejected', sync\)/)
  assert.match(sync, /removeEventListener\('tcnp-location-rejected', sync\)/)
})

test('inside the native app the switch asks the app for permission, not the browser', async () => {
  const allowed = toggleDevice({ native: 'always' })
  allowed.toggle(true); await settle()
  assert.equal(allowed.requests.length, 0, 'the browser is never asked for GPS')
  assert.equal(allowed.store.isLocationSharingEnabled(), true)
  assert.equal(allowed.serverEnabled(), true)

  const denied = toggleDevice({ native: 'denied' })
  denied.toggle(true); await settle()
  assert.equal(denied.store.isLocationSharingEnabled(), false)
  assert.equal(denied.serverEnabled(), false)
  assert.match(denied.errors[0], /Allow location for TCNP in your phone settings/)
})

test('the Windows and Mac program never starts sharing, so it cannot switch the phone off', async () => {
  const p = toggleDevice({ desktop: true })
  const before = JSON.stringify(p.toggleModule.getLocationSharingStatus())
  p.toggle(true); await settle()
  assert.match(p.errors[0], /^Location sharing is for phones/)
  assert.equal(p.errors.length, 1)
  assert.equal(p.requests.length, 0, 'the computer is not asked where it is')
  assert.equal(p.serverRequests.length, 0, 'nothing is said to the server: the phone goes on sharing')
  assert.equal(JSON.stringify(p.toggleModule.getLocationSharingStatus()), before)
  assert.equal(p.values.has('tcnp-location-unpublish-pending'), false)

  p.toggle(false); await settle()
  assert.deepEqual(p.serverRequests.map(request => JSON.parse(request.body).enabled), [false], 'turning it off still works')
  assert.equal(p.errors.length, 1)
})

test('the prompt to share from this phone is not shown in the Windows and Mac program', () => {
  const prompt = desktop => compile('components/tracking/LocationResumePrompt.tsx', { require: name => ({
    react: { useState: value => [value, () => {}], useSyncExternalStore: (_, read) => read() },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'lucide-react': {}, '@/components/ui/button': {},
    '@/lib/native-shell': { isDesktopShell: () => desktop },
    '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled: false, pending: false, setEnabled() {} }) },
    '@/lib/location-toggle': { getServerSharing: () => true, getServerSharingSnapshot: () => null, subscribeToServerSharing: () => () => {} },
  })[name] }).LocationResumePrompt()
  assert.ok(prompt(false))
  assert.equal(prompt(true), null)
})

test('from the Windows and Mac program an officer can stop the sharing of a lost phone', () => {
  const asked = []
  const control = (desktop, server, enabled = false) => compile('components/tracking/LocationSharingControl.tsx', { require: name => ({
    react: { useId: () => 'x', useSyncExternalStore: (_, read) => read() },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    '@/components/ui/button': { Button: 'Button' }, '@/components/ui/label': { Label: 'Label' }, '@/components/ui/switch': { Switch: 'Switch' },
    '@/lib/native-shell': { isDesktopShell: () => desktop },
    '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled, checked: enabled, pending: false, error: null, setEnabled: value => asked.push(value) }) },
    '@/lib/location-toggle': { getServerSharing: () => server, getServerSharingSnapshot: () => null, subscribeToServerSharing: () => () => {} },
  })[name] }).LocationSharingControl()
  const button = control(true, true).props.children.at(-1)
  assert.equal(button.type, 'Button')
  button.props.onClick()
  assert.deepEqual(asked, [false])
  for (const view of [control(false, true), control(true, false), control(true, null)]) assert.equal(view.props.children.at(-1).type, 'Switch')
})

test('a saved opt-out survives reloads and synchronizes subscribers', () => {
  const p = preference('off')
  assert.equal(p.store.isLocationSharingEnabled(), false)
  let notifications = 0
  const unsubscribe = p.store.subscribeToLocationSharing(() => notifications++)
  p.store.setLocationSharingEnabled(true)
  assert.equal(p.values.get('tcnp-location-sharing'), 'on')
  assert.equal(notifications, 1)
  p.events.get('storage')({ key: 'tcnp-location-sharing', newValue: 'off' })
  assert.equal(p.store.isLocationSharingEnabled(), false)
  assert.equal(notifications, 2)
  unsubscribe()
  assert.equal(p.events.has('storage'), false)
})

test('turning sharing off invalidates old callbacks even after turning it back on', () => {
  const { store } = preference()
  const oldRequest = store.createLocationSharingGuard()
  assert.equal(oldRequest(), true)
  store.setLocationSharingEnabled(false)
  assert.equal(oldRequest(), false)
  store.setLocationSharingEnabled(true)
  assert.equal(oldRequest(), false)
  assert.equal(store.createLocationSharingGuard()(), true)
})

test('the off switch works when local storage is unavailable', () => {
  const { store } = preference('on', true)
  store.setLocationSharingEnabled(false)
  assert.equal(store.isLocationSharingEnabled(), false)
})

test('resubscribing and returning to a background tab refreshes a changed device preference', () => {
  const p = preference('on')
  assert.equal(p.store.isLocationSharingEnabled(), true)
  const unsubscribe = p.store.subscribeToLocationSharing(() => {})
  unsubscribe()
  p.values.set('tcnp-location-sharing', 'off')
  let notified = 0
  const stop = p.store.subscribeToLocationSharing(() => notified++)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  p.values.set('tcnp-location-sharing', 'on')
  p.events.get('focus')()
  assert.equal(p.store.isLocationSharingEnabled(), true)
  assert.equal(notified, 1)
  stop()
  assert.equal(p.events.has('focus'), false)
})

const position = { coords: { latitude: 6.5, longitude: 3.4, accuracy: 10 }, timestamp: Date.now() }
async function settle() { for (let i = 0; i < 15; i++) await Promise.resolve() }

test('the dashboard tracker clears its actual GPS watch and rejects late uploads when switched off', async () => {
  const p = preference('on')
  let now = Date.now()
  const intervals = new Map()
  p.window.setInterval = (fn, ms) => { intervals.set(ms, fn); return ms }
  p.window.clearInterval = ms => intervals.delete(ms)
  const slots = [], pending = [], requests = [], writes = [], cleared = []
  const watches = new Map()
  let cursor = 0
  const react = {
    useState(value) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }] },
    useRef(value) { const i = cursor++; if (!(i in slots)) slots[i] = { current: value }; return slots[i] },
    useEffect(effect, deps) { const i = cursor++; if (!slots[i] || deps.some((v, n) => v !== slots[i].deps[n])) pending.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: effect() } }) },
  }
  const navigator = { userAgent: 'iPhone', platform: 'iPhone', geolocation: {
    getCurrentPosition: (success, error) => requests.push({ success, error }),
    watchPosition: (success, error) => { watches.set(1, { success, error }); return 1 },
    clearWatch: id => { cleared.push(id); watches.delete(id) },
  } }
  const handlers = new Map()
  const document = { visibilityState: 'visible', addEventListener: (name, fn) => handlers.set(name, fn), removeEventListener: name => handlers.delete(name) }
  const { LocationTracker } = compile('components/tracking/LocationTracker.tsx', {
    window: p.window, navigator, console: { log() {}, warn() {} }, setTimeout, clearTimeout,
    document, Date: { now: () => now },
    require(name) {
      if (name === 'react') return react
      if (name === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null }
      if (name === '@/hooks/useIsClient') return { useIsClient: () => true }
      if (name === '@/lib/connection') return { isConnected: () => true, subscribeConnection: () => () => {} }
      if (name === '@/lib/location-sharing') return p.store
      if (name === '@/lib/supabase/client') return { createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'officer' } } }) }, rpc: async (...args) => { writes.push(args); return {} } }) }
      if (name === '@/lib/location-upload') return { publishLocation: (userId, fix) => writes.push(['upsert_user_location', { p_user_id: userId, ...fix }]) }
      if (name === 'sonner') return { toast: Object.assign(() => {}, { error() {} }) }
      if (name === '@/lib/keep-awake') return { createKeepAwake: () => ({ enable() {}, disable() {}, isHeld: () => false }) }
      if (name === '@/components/tracking/PocketModeScreen') return { PocketModeScreen: () => null }
      throw Error(`Unexpected import ${name}`)
    },
  })
  LocationTracker()
  pending.splice(0).forEach(fn => fn())
  await settle()
  assert.equal(requests.length, 1)
  requests[0].success(position)
  await settle()
  assert.equal(watches.size, 1)
  const old = watches.get(1).success
  document.visibilityState = 'hidden'
  handlers.get('visibilitychange')()
  assert.equal(watches.size, 0)
  document.visibilityState = 'visible'
  handlers.get('visibilitychange')()
  await settle()
  assert.equal(watches.size, 1, 'short app switch replaces the watch')
  const before = writes.length
  old({ ...position, timestamp: position.timestamp + 1 })
  assert.equal(writes.length, before, 'superseded callbacks cannot publish')
  watches.get(1).success({ ...position, timestamp: Date.now() - 61_000 })
  assert.equal(writes.length, before, 'an old fix after resume must not look live')
  watches.get(1).success({ ...position, timestamp: position.timestamp + 2 })
  assert.equal(writes.length, before + 1)
  p.events.get('online')()
  await settle()
  assert.equal(watches.size, 1, 'reconnect restores the watch')
  const silent = watches.get(1)
  now += 90000
  intervals.get(10000)()
  await settle()
  assert.notEqual(watches.get(1), silent, 'a silent watch gets replaced')
  const late = watches.get(1).success
  const writesBefore = writes.length
  p.store.setLocationSharingEnabled(false)
  // Dashboard unmounts this component when the dropdown switch goes off.
  slots.forEach(slot => slot?.cleanup?.())
  assert.equal(watches.size, 0)
  assert.deepEqual(cleared, [1, 1, 1, 1])
  assert.equal(intervals.size, 0)
  await late(position)
  await settle()
  assert.equal(writes.length, writesBefore)
})

test('a GPS timeout during opt-in can recover without cycling the switch', async () => {
  const p = toggleDevice()
  p.toggle(true)
  p.requests[0].error({ code: 3 })
  assert.equal(p.requests.length, 2)
  assert.equal(p.store.isLocationSharingEnabled(), false)
  p.requests[1].success(position)
  await settle()
  assert.equal(p.store.isLocationSharingEnabled(), true)
  assert.equal(p.serverEnabled(), true)
})

function uploader() {
  const p = preference()
  const calls = [], timers = new Map(), events = []
  const navigator = { onLine: true }
  let now = 100000, next = 0, error = null
  p.window.dispatchEvent = event => events.push(event.type)
  const { publishLocation } = compile('lib/location-upload.ts', {
    window: p.window, navigator, AbortController, Event, console,
    Date: { now: () => now },
    setTimeout(fn, delay) { timers.set(++next, { fn, delay }); return next },
    clearTimeout(id) { timers.delete(id) },
    require(name) {
      if (name === '@/lib/location-sharing') return p.store
      if (name === '@/lib/supabase/client') return { createClient: () => ({
        rpc(_, body) {
          calls.push(body)
          return { abortSignal: async () => ({ error }) }
        },
      }) }
      throw Error(name)
    },
  })
  return { ...p, calls, timers, eventsSent: events, navigator,
    advance: ms => { now += ms }, fail: value => { error = value },
    publish: latitude => publishLocation('officer', { latitude, longitude: 3.4 }),
  }
}

test('queued uploads expire and cannot cross an off/on cycle', async () => {
  const u = uploader()
  u.navigator.onLine = false
  u.publish(6)
  u.store.setLocationSharingEnabled(false)
  u.store.setLocationSharingEnabled(true)
  u.navigator.onLine = true
  u.events.get('online')()
  assert.equal(u.calls.length, 0)
  u.navigator.onLine = false
  u.publish(7)
  u.advance(61000)
  u.navigator.onLine = true
  u.events.get('online')()
  assert.equal(u.calls.length, 0)
  u.publish(8)
  await settle()
  assert.equal(u.calls.length, 1)
  assert.equal(u.calls[0].p_latitude, 8)
  assert.deepEqual(u.eventsSent, ['tcnp-location-sent'])
})

test('network failures respect backoff, coalesce fixes and recover on reconnect', async () => {
  const u = uploader()
  u.fail({ message: 'Network error' })
  u.publish(6)
  await settle()
  assert.deepEqual([...u.timers.values()].map(t => t.delay), [15000])
  u.advance(11000)
  u.publish(7)
  u.publish(8)
  assert.equal(u.calls.length, 1)
  u.fail(null)
  u.events.get('online')()
  await settle()
  assert.deepEqual(u.calls.map(c => c.p_latitude), [6, 8])
  assert.deepEqual(u.eventsSent, ['tcnp-location-sent'])
  assert.equal(u.timers.size, 0)
})

test('an in-flight fix from a previous session cannot confirm or strand a new upload', async () => {
  const u = uploader()
  u.publish(6)
  u.store.setLocationSharingEnabled(false)
  u.store.setLocationSharingEnabled(true)
  u.advance(11000)
  u.publish(8)
  await settle()
  assert.deepEqual(u.calls.map(c => c.p_latitude), [6, 8])
  assert.deepEqual(u.eventsSent, ['tcnp-location-sent'])
})
