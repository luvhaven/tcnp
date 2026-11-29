const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/officer-activity.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: mod.exports, module: mod, require })
const { activityScore, emptyCounts, rankOfficers, yearRange, CALL_SIGN_CAP } = mod.exports

test('the activity score is the weighted sum of recorded counts', () => {
  const counts = { ...emptyCounts(), duties_completed: 3, programmes: 2, call_signs: 12, tasks_done: 1 }
  assert.equal(activityScore(counts), 3 * 10 + 2 * 5 + 12 * 1 + 1 * 3)
  assert.equal(activityScore(emptyCounts()), 0)
})

test('call signs count only up to the cap, so tapping cannot buy an award', () => {
  const capped = activityScore({ ...emptyCounts(), call_signs: CALL_SIGN_CAP + 500 })
  assert.equal(capped, CALL_SIGN_CAP)
})

test('ranking: highest score first, then more duties completed, then name', () => {
  const row = (full_name, score, duties) => ({ full_name, score, counts: { ...emptyCounts(), duties_completed: duties } })
  const ranked = rankOfficers([row('Bola', 50, 1), row('Ada', 80, 0), row('Chi', 50, 3), row('Ayo', 50, 1)])
  assert.deepEqual([...ranked.map(r => r.full_name)], ['Ada', 'Chi', 'Ayo', 'Bola'])
})

test('a year runs midnight to midnight in Lagos', () => {
  assert.deepEqual({ ...yearRange(2026) }, { from: '2026-01-01T00:00:00+01:00', to: '2027-01-01T00:00:00+01:00', fromDate: '2026-01-01', toDate: '2027-01-01' })
})
