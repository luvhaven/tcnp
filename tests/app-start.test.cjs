const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const load = (file, globals = {}) => {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: mod.exports, module: mod, console, setTimeout, clearTimeout, AbortController, DOMException, URL, Promise, Date, JSON, Map, Array, Math, atob, decodeURIComponent, ...globals })
  return mod.exports
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// A small stand-in for the browser's lock manager: one holder, a queue,
// "only if free" and "take it over".
function lockManager() {
  let held = null
  const queue = []
  const next = () => { const waiting = queue.shift(); if (waiting) waiting.grant() }
  return {
    holdForEver() { held = { reject() {} } },
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const grant = () => {
          const holder = { reject }
          held = holder
          Promise.resolve().then(() => callback({ name })).then(
            value => { if (held === holder) { held = null; next() } resolve(value) },
            error => { if (held === holder) { held = null; next() } reject(error) })
        }
        if (options.steal) { if (held) held.reject(new DOMException('taken over', 'AbortError')); return grant() }
        if (!held) return grant()
        if (options.ifAvailable) return void Promise.resolve().then(() => callback(null)).then(resolve, reject)
        const waiting = { grant }
        queue.push(waiting)
        options.signal?.addEventListener('abort', () => {
          const at = queue.indexOf(waiting)
          if (at >= 0) { queue.splice(at, 1); reject(new DOMException('gave up', 'AbortError')) }
        })
      })
    },
  }
}

test('the session lock: a lock nobody will ever release no longer holds the app', async () => {
  const { createBoundedAuthLock } = load('lib/supabase/auth-lock.ts')

  // A free lock is simply taken, and calls still run one at a time.
  const free = lockManager()
  const lock = createBoundedAuthLock(60, free)
  const order = []
  await Promise.all([
    lock('lock:sb', -1, async () => { order.push('a start'); await wait(20); order.push('a end'); return 1 }),
    lock('lock:sb', -1, async () => { order.push('b start'); return 2 }),
  ])
  assert.deepEqual(order, ['a start', 'a end', 'b start'])

  // Held by a frozen page: the library's own lock waited for ever here.
  const stuck = lockManager()
  stuck.holdForEver()
  const began = Date.now()
  assert.equal(await createBoundedAuthLock(60, stuck)('lock:sb', -1, async () => 'session read'), 'session read')
  assert.ok(Date.now() - began >= 50 && Date.now() - began < 2000, 'waited the limit, then took the lock over')

  // "Only if free right now" still answers at once, the way the library expects.
  const busy = lockManager()
  busy.holdForEver()
  await assert.rejects(createBoundedAuthLock(60, busy)('lock:sb', 0, async () => 'never'), error => error.isAcquireTimeout === true)
  assert.equal(await createBoundedAuthLock(60, lockManager())('lock:sb', 0, async () => 'ran'), 'ran')

  // Work that has started finishes with its own answer even if another page
  // then takes the lock: a rejection here would break sign-in until a reload.
  const shared = lockManager()
  const slow = createBoundedAuthLock(40, shared)('lock:sb', -1, async () => { await wait(120); return 'first page' })
  await wait(5)
  const second = createBoundedAuthLock(40, shared)('lock:sb', -1, async () => 'second page')
  assert.deepEqual(await Promise.all([slow, second]), ['first page', 'second page'])

  // A failure inside the work is still the caller's to see.
  await assert.rejects(createBoundedAuthLock(60, lockManager())('lock:sb', -1, async () => { throw new Error('bad token') }), /bad token/)

  // Browsers without the Locks API run the work directly, as before.
  assert.equal(await createBoundedAuthLock(60, null)('lock:sb', -1, async () => 'no locks'), 'no locks')
})

