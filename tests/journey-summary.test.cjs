const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, plain, loader, database, mount } = require('./planning-harness.cjs')
const skip = { skip: !JSDOM }

const NOW = Date.parse('2026-12-31T12:00:00Z')
const { didNotTakePlace } = loader()('lib/journey-not-held.ts')

test('a planned trip whose programme has ended did not take place; anything else is left alone', () => {
  const trip = { status: 'planned', etd: '2026-12-20T17:00:00Z', created_at: '2026-12-18T09:00:00Z' }
  const over = { status: 'completed', end_date: '2026-12-20' }
  assert.equal(didNotTakePlace(trip, over, NOW), true)
  assert.equal(didNotTakePlace(trip, { ...over, status: 'archived' }, NOW), true)
  for (const status of ['active', 'planning', null]) assert.equal(didNotTakePlace(trip, { ...over, status }, NOW), false, `programme ${status}`)
  assert.equal(didNotTakePlace(trip, null, NOW), false, 'no programme')
  for (const status of ['cocktail', 'first_course', 'chapman', 'dessert', 'broken_arrow', 'completed', 'cancelled']) {
    assert.equal(didNotTakePlace({ ...trip, status }, over, NOW), false, `${status} is never hidden`)
  }
  const at = hours => new Date(NOW + hours * 3_600_000).toISOString()
  assert.equal(didNotTakePlace({ ...trip, etd: at(5) }, over, NOW), false, 'he still has to be taken to the airport')
  assert.equal(didNotTakePlace({ ...trip, etd: at(-3) }, over, NOW), false, 'late, but it may still leave')
  assert.equal(didNotTakePlace({ ...trip, etd: at(-24) }, over, NOW), true)
  assert.equal(didNotTakePlace({ ...trip, etd: null }, over, NOW), true, 'no time: the programme’s last day counts')
  assert.equal(didNotTakePlace({ ...trip, etd: null }, { ...over, end_date: '2026-12-31' }, NOW), false)
  assert.equal(didNotTakePlace({ ...trip, etd: null, created_at: at(-2) }, over, NOW), false, 'planned two hours ago')
})

const JOURNEY = {
  id: '11111111-1111-4111-8111-111111111111', status: 'completed', origin: 'Nest', destination: 'Theatre', notes: ' Gate 2 ', journey_type: 'x', program_id: 'p1', papa_id: 'grace',
  assigned_cheetah_id: 'c1', assigned_duty_officer_id: 'ada', etd: '2026-12-20T09:00:00Z', eta: '2026-12-20T09:30:00Z', completed_at: '2026-12-20T12:10:00Z', completed_by: 'ada',
  do_completion_reason: 'nest_settled', created_at: '2026-12-18T09:00:00Z',
}
const PROGRAMME = { id: 'p1', name: 'Retreat', status: 'completed', end_date: '2026-12-20', hop_user_id: 'hop' }
const EVENTS = [
  { id: 'e3', event_type: 'Chapman', triggered_at: '2026-12-20T09:25:00Z', triggered_by: 'ada' },
  { id: 'e0', event_type: 'Cocktail', triggered_at: '2026-12-20T08:50:00Z', triggered_by: 'ada', metadata: { undone_at: '2026-12-20T08:51:00Z' } },
  { id: 'e1', event_type: 'First Course', triggered_at: '2026-12-20T09:10:00Z', triggered_by: 'ada', description: 'Left' },
  { id: 'e2', event_type: 'Red Cocktail', triggered_at: '2026-12-20T09:15:00Z', triggered_by: 'ada' },
]
const NAMES = new Map([['ada', 'Ada Obi'], ['ben', 'Ben Ola']])
const { buildJourneySummary, canReadJourneySummary } = loader()('lib/journey-summary.ts')
const build = (change = {}) => plain(buildJourneySummary({
  journey: JOURNEY, programme: PROGRAMME, papa: { title: 'Pastor', full_name: 'Grace' }, cheetah: { call_sign: 'CHEETAH-004', registration_number: 'ABC', driver_name: 'Lookman' },
  team: [{ user_id: 'ben', is_lead: false, status: 'acknowledged' }, { user_id: 'ada', is_lead: true, status: 'acknowledged' }, { user_id: 'no', is_lead: false, status: 'rejected' }],
  events: EVENTS, incidents: [], checkIns: 3, names: NAMES, now: NOW, ...change,
}))

