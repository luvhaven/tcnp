const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: mod, exports: mod.exports })
  return mod.exports
}
const { endsPapaParticipation, finishedPapaParticipations, postOpReports, papaDutyKey } = load('lib/duty-workflow.ts')
const leg = (id, fields) => ({ id, papa_id: 'papa', program_id: 'prog', status: 'completed', ...fields })
const ids = list => Array.from(list, j => j.id)

test('the DO leaves Papa for good only on a final departure', () => {
  assert.equal(endsPapaParticipation(leg('a', { origin: 'Theatre', destination: 'Eagle Square', do_completion_reason: 'flight_departed' })), true)
  assert.equal(endsPapaParticipation(leg('b', { origin: 'Self-Driven', destination: 'Theatre', do_completion_reason: 'papa_departed' })), true)
  // Settled at the Nest after the Theatre (one journey with the return escort, or its own leg back)
  assert.equal(endsPapaParticipation(leg('c', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled' })), true)
  assert.equal(endsPapaParticipation(leg('d', { origin: 'Theatre', destination: 'Nest', do_completion_reason: 'nest_settled' })), true)
  // Arriving at the Nest from Eagle Square is not the end: the Theatre is still to come
  assert.equal(endsPapaParticipation(leg('e', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' })), false)
})

test('a Papa is finished only when nothing for him is still planned or under way', () => {
  const arrival = leg('arrival', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled' })
  const theatre = leg('theatre', { origin: 'Nest', destination: 'Theatre', status: 'chapman' })
  assert.equal(finishedPapaParticipations([arrival, theatre]).size, 0)
  const theatreDone = { ...theatre, status: 'completed', do_completion_reason: 'nest_settled' }
  const departure = leg('departure', { origin: 'Nest', destination: 'Eagle Square', status: 'planned' })
  assert.equal(finishedPapaParticipations([arrival, theatreDone, departure]).size, 0)
  assert.deepEqual(Array.from(finishedPapaParticipations([arrival, theatreDone])), [papaDutyKey(arrival)])
  // A cancelled journey does not hold it open
  assert.equal(finishedPapaParticipations([arrival, theatreDone, { ...departure, status: 'cancelled' }]).size, 1)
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
  const arrival = leg('arrival', { origin: 'Eagle Square', destination: 'Nest', do_completion_reason: 'nest_settled', completed_at: '2026-12-05T09:00:00Z' })
  const theatre = leg('theatre', { origin: 'Nest', destination: 'Theatre', do_completion_reason: 'nest_settled', completed_at: '2026-12-05T15:00:00Z' })
  // A trip recorded without the programme still belongs to the same Papa
  const departure = leg('departure', { program_id: null, origin: 'Nest', destination: 'Eagle Square', do_completion_reason: 'flight_departed', completed_at: '2026-12-06T08:00:00Z' })
  const trips = [theatre, departure, arrival]
  const finished = finishedPapaParticipations(trips)
  assert.equal(finished.size, 1)
  const { due, waiting, submitted } = postOpReports(trips, new Set(), finished)
  assert.deepEqual(ids(due), ['departure'])
  assert.equal(waiting.length + submitted.length, 0)
  // Once sent against any of his trips, nothing more is due
  assert.equal(postOpReports(trips, new Set(['departure']), finished).due.length, 0)
})
