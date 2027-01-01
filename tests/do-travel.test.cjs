const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, context = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require, ...context })
  return mod.exports
}
const duty = load('lib/duty-workflow.ts')
const sitrep = load('lib/sitrep.ts')
const updates = load('lib/journey-updates.ts')
const plain = value => JSON.parse(JSON.stringify(value))

const theatre = { origin: 'Nest', destination: 'Theatre', assigned_theatre_id: 't1', journey_type: 'airport_to_nest_to_theatre' }
const toAirport = { origin: 'Nest', destination: 'Eagle Square' }
const arrival = { origin: 'Eagle Square', destination: 'Nest' }
const selfArrival = { origin: 'Self-Driven', destination: 'Theatre', assigned_theatre_id: 't1', journey_type: 'self_arrival' }
const onTheWay = { city: 'Abuja', startedAt: '2026-12-13T10:00:00Z', arrivedAt: null }
const there = { ...onTheWay, arrivedAt: '2026-12-13T11:30:00Z' }

test('the travel on a journey row is read safely, with or without the columns', () => {
  assert.equal(duty.travelFromRow(null), null)
  assert.equal(duty.travelFromRow({ status: 'cocktail' }), null)
  assert.equal(duty.travelFromRow({ do_travel_city: 'Abuja', do_travel_started_at: null }), null)
  assert.deepEqual(plain(duty.travelFromRow({ do_travel_city: 'Abuja', do_travel_started_at: onTheWay.startedAt, do_travel_arrived_at: null })), onTheWay)
  assert.equal(duty.travelStage(null), 'none')
  assert.equal(duty.travelStage(onTheWay), 'travelling')
  assert.equal(duty.travelStage(there), 'arrived')
  assert.deepEqual(plain(duty.DO_TRAVEL_CITIES), ['Abuja', 'Kaduna'])
})

test('a typed city is tidied the way the server stores it', () => {
  assert.equal(duty.normaliseTravelCity('  Port   Harcourt '), 'Port Harcourt')
  assert.equal(duty.normaliseTravelCity(''), null)
  assert.equal(duty.normaliseTravelCity(' A '), null)
  assert.equal(duty.normaliseTravelCity('x'.repeat(61)), null)
})

test('travel is offered only on the way out through Eagle Square', () => {
  const offered = (journey, status, returnDestination, travel = null, hasPapa = true) => duty.canStartTravel({ journey, status, hasPapa, returnDestination, travel })
  assert.equal(offered(theatre, 'cocktail', 'eagle_square'), true)
  assert.equal(offered(toAirport, 'cocktail', null), true)
  assert.equal(offered(theatre, 'chapman', null), false, 'at the Theatre the escort comes first')
  assert.equal(offered(theatre, 'dessert', 'nest'), false, 'not on the way back to the Nest')
  assert.equal(offered(arrival, 'cocktail', null), false, 'not on arrival from Eagle Square')
  assert.equal(offered(selfArrival, 'chapman', null), false)
  assert.equal(offered(toAirport, 'planned', null), false, 'not before the journey starts')
  assert.equal(offered(toAirport, 'completed', null), false)
  assert.equal(offered(theatre, 'cocktail', 'eagle_square', onTheWay), false, 'already reported')
  assert.equal(offered(theatre, 'cocktail', 'eagle_square', null, false), false, 'no Papa, no travel')
})

