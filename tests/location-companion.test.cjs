const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const crypto = require('node:crypto')
const ts = require('typescript')

function load(file, imports = {}, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, {
    module: mod, exports: mod.exports, require: name => imports[name] ?? require(name), Response, Request, URL, URLSearchParams, Date, console, AbortSignal, ...globals,
  })
  return mod.exports
}
const tokens = load('lib/location-device-token.ts', { 'node:crypto': crypto })
const companion = load('lib/location-companion.ts')
const USER = 'a94c4005-ae30-4f03-accf-095e100f31ea'

// What Traccar Client 10.3 posts (traccar-client-sdk HttpUploader.kt): a form,
// seconds for the time, knots for the speed.
const upload = (fields) => new URLSearchParams({
  id: 'x', lat: '6.48914', lon: '3.36351', timestamp: String(Math.floor(Date.now() / 1000)),
  accuracy: '7.5', altitude: '12.0', speed: '19.44', bearing: '271.0', batt: '54', charge: 'false', ...fields,
}).toString()

test("the tracker app's upload is read into TCNP's units", () => {
  const { token, fix } = companion.parseTrackerUpload(upload({ id: 'tcnp_loc_abc', timestamp: '1797000000' }))
  assert.equal(token, 'tcnp_loc_abc')
  assert.equal(fix.latitude, 6.48914); assert.equal(fix.longitude, 3.36351)
  assert.equal(fix.accuracy, 7.5); assert.equal(fix.heading, 271); assert.equal(fix.batteryLevel, 54)
  assert.ok(Math.abs(fix.speed - 10) < 0.01, '19.44 knots is 10 metres per second')
  assert.equal(fix.recordedAt, 1797000000000, 'seconds become milliseconds')

  // A heartbeat carries the id and battery but no position.
  assert.deepEqual({ ...companion.parseTrackerUpload('id=tcnp_loc_abc&timestamp=1797000000&batt=80') }, { token: 'tcnp_loc_abc', fix: null })
  // Missing optional readings stay unknown rather than becoming zero.
  const bare = companion.parseTrackerUpload('id=t&lat=6.5&lon=3.3&timestamp=1797000000').fix
  assert.equal(bare.speed, null); assert.equal(bare.heading, null); assert.equal(bare.accuracy, null); assert.equal(bare.batteryLevel, null)
  for (const body of ['', 'lat=abc&lon=3', 'id=&lat=&lon=', '{"lat":6.5,"lon":3.3}']) assert.equal(companion.parseTrackerUpload(body).fix, null, body)
  assert.equal(companion.parseTrackerUpload('lat=6.5&lon=3.3').token, null)
})

test('the setup link carries the server address, the token and the tracking settings', () => {
  const { token } = tokens.newDeviceToken()
  const link = companion.companionSetupLink('https://tcnp.example/api/location/track', token)
  assert.ok(link.startsWith('org.traccar.client://?'), 'the scheme Traccar Client registers on both platforms')
  // The app reads the link's query exactly like this (configuration_service.dart).
  const query = new URL(link).searchParams
  assert.equal(query.get('url'), 'https://tcnp.example/api/location/track')
  assert.equal(query.get('id'), token)
  assert.equal(query.get('interval'), '15')
  assert.equal(query.get('distance'), '0', 'the app ignores the interval whenever a distance is set')
  assert.equal(query.get('stop_detection'), 'false', 'a still officer must keep reporting')
  assert.equal(query.get('buffer'), 'false', 'old positions are not replayed onto a live map')
  assert.equal(query.get('accuracy'), 'high')
  assert.equal(companion.TRACKER_START_LINK, 'org.traccar.client://action/start')
  assert.equal(companion.TRACKER_STOP_LINK, 'org.traccar.client://action/stop')
  assert.equal(tokens.validDeviceId(companion.companionDeviceId(USER)), true)
})

