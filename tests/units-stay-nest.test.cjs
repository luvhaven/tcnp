// November (Nest): arrivals, stays, inspections and the comfort checklist (audit area units-stay).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8')
function load(file, imports = {}) {
  const mod = { exports: {} }
  new Function('exports', 'module', 'require', ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2021 },
  }).outputText)(mod.exports, mod, name => imports[name] ?? require(name))
  return mod.exports
}
const lagos = load('lib/lagos-date.ts')
const rooms = load('components/nests/room-state.ts', { '@/lib/lagos-date': lagos })
const ids = list => list.map(entry => entry.id)
const TODAY = '2026-12-27'

test('arrivals are grouped by when they matter', () => {
  const papas = [
    { id: 'left', arrival_date: '2026-11-01', departure_date: '2026-11-03' },
    { id: 'left-later', arrival_date: '2026-12-01', departure_date: '2026-12-03' },
    { id: 'no-return', arrival_date: '2026-12-10' },
    { id: 'came-yesterday', arrival_date: '2026-12-26' },
    { id: 'late', arrival_date: TODAY, flight_arrival_time: '2026-12-27T18:00:00Z' },
    { id: 'early', arrival_date: TODAY, flight_arrival_time: '2026-12-27T06:00:00Z' },
    { id: 'undated' },
    { id: 'friday', arrival_date: '2026-12-31' },
    { id: 'tomorrow', arrival_date: '2026-12-28' },
    { id: 'staying', arrival_date: '2026-12-26', departure_date: TODAY },
    { id: 'checked-in', arrival_date: '2026-12-10' },
  ]
  const groups = rooms.groupArrivals(papas, TODAY, new Set(['checked-in']))
  assert.deepEqual(ids(groups.today), ['early', 'late'])
  assert.deepEqual(ids(groups.next), ['tomorrow', 'friday', 'undated'])
  assert.deepEqual(ids(groups.here), ['staying', 'came-yesterday', 'checked-in'], 'no departure date is not the same as gone')
  assert.deepEqual(ids(groups.past), ['no-return', 'left-later', 'left'])
  // 23:30 UTC on the 26th is already the 27th in Lagos.
  assert.deepEqual(ids(rooms.groupArrivals([{ id: 'night', flight_arrival_time: '2026-12-26T23:30:00Z' }], TODAY).today), ['night'])
})

