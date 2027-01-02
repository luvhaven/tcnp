// Units and movement: Tango, Victor, Alpha and the shared unit panels.
// Pure helpers first, then the shared data hooks and lists rendered in jsdom.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

class UserFacingError extends Error {}
const anything = new Proxy({}, { get: () => () => null })

/** Loads a source file, with every import it does not need for the test stubbed. */
function load(file, imports = {}, globals = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const resolve = name => {
    if (name in imports) return imports[name]
    if (name === '@/lib/notify') return { notifyError() {}, friendlyErrorMessage: () => '', databaseRefusal: () => null, UserFacingError }
    // No default programme is set in these tests: every screen chooses as it did before there was one.
    if (name === '@/lib/use-default-programme') return { useDefaultProgrammeId: () => null }
    if (name === '@/lib/default-programme') return load('lib/default-programme.ts', imports)
    if (name === '@/lib/lagos-date' || name === '@/lib/save-check') return load(`${name.slice(2)}.ts`, imports)
    if (name === 'react' || name === 'react/jsx-runtime') return require(name)
    return anything
  }
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: resolve, console, Intl, Date, URL, URLSearchParams, Map, Set, Promise, setTimeout, clearTimeout, ...globals })
  return mod.exports
}
// Values built inside the vm carry its prototypes; compare as JSON.
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message)

// ── Tango ──

test('a new Cheetah gets the number after the highest, even when some were deleted', () => {
  const { nextCheetahCallSign } = load('components/cheetahs/next-call-sign.ts')
  assert.equal(nextCheetahCallSign([]), 'CHEETAH-001')
  assert.equal(nextCheetahCallSign(['CHEETAH-001', 'CHEETAH-004']), 'CHEETAH-005', 'two cars, but 003 would not be the next one')
  assert.equal(nextCheetahCallSign(['cheetah 12', null, 'Alpha 99']), 'CHEETAH-013')
})

test('a FLOWER check counts for today by the Lagos calendar', () => {
  const { checkedToday } = load('components/cheetahs/FlowerChecklist.tsx')
  const now = new Date('2026-12-27T08:00:00Z')
  assert.equal(checkedToday('2026-12-26T23:30:00Z', now), true, 'half past midnight in Lagos is today')
  assert.equal(checkedToday('2026-12-26T22:30:00Z', now), false, 'yesterday does not make a car ready today')
  assert.equal(checkedToday(null, now), false)
  assert.equal(checkedToday('not a date', now), false)
})

test('a driver profile counts only trips that went ahead with them', () => {
  const { wasDriven } = load('components/tango/DriverProfileDialog.tsx')
  assert.equal(wasDriven({ status: 'completed', journeys: { status: 'completed' } }), true)
  assert.equal(wasDriven({ status: 'assigned', journeys: { status: 'in_progress' } }), true)
  assert.equal(wasDriven({ status: 'assigned', journeys: { status: 'planned' } }), false)
  assert.equal(wasDriven({ status: 'cancelled', journeys: { status: 'completed' } }), false)
  assert.equal(wasDriven({ status: 'assigned', journeys: null }), false)
})

test('the call-sign board: trips on the road first, then the soonest to leave', () => {
  const tango = load('components/tango/TangoOperations.tsx')
  const board = tango.sortBoardJourneys([
    { id: 'no-time', status: 'planned' },
    { id: 'later', status: 'planned', etd: '2026-12-27T15:00:00Z' },
    { id: 'sooner', status: 'planned', scheduled_departure: '2026-12-27T09:00:00Z' },
    { id: 'moving', status: 'in_progress', etd: '2026-12-27T16:00:00Z' },
  ])
  assert.deepEqual([...board].map(journey => journey.id), ['moving', 'sooner', 'later', 'no-time'])
  assert.equal(tango.isClosedJourney({ status: 'completed' }), true)
  assert.equal(tango.isClosedJourney({ status: 'in_progress' }), false)
  assert.equal(tango.statusWords('en_route'), 'En route')
})

