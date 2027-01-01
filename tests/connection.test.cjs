const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const source = ts.transpileModule(fs.readFileSync('lib/connection.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

/** A phone whose flag, servers, clock and screen the test controls. */
function phone({ flag = true, answers = true } = {}) {
  const on = { window: new Map(), document: new Map() }
  const add = kind => (name, fn) => on[kind].set(name, [...(on[kind].get(name) ?? []), fn])
  const state = { flag, answers, asked: [], visible: 'visible', heard: [] }
  const timers = new Map()
  let id = 0, now = 0
  const window = {
    addEventListener: add('window'),
    dispatchEvent(event) { state.heard.push(event.type); for (const fn of on.window.get(event.type) ?? []) fn(event) },
  }
  const mod = { exports: {} }
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, window, Event, AbortController, Promise, Set, Math, Date,
    document: { get visibilityState() { return state.visible }, addEventListener: add('document') },
    navigator: { get onLine() { return state.flag } },
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test' } },
    setTimeout: (fn, ms) => { timers.set(++id, { fn, at: now + ms }); return id },
    clearTimeout: key => timers.delete(key),
    fetch: async url => {
      state.asked.push(url)
      const answer = typeof state.answers === 'function' ? state.answers(url) : state.answers
      if (!answer) throw new TypeError('Load failed')
      return { ok: true, redirected: false, headers: { get: () => 'application/manifest+json' } }
    },
  })
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  return {
    ...mod.exports, state, settle,
    fire: (name, kind = 'window') => { for (const fn of on[kind].get(name) ?? []) fn(new Event(name)) },
    pass: async ms => {
      const until = now + ms
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        now = next[1].at; timers.delete(next[0]); next[1].fn(); await settle()
      }
      now = until
    },
  }
}

test('an iPhone that wrongly says it is offline stays connected, because a server answers', async () => {
  const it = phone({ flag: false })
  let changes = 0
  it.subscribeConnection(() => { changes += 1 })
  await it.settle()
  assert.equal(it.isConnected(), true)
  it.fire('offline'); await it.settle(); await it.pass(5_000)
  assert.equal(it.isConnected(), true)
  assert.equal(changes, 0, 'no message flashes on screen')
  await it.pass(600_000)
  assert.ok(it.state.asked.length <= 4, `one question per event, never a stream of them: ${it.state.asked.length}`)
})

test('either host is enough: a network that cannot reach one still counts as connected', async () => {
  const it = phone({ flag: false, answers: url => url.startsWith('https://db.test') })
  await it.settle(); await it.pass(10_000)
  assert.equal(it.isConnected(), true)
})

test('with nobody answering twice the phone is offline, and it finds its own way back', async () => {
  const it = phone()
  it.state.flag = false; it.state.answers = false
  it.fire('offline'); await it.settle()
  assert.equal(it.isConnected(), true, 'one dropped request is not an outage')
  await it.pass(1_500)
  assert.equal(it.isConnected(), false)
  it.state.answers = true
  await it.pass(5_000)
  assert.equal(it.isConnected(), true, 'the flag still says no and no event came')
  assert.deepEqual(it.state.heard, ['online'], 'what waits for the event is told once')
})

test('a phone that says it is connected is believed at once and costs no request', async () => {
  const it = phone()
  await it.settle(); it.fire('visibilitychange', 'document'); it.fire('focus'); await it.settle(); await it.pass(120_000)
  assert.equal(it.state.asked.length, 0)
  it.state.flag = false; it.state.answers = false
  it.fire('offline'); await it.settle(); await it.pass(1_500)
  assert.equal(it.isConnected(), false)
  it.state.flag = true
  it.fire('online')
  assert.equal(it.isConnected(), true)
  assert.deepEqual(it.state.heard, [], 'the phone announced it itself')
})

test('offline, back and offline again while it is still asking: the last word is checked', async () => {
  const it = phone()
  it.state.flag = false; it.state.answers = false
  it.fire('offline'); await it.settle()
  it.state.flag = true; it.fire('online')
  it.state.flag = false; it.fire('offline'); await it.settle()
  await it.pass(10_000)
  assert.equal(it.isConnected(), false)
  it.state.answers = true
  await it.pass(60_000)
  assert.equal(it.isConnected(), true)
})

