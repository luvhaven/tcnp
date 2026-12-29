// What happens to a report that cannot go out at once: saved without a session,
// refused by the server, sent late, or announced late to Command.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const plain = value => JSON.parse(JSON.stringify(value))
/** Runs a source file and its own imports; `imports` stands in for the named ones. */
function load(file, imports, globals = {}) {
  const cache = {}
  const run = source => {
    if (cache[source]) return cache[source]
    const mod = { exports: {} }
    cache[source] = mod.exports
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true },
    }).outputText, {
      exports: mod.exports, module: mod, crypto: globalThis.crypto, AbortController, setTimeout, clearTimeout, atob, TextDecoder, Uint8Array, URL,
      console: { ...console, log() {}, warn() {}, error() {} }, ...globals,
      require: name => name in imports ? imports[name]
        : name.startsWith('@/') ? run(`${name.slice(2)}.ts`)
          : name.startsWith('./') ? run(`${source.slice(0, source.lastIndexOf('/'))}/${name.slice(2)}.ts`) : require(name),
    })
    return mod.exports
  }
  return run(file)
}
const quietToast = said => ({ toast: { success: m => said.push(`success: ${m}`), error: (m, o) => said.push(`error: ${m} ${o?.description ?? ''}`) } })

/** The few parts of IndexedDB the outbox uses. */
function fakeIndexedDB(rows) {
  const later = (request, result) => { setTimeout(() => { request.result = result; request.onsuccess?.({ target: request }) }, 0); return request }
  const db = {
    transaction: () => {
      const tx = { objectStore: () => ({
        add: row => { rows.set(row.id, plain(row)); setTimeout(() => tx.oncomplete?.(), 1); return {} },
        put: row => { rows.set(row.id, plain(row)); return later({}, undefined) },
        get: id => later({}, rows.has(id) ? plain(rows.get(id)) : undefined),
        getAll: () => later({}, [...rows.values()].map(plain)),
        delete: id => { rows.delete(id); return later({}, undefined) },
      }) }
      return tx
    },
  }
  return { open: () => later({}, db) }
}
const openQueue = ({ cookie = '', session = null, rows = new Map() } = {}) => {
  const asked = []
  const { offlineQueue, OutboxOwnerUnknownError } = load('lib/offline-queue.ts', {
    '@/lib/supabase/client': { createClient: () => ({ auth: { getSession: async () => { asked.push('session'); return { data: { session } } } } }) },
  }, { window: { indexedDB: {} }, indexedDB: fakeIndexedDB(rows), document: { cookie } })
  return { offlineQueue, OutboxOwnerUnknownError, rows, asked }
}
const cookieOf = id => `sb-abc-auth-token=${encodeURIComponent(JSON.stringify({ user: { id }, expires_at: 1 }))}`

test('a Broken Arrow in a dead zone is saved for the officer signed in on the phone, even with an expired session', async () => {
  const { offlineQueue, rows, asked } = openQueue({ cookie: cookieOf('officer-a') })
  await offlineQueue.addToQueue('journey_report', { report_id: 'r1', journey_id: 'j1', call_sign: 'broken_arrow', status: 'broken_arrow' }, 'Pastor Ade: Nest → Theatre')
  const [saved] = [...rows.values()]
  assert.equal(saved.ownerId, 'officer-a')
  assert.equal(saved.about, 'Pastor Ade: Nest → Theatre')
  assert.equal(saved.isEmergency, true)
  assert.equal((await offlineQueue.getAllPending()).length, 1)
  assert.deepEqual(asked, [], 'no session renewal, which needs the connection')
})

test('one officer never sees another’s reports, and "cannot tell" is not "nothing waiting"', async () => {
  const rows = new Map([['x', { id: 'x', ownerId: 'officer-a', retries: 0 }]])
  assert.equal((await openQueue({ cookie: cookieOf('officer-b'), rows }).offlineQueue.getAllPending()).length, 0)
  await assert.rejects(openQueue({ rows }).offlineQueue.getAllPending(), error => error.name === 'OutboxOwnerUnknownError')
})

test('a refused report is kept with the reason', async () => {
  const { offlineQueue, rows } = openQueue({ cookie: cookieOf('officer-a'), rows: new Map([['x', { id: 'x', ownerId: 'officer-a', retries: 2 }]]) })
  await offlineQueue.markRefused('x', 'This journey is already closed.')
  assert.equal(rows.get('x').retries, 3)
  assert.equal(rows.get('x').refused.reason, 'This journey is already closed.')
})

