const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModule, screen, skip } = require('./command-dom.cjs')

const noDatabase = { '@/lib/supabase/client': { createClient: () => ({}) } }
const { clockOffset, summariseActiveJourneys } = loadModule('lib/ops-monitor.ts', { mocks: noDatabase })
const { flightBadge, flightSignalKey, shouldAskForFlight } = loadModule('components/tracking/flight-badge.ts')
const { fitWatchView } = loadModule('lib/watch-view.ts')

test('a wrong device clock is measured, and a slow answer is not mistaken for one', () => {
  const at = Date.parse('2026-12-27T10:00:00Z')
  assert.equal(clockOffset('2026-12-27T10:00:00Z', at - 4_000, at + 6_000), 0, 'the answer took ten seconds')
  assert.equal(clockOffset('2026-12-27T10:00:00Z', at + 300_000, at + 301_000), -300_000, 'this laptop is five minutes fast')
  assert.equal(clockOffset('2026-12-27T10:00:00Z', at - 301_000, at - 300_000), 300_000, 'this laptop is five minutes slow')
  assert.equal(clockOffset(null, at, at), 0)
})

test('planned journeys are not counted as under way, and a Broken Arrow is named', () => {
  assert.deepEqual(summariseActiveJourneys([
    { status: 'planned' }, { status: null }, { status: 'first_course' },
    { status: 'broken_arrow', papas: { full_name: 'Pastor Ade' } }, { status: 'broken_arrow', papas: null },
  ]), { underWay: 3, planned: 2, brokenArrow: ['Pastor Ade', 'a Papa'] })
})

test('a phone shows one pane at a time and a wide screen keeps both', () => {
  assert.equal(fitWatchView('split', false), 'monitor')
  assert.equal(fitWatchView('split', true), 'split')
  assert.equal(fitWatchView('map', false), 'map')
})

const now = Date.parse('2026-12-27T10:00:00Z')
const airborne = { airborne: true, speedMps: 220, altitudeM: 10_000, lastContactMs: now - 20_000 }
const today = { departureTime: '2026-12-27T08:00:00Z', arrivalTime: '2026-12-27T12:00:00Z' }
const tomorrow = { departureTime: '2026-12-28T08:00:00Z', arrivalTime: '2026-12-28T12:00:00Z' }

test('an aircraft flying today under a Papa\'s number says nothing about his flight tomorrow', () => {
  assert.equal(shouldAskForFlight(tomorrow, now), false)
  assert.equal(shouldAskForFlight({}, now), false, 'a flight with no times cannot be matched to a day')
  const badge = flightBadge(tomorrow, airborne, true, now)
  assert.equal(badge.tone, 'schedule')
  assert.match(badge.label, /^Due to leave/)
  assert.equal(badge.signal, null)
  assert.equal(flightBadge(today, airborne, true, now).label, 'In the air')
})

test('a schedule is never worded as a sighting', () => {
  assert.equal(flightBadge(today, null, true, now).label, 'Due to land 13:00, no live signal')
  assert.equal(flightBadge(today, null, true, Date.parse('2026-12-27T13:00:00Z')).label, 'Was due to land 13:00, not confirmed')
  assert.equal(flightBadge({}, null, true, now).label, '', 'the number alone')
  // The last signal is dropped once it is old, with its speed and height.
  const old = flightBadge(today, { ...airborne, lastContactMs: now - 10 * 60_000 }, true, now)
  assert.equal(old.tone, 'schedule')
  assert.equal(old.signal, null)
})

test('two badges for one flight share one lookup', () => {
  assert.deepEqual(flightSignalKey('ba 75'), flightSignalKey('BA75'))
})

