const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const vm = require('node:vm')
const { pathToFileURL } = require('node:url')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() }

/** Runs the page's own script with a clock the test moves by hand. */
function openOfflinePage(network) {
  const script = read('public/offline.html').match(/<script>([\s\S]*)<\/script>/)[1]
  const element = () => ({ textContent: '', disabled: false, on: {}, addEventListener(name, fn) { this.on[name] = fn } })
  const elements = { title: element(), text: element(), note: element(), retry: element() }
  const page = { elements, reloads: 0, asked: [], on: {} }
  let now = 0, id = 0
  const timers = new Map()
  vm.runInNewContext(script, {
    navigator: { onLine: true }, sessionStorage: { getItem: () => null, setItem() {} },
    document: { hidden: false, getElementById: key => elements[key], addEventListener() {} },
    window: { addEventListener(name, fn) { page.on[name] = fn }, location: { reload() { page.reloads += 1 } } },
    AbortController, Promise, Date: { now: () => now },
    setTimeout: (fn, ms) => { timers.set(id += 1, { fn, at: now + ms }); return id },
    clearTimeout: key => timers.delete(key),
    fetch: url => {
      const host = url.startsWith('/') ? 'app' : 'other'
      page.asked.push(host)
      const after = network[host]
      return new Promise((resolve, reject) => {
        if (after === 'refused') reject(new TypeError('Load failed'))
        else if (after !== 'silent') timers.set(id += 1, { at: now + after, fn: () => resolve(host === 'app' ? { ok: true, type: 'basic', redirected: false, headers: { get: () => 'application/json' } } : { ok: false, type: 'opaque' }) })
      })
    },
  })
  page.pass = async ms => {
    const end = now + ms
    for (;;) {
      await settle()
      const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      timers.delete(next[0])
      now = next[1].at
      next[1].fn()
    }
    now = end
    await settle()
  }
  return page
}

test('offline page: a slow mobile connection is waited for, and the app opened once', async () => {
  const page = openOfflinePage({ app: 12_000, other: 200 })
  await page.pass(12_500)
  assert.equal(page.reloads, 0)
  assert.deepEqual(page.asked, ['app'], 'one question at a time')
  await page.pass(1_000)
  assert.equal(page.reloads, 1)
  await page.pass(120_000)
  assert.equal(page.reloads, 1, 'reloads once, after TCNP has answered')
})

test('offline page: says whether the network or the whole internet is at fault', async () => {
  const network = { app: 'silent', other: 200 }
  const blocked = openOfflinePage(network)
  await blocked.pass(27_000)
  assert.notEqual(blocked.elements.title.textContent, 'This network cannot reach TCNP', 'one failure is not proof')
  await blocked.pass(31_000)
  assert.equal(blocked.elements.title.textContent, 'This network cannot reach TCNP')
  assert.equal(blocked.reloads, 0)
  // Moving to Wi-Fi opens the app without a tap.
  network.app = 100
  await blocked.pass(31_000)
  assert.equal(blocked.reloads, 1)

  // A change of network is acted on at once, not after the old attempt ends.
  const moved = { app: 'silent', other: 200 }
  const moving = openOfflinePage(moved)
  await moving.pass(5_000)
  moved.app = 100
  moving.on.online()
  await moving.pass(200)
  assert.equal(moving.reloads, 1)
  await moving.pass(60_000)
  assert.equal(moving.reloads, 1)

  const offline = openOfflinePage({ app: 'refused', other: 'refused' })
  await offline.pass(1_500)
  assert.equal(offline.elements.title.textContent, 'No internet connection')
  assert.match(offline.elements.note.textContent, /Safari/)
  offline.elements.retry.on.click()
  await offline.pass(0)
  assert.equal(offline.elements.retry.disabled, false, 'the button comes back')
  assert.equal(offline.reloads, 0)
})