function trackRoute(result, limiter = () => ({ success: true })) {
  const calls = []
  const route = load('app/api/location/track/route.ts', {
    '@/lib/supabase/admin': { createAdminClient: () => ({ rpc: async (name, args) => { calls.push([name, args]); return result } }) },
    '@/lib/security/rate-limit': { rateLimit: limiter },
    '@/lib/location-device-token': tokens,
    '@/lib/location-companion': companion,
  })
  const send = body => route.POST(new Request('https://tcnp.example/api/location/track', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body,
  }))
  return { send, calls }
}

test('a position from the tracker app is recorded for the token it carries', async () => {
  const { token, hash } = tokens.newDeviceToken()
  const r = trackRoute({ data: 'ok' })
  const response = await r.send(upload({ id: token }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(r.calls.length, 1)
  const [name, args] = r.calls[0]
  assert.equal(name, 'ingest_device_location')
  assert.equal(args.p_token_hash, hash, 'the database is given the hash, never the token')
  assert.equal(JSON.stringify(args).includes(token), false)
  assert.equal(args.p_latitude, 6.48914); assert.equal(args.p_longitude, 3.36351)
  assert.equal(args.p_battery_level, 54); assert.equal(args.p_heading, 271)
  assert.ok(Math.abs(args.p_speed - 10) < 0.01)
})

test('the tracker app is refused only when its token can never work', async () => {
  const { token } = tokens.newDeviceToken()
  // No token, or something that is not one: nothing reaches the database.
  for (const id of ['', '12345678', 'tcnp_loc_short']) {
    const r = trackRoute({ data: 'ok' })
    assert.equal((await r.send(upload({ id }))).status, 401, id)
    assert.equal(r.calls.length, 0)
  }
  // A token replaced by a newer connection, or disconnected.
  assert.equal((await trackRoute({ data: 'invalid' }).send(upload({ id: token }))).status, 401)
  // The database being unreachable is not the app's fault and not permanent.
  assert.equal((await trackRoute({ error: { message: 'down' } }).send(upload({ id: token }))).status, 503)
  assert.equal((await trackRoute({ data: 'ok' }).send(`id=${token}&lat=6.5&lon=3.3&pad=${'x'.repeat(3000)}`)).status, 400)
})

test('positions TCNP chooses not to record are accepted and dropped, so the app does not resend them', async () => {
  const { token } = tokens.newDeviceToken()
  // Sharing switched off in TCNP: the database refuses, the app is told all is well.
  let r = trackRoute({ data: 'sharing_off' })
  let response = await r.send(upload({ id: token }))
  assert.equal(response.status, 200); assert.equal((await response.json()).ignored, 'sharing_off')

  // A heartbeat, an impossible position and an hour-old position never reach the database.
  r = trackRoute({ data: 'ok' })
  for (const [body, why] of [
    [`id=${token}&timestamp=1797000000&batt=80`, 'no_position'],
    [upload({ id: token, lat: '95' }), 'no_position'],
    [upload({ id: token, timestamp: String(Math.floor(Date.now() / 1000) - 3600) }), 'stale'],
  ]) {
    response = await r.send(body)
    assert.equal(response.status, 200, why); assert.equal((await response.json()).ignored, why)
  }
  assert.equal(r.calls.length, 0)

  // A tracker set to report every second still writes about once every 10 seconds.
  const keys = []
  r = trackRoute({ data: 'ok' }, (key, limit, windowMs) => { keys.push([key, limit, windowMs]); return { success: keys.length === 1 } })
  assert.equal((await r.send(upload({ id: token }))).status, 200)
  response = await r.send(upload({ id: token }))
  assert.equal(response.status, 200); assert.equal((await response.json()).ignored, 'too_soon')
  assert.equal(r.calls.length, 1)
  assert.equal(keys[0][1], 1); assert.ok(keys[0][2] >= 8000)
  assert.equal(keys[0][0].includes(token), false, 'the limiter is keyed on the hash')
})

function companionRoute({ user = { id: USER }, row = null, rpcError = null, selectError = null } = {}) {
  const rpc = [], filters = []
  const query = {
    select: columns => { filters.push(['select', columns]); return query },
    eq: (column, value) => { filters.push(['eq', column, value]); return query },
    is: (column, value) => { filters.push(['is', column, value]); return query },
    maybeSingle: async () => ({ data: row, error: selectError }),
  }
  const route = load('app/api/location/companion/route.ts', {
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      rpc: async (name, args) => { rpc.push([name, args]); return { error: rpcError } },
      from: table => { filters.push(['from', table]); return query },
    }) },
    '@/lib/supabase/error-utils': load('lib/supabase/error-utils.ts'),
    '@/lib/security/rate-limit': { checkUserRateLimit: async () => ({ success: true }) },
    '@/lib/location-device-token': tokens,
    '@/lib/location-companion': companion,
  })
  const call = (method, origin = 'https://tcnp.example') => route[method](new Request('https://tcnp.example/api/location/companion', { method, headers: origin ? { origin } : {} }))
  return { call, rpc, filters }
}