test('a travelled duty ends where the stay ends; every other duty ends as before', () => {
  const reasons = (...args) => plain(duty.dutyCompletionReasons(...args))
  assert.deepEqual(reasons(theatre, 'eagle_square', there), ['nest_settled', 'flight_departed', 'flight_onward'])
  assert.deepEqual(reasons(toAirport, null, onTheWay), ['nest_settled', 'flight_departed', 'flight_onward'])
  // Unchanged without travel.
  assert.deepEqual(reasons(theatre), [])
  assert.deepEqual(reasons(theatre, 'nest'), ['nest_settled'])
  // At Eagle Square: his sessions are over, or he is off to another city's session.
  assert.deepEqual(reasons(theatre, 'eagle_square'), ['flight_departed', 'flight_onward'])
  assert.deepEqual(reasons(theatre, 'eagle_square', null), ['flight_departed', 'flight_onward'])
  assert.deepEqual(reasons(toAirport), ['flight_departed', 'flight_onward'])
  assert.deepEqual(reasons(selfArrival), ['papa_departed'])
  assert.equal(duty.completionLabel('nest_settled', there), 'Papa is settled at his accommodation in Abuja')
  assert.equal(duty.completionLabel('nest_settled', null), 'Papa is settled at the Nest')
  assert.equal(duty.completionLabel('flight_departed', there), 'Papa has boarded his flight and his sessions are over')
  assert.equal(duty.completionLabel('flight_onward'), 'Papa has boarded for another city and is still with us')
  assert.equal(duty.completionLabel('flight_landed'), 'Papa’s flight has landed', 'an earlier journey still reads as it was closed')
})

test('a duty that ends in another city is the end only when he has boarded his last flight', () => {
  const done = fields => ({ id: 'j', papa_id: 'p', status: 'completed', ...fields })
  assert.equal(duty.endsPapaParticipation(done({ ...theatre, do_completion_reason: 'nest_settled' })), true)
  // In a programme, settled in the other city is not the end: he is there for another session.
  const settledAway = done({ ...theatre, program_id: 'p1', do_return_destination: 'eagle_square', do_completion_reason: 'nest_settled' })
  assert.equal(duty.endsPapaParticipation(settledAway), false)
  assert.equal(duty.endsPapaParticipation({ ...settledAway, programs: { status: 'completed' } }), true, 'until the programme itself is over')
  assert.equal(duty.endsPapaParticipation(done({ ...theatre, program_id: 'p1', do_return_destination: 'eagle_square', do_completion_reason: 'flight_onward' })), false)
  assert.equal(duty.endsPapaParticipation(done({ ...theatre, program_id: 'p1', do_return_destination: 'eagle_square', do_completion_reason: 'flight_departed' })), true)
  assert.equal(duty.endsPapaParticipation(done({ ...theatre, program_id: 'p1', do_completion_reason: 'nest_settled' })), false)
  assert.equal(duty.endsPapaParticipation(done({ ...toAirport, do_completion_reason: 'nest_settled' })), true, 'settled in the city he travelled to')
  assert.equal(duty.endsPapaParticipation(done({ ...toAirport, do_completion_reason: 'flight_departed' })), true)
  assert.equal(duty.endsPapaParticipation(done({ ...arrival, do_completion_reason: 'nest_settled' })), false, 'an arrival at the Nest is still only the first leg')
})

test('the stage line shows travel as one more stage of the same duty', () => {
  const line = input => plain(duty.dutyStages({ hasPapa: true, returnDestination: null, travel: null, ...input })).map(s => `${s.label}:${s.state}`)
  assert.deepEqual(line({ journey: theatre, status: 'planned' }), ['On the way:todo', 'Theatre:todo', 'Escort:todo', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'first_course' }), ['On the way:current', 'Theatre:todo', 'Escort:todo', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'chapman' }), ['On the way:done', 'Theatre:current', 'Escort:todo', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'dessert', returnDestination: 'nest' }), ['On the way:done', 'Theatre:done', 'Nest:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'cocktail', returnDestination: 'eagle_square' }), ['On the way:done', 'Theatre:done', 'Eagle Square:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'cocktail', returnDestination: 'eagle_square', travel: onTheWay }),
    ['On the way:done', 'Theatre:done', 'Eagle Square:done', 'Abuja:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: theatre, status: 'chapman', returnDestination: 'eagle_square', travel: there }),
    ['On the way:done', 'Theatre:done', 'Eagle Square:done', 'Abuja:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: toAirport, status: 'cocktail', travel: onTheWay }), ['On the way:done', 'Abuja:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: selfArrival, status: 'chapman' }), ['Theatre:current', 'Duty done:todo'])
  assert.deepEqual(line({ journey: arrival, status: 'cocktail' }), ['On the way:current', 'Duty done:todo'])
  assert.ok(line({ journey: theatre, status: 'completed', returnDestination: 'nest' }).every(s => s.endsWith(':done')))
})