test('service worker: opening a page has a time limit and falls back to the offline page', async () => {
  const config = read('next.config.js')
  const source = config.match(/request\.mode === 'navigate',\n\s+handler: (async \(\{ request \}\) => \{[\s\S]*?\n {8}\}),\n/)[1]
  const run = fetch => vm.runInNewContext(`(${source})`, {
    fetch, Promise, AbortController,
    Request: class { constructor(from, init) { this.signal = init.signal } }, Error, clearTimeout() {}, Response: { error: () => 'error' },
    setTimeout: fn => { setImmediate(fn) },
    caches: { match: async (url, options) => options.ignoreSearch && url === '/offline.html' ? 'offline page' : undefined },
  })({ request: {} })
  assert.equal(await run(async () => 'the page'), 'the page')
  let stalled
  assert.equal(await run(page => { stalled = page; return new Promise(() => {}) }), 'offline page')
  assert.equal(stalled.signal.aborted, true, 'the stalled request is cancelled, so the next one is not held behind it')
  assert.equal(await run(async () => { throw new TypeError('Load failed') }), 'offline page')
  assert.ok(config.indexOf("request.mode === 'navigate'") < config.indexOf("!url.pathname.startsWith('/_next/static/')"), 'comes before the general rule')
})

test('gateway: passes sign-in and changes through, and only vouches for its own address', async t => {
  const seen = []
  const app = http.createServer((request, response) => {
    let body = ''
    request.on('data', part => { body += part }).on('end', () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body })
      if (request.url.startsWith('/private')) return response.writeHead(307, { location: `http://${request.headers.host}/login?next=%2Fprivate` }).end()
      if (request.url === '/away') return response.writeHead(302, { location: 'https://elsewhere.test/x' }).end()
      response.writeHead(200, { 'set-cookie': ['a=1; Path=/', 'b=2; Path=/'], 'content-type': 'text/plain' }).end('hello')
    })
  })
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve))
  t.after(() => app.close())
  const { default: gateway } = await import(pathToFileURL(path.resolve('gateway/worker.mjs')).href)
  const env = { APP_ORIGIN: `http://127.0.0.1:${app.address().port}`, GATEWAY_KEY: 'shared' }
  const here = 'https://tcnp.example.workers.dev'
  const send = (url, init) => gateway.fetch(new Request(here + url, init), env)

  const signIn = await send('/api/auth/login?x=1', {
    method: 'POST', body: '{"email":"a"}',
    headers: { origin: here, referer: `${here}/login`, cookie: 'c=3', 'cf-connecting-ip': '102.89.1.2', 'x-tcnp-client-ip': '6.6.6.6' },
  })
  assert.equal(await signIn.text(), 'hello')
  assert.deepEqual(signIn.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/'])
  assert.equal(seen[0].url, '/api/auth/login?x=1')
  assert.equal(seen[0].body, '{"email":"a"}')
  assert.equal(seen[0].headers.origin, env.APP_ORIGIN)
  assert.equal(seen[0].headers.referer, `${env.APP_ORIGIN}/login`)
  assert.equal(seen[0].headers.cookie, 'c=3')
  assert.equal(seen[0].headers['x-tcnp-client-ip'], '102.89.1.2', 'a visitor cannot choose their own address')

  await send('/api/location-sharing', { method: 'POST', body: '{}', headers: { origin: 'https://evil.test' } })
  assert.equal(seen[1].headers.origin, 'https://evil.test', 'another site is still refused by the app')

  assert.equal((await send('/private')).headers.get('location'), `${here}/login?next=%2Fprivate`)
  assert.equal((await send('/away')).headers.get('location'), 'https://elsewhere.test/x')

  const down = await gateway.fetch(new Request(`${here}/`), { APP_ORIGIN: 'http://127.0.0.1:1' })
  assert.equal(down.status, 502)
})

test('rate limits: the gateway is believed about an address only with the shared key', () => {
  const load = env => {
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(read('lib/security/rate-limit.ts'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText, { require, exports: mod.exports, module: mod, process: { env }, Map, Date, Promise })
    return mod.exports.getClientIp
  }
  const headers = key => new Headers({ 'x-real-ip': '172.64.0.1', 'x-tcnp-client-ip': '102.89.1.2', ...(key ? { 'x-tcnp-gateway-key': key } : {}) })
  assert.equal(load({ GATEWAY_KEY: 'shared' })(headers('shared')), '102.89.1.2')
  assert.equal(load({ GATEWAY_KEY: 'shared' })(headers('wrong')), '172.64.0.1')
  assert.equal(load({ GATEWAY_KEY: 'shared' })(headers()), '172.64.0.1')
  assert.equal(load({})(headers('')), '172.64.0.1')
})
