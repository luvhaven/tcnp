const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}
const { endsPapaParticipation, finishedPapaParticipations, postOpReports, papaDutyKey, programmeSessionsOver } = load('lib/duty-workflow.ts')
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

// A ten-day programme, and the day the tests run on.
const RUNNING = { status: 'active', end_date: '2027-01-10' }
const DAY_3 = '2027-01-03'
const DAY_AFTER = '2027-01-11'
const leg = (id, fields) => ({ id, papa_id: 'papa', program_id: 'prog', programs: RUNNING, status: 'completed', ...fields })
const ids = list => Array.from(list, j => j.id)

test('a programme\'s sessions are over when it is closed or its last day has passed', () => {
  assert.equal(programmeSessionsOver(RUNNING, DAY_3), false)
  assert.equal(programmeSessionsOver(RUNNING, '2027-01-10'), false, 'the last day is still a session day')
  assert.equal(programmeSessionsOver(RUNNING, DAY_AFTER), true)
  assert.equal(programmeSessionsOver({ status: 'completed', end_date: '2027-01-10' }, DAY_3), true)
  assert.equal(programmeSessionsOver({ status: 'archived', end_date: null }, DAY_3), true)
  assert.equal(programmeSessionsOver({ status: 'active', end_date: null }, DAY_3), false)
  assert.equal(programmeSessionsOver({ status: 'active', end_date: '2027-01-02T00:00:00+01:00' }, DAY_3), true)
  assert.equal(programmeSessionsOver(null, DAY_3), false)
})

test('during the programme only his flight out of Eagle Square ends a Papa\'s participation', () => {
  const ends = fields => endsPapaParticipation(leg('x', fields), DAY_3)
  assert.equal(ends({ origin: 'Theatre', destination: 'Eagle Square', do_completion_reason: 'flight_departed' }), true)
  assert.equal(ends({ origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_landed' }), true)
  // Boarded for Abuja or Kaduna: still with us, more sessions to come.
  assert.equal(ends({ origin: 'Theatre', destination: 'Eagle Square', do_completion_reason: 'flight_onward' }), false)
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_return_destination: 'eagle_square', do_completion_reason: 'flight_onward' }), false)
  // A day's session: back at the Nest tonight, at the Theatre again tomorrow.
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_return_destination: 'nest', do_completion_reason: 'nest_settled' }), false)
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled' }), false)
  assert.equal(ends({ origin: 'Theatre', destination: 'Nest', do_completion_reason: 'nest_settled' }), false)
  // A Papa who drives himself leaves the Theatre each day too.
  assert.equal(ends({ origin: 'Self-Driven', destination: 'Theatre', do_completion_reason: 'papa_departed' }), false)
  // Arriving at the Nest from Eagle Square is the first leg, never the end.
  assert.equal(ends({ origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' }), false)
  // Closed without a checkpoint (by Command, say) is not his departure either.
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_completion_reason: null }), false)
})

test('settled in another city is not the end either: he is there for a session', () => {
  for (const fields of [
    { origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'nest_settled' },
    { origin: 'Nest', destination: 'Theatre', do_return_destination: 'eagle_square', do_completion_reason: 'nest_settled' },
  ]) {
    assert.equal(endsPapaParticipation(leg('a', fields), DAY_3), false)
    assert.equal(endsPapaParticipation(leg('a', fields), DAY_AFTER), true)
  }
})

test('home, then Abuja, then home for good: one report, after the last boarding', () => {
  const at = (id, fields, created, completed) => leg(id, { created_at: created, completed_at: completed, ...fields })
  const day1 = at('day1', { origin: 'Eagle Square', destination: 'Theatre', do_return_destination: 'eagle_square', do_completion_reason: 'flight_onward' }, '2027-01-01T08:00:00Z', '2027-01-01T20:00:00Z')
  const abuja = at('abuja', { origin: 'Eagle Square', destination: 'Theatre', do_return_destination: 'eagle_square', do_completion_reason: 'flight_departed' }, '2027-01-02T08:00:00Z', '2027-01-02T20:00:00Z')
  // Boarded for Abuja, and nobody has created the next journey yet.
  assert.equal(finishedPapaParticipations([day1], DAY_3).size, 0)
  assert.equal(finishedPapaParticipations([day1, { ...abuja, status: 'planned', do_completion_reason: null, completed_at: null }], DAY_3).size, 0)
  const over = finishedPapaParticipations([day1, abuja], DAY_3)
  assert.equal(over.size, 1)
  assert.deepEqual(ids(postOpReports([day1, abuja], new Set(), over).due), ['abuja'])
})

