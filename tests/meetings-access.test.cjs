const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const cache = {}
function load(file) {
  if (cache[file]) return cache[file]
  const loaded = { exports: {} }
  cache[file] = loaded.exports
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const localRequire = name => {
    if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => key })
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`)
    return require(name)
  }
  vm.runInNewContext(source, { exports: loaded.exports, module: loaded, require: localRequire })
  cache[file] = loaded.exports
  return loaded.exports
}

const { canUseMeetings } = load('lib/meetings-access.ts')
const { getVisibleNav } = load('components/layout/nav-config.ts')
const sees = (...args) => getVisibleNav(...args).some(item => item.href === '/meetings')

const EVERYONE_ELSE = [
  'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_command', 'head_of_operations', 'command', 'hod', 'hop',
  'delta_oscar', 'tango_oscar', 'head_tango_oscar', 'alpha_oscar', 'victor_oscar', 'viewer',
]

test('Meetings is open to the Super Admin only, for now', () => {
  assert.equal(canUseMeetings('super_admin'), true)
  for (const role of [...EVERYONE_ELSE, null, undefined, '']) assert.equal(canUseMeetings(role), false, String(role))
})

test('the Meetings link is in the menu for the Super Admin and for nobody else', () => {
  assert.equal(sees('super_admin'), true)
  for (const role of EVERYONE_ELSE) {
    assert.equal(sees(role), false, role)
    // Not through an admin grant or a unit membership either.
    assert.equal(sees(role, null, ['tango', 'alpha'], true), false, `${role} with admin access`)
  }
  assert.equal(sees(null), false)
  // Nothing else in the menu moved: an officer still has the everyday pages.
  const officer = getVisibleNav('delta_oscar', null, []).map(item => item.href)
  for (const href of ['/dashboard', '/my-operations', '/chat', '/programs', '/guide', '/sop', '/profile']) assert.ok(officer.includes(href), href)
})

test('the page checks the same rule before it reads anything about meetings', () => {
  const page = read('app/(dashboard)/meetings/page.tsx')
  assert.match(page, /if \(!canUseMeetings\(currentUser\?\.role\)\) \{/)
  // The guard returns before <MeetingsClient />, which is what loads meetings.
  assert.ok(page.indexOf('canUseMeetings(currentUser?.role)') < page.indexOf('<MeetingsClient />'))
  assert.ok(page.indexOf('if (isLoading)') < page.indexOf('canUseMeetings(currentUser?.role)'))
  // The sidebar and the phone's tab bar both take their links from getVisibleNav.
  for (const file of ['components/layout/sidebar.tsx', 'components/layout/BottomNav.tsx']) assert.match(read(file), /getVisibleNav\(/, file)
  // No other screen links to the page.
  assert.match(read('components/layout/nav-config.ts'), /return meetingsOpen \? visibleList : visibleList\.filter\(n => n\.href !== "\/meetings"\)/)
})