test('connecting issues the signed-in officer one tracker token and keeps only its hash', async () => {
  const r = companionRoute()
  const response = await r.call('POST')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /private/)
  const { token } = await response.json()
  assert.equal(tokens.validDeviceToken(token), true)
  const [name, args] = r.rpc[0]
  assert.equal(name, 'issue_location_device_token')
  assert.equal(args.p_user_id, USER)
  // A fixed device id per officer: the database retires the previous tracker's token.
  assert.equal(args.p_device_id, `companion-${USER}`)
  assert.equal(args.p_platform, 'traccar')
  assert.equal(args.p_token_hash, tokens.hashDeviceToken(token))
  assert.equal(JSON.stringify(args).includes(token), false)
})

test('only the signed-in officer, from TCNP itself, can connect or disconnect a tracker', async () => {
  for (const method of ['POST', 'DELETE']) {
    let r = companionRoute()
    assert.equal((await r.call(method, 'https://evil.example')).status, 403, `${method} from another site`)
    assert.equal((await r.call(method, null)).status, 403)
    assert.equal(r.rpc.length, 0)
    r = companionRoute({ user: null })
    assert.equal((await r.call(method)).status, 401, `${method} signed out`)
    assert.equal(r.rpc.length, 0)
  }
  assert.equal((await companionRoute({ user: null }).call('GET')).status, 401)
  assert.equal((await companionRoute({ rpcError: { message: 'down' } }).call('POST')).status, 503)

  const r = companionRoute()
  assert.equal((await r.call('DELETE')).status, 200)
  assert.deepEqual(JSON.parse(JSON.stringify(r.rpc[0])), ['revoke_location_device_tokens', { p_user_id: USER, p_device_id: `companion-${USER}` }],
    "the officer's TCNP Android app token on another phone is left alone")
})

test("the status shows the officer's own tracker and when it last reported", async () => {
  let r = companionRoute({ row: { last_used_at: '2026-12-20T10:00:00.000Z' } })
  let response = await r.call('GET')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { connected: true, lastSentAt: Date.parse('2026-12-20T10:00:00.000Z') })
  assert.deepEqual(JSON.parse(JSON.stringify(r.filters)), [
    ['from', 'location_device_tokens'], ['select', 'last_used_at'],
    ['eq', 'user_id', USER], ['eq', 'device_id', `companion-${USER}`], ['is', 'revoked_at', null],
  ])
  assert.deepEqual(await (await companionRoute({ row: { last_used_at: null } }).call('GET')).json(), { connected: true, lastSentAt: null })
  assert.deepEqual(await (await companionRoute().call('GET')).json(), { connected: false, lastSentAt: null })
  assert.equal((await companionRoute({ selectError: { message: 'down' } }).call('GET')).status, 503)
})