test('the board refreshes only while it is open, and slows down after a failure', () => {
  const { boardRefreshInterval } = load('components/tango/TangoOperations.tsx')
  const moving = [{ status: 'in_progress' }]
  assert.equal(boardRefreshInterval(false, moving), false, 'no polling on the other tabs')
  assert.equal(boardRefreshInterval(true, moving), 30_000)
  assert.equal(boardRefreshInterval(true, [{ status: 'planned' }]), 60_000)
  assert.equal(boardRefreshInterval(true, moving, true), 60_000)
})

test('the flight list goes by the next flight, never a past one', () => {
  const { nextPapaMovement } = load('components/tango/TangoOperations.tsx')
  assert.equal(nextPapaMovement({ arrival_date: '2026-12-20', departure_date: '2026-12-29' }, '2026-12-27'), '2026-12-29')
  assert.equal(nextPapaMovement({ arrival_date: '2026-12-27T10:00:00', departure_date: '2026-12-29' }, '2026-12-27'), '2026-12-27')
  assert.equal(nextPapaMovement({ arrival_date: '2026-12-20', departure_date: '2026-12-21' }, '2026-12-27'), null)
})

test('feedback opens unrated, and a detail nobody scored is stored empty', () => {
  const { emptyFeedback, feedbackScores } = load('components/tango/TangoOperations.tsx')
  assert.equal(emptyFeedback.rating, 0)
  same(feedbackScores({ ...emptyFeedback, rating: 4, safety_rating: 5 }), { rating: 4, safety_rating: 5, punctuality_rating: null, cleanliness_rating: null })
})

// ── Victor Operations ──

const victorData = () => load('components/victor/victor-ops-data.ts', { 'react': require('react') })

test('book consignments: what is left and what the Papa is owed', () => {
  const { bookTotals } = victorData()
  same(bookTotals({ quantity_received: 50, unit_price: 2000, movements: [
    { movement_type: 'sale', quantity: 3, amount: 6000 },
    { movement_type: 'sale', quantity: 2 },
    { movement_type: 'return_to_papa', quantity: 10, amount: 0 },
  ] }), { sold: 5, returnedToPapa: 10, remaining: 35, payout: 10000 })
  same(bookTotals({ quantity_received: 5 }), { sold: 0, returnedToPapa: 0, remaining: 5, payout: 0 })
})

test('a post shows its newest officer, and still lists relief and support', () => {
  const { postHolders } = victorData()
  const { primary, others } = postHolders([
    { id: 'old', user_id: 'a', assignment_role: 'primary', assigned_at: '2026-12-27T08:00:00Z' },
    { id: 'relief', user_id: 'r', assignment_role: 'relief', assigned_at: '2026-12-27T09:30:00Z' },
    { id: 'new', user_id: 'b', assignment_role: 'primary', assigned_at: '2026-12-27T09:00:00Z' },
  ])
  assert.equal(primary.id, 'new')
  assert.deepEqual([...others].map(row => row.id), ['relief', 'old'])
  assert.equal(postHolders(null).primary, null)
})

test('an end before its start is refused before it is sent', () => {
  const { endBeforeStart } = victorData()
  assert.match(endBeforeStart('2026-12-27T10:00:00Z', '2026-12-27T09:00:00Z'), /after the start/)
  assert.equal(endBeforeStart('2026-12-27T10:00:00Z', '2026-12-27T11:00:00Z'), null)
  assert.equal(endBeforeStart('2026-12-27T10:00:00Z', ''), null)
})

test('Victor Operations opens on the running programme', () => {
  const { defaultVenue } = load('components/victor/VictorOperations.tsx')
  const venues = [{ id: 'v1', program_id: 'done' }, { id: 'v2', program_id: 'next' }, { id: 'v3', program_id: 'now' }]
  const programmes = [{ id: 'done', status: 'completed' }, { id: 'next', status: 'planning' }, { id: 'now', status: 'active' }]
  assert.equal(defaultVenue(venues, programmes).id, 'v3')
  assert.equal(defaultVenue(venues.slice(0, 2), programmes).id, 'v2')
  assert.equal(defaultVenue(venues.slice(0, 1), programmes).id, 'v1')
  assert.equal(defaultVenue([], programmes), undefined)
})