test('the summary says when it left, how late, how long it took and who was on it', () => {
  const summary = build()
  assert.equal(summary.outcome, 'completed')
  assert.equal(summary.ending, 'Papa is settled at the Nest')
  assert.equal(summary.papa, 'Pastor Grace'); assert.equal(summary.notes, 'Gate 2')
  assert.equal(summary.times.setOff, '2026-12-20T09:10:00Z', 'the undone Cocktail does not count')
  assert.equal(summary.times.departureLateMs, 10 * 60_000)
  assert.equal(summary.times.arrivalLateMs, -5 * 60_000)
  assert.equal(summary.times.durationMs, 3 * 3_600_000)
  assert.equal(summary.times.closedBy, 'Ada Obi')
  assert.deepEqual(summary.officers, [{ name: 'Ada Obi', lead: true }, { name: 'Ben Ola', lead: false }])
  assert.deepEqual(summary.steps.map(step => step.id), ['e0', 'e1', 'e2', 'e3'])
  assert.deepEqual(summary.traffic, [{ sign: 'Red Cocktail', count: 1 }])
  assert.equal(summary.alarmWithoutIncident, false)
})

test('cancelled, never held and self-driven journeys are described as what they are', () => {
  const cancelled = { ...JOURNEY, status: 'cancelled', status_updated_at: '2026-12-20T08:00:00Z' }
  assert.equal(build({ journey: cancelled, events: [] }).ending, 'Cancelled before it started')
  assert.equal(build({ journey: cancelled, events: [{ id: 'v', event_type: 'Vanguard', triggered_at: '2026-12-20T07:00:00Z' }] }).ending, 'Cancelled before it started', 'waiting for the flight is not setting off')
  assert.equal(build({ journey: cancelled }).ending, 'Cancelled after it had started')
  const planned = build({ journey: { ...JOURNEY, status: 'planned', completed_at: null }, events: [] })
  assert.equal(planned.outcome, 'not_held'); assert.equal(planned.times.closed, null)
  const own = build({ journey: { ...JOURNEY, origin: 'Self-Driven' } })
  assert.equal(own.times.setOff, null); assert.equal(own.times.arrived, '2026-12-20T09:25:00Z')
  assert.ok(own.times.durationMs > 0, 'counted from when he was met')
})

test('an alarm with no incident left is said, unless the incidents could not be read', () => {
  const events = [{ id: 'b', event_type: 'Broken Arrow', triggered_at: '2026-12-20T09:20:00Z' }]
  assert.equal(build({ events }).alarmWithoutIncident, true)
  assert.equal(build({ events, incomplete: ['incidents'] }).alarmWithoutIncident, false)
  assert.equal(build({ events, incidents: [{ id: 'i', type: 'BROKEN ARROW', created_at: '2026-12-20T09:20:00Z', reported_by: 'ada' }] }).incidents[0].reportedBy, 'Ada Obi')
})

