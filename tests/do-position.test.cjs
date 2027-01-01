const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: mod.exports, module: mod, require, Date, Math, Number, String, Set, Boolean })
  return mod.exports
}
const rules = load('lib/do-position.ts')
const updates = load('lib/journey-updates.ts')
const sitrep = load('lib/sitrep.ts')

const pickup = { origin: 'Eagle Square', destination: 'Theatre', journey_type: 'airport_to_nest_to_theatre' }
const dayTwo = { origin: 'Nest', destination: 'Theatre', journey_type: 'nest_to_theatre', assigned_theatre_id: 't1' }
const departure = { origin: 'Nest', destination: 'Eagle Square', journey_type: 'nest_to_airport' }

test('Vanguard is offered only for an airport pickup that has not started', () => {
  assert.equal(rules.vanguardOffered({ journey: pickup, status: 'planned' }), true)
  assert.equal(rules.vanguardOffered({ journey: { ...pickup, origin: 'Lagos Airport (MM2)' }, status: 'scheduled' }), true)
  // Under way: the officer is with Papa, no longer waiting.
  assert.equal(rules.vanguardOffered({ journey: pickup, status: 'cocktail' }), false)
  // Not a pickup at Eagle Square.
  assert.equal(rules.vanguardOffered({ journey: dayTwo, status: 'planned' }), false)
  assert.equal(rules.vanguardOffered({ journey: departure, status: 'planned' }), false)
  // A Papa who drives himself is not met at the airport.
  assert.equal(rules.vanguardOffered({ journey: { ...pickup, journey_type: 'self_arrival' }, status: 'planned' }), false)
})

test('Arrived names the place this trip was going to', () => {
  const place = (journey, status, extra = {}) => rules.arrivalPlace({ journey, status, ...extra })
  // Airport pickup: Cocktail ends at the Nest.
  assert.equal(place(pickup, 'cocktail'), 'nest')
  // To the Theatre the gate is Chapman, so Arrived waits for it...
  assert.equal(place(pickup, 'first_course'), null)
  assert.equal(place(dayTwo, 'first_course'), null)
  // ...and comes after it.
  assert.equal(place(dayTwo, 'chapman'), 'theatre')
  // The return escort, either way.
  assert.equal(place(dayTwo, 'dessert', { returnDestination: 'nest' }), 'nest')
  assert.equal(place(dayTwo, 'cocktail', { returnDestination: 'eagle_square' }), 'eagle_square')
  // A departure run to the airport.
  assert.equal(place(departure, 'cocktail'), 'eagle_square')
  // Somewhere else entirely: the journey's own destination.
  assert.equal(place({ origin: 'Nest', destination: 'Government House', journey_type: 'custom' }, 'cocktail'), 'destination')
  // Nothing to arrive at before the start, after the end, or in an emergency.
  for (const status of ['planned', 'completed', 'cancelled', 'broken_arrow', null]) assert.equal(place(pickup, status), null, String(status))
})

test('Arrived and travel with Papa to another city', () => {
  const away = { origin: 'Nest', destination: 'Eagle Square' }
  // In the air: landing has its own report.
  assert.equal(rules.arrivalPlace({ journey: away, status: 'cocktail', travelStage: 'travelling' }), null)
  // In that city: the accommodation, then the venue after Chapman.
  assert.equal(rules.arrivalPlace({ journey: away, status: 'cocktail', travelStage: 'arrived' }), 'destination')
  assert.equal(rules.arrivalPlace({ journey: away, status: 'chapman', travelStage: 'arrived' }), 'theatre')
  assert.equal(rules.arrivalPlaceName('destination', away, 'Abuja'), 'Papa’s accommodation in Abuja')
  assert.equal(rules.arrivalPlaceName('theatre', away, 'Abuja'), 'the venue in Abuja')
})

test('the place is named the way officers say it', () => {
  assert.equal(rules.arrivalPlaceName('nest', pickup), 'the Nest')
  assert.equal(rules.arrivalPlaceName('theatre', pickup), 'the Theatre')
  assert.equal(rules.arrivalPlaceName('eagle_square', pickup), 'Eagle Square')
  assert.equal(rules.arrivalPlaceName('destination', { destination: ' Government House ' }), 'Government House')
  assert.equal(rules.arrivalPlaceName('destination', {}), 'the destination')
})

