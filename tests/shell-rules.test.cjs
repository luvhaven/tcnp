const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, mocks = {}, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, {
    module: mod, exports: mod.exports, console, Date, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams,
    require: name => mocks[name] ?? require(name), ...globals,
  }, { filename: file })
  return mod.exports
}

test('reminders and position alerts open the page of the officer they were sent to', () => {
  const { resolveNotificationRoute } = load('lib/notification-route.ts')
  const row = extra => ({ id: 'n', user_id: 'u', title: '', message: '', is_read: false, created_at: '', journey_id: 'j1', metadata: null, ...extra })
  // "Departing in 15 minutes" has no kind; it used to open the planning page.
  assert.equal(resolveNotificationRoute(row({ type: 'reminder' })), '/my-operations')
  assert.equal(resolveNotificationRoute(row({ type: 'info', metadata: { kind: 'journey_position', url: '/operations-monitor' } })), '/operations-monitor')
  assert.equal(resolveNotificationRoute(row({ type: 'info' })), '/journeys?highlight=j1')
})

test('the alarm sounds whatever App sounds says, and muting it never changes App sounds', () => {
  const stored = new Map([['tcnp_audio_muted', 'true']])
  let tones = 0, timer = null
  class Context {
    state = 'running'; currentTime = 0; destination = {}
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} } }
    createOscillator() { return { type: '', frequency: { setValueAtTime() {} }, connect() {}, disconnect() {}, start() { tones += 1 }, stop() {} } }
    suspend() { this.state = 'suspended'; return Promise.resolve() }
    resume() { this.state = 'running'; return Promise.resolve() }
  }
  const { audioManager } = load('lib/audio/AudioManager.ts', { '@/lib/haptics': { haptic() {} } }, {
    window: { AudioContext: Context, addEventListener() {} }, navigator: {},
    localStorage: { getItem: () => 'true', setItem: (key, value) => stored.set(key, value) },
    setInterval: callback => { timer = callback; return 1 }, clearInterval: () => { timer = null },
  })
  assert.equal(audioManager.getMuted(), true)
  audioManager.startAlarm()
  assert.equal(tones, 4)
  timer()
  assert.equal(tones, 8, 'it keeps sounding')
  audioManager.setMuted(true)
  assert.ok(timer, 'switching App sounds off during an emergency does not end the alarm')
  audioManager.stopAlarm()
  assert.equal(timer, null)
  assert.equal(audioManager.getMuted(), true, 'the saved choice is as it was')
})

test('when an expired password may wait', () => {
  const { onDutyNow, passwordAge } = load('components/security/password-policy.ts')
  const now = new Date('2026-12-27T12:00:00Z')
  const daysAgo = n => new Date(now.getTime() - n * 86_400_000).toISOString()
  assert.equal(passwordAge(daysAgo(180), null, now).state, 'expired')
  assert.equal(passwordAge(null, null, now).state, 'expired')
  assert.deepEqual({ ...passwordAge(daysAgo(170), null, now) }, { state: 'warn', daysLeft: 10 })
  assert.equal(passwordAge(daysAgo(20), null, now).state, 'fine')
  const inHours = n => ({ status: 'planned', etd: null, scheduled_departure: new Date(now.getTime() + n * 3_600_000).toISOString() })
  const duty = rows => onDutyNow(rows, now.getTime())
  assert.equal(duty([]), false)
  assert.equal(duty([{ status: 'completed', etd: null, scheduled_departure: null }, { status: 'cancelled' }, null]), false)
  assert.equal(duty([{ status: 'broken_arrow', etd: null, scheduled_departure: null }]), true)
  assert.equal(duty([inHours(2)]), true)
  assert.equal(duty([inHours(-1)]), true, 'late to leave is still on duty')
  assert.equal(duty([inHours(72)]), false, 'a trip next week does not put it off for ever')
  assert.equal(duty([{ status: 'planned', etd: null, scheduled_departure: null }]), true)
})