test('a hotel or stay with no programme shows on every programme', () => {
  const view = selected => [{ id: 'own', program_id: 'p1' }, { id: 'other', program_id: 'p2' }, { id: 'general', program_id: null }]
    .filter(record => rooms.showsOnProgramme(record, selected)).map(record => record.id)
  assert.deepEqual(view('p1'), ['own', 'general'])
  assert.deepEqual(view('all'), ['own', 'other', 'general'])
  for (const file of ['app/(dashboard)/nests/NestsClient.tsx', 'components/nests/RoomOperations.tsx', 'components/nests/PapaAccommodations.tsx']) {
    assert.match(read(file), /showsOnProgramme\(/, `${file} hides general records once a programme is picked`)
  }
})

const stay = (id, status, from, to, papa_id = 'p') => ({ id, status, room_id: 'r', papa_id, planned_check_in: from, planned_check_out: to })

test('guests in the house come first and the current stay is the live one', () => {
  const stays = [
    stay('old', 'checked_out', '2026-10-01', '2026-10-02'),
    stay('recent', 'checked_out', '2026-12-01', '2026-12-02'),
    stay('next', 'planned', '2026-12-30', '2026-12-31'),
    stay('soon', 'planned', '2026-12-28', '2026-12-29'),
    stay('in', 'checked_in', '2026-12-26', '2026-12-27'),
  ]
  assert.deepEqual(ids(rooms.orderStays(stays)), ['in', 'soon', 'next', 'recent', 'old'])
  const now = Date.parse('2026-12-28T12:00:00Z')
  assert.equal(rooms.currentStay(stays, 'p', now).id, 'in', 'checked in past the planned day is still in the room')
  assert.equal(rooms.currentStay(stays.slice(0, 2), 'p', now), null)
  assert.equal(rooms.currentStay([stay('missed', 'planned', '2026-12-01', '2026-12-02')], 'p', now), null)
  assert.equal(rooms.currentStay(stays, 'someone-else', now), null)
})

test('a room is only passed when somebody answered all six checks', () => {
  const all = value => Object.fromEntries(rooms.INSPECTION_CHECKS.map(check => [check.key, value]))
  assert.equal(rooms.INSPECTION_CHECKS.length, 6)
  assert.equal(rooms.inspectionResult({}, '').ok, false)
  assert.match(rooms.inspectionResult({ ...all(true), security: undefined }, '').reason, /1 left/)
  assert.deepEqual(rooms.inspectionResult(all(true), ''), { ok: true, status: 'passed', checklist: all(true), failed: [] })
  assert.equal(rooms.inspectionResult({ ...all(true), bathroom: false }, ' ').ok, false, 'a problem needs a reason')
  const result = rooms.inspectionResult({ ...all(true), bathroom: false }, 'Tap leaks')
  assert.equal(result.status, 'attention')
  assert.deepEqual(result.failed, ['Bathroom'])
  assert.equal(result.checklist.linen, true, 'the checks that passed stay passed')
})

test('room wording: every database status has a name, dates carry no made-up hour', () => {
  const allowed = read('supabase/migrations/20260901091000_guest_transport_accommodation_operations.sql')
    .match(/nest_rooms_status CHECK \(status IN \(([^)]+)\)/)[1].match(/\w+/g)
  assert.deepEqual([...rooms.ROOM_STATUSES].sort(), allowed.sort())
  assert.equal(rooms.statusLabel('inspection_due'), 'Inspection due')
  assert.equal(rooms.formatRoomDate('2026-12-27'), '27 Dec 2026')
  assert.equal(rooms.formatRoomDate('2026-12-27T13:05:00Z'), '27 Dec 2026, 14:05')
  assert.equal(rooms.formatRoomDate(null), 'Pending')
  assert.equal(rooms.lagosInputToIso('2026-12-27T14:05'), '2026-12-27T13:05:00.000Z')
  assert.equal(rooms.lagosInputToIso(''), null)
  for (const status of ['resolved', 'verified', 'closed']) assert.equal(rooms.isOpenIssue({ status }), false)
  assert.equal(rooms.isOpenIssue({ status: 'in_progress' }), true)
  assert.deepEqual(ids(rooms.orderInspections([
    { id: 'done', status: 'passed', inspected_at: '2026-12-01' }, { id: 'later', status: 'assigned', due_at: '2026-12-29' },
    { id: 'first', status: 'assigned', due_at: '2026-12-28' }, { id: 'done-new', status: 'attention', inspected_at: '2026-12-20' },
  ])), ['first', 'later', 'done-new', 'done'])
})

test('an inspection is late only while it is still to do', () => {
  const now = Date.parse('2026-12-27T12:00:00Z')
  assert.equal(rooms.isLateInspection({ status: 'assigned', due_at: '2026-12-27T11:00:00Z' }, now), true)
  assert.equal(rooms.isLateInspection({ status: 'assigned', due_at: '2026-12-27T13:00:00Z' }, now), false)
  assert.equal(rooms.isLateInspection({ status: 'assigned', due_at: null }, now), false)
  assert.equal(rooms.isLateInspection({ status: 'passed', due_at: '2026-12-27T11:00:00Z' }, now), false)
})

test('the arrivals page folds the past away and shows the room and its state', () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const NestArrivals = load('components/nests/NestArrivals.tsx', {
    '@/components/nests/parts': {
      PanelRow: ({ children }) => React.createElement('li', null, children),
      StateBadge: ({ children }) => React.createElement('span', null, children),
    },
    '@/components/route/PageParts': {
      Section: ({ title, children }) => React.createElement('section', null, React.createElement('h2', null, title), children),
      Rows: ({ children }) => React.createElement('ul', null, children),
    },
    '@/components/nests/room-state': rooms,
    '@/lib/lagos-date': lagos,
    '@/lib/papa-meal-orders': load('lib/papa-meal-orders.ts'),
  }).default
  const html = renderToStaticMarkup(React.createElement(NestArrivals, {
    papas: [
      { id: 'gone', full_name: 'Gone Guest', arrival_date: '2020-01-01', departure_date: '2020-01-02' },
      { id: 'due', full_name: 'Due Guest', arrival_date: '2999-01-01', dietary_restrictions: 'No nuts', food_preferences: 'Rice',
        flight_itineraries: [{ status: 'cancelled', flight_legs: [{ id: 'x', flight_number: 'OLD1' }] }, { status: 'scheduled', flight_legs: [{ id: 'l2', leg_order: 2, flight_number: 'BA2' }, { id: 'l1', leg_order: 1, flight_number: 'BA1' }] }] },
    ],
    inHouse: new Set(),
    roomFor: id => id === 'due' ? { text: 'Hilton, room 12', status: 'inspection_due' } : null,
  }))
  const [open, folded] = html.split('<details')
  assert.ok(open.includes('Due Guest') && !open.includes('Gone Guest'))
  assert.ok(folded.includes('Gone Guest'))
  assert.ok(open.includes('Hilton, room 12') && open.includes('Inspection due'))
  assert.ok(open.includes('No nuts') && open.includes('Rice'), 'preferences no longer hide behind a restriction')
  assert.ok(open.indexOf('BA1') < open.indexOf('BA2') && !html.includes('OLD1'))
})

