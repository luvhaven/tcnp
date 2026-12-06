const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const compile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText

function loadRule() {
  const mod = { exports: {} }
  vm.runInNewContext(compile('lib/sitrep.ts'), { module: mod, exports: mod.exports, Date, Math, Number, String, Set, Boolean })
  return mod.exports
}

// lib/journey-report.ts with the database and outbox stubbed.
function loadReports(rpc) {
  const calls = { rpc: [], queued: [] }
  const supabase = {
    rpc: (name, params) => {
      calls.rpc.push({ name, params })
      const result = Promise.resolve().then(() => rpc(name, params))
      return { abortSignal: () => result, then: (a, b) => result.then(a, b) }
    },
  }
  const stubs = {
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/offline-queue': { offlineQueue: { addToQueue: async (type, data) => { calls.queued.push({ type, data }); return 'q1' } } },
    '@/lib/journey-updates': { broadcastJourneyUpdate: () => { calls.announced = true } },
    '@/lib/constants/call-signs': { CALL_SIGN_KEY_TO_DB_ENUM: {} },
  }
  const mod = { exports: {} }
  vm.runInNewContext(compile('lib/journey-report.ts'), {
    module: mod, exports: mod.exports, require: name => stubs[name], crypto: globalThis.crypto,
    AbortController, setTimeout, clearTimeout, Promise, Date, Object, Error, String, Boolean, Math, Set, RegExp, TypeError, console: { warn() {} },
  })
  return { lib: mod.exports, calls }
}

const MIN = 60_000
const at = minutesAgo => ({ now: 1_000_000_000, lastReportAt: 1_000_000_000 - minutesAgo * MIN })

test('SITREP health: green on time, amber after one missed, red after two', () => {
  const { sitrepHealth } = loadRule()
  assert.equal(sitrepHealth({ status: 'cocktail', ...at(1) }).state, 'on_time')
  assert.equal(sitrepHealth({ status: 'cocktail', ...at(3.25) }).state, 'on_time', 'thirty seconds of grace')
  const late = sitrepHealth({ status: 'first_course', ...at(4) })
  assert.equal(late.state, 'late')
  assert.equal(late.missed, 1)
  const overdue = sitrepHealth({ status: 'dessert', ...at(10) })
  assert.equal(overdue.state, 'overdue')
  assert.equal(overdue.missed, 3)
  assert.equal(sitrepHealth({ status: 'broken_arrow', ...at(7) }).state, 'overdue')
})

test('the clock runs only in transit: paused at the Theatre, back on for the return leg', () => {
  const { sitrepHealth, sitrepPaused } = loadRule()
  assert.equal(sitrepHealth({ status: 'chapman', ...at(90) }).state, 'paused')
  assert.equal(sitrepPaused('chapman', false), true)
  assert.equal(sitrepHealth({ status: 'chapman', returning: true, ...at(1) }).state, 'on_time')
  assert.equal(sitrepHealth({ status: 'chapman', returning: true, ...at(8) }).state, 'overdue')
  for (const status of ['planned', 'scheduled', 'completed', 'cancelled', null]) {
    assert.equal(sitrepHealth({ status, ...at(90) }).state, 'off')
  }
})

test('in transit with no report on record is never shown as fine', () => {
  const { sitrepHealth, sitrepAge } = loadRule()
  const unknown = sitrepHealth({ status: 'cocktail', lastReportAt: null, now: 1 })
  assert.equal(unknown.state, 'late')
  assert.equal(sitrepAge(unknown.ageMs), 'no report yet')
  assert.equal(sitrepAge(20_000), 'just now')
  assert.equal(sitrepAge(4 * MIN), '4m ago')
  assert.equal(sitrepAge(65 * MIN), '1h 05m ago')
  assert.equal(sitrepHealth({ status: 'cocktail', lastReportAt: '2026-12-06T13:00:00Z', now: Date.parse('2026-12-06T13:04:00Z') }).state, 'late')
})

