// The saved list of senior ministers (lib/vip-reuse.ts) and "Is spouse
// present?" on the access list: who counts as one person, what comes along to
// a new programme, and that the form and the database agree.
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
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require, console })
  return mod.exports
}
const plain = value => JSON.parse(JSON.stringify(value))
const reuse = compile('lib/vip-reuse.ts')
const vip = (id, full_name, rest = {}) => ({ id, full_name, program_id: null, created_at: '2026-01-01', ...rest })

test('a person on several programmes is on the saved list once, newest record first', () => {
  const people = reuse.savedVips([
    vip('a', 'José Díaz', { created_at: '2025-01-01', program_id: 'p1' }),
    vip('b', 'jose  diaz', { created_at: '2026-06-01', program_id: 'p2' }),
    vip('c', 'Grace Okafor'),
  ])
  assert.deepEqual(plain(people.map(p => [p.key, p.records.map(r => r.id)])), [['c', ['c']], ['b', ['b', 'a']]])
})

test('someone kept for later (no programme) is offered; someone already on the programme is not', () => {
  const people = reuse.savedVips([
    vip('a', 'Kept For Later'),
    vip('b', 'Here Already', { program_id: 'now' }),
    vip('c', 'Here Already', { program_id: 'old', created_at: '2025-01-01' }),
    vip('d', 'Last Year Only', { program_id: 'old' }),
  ])
  assert.deepEqual(plain(people.filter(p => !reuse.isOnProgramme(p, 'now')).map(p => p.latest.full_name)), ['Kept For Later', 'Last Year Only'])
})

test('the new row carries who they are, fills blanks from older records, and leaves the spouse answer out', () => {
  const [person] = reuse.savedVips([
    vip('new', 'Ada Obi', { created_at: '2026-06-01', program_id: 'p2', title: '', photo_url: null, access_level: 'vip', spouse_present: true }),
    vip('old', 'Ada Obi', { created_at: '2025-01-01', program_id: 'p1', title: 'Pastor', photo_url: 'https://x/p.webp', access_level: 'standard', notes: 'Side door' }),
  ])
  assert.deepEqual(plain(reuse.vipRowForProgramme(person, 'p3', 'T')), {
    program_id: 'p3', theatre_id: 'T', full_name: 'Ada Obi', title: 'Pastor', access_level: 'vip',
    organization: null, contact_info: null, photo_url: 'https://x/p.webp', notes: 'Side door',
  })
  assert.equal(reuse.vipRowForProgramme(reuse.savedVips([vip('x', 'No Level')])[0], 'p', null).access_level, 'standard')
})

test('search finds a person by any word of the name, title or organisation', () => {
  const [person] = reuse.savedVips([vip('a', 'Tunde Akinyemi', { title: 'Pastor', organization: 'Grace Chapel' })])
  assert.ok(reuse.matchesSavedVip(person, ''))
  assert.ok(reuse.matchesSavedVip(person, 'akin pastor'))
  assert.ok(reuse.matchesSavedVip(person, 'GRACE'))
  assert.ok(!reuse.matchesSavedVip(person, 'tunde bello'))
})

test('the form asks "Is spouse present?", reads and saves it, and the column exists', () => {
  const panel = fs.readFileSync('components/theatre/VIPManagementPanel.tsx', 'utf8')
  assert.match(panel, /<Label htmlFor="spouse_present">Is spouse present\?<\/Label>/)
  assert.match(panel, /spouse_present: null,/, 'a new person starts as not recorded, not as No')
  assert.match(panel, /\.select\('id, full_name[^']*spouse_present[^']*'\)/)
  assert.match(panel, /Add from saved list/)
  const sql = fs.readFileSync('supabase/migrations/20270102150000_vip_spouse_present.sql', 'utf8')
  assert.match(sql, /ADD COLUMN IF NOT EXISTS spouse_present boolean;/)
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /\b(UPDATE|DELETE|DROP)\b/i)
})