/** Records each write in order; `fail` names the operation the database refuses. */
function recordingDb(fail) {
  const log = []
  const db = { from: () => {
    const entry = { filters: [] }
    const builder = {
      upsert(row) { entry.op = 'upsert'; entry.row = row; log.push(entry); return builder },
      delete() { entry.op = 'delete'; log.push(entry); return builder },
      eq(...filter) { entry.filters.push(['eq', ...filter]); return builder },
      neq(...filter) { entry.filters.push(['neq', ...filter]); return builder },
      select: () => builder,
      then: (done, failed) => Promise.resolve(entry.op === fail ? { data: null, error: { message: 'refused' } } : { data: [{ id: 'x' }], error: null }).then(done, failed),
    }
    return builder
  } }
  return { db, log }
}

test('changing the officer on a post never leaves it empty', async () => {
  const { reassignPost } = load('components/victor/VictorPosts.tsx')
  const good = recordingDb()
  await reassignPost(good.db, { id: 'post', code: 'A' }, 'new', 'lead')
  assert.deepEqual(good.log.map(entry => entry.op), ['upsert', 'delete'], 'the new officer is on before the old one is off')
  assert.ok(good.log[1].filters.some(([kind, column, value]) => kind === 'neq' && column === 'user_id' && value === 'new'))
  assert.ok(good.log[1].filters.some(([, column, value]) => column === 'assignment_role' && value === 'primary'), 'relief and support stay')

  const refused = recordingDb('upsert')
  await assert.rejects(reassignPost(refused.db, { id: 'post', code: 'A' }, 'new', 'lead'))
  assert.deepEqual(refused.log.map(entry => entry.op), ['upsert'], 'nobody is removed when the new officer could not be added')

  const half = recordingDb('delete')
  await assert.rejects(reassignPost(half.db, { id: 'post', code: 'A' }, 'new', 'lead'), /could not be taken off/)
})

// ── Seating plans ──

const plan = () => load('components/theatre/seat-plan.ts')
const rowsOf = value => JSON.parse(JSON.stringify(value))

test('renaming a row, or adding a seat at the front, takes the guests with it', () => {
  const { rowsToText, readSeatPlan } = plan()
  const rows = [{ label: 'Row A', seats: ['', '', ''] }]
  const guests = [{ id: 'g1', name: 'Bishop Ade', row_label: 'Row A', seat_label: '1' }, { id: 'g2', name: 'Papa Smith', row_label: 'Row A', seat_label: '3' }]
  const text = rowsToText(rows, guests)
  assert.equal(text, 'Row A: Bishop Ade, , Papa Smith', 'the officer can see who is in which seat')

  same(readSeatPlan(text, guests), { rows, moves: [], lost: [] }, 'saving without a change moves nobody')
  same(readSeatPlan(text.replace('Row A', 'Front'), guests).moves, [{ id: 'g1', row_label: 'Front', seat_label: '1' }, { id: 'g2', row_label: 'Front', seat_label: '3' }])
  const inserted = readSeatPlan('Row A: Usher, Bishop Ade, , Papa Smith', guests)
  same(inserted.moves, [{ id: 'g1', row_label: 'Row A', seat_label: '2' }, { id: 'g2', row_label: 'Row A', seat_label: '4' }])
  same(inserted.rows, [{ label: 'Row A', seats: ['Usher', '', '', ''] }], 'a linked name is not kept as text as well')
})

test('a guest whose name is taken out is named before they lose the seat', () => {
  const { readSeatPlan } = plan()
  const guests = [{ id: 'g1', name: 'Bishop Ade', row_label: 'Row A', seat_label: '1' }, { id: 'g2', name: 'Papa Smith', row_label: 'Row B', seat_label: '1' }]
  const edited = readSeatPlan('Row A: Bishop Ade', guests)
  assert.deepEqual(rowsOf(edited.lost).map(guest => guest.name), ['Papa Smith'])
})

test('two guests with one name are not swapped, and a comma in a name does not split it', () => {
  const { rowsToText, readSeatPlan } = plan()
  const twins = [{ id: 'g1', name: 'Pastor John', row_label: 'Row A', seat_label: '2' }, { id: 'g2', name: 'Pastor John', row_label: 'Row A', seat_label: '1' }]
  same(readSeatPlan('Row A: Pastor John, Pastor John', twins).moves, [])
  const titled = [{ id: 'g', name: 'John Ade, OON', row_label: 'Row A', seat_label: '1' }]
  const text = rowsToText([{ label: 'Row A', seats: ['', ''] }], titled)
  assert.equal(text, 'Row A: John Ade OON, ')
  same(readSeatPlan(text, titled), { rows: [{ label: 'Row A', seats: ['', ''] }], moves: [], lost: [] })
})