test('admins, executives, the Head of Command and the programme’s own HOP may read it, nobody else', () => {
  const may = (role, extra = {}) => canReadJourneySummary({ id: 'me', role, ...extra }, PROGRAMME)
  for (const role of ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_command']) assert.equal(may(role), true, role)
  for (const role of ['delta_oscar', 'command', 'hop', 'head_of_operations', 'head_tango_oscar', 'viewer', null]) assert.equal(may(role), false, String(role))
  assert.equal(may('delta_oscar', { has_admin_access: true }), true)
  assert.equal(may('delta_oscar', { id: 'hop' }), true, 'also once the programme has ended')
  assert.equal(canReadJourneySummary({ id: 'hop', role: 'delta_oscar' }, { hop_user_id: 'other' }), false, 'another programme')
  assert.equal(canReadJourneySummary({ id: undefined, role: null }, { hop_user_id: undefined }), false)
  assert.equal(canReadJourneySummary(null, null), false)
})

async function ask({ user = 'hop', role = 'delta_oscar', active = true, journey = JOURNEY, id = JOURNEY.id, failing = [] } = {}) {
  class Json { constructor(body, init) { this.body = body; this.status = init?.status ?? 200 } static json(body, init) { return new Json(body, init) } }
  const own = database(call => call.table === 'users' ? { data: [{ id: user, role, has_admin_access: false, activation_status: active ? 'active' : 'suspended', is_active: active }] }
    : call.table === 'journeys' ? { data: journey ? [journey] : [] } : { data: [PROGRAMME] })
  own.client.auth.getUser = async () => ({ data: { user: user ? { id: user } : null } })
  const db = database(call => failing.includes(call.table) ? { data: null, count: null, error: { message: 'timeout' } }
    : { papas: { data: [{ title: 'Pastor', full_name: 'Grace' }] }, journey_events: { data: EVENTS }, journey_sitreps: { data: null, count: 2 }, users: { data: [{ id: 'ada', full_name: 'Ada Obi' }] } }[call.table])
  const { GET } = loader({
    'next/server': { NextResponse: Json }, '@/lib/monitoring/report-server-error': { reportServerError() {} },
    '@/lib/supabase/server': { createClient: async () => own.client }, '@/lib/supabase/admin': { createAdminClient: () => db.client },
  })('app/api/journeys/summary/route.ts')
  const answer = await GET({ url: `https://tcnp.example/api/journeys/summary?journey_id=${id}` })
  return { ...plain(answer), serverReads: db.calls.length, writes: db.writes().length + own.writes().length }
}

test('the route answers the HOP of a finished programme, and reads nothing for anyone it refuses', async () => {
  const answer = await ask()
  assert.equal(answer.status, 200); assert.equal(answer.body.summary.papa, 'Pastor Grace')
  assert.equal(answer.body.summary.checkIns, 2); assert.deepEqual(answer.body.summary.incomplete, [])
  assert.equal(answer.writes, 0)
  for (const [refused, status] of [[{ user: null }, 401], [{ user: 'someone' }, 403], [{ active: false }, 403], [{ user: 'someone', journey: null }, 403], [{ id: 'x' }, 400], [{ role: 'admin', journey: null }, 404]]) {
    const no = await ask(refused)
    assert.equal(no.status, status, JSON.stringify(refused)); assert.equal(no.serverReads, 0); assert.equal(no.body.summary, undefined)
  }
})

test('a part that could not be read is named, never shown as none', async () => {
  const answer = await ask({ failing: ['incidents', 'journey_sitreps'] })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.body.summary.incomplete, ['incidents', 'checkIns'])
})

// ── The Journeys page ────────────────────────────────────────────────────────
const recent = new Date(Date.now() - 2 * 3_600_000).toISOString()
const row = (id, change) => ({ id, status: 'planned', created_at: '2026-12-01T10:00:00Z', etd: '2026-12-10T17:00:00Z', eta: null, program_id: 'p1', programs: PROGRAMME, papa_id: id, papas: { full_name: id, title: '' }, origin: 'Eagle Square', destination: 'Theatre', notes: null, ...change })
async function openPage(t, { user = { id: 'me', role: 'admin', has_admin_access: false }, address = '', rows } = {}) {
  const db = database(call => call.table !== 'journeys' ? { data: [] } : call.range ? { data: [row('Finished', { status: 'completed' })] } : { data: rows })
  const requests = []
  // The highlight fades by a timer that would outlive the page.
  const timers = []
  t.after(() => timers.forEach(clearTimeout))
  const page = await mount(t, (h, load) => h(load('app/(dashboard)/journeys/JourneysClient.tsx').default, { initialJourneys: rows, initialPrograms: [{ ...PROGRAMME, theatre_id: null }] }), (h, nothing) => ({
    'next/navigation': { useSearchParams: () => new URLSearchParams(address) }, 'next/link': { default: () => null, __esModule: true },
    '@/components/ui/tabs': { Tabs: ({ children, value }) => h('div', { 'data-tab': value }, children), TabsList: ({ children }) => h('div', null, children), TabsTrigger: ({ children, value }) => h('span', { 'data-trigger': value }, children), TabsContent: ({ value, children }) => h('section', { id: `tab-${value}` }, children) },
    '@/lib/supabase/client': { createClient: () => db.client }, '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user }) }, '@/hooks/useHeadedProgrammes': { useHeadedProgrammes: () => new Set() },
    '@/components/command/useCallOfficer': { useCallOfficer: () => ({ callingId: null, call() {} }) },
    '@/components/journeys/JourneyTimelineDialog': nothing, '@/components/journeys/OperationalReadiness': nothing, '@/components/operations/DutyJourneyActions': nothing, '@/components/journeys/DutyOfficerPicker': nothing,
  }), { setTimeout: (...args) => { const timer = setTimeout(...args); timers.push(timer); return timer }, fetch: async url => { requests.push(url); return { ok: true, json: async () => ({ summary: build() }) } } })
  return { page, db, requests }
}