test('the browser side builds the link for this site and disconnects on sign-out', async () => {
  const sent = [], stored = new Map()
  const { token } = tokens.newDeviceToken()
  const window = {
    location: { origin: 'https://tcnp.example' },
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) },
  }
  const fetch = async (url, init) => { sent.push([url, init.method]); return new Response(JSON.stringify(init.method === 'POST' ? { token } : { ok: true }), { status: 200 }) }
  const client = load('lib/companion-tracker.ts', { '@/lib/location-companion': companion }, { window, fetch })

  const setup = await client.connectCompanion(USER)
  assert.equal(setup.trackUrl, 'https://tcnp.example/api/location/track')
  assert.equal(new URL(setup.link).searchParams.get('url'), setup.trackUrl)
  assert.equal(new URL(setup.link).searchParams.get('id'), token)
  assert.equal(client.companionPairedBy(), USER)
  assert.equal(JSON.stringify([...stored]).includes(token), false, 'the token is handed to the tracker app, not kept in the browser')

  // Someone else signing out on this phone leaves the officer's tracker alone.
  await client.disconnectCompanionOnSignOut('someone-else')
  assert.equal(sent.filter(([, method]) => method === 'DELETE').length, 0)
  await client.disconnectCompanionOnSignOut(USER)
  assert.deepEqual(sent.at(-1), ['/api/location/companion', 'DELETE'])
  assert.equal(client.companionPairedBy(), null)

  // Before the session ends, and never able to hold sign-out up.
  assert.match(fs.readFileSync('lib/sign-out.ts', 'utf8'), /disconnectCompanionOnSignOut\(userId\)\)\.catch\(\(\) => undefined\)[\s\S]*await endSessionOnThisDevice\(\)/)
})

