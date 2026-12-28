const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function compile(file, imports = {}) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: loaded, exports: loaded.exports, require: name => (name in imports ? imports[name] : require(name)), console })
  return loaded.exports
}

const rules = compile('lib/duty-officer-picker.ts')
const officers = [
  { id: 'a', full_name: 'Adetola Amao-Kehinde', title_name: 'Team Lead - Tango', oscar: 'Tango Oscar', role: 'tango_oscar' },
  { id: 'b', full_name: 'Akintoye Ojomu', oscar: 'Victor Oscar', role: 'victor_oscar', is_available_only: true },
  { id: 'c', full_name: 'Charles Emanyo', oscar: null, role: 'command', is_available_only: true },
  { id: 'd', full_name: 'Chinazor Séan Onwurah', oscar: 'Alpha Oscar', role: 'alpha_oscar', is_available_only: true },
  { id: 'cap', full_name: 'The Captain', role: 'captain' },
  { id: 'hop', full_name: 'Head Of Ops', role: 'head_of_operations' },
]
const view = (overrides = {}) => rules.dutyOfficerPickerView({ programId: 'p1', loading: false, failed: false, officers, selected: [], query: '', ...overrides })
const names = result => Array.from(result.matches, officer => officer.full_name)

test('a search that finds nobody still shows the list state, never "no officers on this programme"', () => {
  const none = view({ query: 'zzz nobody' })
  assert.equal(none.state, 'list')
  assert.equal(none.matches.length, 0)
  assert.equal(none.total, 4)
  assert.equal(none.searching, true)
  // Only a programme with nobody on it is "none eligible".
  assert.equal(view({ officers: [] }).state, 'none_eligible')
  assert.equal(view({ officers: [officers[4], officers[5]] }).state, 'none_eligible')
})

test('the states: no programme, loading, failed to load, and failed with officers still to show', () => {
  assert.equal(view({ programId: '' }).state, 'no_programme')
  assert.equal(view({ loading: true }).state, 'loading')
  assert.equal(view({ officers: [], failed: true }).state, 'failed')
  const kept = view({ officers: [], failed: true, assigned: [{ id: 'x', full_name: 'Kept Officer' }], selected: ['x'] })
  assert.equal(kept.state, 'list')
  assert.deepEqual(names(kept), ['Kept Officer'])
})

test('search matches name, title, Oscar and role, any word order, ignoring case and accents', () => {
  assert.deepEqual(names(view()), ['Adetola Amao-Kehinde', 'Akintoye Ojomu', 'Charles Emanyo', 'Chinazor Séan Onwurah'])
  assert.deepEqual(names(view({ query: '  AKIN ' })), ['Akintoye Ojomu'])
  assert.deepEqual(names(view({ query: 'tango ade' })), ['Adetola Amao-Kehinde'])
  assert.deepEqual(names(view({ query: 'team lead' })), ['Adetola Amao-Kehinde'])
  assert.deepEqual(names(view({ query: 'command' })), ['Charles Emanyo'])
  assert.deepEqual(names(view({ query: 'victor oscar' })), ['Akintoye Ojomu'])
  assert.deepEqual(names(view({ query: 'sean' })), ['Chinazor Séan Onwurah'])
  assert.deepEqual(names(view({ query: 'alpha_oscar' })), ['Chinazor Séan Onwurah'])
  assert.equal(view({ query: '   ' }).searching, false)
})

test('the Captain and Head of Operations are never offered', () => {
  assert.ok(!names(view()).includes('The Captain'))
  assert.ok(!names(view({ query: 'head' })).includes('Head Of Ops'))
})

test('an officer already on the journey stays visible after leaving the programme list', () => {
  const assigned = [{ id: 'old', full_name: 'Former Member', oscar: 'Delta Oscar' }, { id: 'a', full_name: 'Adetola Amao-Kehinde' }]
  const result = view({ assigned, selected: ['old', 'a'] })
  assert.equal(result.total, 5)
  assert.equal(result.matches[0].full_name, 'Former Member')
  assert.equal(result.matches[0].off_programme, true)
  // Listed once, from the programme list, when they are on both.
  assert.equal(names(result).filter(name => name === 'Adetola Amao-Kehinde').length, 1)
  // Once unticked they are no longer offered: the programme list is the rule.
  assert.ok(!names(view({ assigned, selected: ['a'] })).includes('Former Member'))
})

test('selected officers hidden by a search are counted', () => {
  assert.equal(view({ selected: ['a', 'b'], query: 'akin' }).hiddenSelected, 1)
  assert.equal(view({ selected: ['a', 'b'] }).hiddenSelected, 0)
  assert.equal(view({ selected: ['a', 'b'], query: 'zzz' }).hiddenSelected, 2)
})