const DO = { id: 'do-1', name: 'Bola Ade' }
function snapshot({ status = 'first_course', minutesSilent = 10, serverAhead = 0, planned = false, second = false, flight = {} } = {}) {
  const at = Date.now() + serverAhead
  const journey = {
    id: 'journey-1', program_id: 'programme-1', status, current_call_sign: status, status_updated_at: new Date(at - minutesSilent * 60_000).toISOString(),
    eta: null, etd: null, assigned_duty_officer_id: DO.id, papas: { full_name: 'Pastor Ade', title: 'Pastor', flight_number: null, ...flight },
    cheetahs: { call_sign: 'Cheetah 1', registration_number: 'LAG 1' }, assigned_do: { full_name: DO.name, oscar: 'Delta' },
    duty_officers: [{ user_id: DO.id, is_lead: true, status: 'acknowledged', users: { full_name: DO.name, oscar: 'Delta' } }],
    last_report: { at: new Date(at - minutesSilent * 60_000).toISOString(), label: 'First Course', by: DO.name }, broadcast: null, emergency: null,
  }
  return { at: new Date(at).toISOString(), truncated: false, journeys: second ? [journey, { ...journey, id: 'journey-2' }] : planned ? [journey, { ...journey, id: 'journey-2', status: 'planned', current_call_sign: null, papas: { ...journey.papas, full_name: 'Pastor Bisi' } }] : [journey] }
}
const monitor = async (t, options, { realCall = false, programmes = [], ...more } = {}) => {
  const calls = []
  const page = await screen(t, {
    user: { id: 'leader', role: 'admin', has_admin_access: true },
    answer: query => ({ data: query.table === 'rpc:ops_monitor_snapshot' ? snapshot(options) : query.table === 'programs' ? programmes : [], error: null }),
    mocks: {
      '@/lib/audio/AudioManager': { audioManager: { playChime() {} } },
      '@/components/officers/OfficerProfileDialog': { OfficerProfileDialog: () => null },
      ...(realCall ? {} : { '@/components/command/useCallOfficer': { useCallOfficer: () => ({ callingId: null, call: async (...who) => { calls.push(who) } }) } }),
      '@/hooks/useHeadedProgrammes': { useHeadedProgrammes: () => new Set() },
    },
    ...more,
  })
  await page.show('components/operations/JourneyStatusTable.tsx')
  return { page, calls }
}

test('a silent journey offers the lead duty officer to call; one that reports does not', { skip }, async t => {
  const { page, calls } = await monitor(t)
  assert.match(page.text(), /missed/)
  await page.click(page.button('Call Bola Ade, duty officer for Pastor Ade'))
  assert.deepEqual(calls, [[DO.id, DO.name]])
})

test('a laptop five minutes fast does not show every journey as missed', { skip }, async t => {
  const { page } = await monitor(t, { minutesSilent: 1, serverAhead: -300_000 })
  assert.match(page.text(), /1 min ago/, 'the age of the last report, on the server\'s clock')
  assert.equal(page.has('Call Bola Ade, duty officer for Pastor Ade'), false, 'nobody to chase')
  assert.doesNotMatch(page.text(), /missed/)
})

const drawn = page => [...page.window.document.querySelectorAll('[data-journey-id]')].map(node => node.dataset.journeyId)

for (const [status, shown] of [['active', true], ['completed', false]]) {
  test(`a planned trip a day past its time is ${shown ? 'on' : 'off'} the monitor when its programme is ${status}; one on the road stays`, { skip }, async t => {
    const programmes = [{ id: 'programme-1', name: 'Retreat', status, start_date: '2026-12-01', end_date: '2026-12-02' }]
    const { page } = await monitor(t, { planned: true }, { programmes })
    assert.equal(/Bisi/.test(page.text()), shown)
    assert.match(page.text(), /Pastor Ade/)
  })
}

test('half a laptop screen gets the list and not the table', { skip }, async t => {
  const narrow = (await monitor(t, {}, { width: 380 })).page
  assert.deepEqual(drawn(narrow), ['journey-1'])
  assert.equal(narrow.window.document.querySelectorAll('[role="list"][aria-label="Active journeys"] [role="listitem"]').length, 1)
  assert.equal(narrow.window.document.querySelector('table, [role="table"]') === null, true)
})

test('a full screen gets the table and not the list', { skip }, async t => {
  const full = (await monitor(t, {}, { width: 1100 })).page
  assert.deepEqual(drawn(full), ['journey-1'])
  assert.equal(full.window.document.querySelectorAll('[role="table"][aria-label="Active journeys"] [role="cell"]').length > 0, true)
  assert.equal(full.window.document.querySelector('[role="list"][aria-label="Active journeys"]') === null, true)
})

test('a tab shows its own journeys, and All shows them again', { skip }, async t => {
  const { page } = await monitor(t, { planned: true }, { width: 1100 })
  const tab = word => [...page.window.document.querySelectorAll('[role="tab"]')].find(node => node.textContent.trim().startsWith(word))
  const choose = async word => { await page.act(async () => tab(word).dispatchEvent(new page.window.MouseEvent('mousedown', { bubbles: true, button: 0 }))); await page.settle() }
  assert.deepEqual(drawn(page).sort(), ['journey-1', 'journey-2'])
  assert.deepEqual(['All', 'Moving', 'Waiting', 'Needs attention'].map(word => tab(word).textContent.trim()), ['All 2', 'Moving 1', 'Waiting 1', 'Needs attention 1'])
  await choose('Waiting')
  assert.deepEqual(drawn(page), ['journey-2'])
  await choose('All')
  assert.equal(drawn(page).length, 2)
})

