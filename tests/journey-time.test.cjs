const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript')

const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { module: loaded, exports: loaded.exports, require: name => load(`${name.slice(2)}.ts`) })
  cache.set(file, loaded.exports)
  return loaded.exports
}
const { journeyTime, groupUpcoming } = load('lib/journey-time.ts')
const plain = value => JSON.parse(JSON.stringify(value))

// 13:00 in Lagos on Wednesday 30 December.
const NOW = Date.parse('2026-12-30T12:00:00Z')
const at = minutes => new Date(NOW + minutes * 60_000).toISOString()
const read = (iso, waiting = true) => { const { clock, ...rest } = plain(journeyTime(iso, NOW, waiting)); assert.ok(rest.when.endsWith(clock)); return rest }
const say = (minutes, waiting) => read(at(minutes), waiting)

test('a time today is a clock time and an exact countdown', () => {
  assert.deepEqual(say(25), { when: '13:25', countdown: 'in 25 min', late: false })
  assert.deepEqual(say(105), { when: '14:45', countdown: 'in 1 h 45 min', late: false })
  assert.deepEqual(say(120), { when: '15:00', countdown: 'in 2 h', late: false })
  assert.deepEqual(say(0.5), { when: '13:00', countdown: 'now', late: false })
  assert.deepEqual(say(-0.5), { when: '12:59', countdown: 'now', late: false })
})

test('a time gone by is late while the journey waits, and only "ago" once it has left', () => {
  assert.deepEqual(say(-40), { when: '12:20', countdown: 'late by 40 min', late: true })
  assert.deepEqual(say(-125), { when: '10:55', countdown: 'late by 2 h 05 min', late: true })
  assert.deepEqual(say(-40, false), { when: '12:20', countdown: '40 min ago', late: false })
})

test('another day is named, by the Lagos calendar', () => {
  // 23:30 UTC on the 30th is already 00:30 on the 31st in Lagos.
  assert.deepEqual(read('2026-12-30T23:30:00Z'), { when: 'Tomorrow 00:30', countdown: 'in 11 h 30 min', late: false })
  assert.deepEqual(read('2027-01-01T08:00:00Z'), { when: 'Fri 1 Jan 09:00', countdown: null, late: false })
  assert.equal(journeyTime('2026-12-29T14:00:00Z', NOW, true).when, 'Yesterday 15:00')
})

test('a missing or broken time says nothing', () => {
  for (const value of [null, undefined, '', 'soon']) assert.equal(journeyTime(value, NOW, true), null)
})

test('upcoming journeys: late first, then by day, and the forgotten ones last', () => {
  const rows = [
    { id: 'forgotten', etd: at(-3 * 24 * 60) }, { id: 'no-time' }, { id: 'friday', etd: '2027-01-01T08:00:00Z' },
    { id: 'tonight', etd: at(300) }, { id: 'late', scheduled_departure: at(-15) }, { id: 'soon', etd: at(10) }, { id: 'tomorrow', etd: at(20 * 60) },
  ]
  assert.deepEqual(plain(groupUpcoming(rows, NOW)).map(group => [group.title, group.journeys.map(row => row.id)]), [
    ['Late', ['late']], ['Today', ['soon', 'tonight']], ['Tomorrow', ['tomorrow']], ['Fri 1 Jan', ['friday']],
    ['No time set', ['no-time']], ['More than a day past their time', ['forgotten']],
  ])
  assert.deepEqual(plain(groupUpcoming(rows, NOW)).filter(group => group.namesDay).map(group => group.title), ['Today', 'Tomorrow', 'Fri 1 Jan'])
  assert.deepEqual(plain(groupUpcoming([], NOW)), [])
})