test('rows sharing a name are refused, and a guest off the plan is found', () => {
  const { duplicateRow, guestsOffPlan, withoutSeatText } = plan()
  assert.equal(duplicateRow([{ label: 'Row A', seats: [] }, { label: 'row a ', seats: [] }]), 'row a ')
  assert.equal(duplicateRow([{ label: 'Row A', seats: [] }, { label: 'Row B', seats: [] }]), null)
  const rows = [{ label: 'Row A', seats: ['Usher', 'Guest'] }]
  const guest = (id, row_label, seat_label) => ({ id, name: id, row_label, seat_label })
  assert.deepEqual(rowsOf(guestsOffPlan(rows, [guest('here', 'Row A', '2'), guest('past-the-end', 'Row A', '3'), guest('renamed', 'Row Z', '1')])).map(item => item.id), ['past-the-end', 'renamed'])
  same(withoutSeatText(rows, 'Row A', '2'), [{ label: 'Row A', seats: ['Usher', ''] }], 'a cleared seat does not show its old name')
})

/** Seats as the database keeps them: one guest a seat. `refuse` names the write that fails. */
function seatStore(seated, refuse) {
  const seats = new Map(seated.map(({ id, row_label, seat_label }) => [id, `${row_label}/${seat_label}`]))
  const log = []
  const write = (name, work) => async value => { log.push(name); if (refuse?.(name, log)) throw new Error('refused'); work?.(value) }
  return { seats, log, write: {
    rows: write('rows'),
    remove: write('remove', ids => ids.forEach(id => seats.delete(id))),
    places: write('places', places => {
      for (const { id, row_label, seat_label } of places) seats.set(id, `${row_label}/${seat_label}`)
      assert.equal(new Set(seats.values()).size, seats.size, 'two guests were put in one seat')
    }),
  } }
}

test('saving a plan: seats can be swapped, taken over, and are given back when the rows are refused', async () => {
  const { readSeatPlan, saveSeatPlan } = plan()
  const guests = [{ id: 'a', name: 'Ann', row_label: 'R', seat_label: '1' }, { id: 'b', name: 'Ben', row_label: 'R', seat_label: '2' }, { id: 'c', name: 'Cy', row_label: 'R', seat_label: '3' }]
  // Ben and Cy swap, and Ann's seat goes to Ben.
  const edited = readSeatPlan('R: Ben, Cy', guests)
  const good = seatStore(guests)
  assert.equal(await saveSeatPlan(edited, guests, good.write), true)
  assert.deepEqual([...good.seats], [['b', 'R/1'], ['c', 'R/2']])
  assert.deepEqual(good.log, ['places', 'rows', 'remove', 'places'])

  const refused = seatStore(guests, name => name === 'rows')
  await assert.rejects(saveSeatPlan(edited, guests, refused.write), /refused/)
  assert.deepEqual([...refused.seats.values()], ['R/1', 'R/2', 'R/3'], 'everyone is back where they were')

  const half = seatStore(guests, (name, log) => name === 'places' && log.length > 1)
  assert.equal(await saveSeatPlan(edited, guests, half.write), false)
  assert.ok([...half.seats.values()].every(seat => seat.startsWith('moving:')), 'without a seat, not in somebody else\'s')
})

// ── Alpha ──

test('a tracked aircraft is only called live while it is being heard', () => {
  const { flightSignal } = load('components/eagles/flight-signal.ts')
  const now = Date.parse('2026-12-27T14:05:00Z')
  const heard = seconds => ({ time_position: now / 1000 - seconds, last_contact: now / 1000 - seconds })
  assert.equal(flightSignal(heard(10), { failed: false, missing: false }, now), 'live')
  assert.equal(flightSignal(heard(10), { failed: false, missing: true }, now), 'lost', 'it dropped out of the results')
  assert.equal(flightSignal(heard(300), { failed: false, missing: false }, now), 'lost', 'an old position is not live')
  assert.equal(flightSignal(heard(300), { failed: true, missing: false }, now), 'unchecked', 'our own failed check is not a lost signal')
})