test('a position stands until the journey next moves', () => {
  const arrived = { key: 'arrived', at: '2026-12-20T10:05:00Z', note: 'the Theatre' }
  const vanguard = { key: 'vanguard', at: '2026-12-20T09:00:00Z' }
  // Reported after the status was set: it stands.
  assert.equal(rules.positionStands(arrived, 'chapman', '2026-12-20T10:00:00Z'), true)
  assert.equal(rules.positionStands(vanguard, 'planned', null), true)
  // The journey moved afterwards (a call sign, the return escort, travel): it has ended.
  assert.equal(rules.positionStands(arrived, 'dessert', '2026-12-20T10:20:00Z'), false)
  // Vanguard ends when the journey starts, Arrived when it closes or an emergency is declared.
  assert.equal(rules.positionStands(vanguard, 'cocktail', '2026-12-20T08:00:00Z'), false)
  for (const status of ['completed', 'cancelled', 'broken_arrow', 'planned']) {
    assert.equal(rules.positionStands(arrived, status, '2026-12-20T10:00:00Z'), false, status)
  }
  assert.equal(rules.positionStands(null, 'chapman', null), false)
  assert.equal(rules.positionStands({ key: 'arrived', at: 'not a time' }, 'chapman', null), false)
  assert.equal(rules.isPositionCallSign('vanguard') && rules.isPositionCallSign('arrived'), true)
  assert.equal(rules.isPositionCallSign('cocktail'), false)
})

test('the two are call signs, but never journey statuses or Command menu items', () => {
  const signs = read('lib/constants/call-signs.ts')
  assert.match(signs, /vanguard: 'Vanguard',\n\s+arrived: 'Arrived',/)
  assert.match(signs, /\{ key: 'vanguard', code: 'Vanguard', meaning: 'At Eagle Square, waiting for Papa’s flight to land', kind: 'position' \}/)
  assert.match(signs, /\{ key: 'arrived', code: 'Arrived', meaning: 'Reached the destination of this trip', kind: 'position' \}/)
  // Category 'position' keeps them out of every list built from the 'movement' signs.
  assert.equal((signs.match(/category: 'position'/g) || []).length, 2)
  // Not part of the status flow.
  const flow = signs.slice(signs.indexOf('export const NEXT_CALL_SIGN'), signs.indexOf('}', signs.indexOf('export const NEXT_CALL_SIGN')))
  assert.doesNotMatch(flow, /vanguard|arrived/)
  // They are reports: sent the same way as traffic reports, with no status change and no Undo.
  const report = read('lib/journey-report.ts')
  assert.match(report, /const POSITION_CALL_SIGNS: CallSignKey\[\] = \['vanguard', 'arrived'\]/)
  assert.match(report, /EVENT_CALL_SIGNS: CallSignKey\[\] = \['blue_cocktail', 'red_cocktail', 're_order', \.\.\.POSITION_CALL_SIGNS\]/)
  assert.match(report, /STATUS_CALL_SIGNS: CallSignKey\[\] = \['first_course', 'cocktail', 'chapman', 'dessert'\]/)
  // A database that does not know them yet gets a plain answer, not a raw error.
  assert.match(report, /This call sign is not switched on yet\. Report it to Command by radio\./)
})

