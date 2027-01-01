const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}
const oscars = load('lib/second-oscar.ts')
const plain = value => JSON.parse(JSON.stringify(value))

let next = 0
const row = (slug, fields = {}) => ({ id: `m${++next}`, slug, access_level: 'member', status: 'active', managed_by_legacy: false, ...fields })
const own = (slug, fields = {}) => row(slug, { managed_by_legacy: true, ...fields })
const plan = (accountOscar, rows, want) => plain(oscars.planSecondOscar({ accountOscar, rows, want }))

test('every Oscar label names its unit, and the label list matches the app\'s own lists', () => {
  assert.equal(oscars.unitSlugForOscarLabel('Tango Oscar'), 'tango')
  assert.equal(oscars.unitSlugForOscarLabel('  november (nest) '), 'november_nest')
  assert.equal(oscars.unitSlugForOscarLabel('Executive'), null)
  assert.equal(oscars.unitSlugForOscarLabel(null), null)
  // The dialog's and the route's first-Oscar lists are covered, so "different" can always be checked.
  for (const file of ['components/officers/OfficerProfileDialog.tsx', 'app/api/officers/[id]/assignment/route.ts']) {
    const labels = read(file).match(/const OSCAR_UNITS = \[([\s\S]*?)\]/)[1].match(/["'][^"']+["']/g).map(text => text.slice(1, -1))
    assert.equal(labels.length, 10, file)
    for (const label of labels) assert.ok(oscars.unitSlugForOscarLabel(label), `${file}: ${label}`)
  }
  // Every unit the app knows has a label; Command is never offered as a second Oscar.
  const unitSlugs = read('lib/unit-access.ts').match(/export const UNIT_SLUGS = \[([\s\S]*?)\]/)[1].match(/'[^']+'/g).map(text => text.slice(1, -1))
  assert.deepEqual(Object.keys(oscars.OSCAR_LABEL_BY_SLUG).sort(), unitSlugs.sort())
  assert.ok(!Array.from(oscars.SECOND_OSCAR_SLUGS).includes('command'))
  for (const slug of oscars.SECOND_OSCAR_SLUGS) assert.ok(unitSlugs.includes(slug), slug)
})

test('the first Oscar is the account\'s; anything added on top is the second', () => {
  const rows = [own('tango'), row('victor')]
  const view = plain(oscars.officerOscars('Tango Oscar', rows))
  assert.deepEqual(view.first, ['tango'])
  assert.deepEqual(view.second.map(r => r.slug), ['victor'])
  // A sub-lead row in the officer's own Oscar is still the first Oscar, not a second.
  assert.equal(oscars.officerOscars('November (Den)', [row('november_den', { access_level: 'sub_lead' })]).second.length, 0)
  // A row that is switched off is not an Oscar the officer belongs to.
  assert.equal(oscars.officerOscars('Tango Oscar', [own('tango'), row('victor', { status: 'inactive' })]).second.length, 0)
})

test('adding a second Oscar: one new row, nothing else touched', () => {
  assert.deepEqual(plan('Tango Oscar', [own('tango')], 'victor'), { ok: true, changed: true, remove: [], reactivate: null, add: 'victor' })
  // Saving the same one again changes nothing.
  assert.deepEqual(plan('Tango Oscar', [own('tango'), row('victor')], 'victor'), { ok: true, changed: false, remove: [], reactivate: null, add: null })
  // A row switched off earlier is switched back on, never duplicated.
  const dormant = row('victor', { status: 'inactive' })
  assert.deepEqual(plan('Tango Oscar', [own('tango'), dormant], 'victor'), { ok: true, changed: true, remove: [], reactivate: dormant.id, add: null })
  // An executive has no unit of their own and may still be given one.
  assert.equal(plan('Executive', [], 'alpha').add, 'alpha')
})