test('"who is signed in?" is asked once, however many parts of a page ask', async () => {
  const { shareIdentityChecks, IDENTITY_KEEP_MS } = load('lib/supabase/shared-identity.ts')
  assert.equal(IDENTITY_KEEP_MS, 30_000)
  let asked = 0, answer = { data: { user: { id: 'u1' } }, error: null }, listener = null, clock = 1_000
  const auth = {
    getUser: async jwt => { asked += 1; await wait(5); return jwt ? { data: { user: { id: 'from-token' } }, error: null } : answer },
    onAuthStateChange: fn => { listener = fn },
  }
  shareIdentityChecks(auth, 30_000, () => clock)

  // The dashboard asked seventeen times, one after another.
  const answers = await Promise.all(Array.from({ length: 17 }, () => auth.getUser()))
  assert.equal(asked, 1)
  assert.ok(answers.every(result => result.data.user.id === 'u1'))

  // Kept for a short while, then asked again.
  clock += 29_000
  await auth.getUser()
  assert.equal(asked, 1)
  clock += 2_000
  await auth.getUser()
  assert.equal(asked, 2)

  // A restored session or renewed token is the same person; anything else is not.
  listener('TOKEN_REFRESHED'); listener('INITIAL_SESSION')
  await auth.getUser()
  assert.equal(asked, 2)
  for (const event of ['SIGNED_OUT', 'SIGNED_IN', 'USER_UPDATED', 'PASSWORD_RECOVERY']) {
    const before = asked
    listener(event)
    await auth.getUser()
    assert.equal(asked, before + 1, event)
  }

  // A failure or "nobody" is never kept: the next caller asks again.
  listener('SIGNED_OUT')
  answer = { data: { user: null }, error: { message: 'Failed to fetch' } }
  await auth.getUser()
  answer = { data: { user: { id: 'u1' } }, error: null }
  const before = asked
  assert.equal((await auth.getUser()).data.user.id, 'u1')
  assert.equal(asked, before + 1)

  // Checking a particular token is a different question.
  assert.equal((await auth.getUser('some.jwt')).data.user.id, 'from-token')
})

test('a session renewal that never answers is cut off; sign-in and saves are not', async () => {
  const pending = []
  const fetchStub = (input, init) => new Promise((resolve, reject) => {
    pending.push(String(input))
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    if (!init?.signal) setTimeout(() => resolve({ ok: true, unbounded: true }), 60)
  })
  const globals = { Request: undefined, fetch: fetchStub }
  globals.globalThis = globals
  const { createSupabaseReadTimeoutFetch, isSupabaseRequestTimeout } = load('lib/supabase/request-timeout.ts', globals)
  const bounded = createSupabaseReadTimeoutFetch('https://abc.supabase.co', 30)

  await assert.rejects(
    bounded('https://abc.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' }),
    error => isSupabaseRequestTimeout(error))
  // Reads were already bounded.
  await assert.rejects(bounded('https://abc.supabase.co/rest/v1/users?select=id', {}), error => isSupabaseRequestTimeout(error))
  // Everything else keeps its normal behaviour: a password sign-in, a save, an upload.
  for (const [url, method] of [
    ['https://abc.supabase.co/auth/v1/token?grant_type=password', 'POST'],
    ['https://abc.supabase.co/rest/v1/chat_messages', 'POST'],
    ['https://abc.supabase.co/storage/v1/object/photos/a.jpg', 'POST'],
    ['https://elsewhere.example/auth/v1/token?grant_type=refresh_token', 'POST'],
  ]) assert.deepEqual(await bounded(url, { method }), { ok: true, unbounded: true }, url)
})

