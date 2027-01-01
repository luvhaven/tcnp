const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, plain, loader, database, mount } = require('./planning-harness.cjs')
const skip = { skip: !JSDOM }

test('Edit journey sends what the planner changed, never the times', () => {
  const { BLANK_JOURNEY_FORM: blank, changedJourneyFields } = loader()('components/journeys/journey-form.ts')
  const before = { ...blank, origin: 'Nest', destination: 'Theatre', etd: '2026-12-28T09:00', eta: '2026-12-28T10:00', notes: 'Gate 2' }
  assert.deepEqual(plain(changedJourneyFields(before, before)), {})
  assert.deepEqual(plain(changedJourneyFields(before, { ...before, notes: '', eta: '2026-12-28T12:00' })), { notes: null })
})

test('a journey needs two different places, and an arrival after the departure on the same day too', () => {
  const { journeyFormErrors, otherJourneyFor, byUrgency } = loader()('components/journeys/journey-form.ts')
  const route = { origin: 'Nest', destination: 'Theatre', etd: '', eta: '' }
  assert.deepEqual(plain(journeyFormErrors(route)), {})
  assert.ok(journeyFormErrors({ ...route, destination: 'Nest' }).destination)
  assert.ok(journeyFormErrors({ ...route, etd: '2026-12-28T10:00', eta: '2026-12-28T09:59' }).eta)
  assert.equal(journeyFormErrors({ ...route, etd: '2026-12-28T10:00', eta: '2026-12-28T10:30' }).eta, undefined)

  const journeys = [
    { id: 'done', status: 'completed', papa_id: 'p' },
    { id: 'live', status: 'dessert', papa_id: 'p', assigned_cheetah_id: 'c', journey_duty_officers: [{ user_id: 'o', status: 'assigned' }, { user_id: 'no', status: 'rejected' }] },
  ]
  assert.equal(otherJourneyFor(journeys, 'papa', 'p').id, 'live')
  assert.equal(otherJourneyFor(journeys, 'papa', 'p', 'live'), undefined, 'not itself')
  assert.equal(otherJourneyFor(journeys, 'officer', 'o').id, 'live')
  assert.equal(otherJourneyFor(journeys, 'officer', 'no'), undefined, 'he turned it down')
  assert.equal(otherJourneyFor(journeys, 'cheetah', ''), undefined)

  const row = (id, status, etd) => ({ id, status, etd, created_at: '2026-12-01' })
  const order = [row('late', 'planned', '2026-12-28T12:00Z'), row('road', 'chapman', '2026-12-28T13:00Z'), row('no-time', 'planned', null), row('alarm', 'broken_arrow', null), row('soon', 'planned', '2026-12-28T08:00Z')]
  assert.deepEqual([...order].sort(byUrgency).map(journey => journey.id), ['alarm', 'road', 'soon', 'late', 'no-time'])
})

test('the Journeys page offers the call signs My Operations would', () => {
  const { availableCallSigns } = loader()('components/journeys/next-call-sign.ts')
  const journey = { status: 'planned', papa_id: 'p', origin: 'Nest', destination: 'Theatre' }
  assert.deepEqual(plain(availableCallSigns(journey)), ['first_course', 'broken_arrow', 'cancelled'])
  assert.deepEqual(plain(availableCallSigns({ ...journey, status: 'first_course' })).slice(0, 1), ['cocktail'], 'leaving the Nest comes before the Theatre')
  const first = change => availableCallSigns({ ...journey, ...change })[0]
  assert.equal(first({ origin: 'Theatre', destination: 'Nest' }), 'dessert')
  assert.equal(first({ origin: 'Eagle Square' }), 'cocktail')
  assert.equal(first({ origin: 'Self-Driven' }), 'chapman', 'he is met at the gate')
  for (const status of ['cocktail', 'first_course', 'dessert']) assert.equal(first({ origin: 'Eagle Square', destination: 'Nest', status }), status === 'first_course' ? 'cocktail' : 'broken_arrow', 'a trip to the Nest never reaches the Theatre')
  assert.equal(first({ status: 'chapman', do_return_destination: 'nest' }), 'broken_arrow', 'the escort ends with its checkpoint')
  assert.equal(first({ status: 'broken_arrow' }), 'cocktail', 'moving again')
  assert.equal(first({ status: 'dessert', do_travel_started_at: 'x' }), 'broken_arrow', 'on the way to another city')
  assert.equal(first({ status: 'dessert', do_travel_started_at: 'x', do_travel_arrived_at: 'y', do_return_destination: 'eagle_square' }), 'broken_arrow')
  assert.equal(first({ status: 'cocktail', do_travel_started_at: 'x', do_travel_arrived_at: 'y' }), 'chapman')
  for (const status of ['completed', 'cancelled']) assert.deepEqual(plain(availableCallSigns({ ...journey, status })), [])
  assert.ok(!availableCallSigns({ ...journey, status: 'dessert' }).includes('completed'), 'a duty with a Papa never ends on a bare status')
  assert.ok(!availableCallSigns({ ...journey, status: 'broken_arrow' }).includes('broken_arrow'))
})