test('the flight map is kept while the aircraft moves, and Alpha loads its map only when needed', () => {
  const search = fs.readFileSync('components/eagles/FlightSearch.tsx', 'utf8')
  assert.match(search, /key=\{tracked\.flight\.icao24\}/, 'coordinates in the key rebuilt the map and lost the zoom')
  assert.match(search, /searchFlightsByCallsign\(trackedCallsign\)/, 'typing in the box does not change what is followed')
  const alpha = fs.readFileSync('app/(dashboard)/alpha/page.tsx', 'utf8')
  assert.match(alpha, /dynamic\(\(\) => import\("@\/components\/aviation\/CommandFlightMap"\), \{\s*ssr: false/)
})

test('old page addresses keep what the link asked for', async () => {
  const { movedTo } = load('components/units/moved-page.ts')
  assert.equal(await movedTo('/victor', Promise.resolve({ tab: 'routine-check', programme: 'p 1' })), '/victor?tab=routine-check&programme=p+1')
  assert.equal(await movedTo('/tango', Promise.resolve({})), '/tango')
  assert.equal(await movedTo('/alpha', Promise.resolve({ tab: undefined, x: ['1', '2'] })), '/alpha?x=1&x=2')
})

test('Victor opens on the routine check during a programme, but a chosen tab wins', () => {
  const { resolveVictorTab } = load('app/(dashboard)/victor/TheatresClient.tsx')
  const member = { allowed: true, loading: false }
  assert.equal(resolveVictorTab(null, member, 'routine-check'), 'routine-check')
  assert.equal(resolveVictorTab('venues', member, 'routine-check'), 'venues')
  assert.equal(resolveVictorTab(null, member), 'venues')
})

// ── Rendered ──

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

async function mountDom(t) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React
  const query = require('@tanstack/react-query')
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const root = require('react-dom/client').createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    client.clear()
    dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const render = element => act(async () => root.render(React.createElement(query.QueryClientProvider, { client }, element)))
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)) })
  return { React, act, query, client, render, settle, window: dom.window, text: () => document.body.textContent }
}

test('a double tap records one sale, and a failure lets the officer try again', { skip: !JSDOM }, async t => {
  const page = await mountDom(t)
  const errors = [], done = []
  const { useVictorAction } = load('components/victor/victor-ops-data.ts', {
    'react': page.React, '@tanstack/react-query': page.query,
    'sonner': { toast: { success: message => done.push(message), error() {} } },
    '@/lib/notify': { notifyError: error => errors.push(error.message), databaseRefusal: () => null, UserFacingError },
  })
  let desk
  const Probe = () => { desk = useVictorAction(true); return null }
  await page.render(page.React.createElement(Probe))
  let writes = 0, release
  const sale = () => { writes += 1; return new Promise(resolve => { release = resolve }) }
  let first, second
  await page.act(async () => { first = desk.action('movement:b1', 'Sold', sale); second = desk.action('movement:b1', 'Sold', sale) })
  assert.equal(writes, 1)
  assert.equal(await second, false)
  assert.equal(desk.isBusy('movement:b1'), true)
  assert.equal(desk.isBusy('movement:b2'), false, 'other batches stay usable')
  await page.act(async () => { release(); await first })
  assert.equal(await first, true)
  assert.equal(desk.isBusy('movement:b1'), false)
  assert.deepEqual(done, ['Sold'])
  let result
  await page.act(async () => { result = await desk.action('movement:b1', 'Sold', async () => { throw new Error('refused') }) })
  assert.equal(result, false)
  assert.deepEqual(errors, ['refused'])
  assert.equal(desk.isBusy('movement:b1'), false, 'the button works again')
})

