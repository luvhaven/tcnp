const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, plain, loader, database, mount } = require('./planning-harness.cjs')
const { readReportContent, reportKey, MAX_FIELD_LENGTH } = loader()('lib/post-op-report.ts')

const JOURNEY = { id: '11111111-1111-4111-8111-111111111111', status: 'completed', papa_id: 'grace', program_id: 'p1', etd: '2026-12-20T17:00:00Z', created_at: '2026-12-18T09:00:00Z' }
const NEVER_RAN = { ...JOURNEY, status: 'planned' }
const FIELDS = { principal_wellbeing: 'He was well', what_went_well: '', what_didnt_go_as_plan: '', team_feedback: '', finance_expenses: '', improvements: '', incidents: '' }

test('only the parts of a report are kept, and nonsense is refused', () => {
  assert.deepEqual(plain(readReportContent({ rating: 4, fields: { principal_wellbeing: 'He was well', submitted_by: 'someone' } })), { rating: 4, fields: FIELDS })
  assert.equal(readReportContent({ fields: {} }).rating, null)
  for (const bad of [null, 'x', {}, { rating: 6, fields: {} }, { rating: '5', fields: {} }, { rating: 2.5, fields: {} }, { fields: { incidents: 3 } }, { fields: { incidents: 'x'.repeat(MAX_FIELD_LENGTH + 1) } }]) {
    assert.equal(readReportContent(bad), null, JSON.stringify(bad)?.slice(0, 60))
  }
  assert.equal(reportKey({ id: 'j', papa_id: 'grace' }), 'papa:grace')
  assert.equal(reportKey({ id: 'j', papa_id: null }), 'journey:j')
})

// ── The route ────────────────────────────────────────────────────────────────
async function ask(method, { user = 'ada', assigned = true, journey = JOURNEY, programme = { status: 'completed', end_date: '2026-12-20' }, sent = [], draft = null, body = {}, storing = {}, down = [] } = {}) {
  class Json { constructor(value, init) { this.body = value; this.status = init?.status ?? 200 } static json(value, init) { return new Json(value, init) } }
  const own = database(call => ({ data: call.table === 'users' ? [{ id: user, full_name: 'Ada Obi' }] : journey ? [journey] : [] }))
  own.client.auth.getUser = async () => ({ data: { user: user ? { id: user } : null } })
  own.client.rpc = async (name, args) => { assert.equal(name, 'is_assigned_do_for_journey'); assert.equal(args.target_journey_id, JOURNEY.id); return { data: assigned, error: null } }
  const db = database(call => down.includes(call.table) ? { data: null, error: { message: 'missing' } }
    : call.action !== 'select' ? storing : { data: { programs: [programme], do_feedback_forms: sent, do_feedback_drafts: draft ? [draft] : [] }[call.table] })
  const route = loader({
    'next/server': { NextResponse: Json }, '@/lib/monitoring/report-server-error': { reportServerError() {} },
    '@/lib/supabase/server': { createClient: async () => own.client }, '@/lib/supabase/admin': { createAdminClient: () => db.client },
  })('app/api/post-op-report/route.ts')
  const answer = await route[method]({ url: `https://tcnp.example/api/post-op-report?journey_id=${JOURNEY.id}`, json: async () => ({ journey_id: JOURNEY.id, rating: 4, fields: FIELDS, based_on: null, ...body }) })
  return { ...plain(answer), writes: db.writes(), calls: db.calls, own: own.writes() }
}
const DRAFT = { content: { rating: 3, fields: FIELDS }, updated_at: '2026-12-30T10:00:00.000+00:00' }

test('save keeps a draft for the Papa, and sends nothing', async () => {
  const answer = await ask('PUT')
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.writes.map(call => [call.table, call.action]), [['do_feedback_drafts', 'upsert']])
  const { row } = answer.writes[0]
  assert.deepEqual([row.user_id, row.report_key, row.papa_id, row.journey_id, row.updated_at], ['ada', 'papa:grace', 'grace', null, answer.body.saved_at])
  assert.deepEqual(row.content, { rating: 4, fields: FIELDS })
  const again = await ask('PUT', { draft: DRAFT, body: { based_on: '2026-12-30T10:00:00Z', fields: {} } })
  assert.equal(again.status, 200, 'as often as he likes, and an unfinished one is fine')
  assert.equal((await ask('PUT', { journey: { ...JOURNEY, papa_id: null } })).writes[0].row.report_key, `journey:${JOURNEY.id}`)
})