test('All normal is one request with its own id, and alerts nobody', async () => {
  const { lib, calls } = loadReports((name, params) => ({ data: { report_id: params.p_report_id, journey_id: params.p_journey_id, reported_at: '2026-12-06T13:32:00Z', received_at: '2026-12-06T13:32:00Z', duplicate: false }, error: null }))
  const heard = []
  lib.onSitrepReceipt(receipt => heard.push(receipt.journeyId))
  const outcome = await lib.sendSitrep({ journeyId: 'j1', note: '  ', allowQueue: true })
  assert.equal(outcome.state, 'received')
  assert.equal(calls.rpc.length, 1)
  assert.equal(calls.rpc[0].name, 'record_journey_sitrep')
  assert.match(calls.rpc[0].params.p_report_id, /^[0-9a-f-]{36}$/)
  assert.equal(calls.rpc[0].params.p_note, null)
  assert.equal(calls.rpc[0].params.p_replayed, false)
  assert.equal(outcome.receipt.receivedAt, '2026-12-06T13:32:00Z')
  assert.equal(heard.join(), 'j1')
  assert.equal(calls.announced, undefined)
})

test('no connection: the check-in waits in the outbox and replays under the same id', async () => {
  const offline = loadReports(() => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }))
  const outcome = await offline.lib.sendSitrep({ journeyId: 'j1', note: 'Slow traffic', allowQueue: true })
  assert.equal(outcome.state, 'queued')
  assert.equal(offline.calls.queued[0].type, 'journey_sitrep')
  const queued = offline.calls.queued[0].data
  assert.equal(queued.report_id, offline.calls.rpc[0].params.p_report_id)

  const online = loadReports((name, params) => ({ data: { report_id: params.p_report_id, reported_at: params.p_client_at, received_at: '2026-12-06T14:00:00Z', duplicate: false }, error: null }))
  const receipt = await online.lib.replaySitrep(queued)
  assert.equal(online.calls.rpc[0].params.p_report_id, queued.report_id)
  assert.equal(online.calls.rpc[0].params.p_replayed, true)
  assert.equal(online.calls.rpc[0].params.p_client_at, queued.client_at)
  assert.equal(receipt.reportedAt, queued.client_at)
})

test('a refusal is shown at once and never queued; a refused replay is dropped, a lost one is kept', async () => {
  const refused = loadReports(() => ({ data: null, error: { code: '42501', message: 'Only a duty officer who has accepted this journey can send its SITREPs' } }))
  await assert.rejects(refused.lib.sendSitrep({ journeyId: 'j1', allowQueue: true }), e => e.code === '42501')
  assert.equal(refused.calls.queued.length, 0)
  assert.equal(await refused.lib.replaySitrep({ report_id: 'r', journey_id: 'j1', note: null, client_at: '2026-12-06T13:00:00Z' }), null)

  const lost = loadReports(() => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }))
  await assert.rejects(lost.lib.replaySitrep({ report_id: 'r', journey_id: 'j1', note: null, client_at: '2026-12-06T13:00:00Z' }))

  const missing = loadReports(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))
  await assert.rejects(missing.lib.sendSitrep({ journeyId: 'j1', allowQueue: true }), /not switched on yet/)
  assert.equal(missing.calls.queued.length, 0)
})

test('report health is one request for all journeys, and null before the migration', async () => {
  const ok = loadReports(() => ({ data: [{ journey_id: 'j1', last_report_at: '2026-12-06T13:32:00Z', last_report_label: 'All normal', last_report_by: 'Ada Officer', broadcast_code: 'Red Cocktail', broadcast_note: null, broadcast_at: '2026-12-06T13:20:00Z' }], error: null }))
  const rows = await ok.lib.fetchReportHealth(['j1', 'j2'])
  assert.equal(ok.calls.rpc.length, 1)
  assert.equal(ok.calls.rpc[0].name, 'journey_report_health')
  assert.equal(ok.calls.rpc[0].params.p_journey_ids.length, 2)
  assert.equal(rows[0].lastReportLabel, 'All normal')
  assert.equal(rows[0].broadcastCode, 'Red Cocktail')
  assert.equal((await ok.lib.fetchReportHealth([])).length, 0)
  assert.equal(ok.calls.rpc.length, 1, 'nothing asked for no journeys')
  const missing = loadReports(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))
  assert.equal(await missing.lib.fetchReportHealth(['j1']), null)
})

test('the Operations Monitor and the mission card use the shared rule and the bounded read', () => {
  const monitor = fs.readFileSync('components/operations/JourneyStatusTable.tsx', 'utf8')
  assert.match(monitor, /fetchReportHealth\(ids\)/)
  assert.match(monitor, /sitrepHealth\(/)
  assert.match(monitor, /table: 'journey_sitreps'/)
  const timer = fs.readFileSync('components/operations/SitrepTimer.tsx', 'utf8')
  assert.match(timer, /sitrepPaused\(status, returning\)/)
  assert.match(timer, /sendSitrep\(/)
  assert.doesNotMatch(timer, /from\('journey_events'\)/)
})