test('a badge number that was not saved says so and keeps what was typed', { skip: !JSDOM }, async t => {
  const page = await mountDom(t)
  const h = page.React.createElement
  const { SavedOnBlur } = load('components/victor/VictorMinistry.tsx', {
    'react': page.React,
    '@/components/ui/field': { Field: ({ label, hint, error, children }) => h('label', null, label, children({ id: 'f' }), h('p', null, error || hint)) },
    '@/components/ui/input': { Input: props => h('input', props) },
  })
  const saves = []
  let answer = false
  const show = value => page.render(h(SavedOnBlur, { label: 'Badge number', value, disabled: false, onSave: async next => { saves.push(next); return answer } }))
  await show('12')
  const input = document.querySelector('input')
  const type = value => page.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new window.Event('input', { bubbles: true })) })
  const leave = () => page.act(async () => { input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })) })
  await leave()
  assert.deepEqual(saves, [], 'leaving it untouched saves nothing')
  await type('34'); await leave()
  assert.match(page.text(), /Not saved/)
  assert.equal(input.value, '34')
  answer = true
  await leave()
  assert.deepEqual(saves, ['34', '34'], 'leaving the field again retries')
  assert.match(page.text(), /Saved/)
  assert.equal(input.value, '34', 'saved, but the list has not refreshed: the old number must not come back')
  await show('34')
  await show('12')
  assert.equal(input.value, '12', 'a later change by someone else is shown')
})

test('Victor opens on the round that is due, and the desk is not moved to a theatre nobody picked', { skip: !JSDOM }, async t => {
  const page = await mountDom(t)
  const h = page.React.createElement
  let running = null, deskProps
  const selects = []
  const pass = ({ children }) => h('div', null, children)
  const kit = new Proxy({}, { has: () => true, get: () => pass })
  const theatres = [{ id: 'first', name: 'Annex' }, { id: 'main', name: 'Main hall' }]
  const imports = {
    'react': page.React, '@tanstack/react-query': page.query,
    'next/navigation': { useSearchParams: () => new URLSearchParams() },
    'framer-motion': { motion: { div: pass }, AnimatePresence: pass },
    '@/lib/supabase/client': { createClient: () => ({ from: () => ({ select: () => ({ order: async () => ({ data: theatres, error: null }) }) }) }) },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me' } }) },
    '@/hooks/useUnitAccess': { useUnitAccess: () => ({ isMember: true }) },
    '@/components/units/useProgrammeRunning': { useProgrammeRunning: () => running },
    '@/components/units/unit-work-tabs': load('components/units/unit-work-tabs.ts'),
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => false },
    '@/components/ui/tabs': { Tabs: ({ value, children }) => h('div', { id: 'tabs', 'data-value': value }, children), TabsList: pass, TabsTrigger: pass, TabsContent: pass },
    '@/components/ui/select': { ...Object.fromEntries(['SelectTrigger', 'SelectValue', 'SelectContent', 'SelectItem'].map(name => [name, pass])), Select: ({ onValueChange }) => { selects.push(onValueChange); return null } },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogClose', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription'].map(name => [name, pass])), Dialog: () => null },
    '@/components/victor/VictorOperations': { __esModule: true, default: props => { deskProps = props; return null } },
  }
  for (const name of ['card', 'badge', 'button', 'page-header', 'stat-card']) imports[`@/components/ui/${name}`] = kit
  const Victor = load('app/(dashboard)/victor/TheatresClient.tsx', imports, { window: page.window }).default
  const show = () => page.render(h(Victor, { initialTheatres: theatres }))
  const tab = () => document.getElementById('tabs').getAttribute('data-value')
  await show()
  assert.equal(tab(), '', 'no tab is open until the page knows which one, so it does not change under a thumb')
  running = true
  await show()
  assert.equal(tab(), 'routine-check')
  assert.equal(deskProps.selectedTheatreId, null, 'the first theatre in the list is not a choice')
  await page.act(async () => selects.at(-1)('main'))
  assert.equal(deskProps.selectedTheatreId, 'main')
})