test('a remembered profile is used only for the person the session cookie names', () => {
  const store = new Map()
  const document = { cookie: '' }
  const window = { localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) } }
  const lib = load('lib/remembered-user.ts', { window, document })
  const b64 = value => 'base64-' + Buffer.from(JSON.stringify(value)).toString('base64url')
  const session = id => ({ access_token: 'a.b.c', refresh_token: 'r', user: { id, email: 'é@example.test' } })

  // The three shapes the cookie takes.
  assert.equal(lib.sessionCookieUserId(`theme=dark; sb-abc-auth-token=${b64(session('u1'))}`), 'u1')
  assert.equal(lib.sessionCookieUserId(`sb-abc-auth-token=${encodeURIComponent(JSON.stringify(session('u2')))}`), 'u2')
  const whole = b64(session('u3'))
  assert.equal(lib.sessionCookieUserId(`sb-abc-auth-token.1=${whole.slice(40)}; sb-abc-auth-token.0=${whole.slice(0, 40)}`), 'u3')
  // Anything unreadable is "unknown", never a guess.
  for (const text of ['', 'sb-access-token=placeholder', 'sb-abc-auth-token=base64-!!!!', 'sb-abc-auth-token=%7Bbroken', 'sb-abc-auth-token=' + b64({ user: {} })]) {
    assert.equal(lib.sessionCookieUserId(text), null, text)
  }

  assert.equal(lib.readRememberedUser(), undefined)
  lib.rememberUser({ id: 'u1', full_name: 'Ada', role: 'protocol_officer' })
  assert.equal(lib.rememberedUserId(), 'u1')
  // No session cookie, or someone else's: not used.
  assert.equal(lib.readRememberedUser(), undefined)
  document.cookie = `sb-abc-auth-token=${b64(session('u9'))}`
  assert.equal(lib.readRememberedUser(), undefined)
  // The same person: used.
  document.cookie = `sb-abc-auth-token=${b64(session('u1'))}`
  assert.equal(lib.readRememberedUser().full_name, 'Ada')
  // Sign-out, or an answer of "nobody", removes it.
  lib.rememberUser(null)
  assert.equal(lib.readRememberedUser(), undefined)
  lib.rememberUser({ id: 'u1' })
  lib.forgetRememberedUser()
  assert.equal(lib.rememberedUserId(), null)
  // Damaged storage is ignored.
  store.set('tcnp:current-user:v1', '{not json')
  assert.equal(lib.readRememberedUser(), undefined)
  assert.equal(lib.rememberedUserId(), null)
})

// The page's own watchdog, run against a tiny stand-in for the page.
function page({ splash = true, tried = false } = {}) {
  const state = { splash, reloads: 0, appended: [], timers: [], listeners: {}, stored: new Map(tried ? [['tcnp-boot-retry', '1']] : []) }
  const element = () => ({ style: {}, children: [], setAttribute() {}, appendChild(child) { this.children.push(child) }, parentNode: null })
  const document = {
    querySelector: selector => selector === '[data-boot-splash]' && state.splash ? {} : null,
    getElementById: id => state.appended.find(node => node.id === id) || null,
    createElement: element,
    body: { appendChild(node) { node.parentNode = { removeChild: gone => { state.appended = state.appended.filter(item => item !== gone) } }; state.appended.push(node) } },
  }
  const { BOOT_WATCHDOG_SCRIPT, BOOT_HELP_AFTER_MS } = load('lib/boot-watchdog.ts')
  vm.runInNewContext(BOOT_WATCHDOG_SCRIPT, {
    document,
    window: { addEventListener: (type, fn) => { state.listeners[type] = fn } },
    location: { reload: () => { state.reloads += 1 } },
    sessionStorage: { getItem: key => state.stored.get(key) ?? null, setItem: (key, value) => state.stored.set(key, value) },
    setTimeout: (fn, ms) => { state.timers.push({ fn, ms }) },
    setInterval: (fn, ms) => { state.timers.push({ fn, ms, repeat: true }); return 1 },
    clearInterval() {},
  })
  return { state, BOOT_HELP_AFTER_MS, helpTimer: () => state.timers.find(timer => !timer.repeat), fail: src => state.listeners.error({ target: { tagName: 'SCRIPT', src } }) }
}