/** A row opens its panel; the summary is a button there. */
const openRow = (page, id) => { const row = page.doc.getElementById(`journey-${id}`); (row.matches('button') ? row : row.querySelector('button')).click() }

test('a trip that never ran leaves the live list and its count, and is listed as not held', skip, async t => {
  const rows = [row('Saelem'), row('Onroad', { status: 'cocktail' }), row('Leaving', { etd: recent }), row('Running', { programs: { ...PROGRAMME, status: 'active' } })]
  const { page, db } = await openPage(t, { rows, address: 'tab=completed' })
  const shown = () => [...page.doc.querySelectorAll('li[id^="journey-"]')].map(node => node.id.slice(8)).sort()
  assert.deepEqual(shown(), ['Finished', 'Saelem'])
  assert.match(page.doc.getElementById('journey-Saelem').textContent, /Did not take place/)
  for (const [id, editable] of [['Saelem', 1], ['Finished', 0]]) {
    await page.act(async () => openRow(page, id)); await page.settle()
    assert.equal(page.buttons(`Edit journey for ${id}`).length, editable, `${id}: only the trip that never ran can still be edited`)
  }
  assert.equal(db.writes().length, 0, 'nothing is written and nobody is alerted')
})

test('the live list and its counts leave out a trip that never ran', skip, async t => {
  const rows = [row('Saelem'), row('Onroad', { status: 'cocktail' }), row('Leaving', { etd: recent }), row('Running', { programs: { ...PROGRAMME, status: 'active' } })]
  const { page } = await openPage(t, { rows })
  assert.deepEqual([...page.doc.querySelectorAll('li[id^="journey-"]')].map(node => node.id.slice(8)).sort(), ['Leaving', 'Onroad', 'Running'])
  const count = name => page.doc.querySelector(`[data-trigger="${name}"]`).textContent.match(/\d+/)?.[0]
  assert.deepEqual([count('all'), count('planned'), count('moving')], ['3', '2', '1'])
})

test('an alert about a trip that never ran opens it among the finished ones', skip, async t => {
  const { page } = await openPage(t, { rows: [row('Saelem')], address: 'highlight=Saelem' })
  for (let tries = 0; tries < 200 && page.scrolled.length === 0; tries++) await page.act(async () => new Promise(resolve => setTimeout(resolve, 25)))
  assert.equal(page.doc.querySelector('[data-tab]').dataset.tab, 'finished')
  assert.deepEqual(page.scrolled, ['journey-Saelem'])
})

test('a finished journey opens its summary from its panel', skip, async t => {
  const { page, requests } = await openPage(t, { rows: [], address: 'tab=completed' })
  await page.act(async () => openRow(page, 'Finished')); await page.settle()
  await page.click('Summary of the journey for Finished')
  assert.ok(requests.includes('/api/journeys/summary?journey_id=Finished'))
  // On a phone the journey's own panel is a dialog too, and the summary opens over it.
  const text = [...page.doc.querySelectorAll('[role=dialog]')].at(-1).textContent
  for (const said of [/Pastor Grace, Nest to Theatre, Retreat/, /Papa is settled at the Nest/, /10 min late/, /5 min early/, /3 h/, /No incidents were recorded/, /Red Cocktail once\. 3 "all normal" check-ins/, /undone afterwards/, /Driver: Lookman/, /Gate 2/]) assert.match(text, said)
  assert.equal(page.buttons('Summary of the journey for Finished').length, 1)
})

for (const [who, user, offered] of [['the HOP of the finished programme', { id: 'hop', role: 'delta_oscar' }, 1], ['an ordinary officer', { id: 'x', role: 'delta_oscar' }, 0]]) {
  test(`${who} is ${offered ? '' : 'not '}offered the summary`, skip, async t => {
    const { page, requests } = await openPage(t, { rows: [], address: 'tab=completed', user })
    await page.act(async () => openRow(page, 'Finished')); await page.settle()
    assert.equal(page.buttons('Summary of the journey for Finished').length, offered)
    if (offered) await page.click('Summary of the journey for Finished')
    assert.equal(requests.filter(url => url.includes('/summary')).length, offered)
  })
}