test('send files the report under the officer’s own name and clears the draft', async () => {
  const answer = await ask('POST', { draft: DRAFT, body: { based_on: DRAFT.updated_at, submitted_by: 'someone', fields: { ...FIELDS, submitted_by: 'someone' } } })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.writes.map(call => [call.table, call.action]), [['do_feedback_forms', 'insert'], ['do_feedback_drafts', 'delete']])
  const { row } = answer.writes[0]
  assert.deepEqual([row.journey_id, row.submitted_by, row.submitted_by_name, row.overall_rating, row.principal_wellbeing], [JOURNEY.id, 'ada', 'Ada Obi', 4, 'He was well'])
  assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal((await ask('POST')).writes[0].row.id, row.id, 'two sends at once can only store one')
  assert.notEqual((await ask('POST', { user: 'ben' })).writes[0].row.id, row.id, 'another officer has their own')
  assert.equal((await ask('POST', { body: { fields: { ...FIELDS, principal_wellbeing: '  ' } } })).status, 400)
})

test('once sent it can be neither saved over nor sent again', async () => {
  for (const method of ['PUT', 'POST']) {
    const answer = await ask(method, { sent: [{ id: 'r1' }] })
    assert.deepEqual([answer.status, answer.body.code, answer.writes.length], [409, 'already_sent', 0], method)
  }
  const race = await ask('POST', { storing: { error: { code: '23505' } } })
  assert.deepEqual([race.status, race.body.code, race.writes.length], [409, 'already_sent', 1])
  assert.deepEqual((await ask('GET', { sent: [{ id: 'r1' }], draft: DRAFT })).body, { sent: true, draft: null })
  // Any trip of the same Papa: one report covers them all.
  assert.ok(race.calls.find(call => call.table === 'do_feedback_forms' && call.action === 'select').filters.some(filter => filter[1] === 'journeys.papa_id' && filter[2] === 'grace'))
})

test('a copy saved on another phone is handed back, not written over or left out', async () => {
  for (const method of ['PUT', 'POST']) {
    const answer = await ask(method, { draft: DRAFT })
    assert.deepEqual([answer.status, answer.body.code, answer.body.draft.rating, answer.writes.length], [409, 'newer_copy', 3, 0], method)
  }
})

test('a trip that never happened has a report; one still to come, or somebody else’s, does not', async () => {
  for (const method of ['GET', 'PUT', 'POST']) {
    assert.equal((await ask(method, { journey: NEVER_RAN })).status, 200, method)
    for (const [refused, status] of [
      [{ journey: NEVER_RAN, programme: { status: 'active', end_date: '2027-01-11' } }, 409], [{ journey: { ...JOURNEY, status: 'first_course' } }, 409],
      [{ journey: { ...NEVER_RAN, etd: new Date(Date.now() + 3_600_000).toISOString() } }, 409], [{ assigned: false }, 403], [{ journey: null }, 403], [{ user: null }, 401],
    ]) {
      const answer = await ask(method, refused)
      assert.equal(answer.status, status, `${method} ${JSON.stringify(refused)}`); assert.equal(answer.writes.length, 0)
    }
  }
})

test('if drafts cannot be read the report can still be sent', async () => {
  assert.equal((await ask('GET', { down: ['do_feedback_drafts'] })).status, 503)
  assert.equal((await ask('PUT', { down: ['do_feedback_drafts'] })).status, 503)
  assert.equal((await ask('POST', { down: ['do_feedback_drafts'] })).status, 200)
  assert.equal((await ask('POST', { down: ['do_feedback_forms'] })).status, 503, 'never when it is not known whether one was sent')
})

