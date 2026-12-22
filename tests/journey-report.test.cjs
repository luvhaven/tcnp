const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

// Loads lib/journey-report.ts with the database, outbox and alert stubbed.
function load({ rpc, from } = {}) {
  const calls = { rpc: [], queued: [], announced: [], aborted: 0, from: [] }
  const supabase = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'officer' } } } }) },
    rpc: (name, params) => {
      calls.rpc.push({ name, params })
      const result = Promise.resolve().then(() => rpc(params))
      return { abortSignal: signal => { calls.signal = signal; return result }, then: (a, b) => result.then(a, b) }
    },
    from: table => from(table, calls),
  }
  const stubs = {
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/offline-queue': { offlineQueue: { addToQueue: async (type, data) => { calls.queued.push({ type, data }); return 'q1' } } },
    '@/lib/journey-updates': { broadcastJourneyUpdate: (...args) => calls.announced.push(args) },
    '@/lib/constants/call-signs': { CALL_SIGN_KEY_TO_DB_ENUM: { cocktail: 'Cocktail', broken_arrow: 'Broken Arrow', red_cocktail: 'Red Cocktail' } },
  }
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync('lib/journey-report.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, require: name => stubs[name], crypto: globalThis.crypto,
    AbortController, setTimeout, clearTimeout, Promise, Date, Object, Error, String, Boolean, Math, Set, RegExp, TypeError, console,
  })
  return { lib: mod.exports, calls }
}

const receiptRow = params => ({
  report_id: params.p_report_id, journey_id: params.p_journey_id, call_sign: params.p_call_sign,
  status: params.p_call_sign, status_changed: params.p_call_sign !== 'red_cocktail',
  received_at: '2026-12-06T13:32:00.000Z', incident_id: params.p_call_sign === 'broken_arrow' ? 'incident-1' : null, duplicate: false,
})

test('a call sign is one request and returns the server receipt, then alerts Command', async () => {
  const { lib, calls } = load({ rpc: params => ({ data: receiptRow(params), error: null }) })
  const outcome = await lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', notes: '  ', source: 'ops_monitor', seenStatusAt: '2026-12-06T13:00:00Z' })
  assert.equal(outcome.state, 'received')
  assert.equal(calls.rpc.length, 1)
  const { name, params } = calls.rpc[0]
  assert.equal(name, 'report_journey_call_sign')
  assert.match(params.p_report_id, /^[0-9a-f-]{36}$/)
  assert.equal(params.p_replayed, false)
  assert.equal(params.p_notes, null)
  assert.equal(params.p_source, 'ops_monitor')
  assert.equal(params.p_seen_status_at, '2026-12-06T13:00:00Z')
  assert.ok(calls.signal, 'the request has a deadline')
  assert.equal(outcome.receipt.receivedAt, '2026-12-06T13:32:00.000Z')
  assert.deepEqual(calls.announced, [['j1', 'call_sign', 'cocktail']])
})

test('Broken Arrow returns its incident and raises the emergency alert', async () => {
  const { lib, calls } = load({ rpc: params => ({ data: receiptRow(params), error: null }) })
  const outcome = await lib.sendJourneyReport({ journeyId: 'j1', callSign: 'broken_arrow', source: 'my_operations' })
  assert.equal(outcome.receipt.incidentId, 'incident-1')
  assert.deepEqual(calls.announced, [['j1', 'broken_arrow']])
})

test('no connection: saved in the outbox under the same report id, nobody alerted yet', async () => {
  const { lib, calls } = load({ rpc: () => ({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }) })
  const outcome = await lib.sendJourneyReport({ journeyId: 'j1', callSign: 'broken_arrow', source: 'my_operations', allowQueue: true })
  assert.equal(outcome.state, 'queued')
  assert.equal(calls.queued.length, 1)
  assert.equal(calls.queued[0].type, 'journey_report')
  assert.equal(calls.queued[0].data.report_id, calls.rpc[0].params.p_report_id)
  assert.equal(calls.queued[0].data.isEmergency, true)
  assert.equal(calls.announced.length, 0)
})

test('a lost answer (timeout) is queued too, and the replay sends the same id', async () => {
  const { lib, calls } = load({ rpc: () => ({ data: null, error: { message: 'AbortError: signal is aborted without reason', code: '' } }) })
  const outcome = await lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', source: 'my_operations', allowQueue: true })
  assert.equal(outcome.state, 'queued')
  const replay = load({ rpc: params => ({ data: { ...receiptRow(params), duplicate: true }, error: null }) })
  const receipt = await replay.lib.replayJourneyReport(calls.queued[0].data)
  assert.equal(replay.calls.rpc[0].params.p_report_id, calls.queued[0].data.report_id)
  assert.equal(replay.calls.rpc[0].params.p_replayed, true)
  assert.equal(receipt.duplicate, true)
  assert.deepEqual(replay.calls.announced, [['j1', 'call_sign', 'cocktail']])
})