test('the SITREP clock waits while travelling and runs again in the new city', () => {
  const now = 1_000_000_000
  const health = input => sitrep.sitrepHealth({ now, lastReportAt: now - 20 * 60_000, ...input }).state
  // On the escort to Eagle Square, 20 minutes without a report is overdue...
  assert.equal(health({ status: 'cocktail', returning: true }), 'overdue')
  // ...but not while the officer is on the way to another city with the Papa.
  assert.equal(health({ status: 'cocktail', returning: true, travelling: true }), 'paused')
  assert.equal(health({ status: 'broken_arrow', returning: true, travelling: true }), 'overdue', 'an emergency is never paused')
  // After arrival the journey is no longer "on the return leg": the venue pauses the clock, transit runs it.
  assert.equal(sitrep.sitrepReturning('eagle_square', false), true)
  assert.equal(sitrep.sitrepReturning('eagle_square', true), false)
  assert.equal(sitrep.sitrepReturning(null, false), false)
  assert.equal(health({ status: 'chapman', returning: sitrep.sitrepReturning('eagle_square', true) }), 'paused')
  assert.equal(health({ status: 'cocktail', returning: sitrep.sitrepReturning('eagle_square', true) }), 'overdue')
  assert.equal(health({ status: 'chapman', returning: sitrep.sitrepReturning('eagle_square', false) }), 'overdue', 'unchanged on the home return leg')
})

test('Alpha sees the Papa off; in another city the home units are not disturbed', () => {
  const base = { ...theatre, assigned_nest_id: 'n1', do_return_destination: 'eagle_square', do_completion_reason: null }
  const away = { ...base, do_travel_city: 'Abuja', do_travel_started_at: onTheWay.startedAt, do_travel_arrived_at: there.arrivedAt }
  const units = (event, callSign, journey) => [...updates.unitsForJourneyUpdate(event, callSign, journey)].sort()
  assert.deepEqual(units('travel_started', '', away), ['alpha'])
  assert.deepEqual(units('travel_cancelled', '', base), ['alpha'])
  assert.deepEqual(units('travel_arrived', '', away), [])
  for (const sign of ['first_course', 'cocktail', 'chapman', 'dessert']) assert.deepEqual(units('call_sign', sign, away), [], sign)
  assert.deepEqual(units('broken_arrow', '', away), [])
  assert.deepEqual(units('completed', '', { ...away, do_completion_reason: 'nest_settled' }), [], 'the home Nest did not receive him')
  // Unchanged at home.
  assert.deepEqual(units('call_sign', 'chapman', base), ['victor'])
  assert.deepEqual(units('completed', '', { ...base, do_completion_reason: 'flight_departed' }), ['alpha'])
  assert.deepEqual(units('completed', '', { ...base, do_return_destination: 'nest', do_completion_reason: 'nest_settled' }), ['november_nest'])

  const heard = Object.fromEntries(updates.journeyUpdateAudience({
    event: 'travel_started', callSign: '', journey: away, actorId: 'do-1',
    leaderIds: ['command-1', 'do-1'], dutyOfficerIds: ['do-1', 'do-2'], programmeTeamIds: [],
    unitMembers: [{ userId: 'alpha-head', unit: 'alpha', isHead: true }, { userId: 'nest-head', unit: 'november_nest', isHead: true }],
  }).map(entry => [entry.userId, entry.url]))
  assert.deepEqual(heard, { 'do-2': '/my-operations', 'command-1': '/operations-monitor', 'alpha-head': '/alpha' })
})