test('a trip created after he was seen off means he came back; an old one closed late does not', () => {
  const out = leg('out', { origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_departed', created_at: '2027-01-02T08:00:00Z', completed_at: '2027-01-02T10:00:00Z' })
  const back = leg('back', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled', created_at: '2027-01-03T08:00:00Z', completed_at: '2027-01-03T10:00:00Z' })
  assert.equal(finishedPapaParticipations([out, back], DAY_3).size, 0)
  assert.equal(finishedPapaParticipations([back, out], DAY_3).size, 0, 'in any order')
  const outAgain = { ...out, id: 'again', created_at: '2027-01-04T08:00:00Z', completed_at: '2027-01-04T10:00:00Z' }
  assert.equal(finishedPapaParticipations([out, back, outAgain], DAY_3).size, 1)
  // Command tidies up yesterday's forgotten leg after the flight out.
  const forgotten = { ...back, id: 'late', created_at: '2027-01-01T08:00:00Z', completed_at: '2027-01-03T18:00:00Z' }
  assert.equal(finishedPapaParticipations([out, forgotten], DAY_3).size, 1)
  // Another Papa's trip changes nothing, and rows without times are not held against him.
  assert.equal(finishedPapaParticipations([out, { ...back, papa_id: 'other' }], DAY_3).size, 1)
  assert.equal(finishedPapaParticipations([out, { ...back, created_at: null }], DAY_3).size, 1)
})

test('once the programme is over, a Papa who never flew out is finished too', () => {
  const ends = fields => endsPapaParticipation(leg('x', fields), DAY_AFTER)
  assert.equal(ends({ origin: 'Theatre', destination: 'Nest', do_completion_reason: 'nest_settled' }), true)
  assert.equal(ends({ origin: 'Self-Driven', destination: 'Theatre', do_completion_reason: 'papa_departed' }), true)
  assert.equal(ends({ origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' }), true)
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_completion_reason: null }), true)
  // The programme could not be read: wait, rather than ask for the report early.
  assert.equal(endsPapaParticipation(leg('y', { programs: null, destination: 'Nest', do_completion_reason: 'nest_settled' }), DAY_AFTER), false)
})

test('a journey outside any programme keeps the earlier rule', () => {
  const ends = fields => endsPapaParticipation({ id: 'x', papa_id: 'papa', program_id: null, status: 'completed', ...fields }, DAY_3)
  assert.equal(ends({ origin: 'Theatre', destination: 'Nest', do_completion_reason: 'nest_settled' }), true)
  assert.equal(ends({ origin: 'Self-Driven', destination: 'Theatre', do_completion_reason: 'papa_departed' }), true)
  assert.equal(ends({ origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' }), false)
  assert.equal(ends({ origin: 'Nest', destination: 'Theatre', do_completion_reason: null }), true)
})

test('a ten-day programme: the report waits through every day and opens on his flight out', () => {
  const arrival = leg('arrival', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' })
  const day1 = leg('day1', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled' })
  const day2 = leg('day2', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled' })
  // Nothing else is planned yet, and still no report after day 1 or day 2.
  assert.equal(finishedPapaParticipations([arrival, day1], DAY_3).size, 0)
  assert.equal(finishedPapaParticipations([arrival, day1, day2], DAY_3).size, 0)
  const out = leg('out', { origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_departed' })
  // His departure is planned or under way: not yet.
  assert.equal(finishedPapaParticipations([arrival, day1, day2, { ...out, status: 'cocktail', do_completion_reason: null }], DAY_3).size, 0)
  // He has boarded and his sessions are over.
  assert.deepEqual(Array.from(finishedPapaParticipations([arrival, day1, day2, out], DAY_3)), [papaDutyKey(arrival)])
  // Flown out, but another journey for him is still open: wait.
  assert.equal(finishedPapaParticipations([out, leg('late', { status: 'planned' })], DAY_3).size, 0)
  // A cancelled journey does not hold it open.
  assert.equal(finishedPapaParticipations([out, leg('late', { status: 'cancelled' })], DAY_3).size, 1)
})

test('one post-op report per Papa, due only once his participation is over', () => {
  const theatreDone = leg('theatre', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled' })
  const arrival = leg('arrival', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' })
  const noPapa = { id: 'errand', papa_id: null, program_id: 'prog', status: 'completed' }
  const waiting = postOpReports([arrival, noPapa], new Set(), new Set())
  assert.deepEqual(ids(waiting.due), ['errand'])
  assert.deepEqual(ids(waiting.waiting), ['arrival'])
  const finished = new Set([papaDutyKey(theatreDone)])
  const due = postOpReports([theatreDone, arrival], new Set(), finished)
  assert.deepEqual(ids(due.due), ['theatre'])
  assert.equal(due.waiting.length, 0)
  const sent = postOpReports([theatreDone, arrival], new Set(['arrival']), finished)
  assert.equal(sent.due.length, 0)
  assert.deepEqual(ids(sent.submitted), ['arrival'])
})

test('never two post-op reports for one Papa: one, on his last trip', () => {
  const arrival = leg('arrival', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled', completed_at: '2027-01-01T09:00:00Z' })
  const theatre = leg('theatre', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled', completed_at: '2027-01-01T15:00:00Z' })
  // A trip recorded without the programme still belongs to the same Papa
  const departure = leg('departure', { program_id: null, programs: null, origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_departed', completed_at: '2027-01-02T08:00:00Z' })
  const trips = [theatre, departure, arrival]
  const finished = finishedPapaParticipations(trips, DAY_3)
  assert.equal(finished.size, 1)
  const { due, waiting, submitted } = postOpReports(trips, new Set(), finished)
  assert.deepEqual(ids(due), ['departure'])
  assert.equal(waiting.length + submitted.length, 0)
  assert.equal(postOpReports(trips, new Set(['departure']), finished).due.length, 0)
})

test('a trip that never took place is not still open, and its report goes with a trip that did', () => {
  const never = leg('never', { status: 'planned', status_updated_at: '2027-01-09T10:00:00Z' })
  const out = leg('out', { origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_departed', completed_at: '2027-01-02T10:00:00Z' })
  assert.equal(finishedPapaParticipations([out, never], DAY_3).size, 0, 'still planned')
  const over = finishedPapaParticipations([out, never], DAY_3, j => j.id === 'never')
  assert.deepEqual([...over], [papaDutyKey(out)])
  assert.deepEqual(ids(postOpReports([never, out], new Set(), over).due), ['out'], 'one report for the Papa')
  assert.deepEqual(ids(postOpReports([never], new Set(), new Set([papaDutyKey(never)])).due), ['never'])
  assert.deepEqual(ids(postOpReports([never, out], new Set(['never']), over).submitted), ['never'])
})

test('the DO page: rate the driver after every finished trip, and the report by the rule above', () => {
  const page = read('app/(dashboard)/my-operations/page.tsx')
  // Every completed trip is offered for rating straight away, unrated ones only.
  assert.match(page, /<DriverRatings journeys=\{completedAssignments\} userId=\{userId\} pendingOnly \/>/)
  assert.match(page, /postOpReports\(\[\.\.\.completedAssignments, \.\.\.notHeldAssignments\], submittedReportIds, finishedPapaKeys\)/)
  assert.match(page, /opens once his sessions are over and he has boarded his flight/)
  assert.match(page, /The plane does not have to take off first/)
  // The rating comes before the next mission until that mission is under way, and keeps what was typed.
  assert.match(page, /ratingsFirst = !selected \|\| \(isPreDeparture\(selected\.status\) && selected\.id !== awaitingAnswer\?\.id\)/)
  assert.match(page, /ratingsFirst \? \['ratings', 'mission'\] : \['mission', 'ratings'\]\)\.map\(block => <Fragment key=\{block\}>/)
  // The programme and the times of each trip are read with the Papa's journeys, in the same request.
  assert.match(read('hooks/useMyOperations.ts'), /\.select\('id, papa_id, program_id, status, created_at, completed_at, status_updated_at,/)
  assert.match(read('hooks/useMyOperations.ts'), /do_completion_reason, do_return_destination, programs:programs!program_id\(status, end_date\)'\)/)
  // A trip with a vehicle booking has a driver to rate; the booking follows the journey's Cheetah.
  const ratings = read('components/operations/DriverRatings.tsx')
  assert.match(ratings, /from\("journey_cheetahs"\)/)
  assert.match(ratings, /if \(pendingOnly && done\) return \[\]/)
})