test('both journey forms use the shared picker and keep no search of their own', () => {
  const page = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.equal((page.match(/<DutyOfficerPicker\b/g) || []).length, 2)
  assert.doesNotMatch(page, /doSearch|filteredDOOfficers/)
  assert.match(page, /idPrefix="do"/)
  assert.match(page, /idPrefix="edit-do"/)
  assert.match(page, /assigned=\{journeyOfficers\}/)
  // A failed load is told apart from an empty programme, and a slow answer for
  // a programme the form has left is dropped.
  assert.match(page, /setOfficersLoadFailed\(true\)/)
  assert.match(page, /return \(\) => \{ cancelled = true \}\n  \}, \[formData\.program_id, officersReload\]\)/)
})

test('in a real page: a search with no match keeps the search box, and clearing it brings the list back', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'MutationObserver', 'Event', 'KeyboardEvent', 'MouseEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : name === 'window' ? dom.window : dom.window[name] })
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    dom.window.close()
  })
  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')
  const { jsx } = require('react/jsx-runtime')
  const { DutyOfficerPicker } = compile('components/journeys/DutyOfficerPicker.tsx', {
    'lucide-react': { Search: () => null, X: () => null },
    '@/components/ui/input': { Input: props => jsx('input', props) },
    '@/components/ui/button': { Button: ({ variant: _variant, size: _size, ...props }) => jsx('button', props) },
    '@/lib/utils': { cn: (...parts) => parts.filter(Boolean).join(' ') },
    '@/lib/duty-officer-picker': rules,
  })

  const toggled = []
  let submitted = 0
  function Form({ failed = false, list = officers }) {
    const [selected, setSelected] = React.useState([])
    return jsx('form', {
      onSubmit: event => { event.preventDefault(); submitted += 1 },
      children: jsx(DutyOfficerPicker, {
        idPrefix: 'edit-do', programId: 'p1', loading: false, failed, onRetry: () => toggled.push('retry'), officers: list,
        selected, leadId: selected[0] ?? '', onSetLead: () => {},
        onToggle: id => { toggled.push(id); setSelected(now => now.includes(id) ? now.filter(x => x !== id) : [...now, id]) },
      }),
    })
  }
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(jsx(Form, {})))

  const search = () => document.querySelector('input[type="search"]')
  const rows = () => Array.from(document.querySelectorAll('input[type="checkbox"]'))
  const text = () => document.body.textContent
  const button = label => Array.from(document.querySelectorAll('button')).find(b => (b.getAttribute('aria-label') || b.textContent).includes(label))
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
  const type = async value => act(async () => { setValue.call(search(), value); search().dispatchEvent(new dom.window.Event('input', { bubbles: true })) })

  assert.ok(search(), 'the search box is shown')
  assert.equal(rows().length, 4)

  await type('akin')
  assert.equal(rows().length, 1)
  assert.match(text(), /Showing 1 of 4/)

  // The reported fault: a name that is not on the programme.
  await type('Somebody Else')
  assert.ok(search(), 'the search box is still there')
  assert.equal(search().value, 'Somebody Else')
  assert.equal(rows().length, 0)
  assert.match(text(), /No officer matches “Somebody Else”/)
  assert.match(text(), /Only officers working or available for this programme can be assigned/)
  assert.doesNotMatch(text(), /No officers are working or available for this programme yet/)

  // Typing a new name works straight away.
  await type('charles')
  assert.equal(rows().length, 1)
  await type('nobody again')
  assert.equal(rows().length, 0)

  // "Clear search" brings everyone back.
  await act(async () => button('Clear search and show all 4').click())
  assert.equal(search().value, '')
  assert.equal(rows().length, 4)

  // So does the ✕ in the box.
  await type('zzz')
  await act(async () => button('Clear search').click())
  assert.equal(rows().length, 4)

  // Enter in the search box does not save the journey.
  await type('akin')
  const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  await act(async () => { search().dispatchEvent(enter) })
  assert.equal(enter.defaultPrevented, true)
  assert.equal(submitted, 0)

  // A ticked officer hidden by the next search is counted, not lost.
  await act(async () => rows()[0].click())
  assert.deepEqual(toggled, ['b'])
  await type('charles')
  assert.match(text(), /1 DO selected/)
  assert.match(text(), /1 selected officer is not shown by this search/)

  // A programme with nobody on it has nothing to search, and says so.
  await act(async () => root.render(jsx(Form, { list: [] })))
  assert.equal(search(), null)
  assert.match(text(), /No officers are working or available for this programme yet/)

  // A failed load offers a retry instead of claiming the programme is empty.
  await act(async () => root.render(jsx(Form, { list: [], failed: true })))
  assert.match(text(), /could not be loaded/)
  await act(async () => button('Try again').click())
  assert.equal(toggled.at(-1), 'retry')
  await act(async () => root.unmount())
})