test('the alerts say where the officer and the Papa are', () => {
  const journey = { ...theatre, do_return_destination: 'eagle_square', do_completion_reason: null, do_travel_city: 'Abuja', do_travel_started_at: onTheWay.startedAt, do_travel_arrived_at: null }
  const say = (event, extra = {}, callSign = '') => updates.journeyUpdateMessage({ event, callSign, journey: { ...journey, ...extra }, papaName: 'Pastor Grace', actorName: 'Ada' })
  const started = say('travel_started')
  assert.equal(started.title, 'Travelling to Abuja: Pastor Grace')
  assert.match(started.message, /^Ada is travelling with Pastor Grace to Abuja\. The duty stays open/)
  assert.equal(started.kind, 'journey_travel'); assert.equal(started.type, 'call_sign')
  assert.equal(say('travel_arrived').title, 'Arrived in Abuja: Pastor Grace')
  assert.match(say('travel_cancelled', { do_travel_city: null, do_travel_started_at: null }).message, /not travelling with Pastor Grace after all/)
  assert.match(say('completed', { do_completion_reason: 'nest_settled' }).message, /the Papa is settled at his accommodation in Abuja/)
  assert.match(say('completed', { do_completion_reason: 'flight_departed' }).message, /boarded his flight and his sessions are over/)
  assert.match(say('call_sign', {}, 'chapman').message, /arrived at the venue in Abuja/)
  // At home the wording is as before.
  const home = updates.journeyUpdateMessage({ event: 'call_sign', callSign: 'chapman', journey: { ...theatre, do_return_destination: null, do_completion_reason: null }, papaName: 'Pastor Grace', actorName: 'Ada' })
  assert.match(home.message, /arrived at the Theatre gate/)
})

test('the screens and the route are wired to the travel report, and survive a database without it', () => {
  const hook = fs.readFileSync('hooks/useJourneyStatus.ts', 'utf8')
  assert.match(hook, /rpc\('record_do_travel', \{\s*target_journey_id: journeyId, travel_action: action, travel_city: city \?\? null,/)
  // The status read must not name the new columns: it would fail before the migration.
  assert.match(hook, /\.select\('status, updated_at, status_updated_at, do_return_destination, do_completion_reason'\)/)
  assert.match(hook, /\.select\('do_travel_city, do_travel_started_at, do_travel_arrived_at'\)[\s\S]{0,120}if \(error\) return null/)
  for (const event of ['travel_started', 'travel_arrived', 'travel_cancelled']) assert.ok(hook.includes(`broadcastJourneyUpdate(journeyId, '${event}')`), event)

  const route = fs.readFileSync('app/api/journeys/notify/route.ts', 'utf8')
  assert.match(route, /new Set<JourneyUpdateEvent>\(\[[^\]]*'travel_started', 'travel_arrived', 'travel_cancelled'/)
  assert.doesNotMatch(route, /select\('id, papa_id[^']*do_travel/, 'the main journey read must not depend on the new columns')
  assert.match(route, /event === 'travel_started'\) truthful = Boolean\(journey\.do_travel_started_at\) && !journey\.do_travel_arrived_at/)

  const page = fs.readFileSync('hooks/useMyOperations.ts', 'utf8')
  assert.doesNotMatch(page, /do_travel_/, 'My Operations loads without the new columns')

  const card = fs.readFileSync('components/operations/CurrentMissionCard.tsx', 'utf8')
  assert.match(card, /I am travelling with Papa/)
  assert.match(card, /label=\{`We have arrived in \$\{travel\.city\}`\} busy=\{sending\} onClick=\{\(\) => void onTravel\('arrive'\)\}/)
  assert.match(card, /Not travelling after all/)
  assert.match(card, /dutyCompletionReasons\(journey, returnDestination, travel\)/)
  assert.match(card, /returning=\{sitrepReturning\(returnDestination, stage === 'arrived'\)\}/)

  const monitor = fs.readFileSync('components/operations/JourneyStatusTable.tsx', 'utf8')
  assert.match(monitor, /travelling: travelStage\(travelFromRow\(journey\)\) === 'travelling'/)
  assert.match(fs.readFileSync('lib/notification-route.ts', 'utf8'), /'journey_travel'/)
})