test('it asks less and less often, and not at all while nobody is looking', async () => {
  const it = phone()
  it.state.flag = false; it.state.answers = false
  it.fire('offline'); await it.settle(); await it.pass(1_500)
  const start = it.state.asked.length
  await it.pass(5_000 + 15_000 + 30_000 + 60_000)
  assert.equal((it.state.asked.length - start) / 2, 4)
  it.state.visible = 'hidden'
  const before = it.state.asked.length
  await it.pass(600_000)
  assert.equal(it.state.asked.length, before)
  it.state.visible = 'visible'; it.state.answers = true
  it.fire('visibilitychange', 'document'); await it.settle()
  assert.equal(it.isConnected(), true)
})

test('a busy server is not "nobody is signed in", and a refusal still is an answer', () => {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/supabase/error-utils.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require: () => ({}), setTimeout, console })
  const { isServerFault, isTransientNetworkError } = mod.exports
  for (const error of [
    { name: 'AuthRetryableFetchError', status: 0, message: '{}' }, { name: 'AuthApiError', status: 503, code: 'unexpected_failure' },
    { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit' }, { code: '57014', message: 'canceling statement due to statement timeout' },
    { code: 'PGRST003', message: 'Timed out acquiring connection' }, { code: '', message: 'upstream request timeout' }, { code: '53300' },
  ]) assert.equal(isServerFault(error), true, JSON.stringify(error))
  for (const error of [
    { name: 'AuthApiError', status: 403, code: 'session_not_found' }, { name: 'AuthApiError', status: 401, code: 'bad_jwt' },
    { code: 'PGRST116' }, { code: '42501' }, { code: 'PGRST301' }, { code: '42P01' },
  ]) assert.equal(isServerFault(error), false, JSON.stringify(error))
  // Safari's words for a dropped request that went through the service worker.
  assert.equal(isTransientNetworkError({ message: 'TypeError: FetchEvent.respondWith received an error: no-response: no-response' }), true)
  const hook = fs.readFileSync('hooks/useCurrentUser.ts', 'utf8')
  assert.match(hook, /if \(isServerFault\(authError\)\) throw authError/)
  assert.match(hook, /if \(!isPermanentOwner && isServerFault\(error\)\) throw error/)
})

test('nothing in the app decides on the raw flag any more', () => {
  const { execFileSync } = require('node:child_process')
  const files = execFileSync('git', ['ls-files', 'app', 'components', 'hooks', 'lib'], { encoding: 'utf8' }).split('\n').filter(name => /\.tsx?$/.test(name) && fs.existsSync(name))
  const uses = files.filter(name => fs.readFileSync(name, 'utf8').split('\n').some(line => /navigator\.onLine/.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line)))
  // missing-file only holds back an automatic reload.
  assert.deepEqual(uses.filter(name => name !== 'lib/missing-file.ts' && name !== 'lib/connection.ts'), [])
  assert.doesNotMatch(fs.readFileSync('public/offline.html', 'utf8'), /navigator\.onLine/)
})

test('a drop too short to be called offline still has its failed reads read again', () => {
  const { QueryCache } = require('@tanstack/react-query')
  assert.equal(typeof new QueryCache().onOnline, 'function')
  const provider = fs.readFileSync('components/providers/QueryProvider.tsx', 'utf8')
  assert.match(provider, /const readAgain = \(\) => \{ if \(isConnected\(\)\) queryClient\.getQueryCache\(\)\.onOnline\(\) \}/)
  assert.match(provider, /addEventListener\('online', readAgain\)/)
  // So does an open chat: what was sent during the drop is read.
  assert.match(fs.readFileSync('hooks/useChatConversation.ts', 'utf8'), /window\.addEventListener\('online', onOnline\)/)
  // Saved reports go out on every return, announced by the phone or not.
  assert.match(fs.readFileSync('lib/sync-service.ts', 'utf8'), /addEventListener\('online', \(\) => \{\s+setTimeout\(\(\) => syncService\.syncAll\(\), 1000\)/)
})