test('a row shows the one planned time that matters now, and says so when he has not left', () => {
  const { plannedTimeOf, phaseOf } = loader()('components/journeys/journey-facts.ts')
  const now = new Date('2026-12-28T10:00:00Z'), row = (status, etd, eta) => plain(plannedTimeOf({ status, etd, eta }, now))
  assert.deepEqual(row('planned', '2026-12-28T12:00:00Z', '2026-12-28T13:00:00Z'), { time: '13:00', detail: 'Leaves in 2 h', late: false }, 'Lagos time')
  assert.deepEqual(row('planned', '2026-12-28T09:00:00Z', null), { time: '10:00', detail: 'Late by 1 h', late: true })
  assert.equal(row('planned', '2026-12-26T09:00:00Z', null).detail, 'Not left yet, Sat 26 Dec', 'days late: the date says it')
  assert.deepEqual(row('planned', '2026-12-29T09:00:00Z', null), { time: '10:00', detail: 'Leaves tomorrow', late: false })
  assert.deepEqual(row('cocktail', '2026-12-28T09:00:00Z', '2026-12-28T13:00:00Z'), { time: '14:00', detail: 'Arrives in 3 h', late: false })
  assert.equal(row('cocktail', null, '2026-12-28T09:30:00Z').detail, 'Due 30 min ago')
  assert.equal(row('broken_arrow', null, '2026-12-28T13:00:00Z').detail, 'Planned', 'nobody knows that he arrives then')
  assert.equal(row('cocktail', '2026-12-28T09:00:00Z', null).detail, 'Planned to leave', 'nobody recorded that he left then')
  assert.equal(row('planned', null, null), null); assert.equal(row('completed', '2026-12-28T09:00:00Z', null), null)
  assert.deepEqual(['broken_arrow', 'planning', 'chapman', 'red_cocktail'].map(phaseOf), ['broken_arrow', 'planned', 'moving', 'moving'])
})

const JOURNEYS = [
  { id: 'j1', status: 'planned', created_at: '2026-12-01T10:00:00Z', etd: '2026-12-28T09:00:00Z', eta: '2026-12-28T10:00:00Z', program_id: 'p1', papa_id: 'grace', papas: { full_name: 'Grace', title: '' }, assigned_do_id: 'ada', assigned_duty_officer_id: 'ada', origin: 'Nest', destination: 'Theatre', notes: 'First' },
  { id: 'j2', status: 'planned', created_at: '2026-12-01T10:00:00Z', etd: '2026-12-28T11:00:00Z', eta: null, program_id: 'p1', papa_id: 'tolu', papas: { full_name: 'Tolu', title: '' }, origin: 'Theatre', destination: 'Nest', notes: 'Second' },
]
const member = (id, name) => ({ user_id: id, status: 'acknowledged', users: { id, full_name: name, role: 'delta_oscar' } })
async function openJourneys(t, { teams = async () => ({ ok: true, json: async () => ({ officers: [], duty_officers: [] }) }), send = async () => ({ state: 'received', receipt: { receivedAt: '2026-12-28T09:00:00Z' } }), address = '', answer = () => undefined } = {}) {
  const db = database(call => answer(call) ?? (call.table === 'journeys' ? { data: call.action === 'select' ? JOURNEYS : [{ id: 'j1' }] }
    : call.table === 'papas_basic' ? { data: [{ id: 'grace', full_name: 'Grace', title: '', program_id: 'p1' }, { id: 'tolu', full_name: 'Tolu', title: '', program_id: 'p1' }] } : { data: [] }))
  const requests = [], changed = []
  const channel = { on: (_kind, _what, tell) => { changed.push(tell); return channel }, subscribe: () => channel }
  db.client.channel = () => channel
  const page = await mount(t, (h, load) => h(load('app/(dashboard)/journeys/JourneysClient.tsx').default, { initialJourneys: JOURNEYS, initialPrograms: [{ id: 'p1', name: 'Retreat', status: 'active', theatre_id: null }] }), (h, nothing) => ({
    'next/navigation': { useSearchParams: () => new URLSearchParams(address) }, 'next/link': { default: () => null, __esModule: true },
    '@/lib/supabase/client': { createClient: () => db.client },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me', role: 'admin', has_admin_access: false } }) }, '@/hooks/useHeadedProgrammes': { useHeadedProgrammes: () => new Set() },
    '@/lib/journey-report': { sendJourneyReport: send, isReportableCallSign: sign => sign !== 'cancelled', receiptTime: () => '10:00' },
    '@/components/journeys/JourneyTimelineDialog': nothing, '@/components/journeys/OperationalReadiness': nothing, '@/components/operations/DutyJourneyActions': nothing,
    '@/components/journeys/DutyOfficerPicker': { default: ({ selected, onToggle, loading }) => h('div', { 'data-team': loading ? 'loading' : selected.join(',') }, h('button', { type: 'button', onClick: () => onToggle('new') }, 'Pick officer')), DutyOfficerPicker: ({ selected, onToggle, loading }) => h('div', { 'data-team': loading ? 'loading' : selected.join(',') }, h('button', { type: 'button', onClick: () => onToggle('new') }, 'Pick officer')) },
  }), { fetch: async (url, init) => { requests.push([url, init?.method ?? 'GET', init?.body]); return teams(url, init) } })
  /** Another phone changed a journey: the page reads again after its one-second pause. */
  const realtime = async () => { changed.forEach(tell => tell()); await page.act(async () => new Promise(resolve => setTimeout(resolve, 1050))); await page.settle() }
  /** Tapping a row opens its panel; the journey's own actions are there. */
  const row = async name => { const node = [...page.doc.querySelectorAll('li > button')].find(button => button.textContent.includes(name)); assert.ok(node, `row of ${name}`); await page.act(async () => node.click()); await page.settle() }
  const edit = async name => { await row(name); await page.click(`Edit journey for ${name}`) }
  const status = async name => { await row(name); await page.click(`Update status of ${name}`) }
  return { page, db, requests, realtime, row, edit, status, team: () => page.doc.querySelector('[data-team]')?.dataset.team }
}

