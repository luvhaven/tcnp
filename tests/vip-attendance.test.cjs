// Check-in and check-out on the access list (lib/vip-attendance.ts): who is in
// right now, the daily reset, the daily record, and the screen that uses them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require, console, Intl, Date, Set })
  return mod.exports
}
const plain = value => JSON.parse(JSON.stringify(value))
const lib = compile('lib/vip-attendance.ts')
let next = 0
const op = (vip_id, action, done_at, rest = {}) => ({ id: `o${++next}`, vip_id, vip_name: `Name ${vip_id}`, action, day: '2027-01-02', done_at, done_by_name: 'Vera', ...rest })

test('the day and the time are Lagos ones, so a check-in just after midnight there belongs to the new day', () => {
  assert.equal(lib.lagosDay(new Date('2027-01-02T22:59:00Z')), '2027-01-02')
  assert.equal(lib.lagosDay(new Date('2027-01-02T23:00:00Z')), '2027-01-03')
  assert.equal(lib.lagosTime('2027-01-02T13:05:00Z'), '14:05')
  assert.equal(lib.lagosTime('nonsense'), '')
  assert.equal(lib.dayLabel('2027-01-02'), 'Sat 2 Jan 2027')
})

test('where someone stands is their last operation today, whatever order the rows arrive in', () => {
  const rows = [
    op('a', 'in', '2027-01-02T08:00:00Z'), op('a', 'out', '2027-01-02T10:00:00Z'), op('a', 'in', '2027-01-02T12:00:00Z'),
    op('b', 'out', '2027-01-02T11:00:00Z'), op('b', 'in', '2027-01-02T09:00:00Z'),
  ]
  const where = plain(lib.presence(rows, '2027-01-02'))
  assert.deepEqual(where, { a: { state: 'in', at: '2027-01-02T12:00:00Z', by: 'Vera' }, b: { state: 'out', at: '2027-01-02T11:00:00Z', by: 'Vera' } })
  assert.equal(lib.presenceLabel(where.a), 'Checked in 13:00')
  assert.equal(lib.presenceLabel(where.b), 'Checked out 12:00')
  assert.equal(lib.presenceLabel(where.c), 'Not checked in')
})

test('a new day starts with everyone out: yesterday\'s check-in does not count today', () => {
  const rows = [op('a', 'in', '2027-01-02T20:00:00Z')]
  assert.deepEqual(plain(lib.presence(rows, '2027-01-03')), {})
  assert.equal(lib.daySummary(rows, '2027-01-03').stillIn, 0)
  assert.equal(lib.daySummary(rows, '2027-01-02').stillIn, 1, 'and yesterday\'s record still says so')
})

test('rows that are not operations are ignored, and so is anything that is not a list', () => {
  assert.deepEqual(plain(lib.presence([{ id: 'vip-1', full_name: 'Jane' }, null, op(null, 'in', '2027-01-02T08:00:00Z')], '2027-01-02')), {})
  for (const nothing of [undefined, null, {}, 'x']) assert.deepEqual(plain(lib.operations(nothing)), [])
})

test('the daily record: numbers for the day, each person\'s days newest first, and a file that opens safely in Excel', () => {
  const rows = [
    op('a', 'in', '2027-01-02T08:00:00Z'), op('a', 'out', '2027-01-02T10:00:00Z'), op('a', 'in', '2027-01-02T12:00:00Z'),
    op('b', 'in', '2027-01-02T09:00:00Z'), op('b', 'out', '2027-01-02T11:00:00Z'),
    op('a', 'in', '2027-01-01T09:00:00Z', { day: '2027-01-01' }),
  ]
  assert.deepEqual(plain(lib.daySummary(rows, '2027-01-02')), { checkIns: 3, checkOuts: 2, people: 2, stillIn: 1 })
  assert.deepEqual(plain(lib.byDay(rows.filter(row => row.vip_id === 'a')).map(one => [one.day, one.operations.map(o => o.action)])),
    [['2027-01-02', ['in', 'out', 'in']], ['2027-01-01', ['in']]])
  const csv = lib.recordCsv([op('a', 'in', '2027-01-02T08:00:00Z', { vip_name: '=cmd, "x"', done_by_name: null }), op('b', 'out', '2027-01-02T07:00:00Z')])
  assert.deepEqual(csv.split('\r\n'), [
    'Date,Time (Lagos),Name,Operation,Officer',
    '2027-01-02,08:00,Name b,Checked out,Vera',
    '2027-01-02,09:00,"\'=cmd, ""x""",Checked in,',
  ])
})

test('the screen: a button and a label on every person, the count, the daily record, and Victor members record', () => {
  const panel = fs.readFileSync('components/theatre/VIPManagementPanel.tsx', 'utf8')
  assert.match(panel, /aria-label=\{`Check \$\{isIn\(vip\) \? 'out' : 'in'\} \$\{vip\.full_name\}`\}/)
  assert.match(panel, /<PresenceBadge where=\{where\[vip\.id\]\} known=\{presenceKnown\}/)
  assert.match(panel, /<PresenceBadge where=\{where\[selectedVIP\.id\]\} known=\{presenceKnown\} \/>/)
  assert.match(panel, /Checked in now/)
  assert.match(panel, /Daily record/)
  // The officer sends only who and which way; the database fills in the rest.
  assert.match(panel, /\.insert\(\{ vip_id: vip\.id, action \}\)/)
  assert.match(panel, /const recordOperation = async[\s\S]{0,120}if \(!canCheckIn\) \{/)
  // Every Victor member checks people in and out; adding, editing and removing stay with an admin and the Victor head.
  assert.match(panel, /const canCheckIn = mayCheckIn \|\| legacyCanManage/)
  assert.match(panel, /\{canCheckIn && <div className="mt-3 space-y-2 border-t pt-3">[\s\S]*?\{canManage && <div className="flex gap-2">/)
  assert.match(fs.readFileSync('app/(dashboard)/victor/TheatresClient.tsx', 'utf8'), /canManage=\{canEditSeats\} canCheckIn=\{victorAccess\.isMember \|\| canEditSeats\}/)
  // "Could not check" is not shown as "nobody is in".
  assert.match(panel, /\{presenceKnown \? inCount : '–'\}/)
  assert.match(panel, /Status not loaded/)
  // The day comes with each fetch, so the list resets itself after midnight.
  assert.match(panel, /const day = lagosDay\(\)[\s\S]{0,400}\.eq\('day', day\)/)
  assert.match(panel, /refetchInterval: 30_000/)
})