test('a tap on a Papa opens everything the monitor knows about his journey', { skip }, async t => {
  const { page } = await monitor(t)
  await page.click(page.button('Pastor Ade'))
  const dialog = page.window.document.querySelector('[role="dialog"]')
  for (const word of ['First Course', 'Bola Ade', 'Accepted', 'Cheetah 1', 'LAG 1', 'Leaves (ETD)', 'Arrives (ETA)', 'missed']) assert.match(dialog.textContent, new RegExp(word.replace(/[()]/g, '\\$&')), word)
  assert.equal(page.has('View profile of Bola Ade, team lead'), true)
  assert.equal(page.has('Set times for Pastor Ade'), true, 'leadership can set the times')
})

test('Call reads the number when tapped, dials it, and keeps it on screen to tap again', { skip }, async t => {
  const { page } = await monitor(t, {}, { realCall: true })
  const asked = [], dialled = []
  const realFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = realFetch })
  page.window.HTMLAnchorElement.prototype.click = function () { dialled.push(this.getAttribute('href')) }
  globalThis.fetch = async url => { asked.push(url); return { ok: true, json: async () => ({ officer: { phone: '0803 000 1111' } }) } }
  await page.click(page.button('Call Bola Ade, duty officer for Pastor Ade'))
  assert.deepEqual(asked, ['/api/officers/do-1/details'])
  assert.deepEqual(dialled, ['tel:08030001111'])
  const [, title, more] = page.toasts.at(-1)
  assert.equal(title, 'Bola Ade: 0803 000 1111')
  more.action.onClick()
  assert.equal(dialled.length, 2)
})

test('a refused number says why and dials nothing', { skip }, async t => {
  const { page } = await monitor(t, {}, { realCall: true })
  const realFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = realFetch })
  page.window.HTMLAnchorElement.prototype.click = () => assert.fail('nothing to dial')
  globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({}) })
  await page.click(page.button('Call Bola Ade, duty officer for Pastor Ade'))
  const [kind, title] = page.toasts.at(-1)
  assert.equal(kind, 'error')
  assert.match(title, /cannot see this officer/)
})

test('coming back to the monitor reads it again, unless it was only just read', { skip }, async t => {
  const { page } = await monitor(t)
  const reads = () => page.db.queries.filter(query => query.table === 'rpc:ops_monitor_snapshot').length
  const back = async () => { await page.act(async () => page.window.document.dispatchEvent(new page.window.Event('visibilitychange'))); await page.settle() }
  assert.equal(reads(), 1)
  await back()
  assert.equal(reads(), 1)
  const realNow = Date.now
  t.after(() => { Date.now = realNow })
  Date.now = () => realNow() + 20_000
  await back()
  assert.equal(reads(), 2)
})

test('a failed profile refresh does not take the live map or the monitor away', () => {
  const fs = require('node:fs')
  for (const file of ['tracking/live/page.tsx', 'command/page.tsx', 'command/watch/WatchClient.tsx']) {
    assert.match(fs.readFileSync(`app/(dashboard)/${file}`, 'utf8'), /if \((?:clearanceUnknown|isError) && !currentUser\)/, file)
  }
})

test('two Papas on one flight cost one lookup, and both show it', { skip }, async t => {
  const realFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = realFetch })
  const asked = [], hour = 3_600_000
  globalThis.fetch = async url => { asked.push(url); return { ok: true, json: async () => ({ states: [['a1', 'BAW75', '', 0, Date.now() / 1000, 3, 6, 10_000, false, 220]] }) } }
  const flight = { flight_number: 'BA75', flight_departure_time: new Date(Date.now() - hour).toISOString(), flight_arrival_time: new Date(Date.now() + hour).toISOString() }
  const { page } = await monitor(t, { planned: true, flight })
  assert.deepEqual(asked, ['/api/flights?callsign=BA75'])
  assert.equal(page.text().match(/BA75 · In the air/g).length, 2)
})

test('beside the map the search is there on a phone, where no title strip can open it', { skip }, async t => {
  const { page } = await monitor(t, {}, { width: 360 })
  assert.equal(Boolean(page.window.document.querySelector('input[aria-label="Search journeys by Papa, DO or Cheetah"]')), true)
})

test('the red band hides the notice of the only Broken Arrow, which it names itself', { skip }, async t => {
  const hidden = page => [...page.window.document.querySelectorAll('ul[aria-label="Journeys that need a call"] > li')].map(row => row.className.includes('data-emergency'))
  const one = (await monitor(t, { status: 'broken_arrow' })).page
  assert.deepEqual(hidden(one), [true])
})

test('with two Broken Arrows both stay in the list, whichever the band is about', { skip }, async t => {
  const { page } = await monitor(t, { status: 'broken_arrow', second: true })
  const rows = [...page.window.document.querySelectorAll('ul[aria-label="Journeys that need a call"] > li')]
  assert.deepEqual(rows.map(row => row.className.includes('data-emergency')), [false, false])
})