test('unit tasks and the access list stay on screen when a refresh fails', { skip: !JSDOM }, async t => {
  const page = await mountDom(t)
  const h = page.React.createElement
  let offline = false
  const rows = {
    units: { id: 'unit', slug: 'alpha', name: 'Alpha' },
    unit_tasks: [{ id: 't1', project_id: 'p', title: 'Meet the Papa', description: null, assigned_to: 'me', due_at: null, status: 'todo', created_at: '2026-12-27T08:00:00Z', project: { id: 'p', title: 'List', project_type: 'initiative', program_id: null, status: 'active' } }],
    users: [], programs: [{ id: 'prog', name: 'Easter', status: 'active' }],
    theatre_vips: [{ id: 'v1', full_name: 'Bishop Ade', access_level: 'vvip' }],
  }
  const supabase = { from(table) {
    const answer = () => offline ? { data: null, error: new Error('no connection') } : { data: rows[table] ?? [], error: null }
    const builder = { maybeSingle: async () => answer(), then: (done, failed) => Promise.resolve(answer()).then(done, failed) }
    for (const name of ['select', 'eq', 'neq', 'in', 'or', 'order']) builder[name] = () => builder
    return builder
  } }
  const pass = ({ children }) => h('div', null, children)
  const kit = new Proxy({}, { has: () => true, get: () => pass })
  const imports = {
    'react': page.React, '@tanstack/react-query': page.query, 'date-fns': require('date-fns'),
    'next/navigation': { useSearchParams: () => new URLSearchParams() },
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/hooks/useUnitAccess': { useUnitAccess: () => ({ isMember: true, currentUser: { id: 'me' } }) },
    '@/components/ui/dialog': { ...kit, Dialog: () => null },
  }
  for (const name of ['card', 'badge', 'select', 'dropdown-menu']) imports[`@/components/ui/${name}`] = kit
  imports['@/components/ui/button'] = { Button: ({ children }) => h('button', null, children) }
  imports['@/components/ui/error-state'] = { ErrorState: ({ title }) => h('p', null, title) }
  imports['@/components/ui/list-state'] = load('components/ui/list-state.tsx', imports)
  imports['@/lib/den-work'] = load('lib/den-work.ts', imports)
  imports['@/lib/vip-reuse'] = load('lib/vip-reuse.ts', imports)
  imports['@/lib/vip-attendance'] = load('lib/vip-attendance.ts', imports)
  imports['@/components/units/UnitProgrammeTeam'] = load('components/units/UnitProgrammeTeam.tsx', imports)
  const UnitTasks = load('components/units/UnitTasks.tsx', imports).default
  const AccessList = load('components/theatre/VIPManagementPanel.tsx', imports).default
  await page.render(h('div', null, h(UnitTasks, { unitSlug: 'alpha' }), h(AccessList, { theatreId: 'T' })))
  await page.settle(); await page.settle()
  assert.match(page.text(), /Meet the Papa/)
  assert.match(page.text(), /Bishop Ade/)

  offline = true
  await page.act(async () => { await page.client.invalidateQueries() })
  // The access list asks once more before it gives up.
  await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 1300)) })
  assert.match(page.text(), /Meet the Papa/, 'the loaded tasks are still there')
  assert.match(page.text(), /Bishop Ade/, 'and so is the access list')
  assert.equal(page.text().match(/could not be refreshed and may be out of date/g).length, 2)
})

