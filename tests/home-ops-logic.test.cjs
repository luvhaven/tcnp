// The rules behind the officer's home screens: which mission comes first, which
// live changes are read again, which departures are late, what the charts count
// and whose answers the availability roster shows.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const plain = value => JSON.parse(JSON.stringify(value))
const cache = {}
/** Runs a source file with its own '@/lib' imports; screens and services around it are stood in for. */
function load(file) {
  if (cache[file]) return cache[file]
  const mod = { exports: {} }
  cache[file] = mod.exports
  const stub = new Proxy(function () {}, { get: (_, key) => (key === '__esModule' ? false : stub), apply: () => stub })
  const localRequire = name => {
    if (/^@\/(components|hooks|lib\/supabase|lib\/services|lib\/monitoring)/.test(name)) return stub
    if (name.startsWith('@/')) {
      const found = [`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)
      return found ? load(found) : stub
    }
    try { return require(name) } catch { return stub }
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, { exports: mod.exports, module: mod, require: localRequire, console, setTimeout, clearTimeout, setInterval, clearInterval, URL })
  return mod.exports
}
const ids = rows => plain(rows).map(row => row.id).join()

// ── Which mission comes first ────────────────────────────────────────────────
test('a new assignment never takes the place of the mission being driven', () => {
  const { orderMissions } = load('lib/duty-workflow.ts')
  const awaits = mission => mission.answer === 'pending'
  const missions = [
    { id: 'later', status: 'planned', etd: '2026-12-28T15:00:00Z' },
    { id: 'untimed', status: 'scheduled', etd: null },
    { id: 'new', status: 'planned', answer: 'pending', etd: '2026-12-28T06:00:00Z' },
    { id: 'driving', status: 'cocktail', etd: '2026-12-28T12:00:00Z' },
    { id: 'next', status: 'planning', etd: '2026-12-28T10:00:00Z' },
    { id: 'started-unanswered', status: 'first_course', answer: 'pending', etd: '2026-12-28T05:00:00Z' },
  ]
  assert.equal(ids(orderMissions(missions, awaits)), 'driving,started-unanswered,new,next,later,untimed')
  assert.equal(ids(orderMissions([...missions, { id: 'distress', status: 'broken_arrow', etd: null }], awaits)).split(',')[0], 'distress')
  assert.equal(missions[0].id, 'later', 'the list given is left as it was')
})

test('the programme named first is the one running, then the next to start', () => {
  const { currentProgramFirst } = load('hooks/useMyOperations.ts')
  assert.equal(ids(currentProgramFirst([
    { id: 'far', status: 'planning', start_date: '2027-06-01' },
    { id: 'undated', status: 'planning', start_date: null },
    { id: 'soon', status: 'planning', start_date: '2027-01-02' },
    { id: 'running', status: 'active', start_date: '2026-12-26' },
  ])), 'running,soon,far,undated')
})

// ── Live changes ─────────────────────────────────────────────────────────────
test('a call sign on someone else’s journey updates the feed from the message; the officer’s own is read again', () => {
  const { journeyChangeEffect } = load('hooks/useMyOperations.ts')
  const row = (id, extra = {}) => ({ id, status: 'planned', program_id: 'p1', papa_id: 'papa', origin: 'Nest', destination: 'Theatre', assigned_duty_officer_id: null, ...extra })
  const context = {
    userId: 'me', isAdminUser: false, unitSlugs: [], programIds: new Set(['p1']), completedIds: new Set(['done']), completedPapaIds: new Set(['seen-off']),
    journeys: [{ ...row('mine'), duty_officers: [{ user_id: 'me', status: 'acknowledged' }] }, { ...row('theirs'), duty_officers: [] }],
  }
  const effect = change => plain(journeyChangeEffect(change, context))
  const update = (id, extra) => ({ eventType: 'UPDATE', new: row(id, extra), old: { id } })
  const patched = effect(update('theirs', { status: 'cocktail' }))
  assert.equal(patched.kind, 'patch')
  assert.equal(patched.patch.status, 'cocktail')
  assert.equal(effect(update('mine', { status: 'cocktail' })).kind, 'reload')
  assert.equal(effect(update('done', { status: 'completed' })).kind, 'reload')
  assert.equal(effect(update('theirs', { papa_id: 'another' })).kind, 'reload', 'the name shown would be wrong')
  assert.equal(effect(update('theirs', { status: 'completed' })).kind, 'remove')
  assert.equal(effect(update('theirs', { assigned_duty_officer_id: 'me' })).kind, 'reload')
  assert.equal(effect(update('elsewhere', { program_id: 'p9' })).kind, 'ignore')
  assert.equal(effect({ eventType: 'INSERT', new: row('fresh') }).kind, 'reload')
  assert.equal(effect({ eventType: 'DELETE', new: {}, old: { id: 'theirs' } }).kind, 'remove')
  assert.equal(effect({ eventType: 'UPDATE', new: null, old: null }).kind, 'reload', 'a message that says nothing is not an answer')
})

// ── The last report kept on the phone ────────────────────────────────────────
test('after a restart the card still knows the last call sign waiting on the phone', () => {
  const { lastSavedReport } = load('lib/journey-report.ts')
  const saved = (journey_id, call_sign, timestamp, extra = {}) => ({ type: 'journey_report', timestamp, data: { journey_id, call_sign, client_at: `2026-12-27T10:0${timestamp}:00Z` }, ...extra })
  const entries = [saved('j1', 'cocktail', 1), saved('j1', 'broken_arrow', 3, { refused: { reason: 'You are not on this journey.' } }), saved('j2', 'chapman', 4), { type: 'journey_sitrep', timestamp: 9, data: { journey_id: 'j1' } }]
  assert.deepEqual(plain(lastSavedReport(entries, 'j1')), { callSign: 'broken_arrow', at: '2026-12-27T10:03:00Z', note: null, refusedReason: 'You are not on this journey.' })
  assert.equal(lastSavedReport(entries, 'j2').refusedReason, null)
  assert.equal(lastSavedReport(entries, 'j3'), null)
})
test('a Broken Arrow still on the phone is not hidden by a traffic report saved after it', () => {
  const { lastSavedReport } = load('lib/journey-report.ts')
  const saved = (call_sign, timestamp) => ({ type: 'journey_report', timestamp, data: { journey_id: 'j1', call_sign } })
  const shown = entries => lastSavedReport(entries, 'j1').callSign
  assert.equal(shown([saved('cocktail', 1), saved('broken_arrow', 2), saved('red_cocktail', 3)]), 'broken_arrow')
  assert.equal(shown([saved('broken_arrow', 2), saved('cocktail', 3)]), 'cocktail', 'the Cheetah is moving again')
  assert.equal(shown([saved('cocktail', 1), saved('red_cocktail', 3)]), 'red_cocktail')
})

// ── Departures and arrivals due ──────────────────────────────────────────────
test('a journey that should have left stays on the list, first, until it leaves', () => {
  const { journeyAlerts, alertCountdown } = load('components/dashboard/JourneyAlerts.tsx')
  const now = Date.parse('2026-12-27T12:00:00Z'), at = minutes => new Date(now + minutes * 60_000).toISOString()
  const j = (id, status, times, programme = 'active') => ({ id, status, etd: null, eta: null, ...times, programs: { status: programme } })
  const alerts = journeyAlerts([
    j('due', 'planned', { etd: at(30) }), j('late', 'scheduled', { etd: at(-12) }), j('later', 'planning', { etd: at(-90) }),
    j('tomorrow', 'planned', { etd: at(600) }), j('forgotten', 'planned', { etd: at(-60 * 30) }), j('untimed', 'planned', {}),
    j('finished-programme', 'planned', { etd: at(-5) }, 'completed'),
    j('first', 'first_course', { eta: at(20) }), j('cocktail', 'cocktail', { eta: at(10) }), j('dessert', 'dessert', { eta: at(40) }),
    j('arrived', 'cocktail', { eta: at(-10) }), j('left', 'cocktail', { etd: at(-10), eta: at(200) }), j('done', 'completed', { eta: at(5) }),
  ], now)
  assert.equal(alerts.map(alert => `${alert.journey.id}:${alert.type}`).join(), 'later:departure,late:departure,cocktail:arrival,first:arrival,due:departure,dessert:arrival')
  assert.equal(alertCountdown(now + 725_000, now), '12m 05s')
  assert.equal(alertCountdown(now - 12 * 60_000, now), 'Late by 12 min')
  assert.equal(alertCountdown(now - 125 * 60_000, now), 'Late by 2 h 05 min')
  assert.equal(alertCountdown(now, now), 'Now')
})
test('Command is asked for a duty officer only where nobody is coming, and arrivals are those of the next hour', () => {
  const { withoutDutyOfficer, plannedArrivals, roadCounts } = load('components/dashboard/JourneyAlerts.tsx')
  const now = Date.parse('2026-12-27T12:00:00Z'), at = minutes => new Date(now + minutes * 60_000).toISOString()
  const j = (id, status, extra = {}) => ({ id, status, etd: null, eta: null, programs: { status: 'active' }, ...extra })
  const officers = (...states) => ({ assigned_duty_officer_id: 'x', journey_duty_officers: states.map(status => ({ status })) })
  const journeys = [
    j('nobody', 'planned', { etd: at(60), eta: at(50) }), j('sooner', 'planned', { etd: at(20) }), j('asked', 'planned', { etd: at(10), ...officers('pending') }),
    j('refused', 'planned', { etd: at(90), ...officers('rejected') }), j('older-record', 'planned', { etd: at(5), assigned_duty_officer_id: 'x' }),
    j('tomorrow', 'planned', { etd: at(60 * 30) }), j('over', 'planned', { etd: at(5), programs: { status: 'completed' } }),
    j('red', 'broken_arrow'), j('road', 'cocktail', { eta: at(-5), ...officers('acknowledged') }), j('there', 'chapman', { eta: at(5), ...officers('acknowledged') }),
  ]
  assert.deepEqual([...withoutDutyOfficer(journeys, now)].map(journey => journey.id), ['sooner', 'nobody', 'refused'])
  assert.deepEqual([...plannedArrivals(journeys, now)].map(({ journey }) => journey.id), ['road', 'nobody'])
  assert.deepEqual({ ...roadCounts(journeys, now) }, { moving: 1, theatre: 1, planned: 5, broken: 1 })
})

test('a journey nobody escorts is not said to leave when it is late or already on the road', () => {
  const { withoutDutyOfficer } = load('components/dashboard/JourneyAlerts.tsx'), { departureWords } = load('lib/departure-words.ts')
  const now = Date.parse('2026-12-27T12:00:00Z'), j = (id, status, etd) => ({ id, status, etd, eta: null })
  const journeys = [j('soon', 'planned', '2026-12-27T13:10:00Z'), j('late', 'planned', '2026-12-27T11:00:00Z'), j('road', 'cocktail', '2026-12-27T10:00:00Z'), j('road-untimed', 'chapman', null)]
  assert.deepEqual([...withoutDutyOfficer(journeys, now)].map(journey => `${journey.id} ${departureWords(journey, now)}`), [
    'road-untimed is already under way', 'road is already under way', 'late should have left at 12:00', 'soon leaves at 14:10',
  ])
  assert.equal(departureWords(j('untimed', 'planned', null), now), 'has no departure time')
})

// ── Charts ───────────────────────────────────────────────────────────────────
test('the charts count every row, by Lagos day, under the call-sign names used elsewhere', async () => {
  const { readAllRows, countBy, lastSevenDays, journeyStatusLabel } = load('components/dashboard/DashboardCharts.tsx')
  const table = Array.from({ length: 2300 }, (_, i) => i), asked = []
  const rows = await readAllRows(async (from, to) => { asked.push([from, to]); return { data: table.slice(from, to + 1), error: null } })
  assert.equal(rows.length, 2300)
  assert.equal(asked.length, 3)
  await assert.rejects(readAllRows(async () => ({ data: null, error: { message: 'busy' } })), 'a failed read is never counted as none')

  assert.deepEqual([...countBy(['a', 'b', 'a', null, undefined])].map(entry => entry.join(':')), ['a:2', 'b:1'])
  // 23:30 UTC on the 26th is already the 27th in Lagos.
  const days = plain(lastSevenDays(['2026-12-26T23:30:00Z', '2026-12-26T10:00:00Z', '2026-12-01T10:00:00Z', null, 'nonsense'], new Date('2026-12-27T09:00:00Z')))
  assert.equal(days.length, 7)
  assert.deepEqual(days.slice(-2).map(day => [day.date, day.count]), [['2026-12-26', 1], ['2026-12-27', 1]])
  assert.equal(days.reduce((sum, day) => sum + day.count, 0), 2)

  assert.equal(journeyStatusLabel('cocktail'), 'Cocktail')
  assert.equal(journeyStatusLabel('first_course'), 'First Course')
  assert.equal(journeyStatusLabel('planned'), 'Planned')
})

// ── Availability roster ──────────────────────────────────────────────────────
test('the roster shows every open request together, and one officer once with the last answer', () => {
  const { rosterRequests, newestAnswers, audienceLabel } = load('components/missions/MissionAvailability.tsx')
  const now = Date.parse('2026-12-27T12:00:00Z')
  const request = (id, deadline, status = 'open') => ({ id, status, deadline })
  const females = request('females', '2026-12-28T12:00:00Z'), males = request('males', '2026-12-29T12:00:00Z')
  const past = request('past', '2026-12-20T12:00:00Z'), closed = request('closed', '2026-12-30T12:00:00Z', 'closed')
  assert.equal(ids(rosterRequests([females, males, past, closed], 'open', now)), 'females,males', 'a second request does not hide the answers to the first')
  assert.equal(ids(rosterRequests([females, males, past], 'past', now)), 'past')
  assert.equal(ids(rosterRequests([past, closed], 'open', now)), 'past', 'with none open, the last one sent')
  assert.equal(rosterRequests([], 'open', now).length, 0)
  const answers = plain(newestAnswers([
    { user_id: 'ada', response: 'yes', responded_at: '2026-12-27T08:00:00Z' },
    { user_id: 'ben', response: 'yes', responded_at: '2026-12-27T09:00:00Z' },
    { user_id: 'ada', response: 'no', responded_at: '2026-12-27T10:00:00Z' },
  ]))
  assert.deepEqual(answers.map(answer => `${answer.user_id}:${answer.response}`), ['ben:yes', 'ada:no'])
  assert.equal(audienceLabel(null), 'All')
})