test('a refusal is shown, never queued; a desk screen without an outbox throws on no connection', async () => {
  const refused = load({ rpc: () => ({ data: null, error: { message: 'Only a duty officer who has accepted this journey', code: '42501' } }) })
  await assert.rejects(refused.lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', source: 'my_operations', allowQueue: true }), e => e.code === '42501')
  assert.equal(refused.calls.queued.length, 0)
  const offline = load({ rpc: () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }) })
  await assert.rejects(offline.lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', source: 'ops_monitor' }))
  assert.equal(offline.calls.queued.length, 0)
})

test('a server too busy to answer saves the report under the same id; its refusals are never saved', async () => {
  const send = (error, status) => {
    const { lib, calls } = load({ rpc: () => ({ data: null, error, status }) })
    return { calls, outcome: lib.sendJourneyReport({ journeyId: 'j1', callSign: 'broken_arrow', source: 'my_operations', allowQueue: true }) }
  }
  for (const [error, status] of [
    [{ code: '57014', message: 'canceling statement due to statement timeout' }, 500],
    [{ code: '53300', message: 'too many connections' }, 503],
    [{ code: '55P03', message: 'canceling statement due to lock timeout' }, 500],
    [{ code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' }, 504],
    [{ message: '<html>502 Bad Gateway</html>' }, 502],
  ]) {
    const { outcome, calls } = send(error, status)
    assert.equal((await outcome).state, 'queued', error.message)
    assert.equal(calls.queued[0].data.report_id, calls.rpc[0].params.p_report_id)
    assert.equal(calls.queued[0].data.isEmergency, true)
  }
  // PostgREST answers "no such journey" with a 500 as well: still a refusal.
  for (const [error, status] of [[{ code: 'P0002', message: 'This journey no longer exists' }, 500], [{ code: '23514', message: 'This journey is already closed' }, 400], [{ message: 'JWT expired' }, 401]]) {
    const { outcome, calls } = send(error, status)
    await assert.rejects(outcome, e => e.message === error.message)
    assert.equal(calls.queued.length, 0)
  }
})

test('before the migration is applied, the old writes run but no longer report success for nothing', async () => {
  const missing = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.report_journey_call_sign' } })
  const chain = rows => ({ update: () => ({ eq: () => ({ select: async () => ({ data: rows, error: null }) }) }), insert: async () => ({ error: null }) })
  const refused = load({ rpc: missing, from: () => chain([]) })
  await assert.rejects(refused.lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', source: 'journeys' }), e => e.code === '42501')
  const allowed = load({ rpc: missing, from: (table, calls) => { calls.from.push(table); return chain([{ status: 'cocktail' }]) } })
  const outcome = await allowed.lib.sendJourneyReport({ journeyId: 'j1', callSign: 'cocktail', source: 'journeys' })
  assert.equal(outcome.receipt.status, 'cocktail')
  assert.deepEqual(allowed.calls.from, ['journeys', 'journey_events'])
})

test('only a duty officer who has accepted the journey can report from a screen', () => {
  const { lib } = load({ rpc: () => ({}) })
  const journey = { assigned_duty_officer_id: 'lead', duty_officers: [{ user_id: 'a', status: 'acknowledged' }, { user_id: 'p', status: 'pending' }, { user_id: 'r', status: 'rejected' }, { user_id: 'n', status: null }] }
  assert.equal(lib.canReportOnJourney(journey, 'a'), true)
  assert.equal(lib.canReportOnJourney(journey, 'n'), true)
  assert.equal(lib.canReportOnJourney(journey, 'p'), false)
  assert.equal(lib.canReportOnJourney(journey, 'r'), false)
  assert.equal(lib.canReportOnJourney(journey, 'lead'), true)
  assert.equal(lib.canReportOnJourney({ ...journey, duty_officers: [{ user_id: 'lead', status: 'pending' }] }, 'lead'), false)
  assert.equal(lib.canReportOnJourney(journey, null), false)
  assert.equal(lib.isReportableCallSign('cancelled'), false)
  assert.equal(lib.isReportableCallSign('re_order'), true)
})

test('Undo names the report it corrects and passes on why the server refused it', async () => {
  const ok = load({ rpc: params => ({ data: { status: 'first_course', restored_status: 'first_course', undone_at: '2026-12-06T13:33:00Z', duplicate: false }, error: null }) })
  const result = await ok.lib.undoJourneyReport('report-1')
  assert.equal(ok.calls.rpc[0].name, 'undo_journey_report')
  assert.equal(ok.calls.rpc[0].params.p_report_id, 'report-1')
  assert.ok(ok.calls.signal, 'the request has a deadline')
  assert.equal(result.restoredStatus, 'first_course')
  assert.equal(ok.calls.queued.length, 0)

  const newer = load({ rpc: () => ({ data: null, error: { code: '40001', message: 'Chapman was reported after this by Bayo Officer at 14:33, so this report can no longer be undone' } }) })
  await assert.rejects(newer.lib.undoJourneyReport('report-1'), e => /Bayo Officer at 14:33/.test(e.message))
  assert.equal(newer.calls.queued.length, 0, 'an Undo is never queued')

  const missing = load({ rpc: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.undo_journey_report' } }) })
  assert.equal(await missing.lib.undoJourneyReport('report-1'), null)
})