test('Room operations: fresh rooms after every change, newest rows kept, one read of photo links', () => {
  const source = read('components/nests/RoomOperations.tsx')
  assert.match(source, /const changed = \(\) => refresh\("nest-rooms"/)
  for (const name of ['updateStayStatus', 'createStay', 'createInspection', 'completeInspection', 'createIssue', 'resolveIssue']) {
    const body = source.split(`const ${name} = useMutation(`)[1].split('= useMutation(')[0]
    assert.match(body, /refresh\("nest-rooms"/, `${name} leaves the room state out of date`)
  }
  assert.doesNotMatch(source, /papa_flight_legs/, 'that table exists in no migration')
  assert.match(source, /\.order\("arrival_date", \{ ascending: false, nullsFirst: true \}\)\s*\.limit\(180\)/)
  assert.match(source, /\.createSignedUrls\(paths,/)
  assert.doesNotMatch(source, /createSignedUrl\(/)
  assert.doesNotMatch(source, /auth\.getUser/)
  assert.doesNotMatch(source, /<Label>/)
})

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('the comfort checklist starts blank, even while the last check is still loading', { skip: !JSDOM }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/nests', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MutationObserver', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
  let answer
  const inserts = []
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query,
    maybeSingle: () => new Promise(resolve => { answer = resolve }),
    single: async () => ({ data: { full_name: 'Me' } }),
    insert: rows => { inserts.push(rows[0]); return Promise.resolve({ error: null }) } }
  const supabase = { from: () => query, auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) } }
  const box = tag => ({ children, ...props }) => React.createElement(tag, props, children)
  const ComfortChecklist = load('components/nests/ComfortChecklist.tsx', {
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/components/ui/card': { Card: box('div'), CardContent: box('div'), CardHeader: box('div'), CardTitle: box('h3') },
    '@/components/ui/button': { Button: box('button') },
    '@/components/ui/badge': { Badge: ({ children }) => React.createElement('span', null, children) },
    '@/lib/notify': { notifyError: error => { throw error }, UserFacingError: Error },
    '@/lib/utils': { cn: (...parts) => parts.filter(Boolean).join(' ') },
    sonner: { toast: { success: () => {} } },
  }).default
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const items = () => [...document.querySelectorAll('button[aria-pressed]')]
  const ticked = () => items().filter(node => node.getAttribute('aria-pressed') === 'true').length
  const click = node => act(async () => node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))

  await act(async () => root.render(React.createElement(ComfortChecklist, { nestId: 'n1', nestName: 'Hotel', canLog: true })))
  await click(items()[2])
  await act(async () => answer({ data: { performed_at: '2026-12-01T08:00:00Z', performed_by_name: 'Nest Officer', checks: Array(17).fill(true).fill(false, 16), all_passed: false } }))
  assert.equal(ticked(), 1, 'the last check neither fills the list nor clears what was just ticked')
  assert.ok(document.body.textContent.includes('Last checked by Nest Officer'))
  assert.ok(document.body.textContent.includes('1 not ticked last time'))

  await click([...document.querySelectorAll('button')].find(node => node.textContent.includes('Log comfort check')))
  assert.deepEqual(inserts[0].checks, Array(17).fill(false).fill(true, 2, 3))
  assert.equal(ticked(), 0, 'blank again for the next guest')
})