test('a refused report sent again at the officer’s request, into a lost connection, goes back to waiting', async () => {
  const { offlineQueue, rows } = openQueue({ cookie: cookieOf('officer-a'), rows: new Map([['x', { id: 'x', ownerId: 'officer-a', retries: 2, refused: { reason: 'x', at: 1 } }]]) })
  let told = 0
  offlineQueue.onChange(() => { told += 1 })
  await offlineQueue.incrementRetry('x')
  assert.equal(rows.get('x').refused, undefined, 'else it would never be tried again by itself')
  assert.equal(told, 1)
  await offlineQueue.incrementRetry('x')
  assert.deepEqual([rows.get('x').retries, told], [4, 1])
})

// ── Sending what was saved ───────────────────────────────────────────────────
function sync(entries, error) {
  const said = [], refused = [], retried = [], removed = [], sent = []
  const { syncService } = load('lib/sync-service.ts', {
    sonner: quietToast(said), '@/lib/monitoring/report-error': { reportError() {} }, '@/lib/journey-report': {},
    '@/lib/supabase/client': { createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
      from: () => ({ upsert: async rows => { sent.push(rows[0].id); return { error } } }),
    }) },
    './offline-queue': { offlineQueue: {
      getQueueCount: async () => entries.length, getAllPending: async () => entries, removeFromQueue: async id => { removed.push(id) },
      incrementRetry: async id => { retried.push(id) }, markRefused: async (id, reason) => { refused.push([id, reason]) },
    } },
  }, { navigator: { onLine: true } })
  return { syncService, said, refused, retried, removed, sent }
}
const incident = (id, extra) => ({ id, ownerId: 'me', type: 'incident', data: { id }, timestamp: 1, ...extra })

test('a refusal is said once and then waits for the officer, not sent every 30 seconds', async () => {
  const first = sync([incident('a')], { code: 'P0001', message: 'This journey is already closed' })
  await first.syncService.syncAll({ quiet: true })
  assert.deepEqual(first.refused, [['a', 'This journey is already closed.']])
  assert.deepEqual(first.removed, [], 'never thrown away')
  assert.match(first.said.join(), /not accepted.*already closed.*kept in your Outbox/)

  const waiting = sync([incident('a', { refused: { reason: 'x', at: 1 } }), incident('b')], null)
  await waiting.syncService.syncAll({ quiet: true })
  assert.deepEqual(waiting.sent, ['b'])
  const asked = sync([incident('a', { refused: { reason: 'x', at: 1 } })], null)
  await asked.syncService.syncAll({ refused: true })
  assert.deepEqual(asked.sent, ['a'])
  assert.deepEqual(asked.removed, ['a'])
})

test('trouble at the server is a retry, not a refusal, and the background says nothing about it', async () => {
  const ctx = sync([incident('a')], { code: '57014', message: 'canceling statement due to statement timeout' })
  await ctx.syncService.syncAll({ quiet: true })
  assert.deepEqual(ctx.retried, ['a'])
  assert.deepEqual(ctx.refused, [])
  assert.deepEqual(ctx.said, [])
})

// ── All normal check-ins ─────────────────────────────────────────────────────
test('a check-in that meets a busy server is saved; one that is refused is not', async () => {
  const report = answer => {
    const queued = []
    const lib = load('lib/journey-report.ts', {
      '@/lib/supabase/client': { createClient: () => ({ rpc: () => { const request = Promise.resolve(answer); request.abortSignal = () => request; return request } }) },
      '@/lib/offline-queue': { offlineQueue: { addToQueue: async (type, data, about) => { queued.push([type, about]) } } },
      '@/lib/journey-updates': { broadcastJourneyUpdate: async () => true },
    }, { navigator: { onLine: true } })
    return { lib, queued }
  }
  const busy = report({ data: null, error: { message: 'upstream request timeout' }, status: 504 })
  assert.equal((await busy.lib.sendSitrep({ journeyId: 'j1', allowQueue: true, about: 'Pastor Ade' })).state, 'queued')
  assert.deepEqual(busy.queued, [['journey_sitrep', 'Pastor Ade']])
  const refused = report({ data: null, error: { code: '42501', message: 'Not your journey' }, status: 403 })
  await assert.rejects(refused.lib.sendSitrep({ journeyId: 'j1', allowQueue: true }))
  assert.deepEqual(refused.queued, [])
})