test('the loading screen can no longer run for ever when the app\'s code does not arrive', () => {
  // Still on the loading screen after the limit: offer a reload.
  const slow = page()
  assert.equal(slow.helpTimer().ms, slow.BOOT_HELP_AFTER_MS)
  slow.helpTimer().fn()
  assert.equal(slow.state.appended.length, 1)
  const [text, button] = slow.state.appended[0].children
  assert.match(text.textContent, /taking longer than usual/)
  assert.equal(button.textContent, 'Reload')
  button.onclick()
  assert.equal(slow.state.reloads, 1)
  // Once the app does start, the offer goes away.
  slow.state.splash = false
  slow.state.timers.find(timer => timer.repeat).fn()
  assert.equal(slow.state.appended.length, 0)

  // The app started in time: nothing is shown.
  const fine = page({ splash: false })
  fine.helpTimer().fn()
  assert.equal(fine.state.appended.length, 0)

  // A piece of the app failed to download: reload once, then ask, never loop.
  const broken = page()
  broken.fail('https://tcnp.example/_next/static/chunks/1234.js')
  assert.equal(broken.state.reloads, 1)
  assert.equal(broken.state.stored.get('tcnp-boot-retry'), '1')
  const again = page({ tried: true })
  again.fail('https://tcnp.example/_next/static/chunks/1234.js')
  assert.equal(again.state.reloads, 0)
  assert.equal(again.state.appended.length, 1)

  // Not the app's own code, or the app is already running: left alone.
  const other = page()
  other.fail('https://www.youtube.com/iframe_api')
  other.state.listeners.error({ target: { tagName: 'IMG', src: '/_next/static/x.png' } })
  other.state.listeners.error({})
  assert.equal(other.state.reloads, 0)
  const running = page({ splash: false })
  running.fail('https://tcnp.example/_next/static/chunks/lazy.js')
  assert.equal(running.state.reloads, 0)
  assert.equal(running.state.appended.length, 0)
})

test('the app opens without waiting for the session, and is wired to the pieces above', () => {
  const provider = read('components/providers/QueryProvider.tsx')
  // The loading screen goes when the code runs, not when the session reports.
  assert.match(provider, /const ready = useIsClient\(\)/)
  assert.doesNotMatch(provider, /setReady|setDelayed/)
  assert.match(provider, /data-boot-splash=""/)
  assert.match(provider, /sessionStorage\.removeItem\(BOOT_RETRY_KEY\)/)
  // Pages are already reading when the first session report arrives: it must not wipe them.
  const handler = provider.slice(provider.indexOf('onAuthStateChange('), provider.indexOf('return () => subscription.unsubscribe()'))
  const first = handler.indexOf("if (previousUser === undefined && event !== 'SIGNED_OUT') {")
  const later = handler.indexOf("} else if (event === 'SIGNED_OUT' || previousUser !== userId) {")
  assert.ok(first > 0 && later > first)
  assert.doesNotMatch(handler.slice(first, later), /queryClient\.clear\(\)/)
  // Sign-out or a different person still clears everything, the remembered profile first.
  const clearing = handler.slice(later)
  assert.ok(clearing.indexOf('forgetRememberedUser()') > 0 && clearing.indexOf('forgetRememberedUser()') < clearing.indexOf('queryClient.clear()'))

  const layout = read('app/layout.tsx')
  assert.match(layout, /<InlineScript html=\{BOOT_WATCHDOG_SCRIPT\} \/>/)
  assert.doesNotMatch(layout, /boot-mock|PREVIEW-ONLY/)

  const client = read('lib/supabase/client.ts')
  const browser = client.slice(client.indexOf('if (_client) return _client'))
  assert.match(browser, /auth: \{ lock: createBoundedAuthLock\(\) \}/)
  assert.match(browser, /shareIdentityChecks\(_client\.auth\)/)

  const hook = read('hooks/useCurrentUser.ts')
  assert.match(hook, /initialData: \(\) => readRememberedUser<CurrentUser>\(\),\n\s+initialDataUpdatedAt: 0,/)
  assert.match(hook, /const answer = await readCurrentUser\(\)\n[\s\S]{0,200}rememberUser\(answer\)\n\s+return answer/)

  // A renewal that failed is not "signed out": the dashboard offers a retry.
  const dashboard = read('app/(dashboard)/dashboard/page.tsx')
  assert.match(dashboard, /const \{ data: \{ session \}, error: sessionError \} = await supabase\.auth\.getSession\(\)/)
  assert.match(dashboard, /if \(!session && !sessionError\) \{/)
})