test('the two Oscars must be different', () => {
  const same = plan('Tango Oscar', [own('tango')], 'tango')
  assert.equal(same.ok, false)
  assert.equal(same.status, 400)
  assert.match(same.error, /Tango Oscar is already this officer's Oscar/)
  // Also when the unit comes from the role and not the label.
  assert.equal(plan('Victor Oscar', [own('victor'), own('tango')], 'tango').status, 400)
  // And before the account's own row exists.
  assert.equal(plan('Tango Oscar', [], 'tango').status, 400)
  assert.equal(plan('Tango Oscar', [own('tango')], 'command').status, 400)
  assert.equal(plan('Tango Oscar', [own('tango')], 'nonsense').status, 400)
})

test('never more than two: a new second Oscar replaces the old one', () => {
  const victor = row('victor')
  assert.deepEqual(plan('Tango Oscar', [own('tango'), victor], 'alpha'), { ok: true, changed: true, remove: [victor.id], reactivate: null, add: 'alpha' })
  // An account whose role and Oscar already give it two has no room for a third.
  const full = plan('Victor Oscar', [own('victor'), own('tango')], 'alpha')
  assert.equal(full.ok, false)
  assert.equal(full.status, 409)
  assert.match(full.error, /at most 2 Oscars/)
  // Several extra rows from before this rule are brought down to one.
  const extra = [row('alpha'), row('welfare')]
  assert.deepEqual(plan('Tango Oscar', [own('tango'), ...extra], 'welfare').remove, [extra[0].id])
})

test('removing the second Oscar leaves the first alone', () => {
  const tango = own('tango')
  const victor = row('victor')
  assert.deepEqual(plan('Tango Oscar', [tango, victor], null), { ok: true, changed: true, remove: [victor.id], reactivate: null, add: null })
  assert.deepEqual(plan('Tango Oscar', [tango], null), { ok: true, changed: false, remove: [], reactivate: null, add: null })
})

test('a sub-lead or head appointment elsewhere is never dropped by this change', () => {
  const lead = row('november_den', { access_level: 'sub_lead' })
  for (const want of [null, 'alpha']) {
    const refused = plan('Tango Oscar', [own('tango'), lead], want)
    assert.equal(refused.ok, false)
    assert.equal(refused.status, 409)
    assert.match(refused.error, /sub-lead in November \(Den\)/)
  }
  // Keeping it as the second Oscar is fine.
  assert.equal(plan('Tango Oscar', [own('tango'), lead], 'november_den').ok, true)
})

test('the route: administrators only, the account first, the second Oscar added before the old one is removed', () => {
  const route = read('app/api/officers/[id]/assignment/route.ts')
  assert.match(route, /if \(!isPlatformAdministrator\(caller\.role, caller\.has_admin_access\)\) \{/)
  assert.ok(route.indexOf('isPlatformAdministrator(caller.role') < route.indexOf('await saveSecondOscar('))
  assert.ok(route.indexOf(".update({ oscar, team,") < route.indexOf('await saveSecondOscar('), 'account saved (and its rows rebuilt) first')
  // Left out of the request, the second Oscar is not touched.
  assert.match(route, /if \(secondOscar !== undefined\) \{/)
  assert.match(route, /managed_by_legacy: false, assigned_by: actorId/)
  const save = route.slice(route.indexOf('async function saveSecondOscar'), route.indexOf('export async function PATCH'))
  assert.ok(save.indexOf('.insert(') < save.indexOf('.delete()'))
  // Every write names the officer, so one request cannot touch another officer's rows.
  assert.match(save, /\.delete\(\)\.in\('id', plan\.remove\)\.eq\('user_id', userId\)/)
  assert.match(save, /\.eq\('id', plan\.reactivate\)\.eq\('user_id', userId\)/)
})

test('the screens: shown in the officer dialog and on the officer\'s own profile, with no extra request', () => {
  const dialog = read('components/officers/OfficerProfileDialog.tsx')
  assert.match(dialog, /<Fact name="Second Oscar">/, 'read by everyone')
  assert.match(dialog, /<Field\s+label="Second Oscar"/, 'changed by an administrator')
  assert.match(dialog, /SECOND_OSCAR_SLUGS\.filter\(\(slug\) => slug !== firstOscarSlug\)/)
  assert.match(dialog, /\.\.\.\(secondChanged \? \{ second_oscar: secondDraft === NO_SECOND_OSCAR \? null : secondDraft \} : \{\}\)/)
  // It comes with the details the dialog already loads.
  assert.match(read('app/api/officers/[id]/details/route.ts'), /secondOscars,\n\s+titleAssignments:/)
  assert.doesNotMatch(dialog, /from\('unit_memberships'\)/)
  const profile = read('app/(dashboard)/profile/page.tsx')
  assert.match(profile, /const \{ memberships \} = useMyUnitMemberships\(\)/)
  assert.match(profile, /otherOscars\.map\(\(slug\) => <Badge/)
})