test('the DO card offers each where it applies, shows it, and pauses the clock on Arrived', () => {
  const card = read('components/operations/CurrentMissionCard.tsx')
  assert.match(card, /const vanguardReady = canReportPosition && !waiting && vanguardOffered\(\{ journey, status \}\)/)
  assert.match(card, /const arrivalAt = canReportPosition && !arrived \? arrivalPlace\(\{ journey, status, returnDestination, travelStage: stage \}\) : null/)
  // Never while the assignment is unanswered, the journey is closed, or an emergency is active.
  assert.match(card, /const canReportPosition = !isPendingAcknowledge && !isTerminal && !isBrokenArrow/)
  assert.match(card, /onSend\('vanguard', 'At Eagle Square, waiting for Papa’s flight to land'\)/)
  // The place travels with the report, so Command and the unit read where.
  assert.match(card, /onSend\('arrived', arrivalName\)/)
  // The position is the call sign shown in large; the journey status stays beside it.
  assert.match(card, /<h3 className="[^"]*">\{position \? getCallSignLabel\(position\.key\) : routeSign\(status\)\.word\}<\/h3>/)
  assert.match(card, /\{position && !isPlanned && <CallSignChip callSign=\{status\}/)
  assert.match(card, /arrivedAt=\{arrivedName\}/)
  // A wrong tap can be taken back by saying the Cheetah is still moving.
  assert.match(card, /const canResume = arrived && \['first_course', 'cocktail', 'dessert'\]\.includes\(status\)/)
  // The standing position comes from the request the SITREP clock makes anyway.
  assert.equal((card.match(/\['journeyReportHealth', journey\.id\]/g) || []).length, 2)
  const timer = read('components/operations/SitrepTimer.tsx')
  assert.match(timer, /const arrivedPaused = Boolean\(arrivedAt\) && status !== 'broken_arrow'/)
  assert.match(timer, /const running = underWay && !paused && !travelPaused && !arrivedPaused/)
})

test('SITREPs wait while Arrived stands, but never during an emergency', () => {
  const now = Date.parse('2026-12-20T10:30:00Z')
  const late = { lastReportAt: '2026-12-20T10:00:00Z', now }
  assert.equal(sitrep.sitrepHealth({ status: 'cocktail', ...late }).state, 'overdue')
  assert.equal(sitrep.sitrepHealth({ status: 'cocktail', arrived: true, ...late }).state, 'paused')
  assert.equal(sitrep.sitrepHealth({ status: 'dessert', returning: true, arrived: true, ...late }).state, 'paused')
  assert.equal(sitrep.sitrepHealth({ status: 'broken_arrow', arrived: true, ...late }).state, 'overdue')
  assert.equal(sitrep.sitrepHealth({ status: 'planned', arrived: true, ...late }).state, 'off')
})

test('the Operations Monitor shows a standing position and lets it lapse when the journey moves', () => {
  const monitor = read('components/operations/JourneyStatusTable.tsx')
  assert.match(monitor, /const standingOf = \(journey: Journey\): LiveBroadcast \| undefined =>/)
  assert.match(monitor, /positionStands\(\{ key: broadcast\.key, at: broadcast\.at, note: broadcast\.notes \}, journey\.status \|\| journey\.current_call_sign, journey\.status_updated_at\)/)
  assert.match(monitor, /const broadcast = standingOf\(journey\)/)
  assert.match(monitor, /arrived: standingOf\(journey\)\?\.key === 'arrived'/)
  assert.match(monitor, /\} else if \(meta\.kind === 'position'\) \{/)
  // Command's own send menus list the movement signs only.
  assert.doesNotMatch(monitor, /category === 'position'/)
})

const units = [
  { userId: 'alpha-head', unit: 'alpha', isHead: true },
  { userId: 'nest-head', unit: 'november_nest', isHead: true },
  { userId: 'victor-head', unit: 'victor', isHead: true },
]
const heard = (callSign, journey, note) => Array.from(updates.journeyUpdateAudience({
  event: 'call_sign', callSign, journey, note, actorId: 'do-1',
  leaderIds: ['command-1', 'do-1'], dutyOfficerIds: ['do-1', 'do-2'], programmeTeamIds: [], unitMembers: units,
}), entry => entry.userId).sort()

test('the right people are told: Command always, and the unit at that place', () => {
  const journey = { origin: 'Eagle Square', destination: 'Theatre', assigned_nest_id: 'n1', do_return_destination: null, do_completion_reason: null }
  assert.deepEqual(heard('vanguard', journey), ['alpha-head', 'command-1', 'do-2'])
  assert.deepEqual(heard('arrived', journey, 'the Nest'), ['command-1', 'do-2', 'nest-head'])
  assert.deepEqual(heard('arrived', journey, 'the Theatre'), ['command-1', 'do-2', 'victor-head'])
  assert.deepEqual(heard('arrived', journey, 'Eagle Square'), ['alpha-head', 'command-1', 'do-2'])
  // Somewhere no home unit is posted, another city included: Command and the team only.
  assert.deepEqual(heard('arrived', journey, 'Government House'), ['command-1', 'do-2'])
  assert.deepEqual(heard('arrived', journey, 'the venue in Abuja'), ['command-1', 'do-2'])
  assert.deepEqual(heard('arrived', journey, null), ['command-1', 'do-2'])
})

test('the alert says who is where, in plain words', () => {
  const journey = { origin: 'Eagle Square', destination: 'Theatre' }
  const say = (callSign, note) => updates.journeyUpdateMessage({ event: 'call_sign', callSign, journey, papaName: 'Pastor Ade', actorName: 'Ada Officer', note })
  assert.deepEqual({ ...say('vanguard') }, {
    type: 'call_sign', kind: 'journey_position',
    title: 'Vanguard: Pastor Ade',
    message: "Ada Officer is at Eagle Square, waiting for Pastor Ade's flight to land.",
  })
  assert.equal(say('arrived', 'the Nest').title, 'Arrived at the Nest: Pastor Ade')
  assert.equal(say('arrived', 'the Nest').message, 'Ada Officer has arrived at the Nest with Pastor Ade.')
  assert.equal(say('arrived', null).message, 'Ada Officer has arrived with Pastor Ade.')
  // The route checks the report against the timeline and separates one place from the next.
  const route = read('app/api/journeys/notify/route.ts')
  assert.match(route, /vanguard: 'Vanguard', arrived: 'Arrived' \}/)
  assert.match(route, /callSign === 'arrived' \? `arrived:\$\{\(reportNote \?\? ''\)\.slice\(0, 60\)\}` : callSign/)
})
