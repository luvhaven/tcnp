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

const failure = (name, message = name) => Object.assign(new Error(message), { name })
/**
 * The few parts of IndexedDB the outbox uses. `phone` decides what goes wrong:
 * `open` (an error, or 'never' for no answer) and `commit` (called after the
 * work of a transaction is done; returns the error it ends with, if any).
 */
function fakeIndexedDB(rows, phone = {}) {
  phone.connections = []
  const connect = () => {
    const db = {
      dead: false, closed: false,
      close() { db.closed = true },
      /** iPhone: everything under way ends, every later use throws. `tell`: and the page is told. */
      drop({ tell = false } = {}) { db.dead = true; if (tell) db.onclose?.() },
      transaction: (_, mode) => {
        if (db.dead || db.closed) throw failure('InvalidStateError', 'The database connection is closing.')
        // Requests are answered one after another; the transaction ends when there are no more.
        const staged = new Map(rows)
        const asked = []
        const ask = work => { const request = {}; asked.push([request, work]); return request }
        const tx = { objectStore: () => ({
          add: row => ask(() => { staged.set(row.id, plain(row)) }),
          put: row => ask(() => { staged.set(row.id, plain(row)) }),
          get: id => ask(() => staged.has(id) ? plain(staged.get(id)) : undefined),
          getAll: () => ask(() => [...staged.values()].map(plain)),
          delete: id => ask(() => { staged.delete(id) }),
          clear: () => ask(() => { staged.clear() }),
        }) }
        const step = () => {
          const next = asked.shift()
          if (next) { next[0].result = next[1](); next[0].onsuccess?.({ target: next[0] }); setTimeout(step, 0); return }
          const save = () => { if (mode === 'readwrite') { rows.clear(); for (const [id, row] of staged) rows.set(id, row) } }
          const error = phone.commit?.({ db, mode, save })
          if (error) { tx.error = error; tx.onabort?.() } else { save(); tx.oncomplete?.() }
        }
        setTimeout(step, 0)
        return tx
      },
    }
    phone.connections.push(db)
    return db
  }
  return { open: () => {
    const request = {}
    phone.opens = (phone.opens ?? 0) + 1
    if (phone.open === 'never') { phone.unanswered = () => { request.result = connect(); request.onsuccess() }; return request }
    setTimeout(() => {
      if (phone.open) { request.error = phone.open; request.onerror(); return }
      request.result = connect(); request.onsuccess({ target: request })
    }, 0)
    return request
  } }
}
const openQueue = ({ cookie = '', session = null, rows = new Map(), phone = {}, globals = {} } = {}) => {
  const asked = []
  const document = { cookie }
  const { offlineQueue, OutboxOwnerUnknownError } = load('lib/offline-queue.ts', {
    '@/lib/supabase/client': { createClient: () => ({ auth: { getSession: async () => { asked.push('session'); return { data: { session } } } } }) },
  }, { window: { indexedDB: {} }, indexedDB: fakeIndexedDB(rows, phone), document, ...globals })
  return { offlineQueue, OutboxOwnerUnknownError, rows, asked, phone, document }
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

// ── The phone drops its storage ──────────────────────────────────────────────
const distress = { report_id: 'r1', journey_id: 'j1', call_sign: 'broken_arrow', status: 'broken_arrow' }
const me = cookieOf('officer-a')

test('after the phone has dropped its storage, a Broken Arrow is still saved and still read', async () => {
  for (const tell of [false, true]) {
    const { offlineQueue, rows, phone } = openQueue({ cookie: me })
    await offlineQueue.getAllPending()
    phone.connections[0].drop({ tell })
    await offlineQueue.addToQueue('journey_report', distress)
    assert.equal(rows.size, 1)
    phone.connections[1].drop({ tell })
    assert.equal((await offlineQueue.getAllPending()).length, 1)
    phone.connections[2].drop({ tell })
    await offlineQueue.removeFromQueue([...rows.keys()][0])
    assert.equal(rows.size, 0)
    assert.equal(phone.opens, 4)
  }
})

test('saved, but the connection went before the phone could say so: one report, and the officer is told it is saved', async () => {
  for (const error of [failure('UnknownError', 'Connection to Indexed Database server lost. Refresh the page to try again'), failure('AbortError'), new Error('Connection to Indexed Database server lost.')]) {
    const { offlineQueue, rows, phone } = openQueue({ cookie: me })
    let first = true
    phone.commit = ({ db, save }) => { if (!first) return; first = false; save(); db.drop(); return error }
    const id = await offlineQueue.addToQueue('journey_report', distress)
    assert.deepEqual([...rows.keys()], [id])
    assert.equal(rows.get(id).data.report_id, 'r1')
  }
})

test('a phone that is full says so at once, and nothing is tried twice', async () => {
  const { offlineQueue, rows, phone } = openQueue({ cookie: me })
  let tries = 0
  phone.commit = () => { tries += 1; return failure('QuotaExceededError') }
  await assert.rejects(offlineQueue.addToQueue('journey_report', distress), { name: 'QuotaExceededError' })
  assert.deepEqual([tries, rows.size, phone.opens], [1, 0, 1])
})

test('late news of an old connection does not take the new one away, and callers share one opening', async () => {
  const { offlineQueue, phone } = openQueue({ cookie: me })
  await Promise.all([offlineQueue.getAllPending(), offlineQueue.getAllPending(), offlineQueue.addToQueue('journey_report', distress)])
  assert.equal(phone.opens, 1)
  phone.connections[0].drop()
  await Promise.all([offlineQueue.getAllPending(), offlineQueue.getAllPending()])
  assert.equal(phone.opens, 2)
  phone.connections[0].onclose()
  phone.connections[0].onversionchange()
  await offlineQueue.getAllPending()
  assert.equal(phone.opens, 2)
  // A newer version of the app asks for the storage: this one lets go, then opens it again when needed.
  phone.connections[1].onversionchange()
  assert.equal(phone.connections[1].closed, true)
  assert.equal((await offlineQueue.getAllPending()).length, 1)
  assert.equal(phone.opens, 3)
})

test('one failed or unanswered opening does not end the outbox for the visit', async () => {
  const failed = openQueue({ cookie: me, phone: { open: failure('UnknownError') } })
  await assert.rejects(failed.offlineQueue.addToQueue('journey_report', distress), /Offline storage is unavailable/)
  await assert.rejects(failed.offlineQueue.getAllPending(), /Offline storage is unavailable/, 'not "nothing waiting"')
  failed.phone.open = undefined
  await failed.offlineQueue.addToQueue('journey_report', distress)
  assert.equal(failed.rows.size, 1)

  // The time limit is run by hand, so the test waits for nothing.
  let limit
  const silent = openQueue({ cookie: me, phone: { open: 'never' }, globals: { setTimeout: run => { limit = run; return 1 }, clearTimeout() {} } })
  const asked = silent.offlineQueue.init()
  limit()
  await asked
  const again = silent.offlineQueue.init()
  const second = silent.phone.unanswered
  second()
  await again
  const [kept] = silent.phone.connections
  // The first answer comes in after all: it is not needed, and the one in use stays.
  second()
  assert.equal(silent.phone.connections[1].closed, true)
  assert.equal(kept.closed, false)
})

test('a report saved while the storage is already opening gets a full wait of its own', async () => {
  const limits = []
  const slow = openQueue({ cookie: me, phone: { open: 'never' }, globals: { setTimeout: (run, wait) => { if (wait < 1000) return setTimeout(run, wait); limits.push(run); return 1 }, clearTimeout() {} } })
  const badge = slow.offlineQueue.getAllPending()
  const saving = slow.offlineQueue.addToQueue('journey_report', distress)
  const first = slow.phone.unanswered
  limits[0]()
  await assert.rejects(badge)
  first() // the phone answers just after the first wait is over
  slow.phone.unanswered()
  await saving
  assert.equal(slow.rows.size, 1)
})

test('a reading the phone never answers is given up and done again, so it holds nothing up', async () => {
  // Only the reading that gets stuck is cut short; on a busy computer the others may take longer.
  let hurry = false
  const quick = (run, wait) => setTimeout(run, wait === 8000 && hurry ? (hurry = false, 20) : wait)
  const rows = new Map()
  const ctx = openQueue({ cookie: me, rows, globals: { setTimeout: quick } })
  await ctx.offlineQueue.addToQueue('journey_report', distress)
  const [stuck] = ctx.phone.connections
  stuck.transaction = () => ({ objectStore: () => ({ getAll: () => ({}) }) })
  hurry = true
  assert.equal((await ctx.offlineQueue.getAllPending()).length, 1)
  assert.equal(stuck.closed, true)
})

test('while the phone cannot be read, the count is the last one known, and only ever this officer’s', async () => {
  const { offlineQueue, phone, document } = openQueue({ cookie: me })
  const { syncService } = load('lib/sync-service.ts', { './offline-queue': { offlineQueue }, sonner: quietToast([]), '@/lib/monitoring/report-error': { reportError() {} }, '@/lib/journey-report': {}, '@/lib/supabase/client': {} })
  await offlineQueue.addToQueue('journey_report', distress)
  assert.deepEqual([await syncService.getPendingCount(), await syncService.hasPendingEmergency()], [1, true])
  phone.commit = () => failure('UnknownError')
  assert.deepEqual([await syncService.getPendingCount(), await syncService.hasPendingEmergency()], [1, true])
  // What the Log out button asks.
  const { unsentReportsBeforeSignOut } = load('lib/sign-out.ts', { '@/lib/sync-service': { syncService }, '@/lib/supabase/client': {}, '@/components/theatre/DenChecklist': {}, '@/lib/device-push': {}, '@/lib/companion-tracker': {}, '@/lib/native-shell': {} })
  assert.deepEqual(plain(await unsentReportsBeforeSignOut()), { count: 1, emergency: true })

  document.cookie = cookieOf('officer-b')
  assert.deepEqual([await syncService.getPendingCount(), await syncService.hasPendingEmergency()], [0, false])
  document.cookie = me
  assert.equal(await syncService.getPendingCount(), 0, 'forgotten once somebody else has signed in')
  phone.commit = undefined
  assert.equal(await syncService.getPendingCount(), 1, 'and the report itself was there all along')
})

// ── Sending what was saved ───────────────────────────────────────────────────
function sync(entries, error) {
  const said = [], refused = [], retried = [], removed = [], sent = [], ctx = {}
  const { syncService } = load('lib/sync-service.ts', {
    sonner: quietToast(said), '@/lib/monitoring/report-error': { reportError() {} }, '@/lib/journey-report': {},
    '@/lib/supabase/client': { createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
      from: () => ({ upsert: async rows => { sent.push(rows[0].id); return { error } } }),
    }) },
    './offline-queue': { offlineQueue: {
      getQueueCount: async () => entries.length, getAllPending: async () => entries, removeFromQueue: async id => { if (ctx.cannotRemove) throw failure('UnknownError'); removed.push(id) },
      incrementRetry: async id => { retried.push(id) }, lastKnown: async () => ({ count: 0, emergency: false }), markRefused: async (id, reason) => { if (ctx.cannotWrite) throw failure('QuotaExceededError'); refused.push([id, reason]) },
    } },
  }, { navigator: { onLine: true } })
  return Object.assign(ctx, { syncService, said, refused, retried, removed, sent })
}
test('a report Command has, but the phone could not take off the list, is never sent again', async () => {
  const ctx = sync([incident('a'), incident('b')], null)
  ctx.cannotRemove = true
  await ctx.syncService.syncAll()
  assert.deepEqual([ctx.sent, ctx.removed], [['a', 'b'], []], 'and it does not hold up the next one')
  ctx.cannotRemove = false
  await ctx.syncService.syncAll()
  assert.deepEqual([ctx.sent, ctx.removed], [['a', 'b'], ['a', 'b']])
})