// ── Telling Command ──────────────────────────────────────────────────────────
test('"Command has been alerted" is said only when the server says so, and a lost alert is sent again', async () => {
  const run = async answers => {
    const waits = [], left = [...answers]
    const { broadcastJourneyUpdate } = load('lib/journey-updates.ts', {}, {
      fetch: async () => { const next = left.shift(); if (next === 'lost') throw new TypeError('Failed to fetch'); return { status: next } },
      setTimeout: (done, ms) => { waits.push(ms); done() },
    })
    return { told: await broadcastJourneyUpdate('j1', 'broken_arrow'), waits, left: left.length }
  }
  assert.deepEqual(await run([200]), { told: true, waits: [], left: 0 })
  assert.deepEqual(await run(['lost', 503, 200]), { told: true, waits: [4000, 15000], left: 0 })
  assert.deepEqual(await run([409, 200]), { told: false, waits: [], left: 1 }, 'an answer that says no is final')
  assert.deepEqual(await run([429, 'lost', 500, 502, 200]), { told: false, waits: [4000, 15000, 45000], left: 1 })
})

test('a traffic report that waited on the phone still reaches Command, and says when it was made', async () => {
  const JOURNEY = '11111111-1111-4111-8111-111111111111', now = Date.now()
  const minutesAgo = m => new Date(now - m * 60_000).toISOString()
  const announce = async event => {
    const inserted = [], tables = {
      users: [{ id: 'me', email: 'me@example.org', full_name: 'Ada', role: 'delta_oscar', is_active: true, activation_status: 'active' }, { id: 'command', email: 'c@example.org', is_active: true, activation_status: 'active' }],
      journeys: [{ id: JOURNEY, status: 'cocktail', origin: 'Nest', destination: 'Theatre', program_id: null, papa_id: null }],
      journey_duty_officers: [{ user_id: 'me', is_lead: true, status: 'acknowledged' }],
      journey_events: [event], notifications: [], unit_memberships: [],
    }
    const db = { from: table => {
      let rows = tables[table] ?? []
      const chain = {
        select: () => chain, in: () => chain, or: () => chain, not: () => chain, order: () => chain, limit: () => chain,
        eq: (column, value) => { if (!/[.>]/.test(column)) rows = rows.filter(row => !(column in row) || row[column] === value); return chain },
        gte: (column, value) => { rows = rows.filter(row => row[column] >= value); return chain },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        insert: async added => { inserted.push(...[].concat(added)); return { error: null } },
        then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
      }
      return chain
    } }
    const { POST } = load('app/api/journeys/notify/route.ts', {
      'next/server': { NextResponse: { json: (body, init) => ({ status: init?.status ?? 200, body }) } },
      '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) } }) },
      '@/lib/supabase/admin': { createAdminClient: () => db }, '@/lib/utils': { isAdmin: () => false },
      '@/lib/programme-head': { callerHeadsProgramme: async () => false }, '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: true }) },
    })
    const answer = await POST({ json: async () => ({ journey_id: JOURNEY, event: 'call_sign', call_sign: 'red_cocktail' }) })
    return { status: answer.status, inserted: plain(inserted) }
  }
  const row = { id: 'e1', journey_id: JOURNEY, event_type: 'Red Cocktail', description: 'Blocked road' }
  const late = await announce({ ...row, triggered_at: minutesAgo(40), created_at: minutesAgo(0) })
  assert.equal(late.status, 200)
  assert.equal(late.inserted.length, 1)
  const tapped = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hour12: false }).format(now - 40 * 60_000)
  assert.ok(late.inserted[0].message.endsWith(`Reported at ${tapped}, received late.`), late.inserted[0].message)
  const onTime = await announce({ ...row, triggered_at: minutesAgo(1), created_at: minutesAgo(0) })
  assert.doesNotMatch(onTime.inserted[0].message, /received late/)
  const old = await announce({ ...row, triggered_at: minutesAgo(40), created_at: minutesAgo(39) })
  assert.equal(old.status, 409, 'a report received long ago is not news')
})