test('editing another journey while the first team is still loading never mixes the two', skip, async t => {
  let answerFirst
  const first = new Promise(resolve => { answerFirst = resolve })
  const teams = async url => {
    if (url.includes('journey_id=j1')) await first
    const row = url.includes('journey_id=j1') ? member('ada', 'Ada') : url.includes('journey_id=j2') ? member('bola', 'Bola') : null
    return { ok: true, json: async () => ({ officers: [], duty_officers: row ? [row] : [] }) }
  }
  const { page, db, team, edit } = await openJourneys(t, { teams })
  await edit('Grace')
  assert.equal(page.doc.getElementById('edit_notes').value, 'First', 'opens at once with its own details')
  await page.click('Cancel')
  await edit('Tolu')
  assert.equal(page.doc.getElementById('edit_notes').value, 'Second')
  answerFirst(); await page.settle()
  assert.equal(team(), 'bola', 'the late answer for the first journey is dropped')

  await page.set('edit_notes', 'Second, changed')
  assert.equal(page.dirty().at(-1), true, 'closing asks first')
  await page.submit()
  const [write] = db.writes()
  assert.deepEqual(write.filters.find(([, column]) => column === 'id'), ['eq', 'id', 'j2'])
  assert.deepEqual(Object.keys(write.row).sort(), ['notes', 'updated_at'], 'nothing else is put back')
})

test('a duty team that could not be read is said to be unknown, and is not saved over', skip, async t => {
  const teams = async url => url.includes('journey_id=') ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, json: async () => ({ officers: [] }) }
  const { page, db, requests, edit } = await openJourneys(t, { teams })
  await edit('Grace')
  assert.match(page.text(), /duty team of this journey could not be loaded/)
  await page.set('edit_notes', 'Changed')
  await page.submit()
  assert.deepEqual(Object.keys(db.writes()[0].row).sort(), ['notes', 'updated_at'])
  assert.deepEqual(requests.filter(([, method]) => method !== 'GET' ), [], 'the unknown team is left alone')
})

test('two taps send one report, and a report kept on the phone is not called received', skip, async t => {
  const sent = []
  let answer
  const { page, status } = await openJourneys(t, { send: report => { sent.push(report); return new Promise(resolve => { answer = resolve }) } })
  await status('Grace')
  const button = page.buttons('First Course')[0]
  assert.ok(button)
  await page.act(async () => { button.click(); button.click() })
  await page.settle()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].allowQueue, true)
  await page.act(async () => answer({ state: 'queued' })); await page.settle()
  assert.ok(page.said.some(([kind, message]) => kind === 'warning' && /Outbox/.test(message)), JSON.stringify(page.said))
  assert.ok(!page.said.some(([kind]) => kind === 'success'))
})