test('Log out asks only when something is still on the phone, and says when it is a distress call', async () => {
  const asked = []
  const run = async (unsent, answer) => {
    const { mayLogOut } = load('components/layout/may-log-out.ts', { '@/lib/sign-out': { unsentReportsBeforeSignOut: async () => unsent } })
    return mayLogOut(async options => { asked.push(options); return answer })
  }
  assert.equal(await run({ count: 0, emergency: false }, false), true)
  assert.equal(asked.length, 0)
  assert.equal(await run({ count: 2, emergency: false }, false), false)
  assert.match(asked[0].message, /^2 reports are still on this phone/)
  assert.equal(await run({ count: 1, emergency: true }, true), true)
  assert.match(asked[1].title, /Broken Arrow has not been sent/)
  // Both Log out controls ask.
  for (const file of ['components/layout/header.tsx', 'components/layout/sidebar.tsx']) assert.match(read(file), /await mayLogOut\(/)
})

// ── public/offline.html ──────────────────────────────────────────────────────
function offlinePage({ online = true, answer, saved = {} }) {
  const script = read('public/offline.html').match(/<script>([\s\S]*?)<\/script>/)[1]
  const listeners = {}, waits = [], state = { reloads: 0, asked: 0, elements: {}, online }
  let pending = null
  vm.runInNewContext(script, {
    navigator: { get onLine() { return state.online } },
    sessionStorage: { getItem: key => saved[key] ?? null, setItem: (key, value) => { saved[key] = value } },
    document: { visibilityState: 'visible', addEventListener: (name, fn) => { listeners[name] = fn }, getElementById: id => state.elements[id] ??= { textContent: '', addEventListener: (_, fn) => { listeners[id] = fn } } },
    window: { addEventListener: (name, fn) => { listeners[name] = fn }, location: { reload: () => { state.reloads += 1 } } },
    // The second host only says whether there is any internet at all.
    fetch: async (url, options) => { if (!url.startsWith('/')) return { type: 'opaque' }; state.asked += 1; state.method = options.method; return answer() },
    Date, JSON, Math, AbortController,
    setTimeout: (fn, ms) => { if (ms === 25000 || ms === 10000) return 'limit'; waits.push(ms / 1000); pending = fn; return waits.length },
    clearTimeout: id => { if (id !== 'limit' && id !== null) pending = null },
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  return { state, waits, saved, tick: async () => { const run = pending; pending = null; run(); await settle(); await settle() }, fire: async name => { listeners[name](); await settle(); await settle() } }
}
const served = (extra = {}) => ({ ok: true, redirected: false, headers: { get: () => 'application/json' }, ...extra })

test('the no-connection page waits longer each time and reloads only when the server answers', async () => {
  const stuck = offlinePage({ answer: () => { throw new Error('no route') } })
  for (let i = 0; i < 5; i++) await stuck.tick()
  assert.deepEqual(stuck.waits, [1, 5, 15, 30, 60, 60])
  assert.equal(stuck.state.elements.title.textContent, 'This network cannot reach TCNP')
  assert.equal(stuck.state.reloads, 0)
  assert.equal(stuck.state.method, 'HEAD')

  // A Wi-Fi sign-in page answers every address with its own page.
  for (const portal of [served({ headers: { get: () => 'text/html' } }), served({ redirected: true }), served({ ok: false })]) {
    const page = offlinePage({ answer: () => portal })
    await page.tick()
    assert.equal(page.state.reloads, 0)
  }

  const back = offlinePage({ answer: () => served() })
  await back.fire('online')
  assert.equal(back.state.reloads, 1)
})

test('the no-connection page asks even when the phone says it is offline, and does not loop when the page itself keeps failing', async () => {
  const offline = offlinePage({ online: false, answer: () => served() })
  await offline.tick()
  assert.equal(offline.state.asked, 1, 'an iPhone can leave its offline flag on by mistake')
  assert.equal(offline.state.reloads, 1)

  const saved = {}
  const first = offlinePage({ answer: () => served(), saved })
  await first.tick()
  assert.equal(first.state.reloads, 1)
  const second = offlinePage({ answer: () => served(), saved })
  assert.deepEqual(second.waits, [15], 'the reload brought this page back: wait longer')
  await second.fire('retry')
  assert.equal(second.state.reloads, 1, 'the button always tries')
})

test('the pages shown when TCNP cannot open say what is safe and what to do', () => {
  const offline = read('public/offline.html')
  assert.match(offline, /Reports saved on this phone are safe/)
  assert.match(offline, /In an emergency, phone Command/)
  assert.doesNotMatch(offline, /Journey Management/)
  // Next renders this one without the app's styles.
  const crash = read('app/global-error.tsx')
  assert.match(crash, /<html lang="en">/)
  assert.doesNotMatch(crash, /className=|@\/components\/ui/)
  assert.match(read('app/not-found.tsx'), /href="\/dashboard"/)
})