test('the setup card is offered on phones in the browser, beside the sharing switch', () => {
  const card = fs.readFileSync('components/tracking/BackgroundTrackerControl.tsx', 'utf8')
  // The TCNP Android app tracks in the background itself; a computer is not carried on duty.
  assert.match(card, /!isNativeShell\(\) && !isDesktopShell\(\) \? phonePlatform\(\) : null/)
  assert.match(card, /if \(!platform \|\| !userId\) return null/)
  // Opening another app must be a link the officer taps, not a script.
  assert.match(card, /<a href=\{setup\.link\}>/)
  assert.doesNotMatch(card, /location\.href\s*=|window\.open\(/)
  for (const page of ['app/(dashboard)/profile/page.tsx', 'app/(dashboard)/settings/page.tsx']) {
    assert.match(fs.readFileSync(page, 'utf8'), /<LocationSharingControl \/>\s*<BackgroundTrackerControl /, page)
  }
})

const path = require('node:path')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; TECNO KJ5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

test('the setup card walks an officer from nothing to a tracker that is reporting', { skip: !JSDOM }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'HTMLElement', 'Event', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
  const { token } = tokens.newDeviceToken()
  const device = { userAgent: IPHONE, maxTouchPoints: 5 }
  const state = { native: false, sharing: true, server: { connected: false, lastSentAt: null }, requests: [] }
  const fetch = async (url, init) => {
    state.requests.push(init.method)
    if (init.method === 'POST') state.server = { connected: true, lastSentAt: null }
    if (init.method === 'DELETE') state.server = { connected: false, lastSentAt: null }
    return new Response(JSON.stringify(init.method === 'POST' ? { token } : init.method === 'GET' ? state.server : { ok: true }), { status: 200 })
  }
  const globals = { window: dom.window, document: dom.window.document, navigator: device, fetch, AbortSignal, URL, URLSearchParams, Date, console }
  const cache = new Map()
  const compile = file => {
    if (!cache.has(file)) {
      const mod = { exports: {} }
      vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, {
        module: mod, exports: mod.exports, ...globals,
        require: name => {
          if (name === '@/lib/utils') return { cn: require('clsx').clsx }
          if (name === '@/components/ui/button') return compile('components/ui/button.tsx')
          if (name === '@/hooks/useIsClient') return { useIsClient: () => true }
          if (name === '@/hooks/useCurrentUser') return { useCurrentUser: () => ({ data: { id: USER } }) }
          if (name === '@/hooks/useLocationSharing') return { useLocationSharing: () => ({ enabled: state.sharing }) }
          if (name === '@/lib/native-shell') return { isNativeShell: () => state.native, isDesktopShell: () => false }
          if (name === '@/lib/companion-tracker') return compile('lib/companion-tracker.ts')
          if (name === '@/lib/location-companion') return companion
          return require(name)
        },
      })
      cache.set(file, mod.exports)
    }
    return cache.get(file)
  }
  const { BackgroundTrackerControl } = compile('components/tracking/BackgroundTrackerControl.tsx')
  const container = dom.window.document.getElementById('root')
  let root
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  const mount = async () => {
    if (root) await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(React.createElement(BackgroundTrackerControl)))
    await settle()
  }
  const card = () => container.querySelector('section')
  const link = label => [...container.querySelectorAll('a')].find(node => node.textContent === label)
  const press = async label => {
    const button = [...container.querySelectorAll('button')].find(node => node.textContent === label)
    assert.ok(button, label)
    await act(async () => button.click())
    await settle()
  }
  const returnToTcnp = async () => { await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus'))); await settle() }
  t.after(async () => {
    await act(async () => root.unmount()); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  await t.test('not offered inside the TCNP app or on a computer', async () => {
    state.native = true
    await mount()
    assert.equal(card(), null)
    state.native = false; device.userAgent = LAPTOP; device.maxTouchPoints = 0
    await mount()
    assert.equal(card(), null)
    assert.equal(state.requests.length, 0, 'and it asks the server nothing there')
    device.userAgent = IPHONE; device.maxTouchPoints = 5
  })

  await t.test('an iPhone with no tracker is shown why, and where to get the app', async () => {
    await mount()
    assert.equal(card().dataset.status, 'off')
    assert.match(card().textContent, /only send your location while it is open on screen/)
    assert.equal(link('Get Traccar Client').href, 'https://apps.apple.com/app/traccar-client/id843156974')
    assert.doesNotMatch(card().textContent, /On Android/)
  })

  await t.test('connecting shows a link that opens the tracker app already set up', async () => {
    await press('Connect tracker')
    assert.equal(card().dataset.status, 'waiting')
    const setup = new URL(link('Open Traccar Client').getAttribute('href'))
    assert.equal(setup.protocol, 'org.traccar.client:')
    assert.equal(setup.searchParams.get('url'), 'https://tcnp.example/api/location/track')
    assert.equal(setup.searchParams.get('id'), token)
    assert.equal(link('Start tracking').getAttribute('href'), 'org.traccar.client://action/start')
    assert.match(card().textContent, /Always Allow/)
    // The typed-in fallback shows the same two values.
    assert.match(card().textContent, new RegExp(token))
  })

  await t.test('back in TCNP, the card turns green once a position has arrived', async () => {
    state.server = { connected: true, lastSentAt: Date.now() - 5000 }
    await returnToTcnp()
    assert.equal(card().dataset.status, 'live')
    assert.match(card().textContent, /is sending your location, even with the phone locked/)
  })

  await t.test('a later visit shows the state without the token, and warns when sharing is off', async () => {
    await mount()
    assert.equal(card().dataset.status, 'live')
    assert.doesNotMatch(card().textContent, new RegExp(token))
    assert.equal(link('Stop tracking').getAttribute('href'), 'org.traccar.client://action/stop')
    state.sharing = false
    await mount()
    assert.match(card().textContent, /location sharing switch above is off/)
    state.sharing = true
    state.server = { connected: true, lastSentAt: Date.now() - 10 * 60_000 }
    await mount()
    assert.equal(card().dataset.status, 'waiting')
    assert.match(card().textContent, /Nothing received since/)
  })

  await t.test('disconnecting returns to the start; Android is pointed at the TCNP app first', async () => {
    await press('Disconnect')
    assert.equal(card().dataset.status, 'off')
    assert.equal(state.requests.at(-1), 'DELETE')
    device.userAgent = ANDROID
    await mount()
    assert.match(card().textContent, /On Android the TCNP app does this by itself/)
    assert.equal(link('Get Traccar Client').href, 'https://play.google.com/store/apps/details?id=org.traccar.client')
  })
})
