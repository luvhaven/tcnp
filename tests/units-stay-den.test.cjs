// Den orders, report drafts and the Den's own screens (audit area units-stay).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8')
function load(file) {
  const mod = { exports: {} }
  new Function('exports', 'module', 'require', ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText)(mod.exports, mod, require)
  return mod.exports
}
const orders = load('lib/papa-meal-orders.ts')
const drafts = load('lib/den-report-draft.ts')
const den = load('lib/den.ts')

const menu = (id, program_id, items) => ({ id, program_id, menu_date: '2026-12-27', meal_type: 'lunch', title: id, items })
const order = (papa_id, status, selected_items, note = null) => ({ id: papa_id, papa_id, order_date: '2026-12-27', meal_type: 'lunch', status, selected_items, note })

test('a Papa is offered his own programme menu and the general one, never another programme\'s', () => {
  const menus = [menu('general', null, ['Fruit']), menu('other', 'p2', ['Suya']), menu('own', 'p1', ['Rice'])]
  assert.deepEqual(orders.menusForProgramme(menus, 'p1').map(entry => entry.id), ['own', 'general'])
  assert.deepEqual(orders.menusForProgramme(menus, null).map(entry => entry.id), ['general'])
  assert.equal(orders.menuForSlot(orders.menusForProgramme(menus, 'p1'), '2026-12-27', 'lunch').id, 'own')
})

test('a dish taken off the menu is still shown on the order that has it', () => {
  assert.deepEqual(orders.offMenuItems(['Rice', 'Fish'], ['Rice', 'Beans']), ['Fish'])
  assert.deepEqual(orders.offMenuItems(['Rice'], ['Rice']), [])
})

test('Den food notes reach the order screen, allergies first and only for that Papa', () => {
  const notes = [
    { papa_id: 'a', category: 'dietary', note: 'Low salt' },
    { papa_id: 'b', category: 'allergy', note: 'Nuts' },
    { papa_id: 'a', category: 'allergy', note: 'Shellfish' },
  ]
  assert.deepEqual(orders.denDietaryNotes(notes, 'a').map(note => note.note), ['Shellfish', 'Low salt'])
})

test('missing Den notes are never passed off as "no allergies"', () => {
  const caveat = state => orders.denNotesCaveat({ readable: true, loaded: true, failed: false, shown: 0, ...state })
  assert.equal(caveat({}), null)
  assert.match(caveat({ loaded: false }), /Still checking/)
  assert.match(caveat({ loaded: false, failed: true }), /could not be loaded/)
  assert.match(caveat({ readable: false }), /not shown to you/, 'an officer without access gets an empty answer, not an error')
  assert.equal(caveat({ readable: false, shown: 1 }), null)
  const source = read('components/den/PapaMealOrders.tsx')
  assert.match(source, /activeOnProgramme === true/, 'a Den member off the programme cannot read its notes')
  assert.match(source, /queryKey: \[\.\.\.DEN_GUESTS_KEY, "food-notes"/, 'a note added on the Papas & needs tab must reach the orders')
})

test('the list for the vendor counts confirmed and served plates, not drafts or cancelled ones', () => {
  const papas = [{ id: 'a', title: 'Pastor', full_name: 'Ada' }, { id: 'b', full_name: 'Bola' }, { id: 'c', full_name: 'Chidi' }]
  const list = [order('b', 'fulfilled', ['Rice']), order('a', 'submitted', ['Rice', 'Fish'], 'No pepper'), order('c', 'draft', ['Beans'])]
  assert.deepEqual(orders.confirmedOrders(list, '2026-12-27', 'lunch').map(entry => entry.papa_id).sort(), ['a', 'b'])
  const text = orders.orderListText({ papas, orders: list, date: '2026-12-27', mealType: 'lunch', heading: 'IGC' })
  assert.match(text, /^IGC\nLunch, 2026-12-27/)
  assert.match(text, /Rice[^\n]*2|2[^\n]*Rice/)
  assert.ok(text.includes('Pastor Ada') && text.includes('Fish') && text.includes('No pepper'))
  assert.ok(!text.includes('Chidi') && !text.includes('Beans'))
  assert.equal(orders.orderListText({ papas, orders: [order('c', 'draft', ['Beans'])], date: '2026-12-27', mealType: 'lunch' }), '')
})

test('an empty order says why in words the officer sees', () => {
  assert.throws(
    () => orders.buildOrderPayload({ papaId: 'a', programId: null, menuId: null, date: '2026-12-27', mealType: 'lunch', selectedItems: [], note: ' ', status: 'draft', takenBy: null }),
    error => error.userFacing === true && /Choose at least one item/.test(error.message),
  )
})

test('a report left unsaved comes back, and an unchanged or foreign one does not', () => {
  const kept = new Map()
  const store = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) }
  const saved = { title: 'Report', body: '' }
  const key = drafts.reportDraftKey('me', { type: 'final', programId: 'p1' })
  assert.notEqual(key, drafts.reportDraftKey('someone-else', { type: 'final', programId: 'p1' }), 'a shared phone keeps two officers apart')

  drafts.writeReportDraft(store, key, { draft: { title: 'Report', body: 'An hour of writing', extra: 1 }, basedOn: 't1' })
  assert.deepEqual(drafts.readReportDraft(store, key, saved), { draft: { title: 'Report', body: 'An hour of writing' }, basedOn: 't1' })
  assert.equal(drafts.readReportDraft(store, key, { title: 'Report', body: 'An hour of writing' }), null, 'nothing to restore once it is saved')
  drafts.writeReportDraft(store, key, null)
  assert.equal(drafts.readReportDraft(store, key, saved), null)

  kept.set(key, 'not json')
  assert.equal(drafts.readReportDraft(store, key, saved), null)
  const full = { getItem: () => null, setItem: () => { throw new Error('full') }, removeItem: () => {} }
  assert.doesNotThrow(() => drafts.writeReportDraft(full, key, { draft: saved, basedOn: null }))
})

test('the only open programme is chosen until the officer picks one', () => {
  const programmes = [{ id: 'old', status: 'completed' }, { id: 'now', status: 'active' }]
  assert.equal(den.resolveDenProgramme(null, programmes), 'now')
  assert.equal(den.resolveDenProgramme('all', programmes), 'all')
  assert.equal(den.resolveDenProgramme('old', programmes), 'old')
  assert.equal(den.resolveDenProgramme(null, [...programmes, { id: 'next', status: 'planning' }]), 'all')
})

test('Den files save through the phone app, and officers read the real reason', () => {
  for (const file of ['lib/den-run-sheet.ts', 'lib/den-report-pdf.ts']) {
    assert.match(read(file), /saveFile\(doc\.output\(['"]blob['"]\)/, file)
    assert.doesNotMatch(read(file), /^\s*doc\.save\(|[☐☑✓✔]/m, `${file}: the PDF font has no tick or box`)
  }
  for (const name of fs.readdirSync('components/den').filter(entry => entry.endsWith('.tsx') && entry !== 'MyDenWork.tsx')) {
    assert.doesNotMatch(read(`components/den/${name}`), /throw new Error\(/, `${name}: a plain Error is hidden behind "could not save"`)
  }
})

test('a new menu reaches Meal orders on the same screen', () => {
  const source = read('components/den/DenMenus.tsx')
  for (const name of ['saveMutation', 'deleteMutation']) {
    const body = source.split(`const ${name} = useMutation(`)[1].split('onError:')[0]
    assert.match(body, /papa-meal-order-menus/, `${name} leaves Meal orders with the old dishes`)
  }
})