test('an alert about a finished journey opens it once, and leaves the address', skip, async t => {
  const old = { ...JOURNEYS[0], id: 'old', status: 'completed', papas: { full_name: 'Femi', title: '' } }
  const byId = call => call.table === 'journeys' && call.filters.some(([, column]) => column === 'id')
  const { page, db, realtime } = await openJourneys(t, { address: 'highlight=old', answer: call => byId(call) ? { data: [old] } : undefined })
  await page.act(async () => new Promise(resolve => setTimeout(resolve, 300)))
  assert.match(page.text(), /Femi/)
  assert.deepEqual(page.scrolled, ['journey-old'])
  assert.equal(page.doc.defaultView.location.search, '?tab=completed', 'a second alert about it can open it again')
  await realtime()
  await page.act(async () => new Promise(resolve => setTimeout(resolve, 300)))
  assert.equal(page.scrolled.length, 1, 'a call sign from elsewhere does not drag the page back')
  assert.equal(db.calls.filter(byId).length, 1)
})

test('an alert about a journey that is gone says so', skip, async t => {
  const { page } = await openJourneys(t, { address: 'highlight=gone', answer: call => call.filters.some(([, column]) => column === 'id') ? { data: [] } : undefined })
  assert.ok(page.said.some(([kind, message]) => kind === 'info' && /no longer available/.test(message)), JSON.stringify(page.said))
})

test('finished journeys load page by page, and a reload keeps every page', skip, async t => {
  const rows = Array.from({ length: 70 }, (_, index) => ({ ...JOURNEYS[0], id: `f${index}`, status: 'completed', papas: { full_name: `Finished ${index}.`, title: '' } }))
  const isFinishedRead = call => call.table === 'journeys' && call.filters.some(([kind, column]) => kind === 'in' && column === 'status')
  const { page, db, realtime } = await openJourneys(t, { address: 'tab=completed', answer: call => isFinishedRead(call) ? { data: rows.slice(call.range[0], call.range[1] + 1) } : undefined })
  assert.deepEqual(db.calls.filter(isFinishedRead).map(call => call.range), [[0, 49]])
  assert.match(page.text(), /Finished 49\./); assert.doesNotMatch(page.text(), /Finished 50\./)
  await page.click('Load more')
  assert.match(page.text(), /Finished 69\./); assert.equal(page.buttons('Load more').length, 0)
  await realtime()
  assert.match(page.text(), /Finished 69\./, 'not thrown back to the first page')
  assert.equal(page.buttons('Load more').length, 0)
})

test('a journey that has just been finished is not turned into a cancelled one', skip, async t => {
  const { page, db, status } = await openJourneys(t, { answer: call => call.action === 'update' ? { data: [] } : undefined })
  assert.ok(!db.calls.some(call => call.range), 'finished journeys are not read until their tab is opened')
  await status('Grace'); await page.click('Cancel journey')
  const [write] = db.writes()
  assert.deepEqual(write.filters.find(([, column]) => column === 'status'), ['not', 'status', 'in', '(completed,cancelled)'])
  assert.ok(page.said.some(([kind, message]) => kind === 'error' && /Nothing was changed/.test(message)), JSON.stringify(page.said))
  assert.ok(!page.said.some(([kind]) => kind === 'success'))
})

test('the call-sign dialog closes when the journey is finished on another phone', skip, async t => {
  let over = false
  const { page, realtime, status } = await openJourneys(t, { answer: call => over && call.table === 'journeys' ? { data: [JOURNEYS[1]] } : undefined })
  await status('Grace')
  assert.ok(page.buttons('First Course').length)
  over = true
  await realtime()
  assert.equal(page.dirty().length, 0, 'no step is offered after the end')
  assert.equal(page.buttons('First Course').length, 0, 'the dialog itself is gone')
})

test('the timeline says when it could not be loaded, and never shows another journey', skip, async t => {
  let failing = false
  const db = database(call => failing ? { data: null, error: { message: 'down' } } : { data: [{ id: 'e1', event_type: 'Chapman', description: null, triggered_at: '2026-12-28T10:00:00Z' }] })
  const props = { journeyId: 'j1', papaName: 'Grace', open: true, onOpenChange() {} }
  const page = await mount(t, (h, load) => h(load('components/journeys/JourneyTimelineDialog.tsx').JourneyTimelineDialog, props), () => ({ '@/lib/supabase/client': { createClient: () => db.client } }))
  assert.match(page.text(), /Chapman/); assert.match(page.text(), /11:00/, 'Lagos time')
  failing = true
  await page.show(page.h(page.load('components/journeys/JourneyTimelineDialog.tsx').JourneyTimelineDialog, { ...props, journeyId: 'j2', papaName: 'Tolu' }))
  assert.doesNotMatch(page.text(), /Chapman/)
  assert.equal(page.buttons('Retry').length, 1)
})