const incident = (id, extra) => ({ id, ownerId: 'me', type: 'incident', data: { id }, timestamp: 1, ...extra })

test('a refusal is said once and then waits for the officer, not sent every 30 seconds', async () => {
  const first = sync([incident('a')], { code: 'P0001', message: 'This journey is already closed' })
  await first.syncService.syncAll({ quiet: true })
  assert.deepEqual(first.refused, [['a', 'This journey is already closed.']])
  assert.deepEqual(first.removed, [], 'never thrown away')
  assert.match(first.said.join(), /not accepted.*already closed.*kept in your Outbox/)

  const full = sync([incident('a')], { code: 'P0001', message: 'This journey is already closed' })
  full.cannotWrite = true
  await full.syncService.syncAll({ quiet: true }); await full.syncService.syncAll({ quiet: true })
  assert.deepEqual([full.sent, full.said.length], [['a'], 1], 'also on a phone too full to write it down')
  full.cannotWrite = false
  await full.syncService.syncAll({ quiet: true })
  assert.deepEqual([full.sent, full.refused], [['a'], [['a', 'This journey is already closed.']]], 'written down once the phone can, without sending it again')
  await full.syncService.syncAll({ refused: true })
  assert.deepEqual(full.sent, ['a', 'a'], 'unless the officer asks')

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
