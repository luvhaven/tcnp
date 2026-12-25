const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/journey-updates.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: mod.exports, module: mod, require })
const { journeyUpdateAudience, journeyUpdateMessage, unitsForJourneyUpdate } = mod.exports

const dayOne = { origin: 'Eagle Square', destination: 'Theatre', assigned_nest_id: 'nest-1', do_return_destination: null, do_completion_reason: null }
const units = [
  { userId: 'alpha-head', unit: 'alpha', isHead: true },
  { userId: 'alpha-on-team', unit: 'alpha', isHead: false },
  { userId: 'alpha-off-team', unit: 'alpha', isHead: false },
  { userId: 'nest-head', unit: 'november_nest', isHead: true },
  { userId: 'victor-head', unit: 'victor', isHead: true },
]
const audience = (event, callSign, journey) => Object.fromEntries(journeyUpdateAudience({
  event, callSign, journey, actorId: 'lead-do',
  leaderIds: ['command-1', 'admin-1', 'lead-do'], dutyOfficerIds: ['lead-do', 'second-do'],
  programmeTeamIds: ['alpha-on-team'], unitMembers: units,
}).map(entry => [entry.userId, entry.url]))

test('Command and the other duty officers hear every call sign; the sender does not', () => {
  const heard = audience('call_sign', 'cocktail', dayOne)
  assert.equal(heard['command-1'], '/operations-monitor')
  assert.equal(heard['second-do'], '/my-operations')
  assert.equal(heard['lead-do'], undefined)
})

test('Cocktail out of Eagle Square alerts Alpha (head, and members on the programme) and the Nest', () => {
  const heard = audience('call_sign', 'cocktail', dayOne)
  assert.equal(heard['alpha-head'], '/alpha')
  assert.equal(heard['alpha-on-team'], '/alpha')
  assert.equal(heard['alpha-off-team'], undefined)
  assert.equal(heard['nest-head'], '/nests')
  assert.equal(heard['victor-head'], undefined)
})

test('First Course (Nest to Theatre) alerts the Nest and Victor, not Alpha', () => {
  const heard = audience('call_sign', 'first_course', dayOne)
  assert.equal(heard['nest-head'], '/nests')
  assert.equal(heard['victor-head'], '/victor')
  assert.equal(heard['alpha-head'], undefined)
  const fromNest = { origin: 'Nest', destination: 'Theatre', do_return_destination: null, do_completion_reason: null }
  assert.deepEqual([...unitsForJourneyUpdate('call_sign', 'cocktail', fromNest)], [])
})

test('Chapman alerts Victor; traffic reports reach only Command and the duty team', () => {
  assert.deepEqual([...unitsForJourneyUpdate('call_sign', 'chapman', dayOne)], ['victor'])
  assert.deepEqual([...unitsForJourneyUpdate('call_sign', 'red_cocktail', dayOne)], [])
})

test('the return escort and completion alert the unit at the destination', () => {
  const toNest = { ...dayOne, do_return_destination: 'nest', do_completion_reason: 'nest_settled' }
  assert.ok(unitsForJourneyUpdate('return_started', '', toNest).has('november_nest'))
  assert.deepEqual([...unitsForJourneyUpdate('completed', '', toNest)], ['november_nest'])
  const toEagle = { origin: 'Nest', destination: 'Theatre', do_return_destination: 'eagle_square', do_completion_reason: 'flight_departed' }
  assert.ok(unitsForJourneyUpdate('return_started', '', toEagle).has('alpha'))
  assert.deepEqual([...unitsForJourneyUpdate('completed', '', toEagle)], ['alpha'])
})

test('Broken Arrow sends leadership to Incidents and is a broken_arrow notice', () => {
  assert.equal(audience('broken_arrow', '', dayOne)['command-1'], '/incidents')
  const notice = journeyUpdateMessage({ event: 'broken_arrow', callSign: '', journey: dayOne, papaName: 'Rev. Demo', actorName: 'DO' })
  assert.equal(notice.type, 'broken_arrow')
})

test('completion wording says the Papa boarded when the flight departed', () => {
  const notice = journeyUpdateMessage({ event: 'completed', callSign: '', journey: { ...dayOne, do_completion_reason: 'flight_departed' }, papaName: 'Rev. Demo', actorName: 'DO' })
  assert.equal(notice.kind, 'journey_completed')
  assert.match(notice.message, /boarded/)
  assert.doesNotMatch(notice.message, /taken off|departed/, 'boarding is enough')
})

test('boarding for another city says he is still with us, and Alpha hears it like any departure', () => {
  const onward = { ...dayOne, do_return_destination: 'eagle_square', do_completion_reason: 'flight_onward' }
  assert.deepEqual([...unitsForJourneyUpdate('completed', '', onward)], ['alpha'])
  const say = isGroup => journeyUpdateMessage({ event: 'completed', callSign: '', journey: onward, papaName: 'Rev. Demo', actorName: 'DO', isGroup }).message
  assert.match(say(false), /the Papa has boarded for another city and is still with us/)
  assert.match(say(true), /these music ministers have boarded, and the group still has sessions with us/)
})

test('a declined duty reaches Command only, on the page where another officer is assigned', () => {
  const heard = audience('declined', '', dayOne)
  assert.equal(heard['command-1'], '/journeys')
  assert.equal(heard['admin-1'], '/journeys')
  assert.equal(heard['second-do'], undefined)
  assert.equal(heard['alpha-head'], undefined)
  assert.equal(heard['lead-do'], undefined)
  assert.deepEqual([...unitsForJourneyUpdate('declined', '', dayOne)], [])
  const notice = journeyUpdateMessage({ event: 'declined', callSign: '', journey: dayOne, papaName: 'Rev. Demo', actorName: 'Ada Officer' })
  assert.equal(notice.kind, 'journey_declined')
  assert.match(notice.message, /Ada Officer declined the duty for Rev\. Demo\. Assign another duty officer\./)
})

test('the alert route lets an officer who declined announce only that, and both decline buttons send it', () => {
  const route = fs.readFileSync('app/api/journeys/notify/route.ts', 'utf8')
  assert.match(route, /'acknowledged', 'declined'\]\)/)
  assert.match(route, /declinedIt = event === 'declined' && officers\.some\(\(row\) => row\.user_id === user\.id && row\.status === 'rejected'\)/)
  assert.match(route, /event === 'declined'\) truthful = declinedIt/)
  assert.match(fs.readFileSync('components/operations/CurrentMissionCard.tsx', 'utf8'), /broadcastJourneyUpdate\(journey\.id, 'declined'\)/)
  assert.match(fs.readFileSync('components/missions/MissionNotificationHandler.tsx', 'utf8'), /broadcastJourneyUpdate\(data\?\.journey_id, 'declined'\)/)
})

test('once Command acknowledges, the Broken Arrow alarm goes quiet on every screen', () => {
  const alarm = fs.readFileSync('components/operations/BrokenArrowAlert.tsx', 'utf8')
  // Run on screen in tests/broken-arrow-alarm.test.cjs.
  assert.match(alarm, /const sounding = alerts\.filter\(entry => !entry\.acknowledgedAt\)/)
  assert.match(alarm, /if \(!sounding\) \{\s*audioManager\.stopAlarm\(\)/)
  assert.match(alarm, /\}, \[sounding\]\)/)
  assert.match(alarm, /Command has this\. Alarm silenced\./)
  // Unmuting must not restart an alarm Command has already taken.
  assert.match(alarm, /!nowMuted && sounding\) audioManager\.startAlarm\(\)/)
})