test('the seat plan: no free-looking seats while the guests are unknown, and an edit moves the guest and asks before unseating one', { skip: !JSDOM }, async t => {
  const page = await mountDom(t)
  const h = page.React.createElement
  const writes = [], asked = [], problems = []
  let guestsFail = true, sure = false
  const rows = {
    programs: [{ id: 'prog', name: 'Easter', status: 'active' }],
    theatres: [{ id: 'T', name: 'Main hall' }],
    seat_arrangements: [{ id: 'arr', program_id: 'prog', theatre_id: 'T', arrangement_date: '2026-12-27', session_name: 'Evening', session_order: 1, layout: { rows: [{ label: 'Row A', seats: ['', '', ''] }] }, notes: null, programs: { name: 'Easter' }, theatres: { name: 'Main hall' } }],
    seat_assignments: [
      { id: 's1', arrangement_id: 'arr', row_label: 'Row A', seat_label: '1', senior_minister_id: 'm1', papa_id: null, occupant_name: null, notes: null, senior_ministers: { title: 'Bishop', full_name: 'Ade' } },
      { id: 's2', arrangement_id: 'arr', row_label: 'Row A', seat_label: '3', senior_minister_id: null, papa_id: null, occupant_name: 'Driver Bala', notes: null },
    ],
  }
  const supabase = { from(table) {
    const entry = { table, op: 'select' }
    const builder = {
      insert: value => write('insert', value), update: value => write('update', value), upsert: value => write('upsert', value), delete: () => write('delete'),
      in: (column, ids) => { entry.ids = ids; return builder },
      then: (done, failed) => Promise.resolve(entry.op !== 'select' ? { data: [{ id: 'x' }], error: null }
        : table === 'seat_assignments' && guestsFail ? { data: null, error: new Error('no connection') } : { data: rows[table] ?? [], error: null }).then(done, failed),
    }
    const write = (op, value) => { Object.assign(entry, { op, value }); writes.push(entry); return builder }
    for (const name of ['select', 'eq', 'order', 'range']) builder[name] = () => builder
    return builder
  } }
  const pass = ({ children }) => h('div', null, children)
  const kit = new Proxy({}, { has: () => true, get: () => pass })
  const imports = {
    'react': page.React, '@tanstack/react-query': page.query,
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/lib/notify': { notifyError: error => problems.push(error.message), databaseRefusal: () => null, UserFacingError },
    'sonner': { toast: { success() {}, error() {} } },
    'framer-motion': { motion: { div: pass }, AnimatePresence: pass },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { asked.push(options); return sure } },
    '@/components/ui/card': kit, '@/components/ui/badge': kit, '@/components/ui/select': kit,
    '@/components/ui/dialog': { DialogContent: pass, DialogHeader: pass, DialogTitle: pass, DialogDescription: pass, DialogClose: pass, Dialog: ({ open, children }) => open ? h('div', { role: 'dialog' }, children) : null },
    '@/components/ui/button': { Button: ({ children, onClick, type = 'button', ...rest }) => h('button', { type, onClick, 'aria-label': rest['aria-label'] }, children) },
    '@/components/ui/input': { Input: props => h('input', props) },
    '@/components/ui/textarea': { Textarea: props => h('textarea', props) },
    '@/components/ui/error-state': { ErrorState: ({ title, onRetry }) => h('button', { onClick: onRetry }, title) },
    '@/components/ui/empty-state': { EmptyState: ({ title }) => h('p', null, title) },
  }
  imports['@/components/ui/list-state'] = load('components/ui/list-state.tsx', imports)
  imports['@/lib/use-programmes'] = load('lib/use-programmes.ts', imports)
  imports['@/components/theatre/seat-plan'] = load('components/theatre/seat-plan.ts')
  const SeatArrangements = load('components/theatre/SeatArrangements.tsx', imports).default
  const button = label => [...document.querySelectorAll('button')].find(node => `${node.getAttribute('aria-label') ?? ''} ${node.textContent}`.includes(label))
  await page.render(h(SeatArrangements, { canEdit: true, currentUserId: 'me' }))
  await page.settle(); await page.settle()
  assert.match(page.text(), /Who is seated could not be loaded/)
  assert.doesNotMatch(page.text(), /Row A/, 'no plan that would look free')

  guestsFail = false
  await page.act(async () => button('Who is seated').click())
  await page.settle()
  assert.match(page.text(), /Bishop Ade/)
  await page.act(async () => button('Edit').click())
  const box = document.getElementById('seat-rows')
  assert.equal(box.value, 'Row A: Bishop Ade, , Driver Bala')
  const type = value => page.act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(box, value); box.dispatchEvent(new window.Event('input', { bubbles: true })) })
  const save = async () => { await page.act(async () => document.querySelector('[role="dialog"] form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))); await page.settle() }

  await type('Row A: x\nrow a: y'); await save()
  assert.match(problems[0], /Two rows are called/)
  await type('Front: , Bishop Ade'); await save()
  assert.match(asked[0].message, /Driver Bala/)
  assert.equal(writes.length, 0, 'nothing is saved until the officer agrees')
  sure = true
  await save()
  assert.deepEqual(writes.map(entry => `${entry.table}:${entry.op}`), ['seat_assignments:upsert', 'seat_arrangements:update', 'seat_assignments:delete', 'seat_assignments:upsert'])
  assert.deepEqual([...writes[2].ids], ['s2'])
  const [moved] = writes[3].value
  assert.deepEqual([moved.id, moved.row_label, moved.seat_label, moved.senior_minister_id], ['s1', 'Front', '2', 'm1'])
  assert.equal(document.querySelector('[role="dialog"]'), null)
})