// ── The form ─────────────────────────────────────────────────────────────────
const KEPT = `tcnp:do-feedback-draft:${JOURNEY.id}`
async function openForm(t, { answers = {}, kept, sure = true, props = {} } = {}) {
  const requests = [], done = [], asked = [], server = { GET: [200, { sent: false, draft: null }], ...answers }
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    requests.push([method, init.body ? JSON.parse(init.body) : null])
    if (!server[method]) throw new Error('offline')
    const [status, body] = server[method]
    return { ok: status < 400, status, json: async () => body }
  }
  const page = await mount(t, (h, load) => {
    if (kept) globalThis.window.localStorage.setItem(KEPT, JSON.stringify(kept))
    return h(load('components/operations/DOFeedbackForm.tsx').default, { journeyId: JOURNEY.id, papaNme: 'Pastor Grace', onSubmit: () => done.push(true), ...props })
  }, () => ({ '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { asked.push(options); return sure } } }), { fetch, AbortSignal })
  const local = () => JSON.parse(page.doc.defaultView.localStorage.getItem(KEPT) ?? 'null')
  const field = key => page.doc.getElementById(`${JOURNEY.id}-${key}`)
  return { page, requests, done, asked, server, local, field, sent: method => requests.filter(([name]) => name === method).map(([, body]) => body) }
}
const skip = { skip: !JSDOM }
const saved = (words, at = '2026-12-30T10:00:00.000Z') => ({ rating: 4, fields: { ...FIELDS, principal_wellbeing: words }, saved_at: at })

test('save, keep editing, save again, then send: after that there is nothing left to edit', skip, async t => {
  const ctx = await openForm(t, { answers: { PUT: [200, { saved_at: '2026-12-30T10:00:00.000Z' }], POST: [200, { sent: true }] } })
  assert.equal(ctx.page.buttons('Save')[0].disabled, true, 'nothing to save yet')
  await ctx.page.set(ctx.field('principal_wellbeing'), 'He was')
  assert.equal(ctx.local().fields.principal_wellbeing, 'He was', 'kept on the phone while he types')
  await ctx.page.click('Save')
  assert.deepEqual(ctx.sent('PUT').map(body => [body.fields.principal_wellbeing, body.based_on]), [['He was', null]])
  assert.equal(ctx.local(), null)
  assert.match(ctx.page.text(), /You can keep editing until you send it/)
  assert.equal(ctx.field('principal_wellbeing').disabled, false)
  await ctx.page.set(ctx.field('principal_wellbeing'), 'He was well')
  assert.match(ctx.page.text(), /not saved yet/)
  await ctx.page.click('Save')
  assert.equal(ctx.sent('PUT')[1].based_on, '2026-12-30T10:00:00.000Z')
  assert.deepEqual(ctx.done, [])
  await ctx.page.submit()
  assert.match(ctx.asked[0].message, /cannot change it or add to it/)
  assert.equal(ctx.sent('POST')[0].fields.principal_wellbeing, 'He was well')
  assert.deepEqual(ctx.done, [true])
  assert.equal(ctx.page.doc.querySelectorAll('textarea, button').length, 0)
  assert.match(ctx.page.text(), /can no longer be changed/)
})

test('a saved report opens again, and a sent one does not', skip, async t => {
  const ctx = await openForm(t, { answers: { GET: [200, { sent: false, draft: saved('From my other phone') }] }, sure: false, props: { didNotTakePlace: true } })
  assert.equal(ctx.field('principal_wellbeing').value, 'From my other phone')
  assert.match(ctx.page.text(), /This trip did not take place/)
  await ctx.page.submit()
  assert.deepEqual([ctx.asked.length, ctx.sent('POST').length], [1, 0], 'he chose to keep editing')
})
test('a report already sent opens locked', skip, async t => {
  const ctx = await openForm(t, { answers: { GET: [200, { sent: true, draft: null }] }, kept: { rating: '', fields: FIELDS } })
  assert.equal(ctx.page.doc.querySelectorAll('textarea').length, 0)
  assert.equal(ctx.local(), null)
})

test('without a connection nothing typed is lost', skip, async t => {
  const ctx = await openForm(t, { answers: { GET: null }, kept: { rating: '', fields: { ...FIELDS, principal_wellbeing: 'Typed before the update' } } })
  assert.equal(ctx.field('principal_wellbeing').value, 'Typed before the update')
  await ctx.page.click('Save')
  await ctx.page.submit()
  assert.deepEqual(ctx.page.said.map(([kind]) => kind), ['error', 'error'])
  assert.equal(ctx.local().fields.principal_wellbeing, 'Typed before the update')
  assert.deepEqual(ctx.done, [])
})

test('two different copies: he chooses, and neither is thrown away before he does', skip, async t => {
  const ctx = await openForm(t, { answers: { GET: [200, { sent: false, draft: saved('Saved elsewhere') }], PUT: [200, { saved_at: '2026-12-30T11:00:00.000Z' }] }, kept: { rating: '', fields: { ...FIELDS, principal_wellbeing: 'Typed here' } } })
  assert.equal(ctx.field('principal_wellbeing').value, 'Typed here')
  assert.equal(ctx.page.buttons('Save')[0].disabled, true)
  await ctx.page.click('Keep what is here')
  await ctx.page.click('Save')
  assert.deepEqual(ctx.sent('PUT').map(body => [body.fields.principal_wellbeing, body.based_on]), [['Typed here', '2026-12-30T10:00:00.000Z']])
  ctx.server.PUT = [409, { code: 'newer_copy', draft: saved('Newest', '2026-12-30T12:00:00.000Z') }]
  await ctx.page.set(ctx.field('principal_wellbeing'), 'Typed here again')
  await ctx.page.click('Save')
  await ctx.page.click('Open the saved copy')
  assert.equal(ctx.field('principal_wellbeing').value, 'Newest')
  assert.equal(ctx.local(), null)
})
