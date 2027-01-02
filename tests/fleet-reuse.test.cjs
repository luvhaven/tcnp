// Using Cheetahs and drivers again on another programme (lib/fleet-reuse.ts):
// one car and one driver stay one record, and nothing old is touched.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file, imports = {}, globals = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: name => (name in imports ? imports[name] : require(name)), console, Promise, ...globals })
  return mod.exports
}
const plain = value => JSON.parse(JSON.stringify(value))
class UserFacingError extends Error {}
const papaReuse = compile('lib/papa-reuse.ts', { '@/lib/papa-privacy': {}, '@/lib/music-ministers': {} })
const saveCheck = compile('lib/save-check.ts', { '@/lib/notify': { UserFacingError, databaseRefusal: () => null } })
const fleet = compile('lib/fleet-reuse.ts', { '@/lib/use-programmes': { isOpenProgramme: p => ['planning', 'active'].includes(p.status) }, '@/lib/papa-reuse': papaReuse, '@/lib/save-check': saveCheck, '@/lib/notify': { UserFacingError } })

const cheetahNames = compile('lib/cheetah-name.ts')

const driver = (id, full_name, phone, rest = {}) => ({ id, full_name, phone, ...rest })
const car = (id, rest = {}) => ({ id, call_sign: `CHEETAH-${id}`, registration_number: `ABC-${id}-XY`, status: 'available', program_id: null, default_driver_id: null, ...rest })
const row = (driver_id, rest = {}) => ({ program_id: 'p2', driver_id, cheetah_id: null, role: 'primary', status: 'assigned', ...rest })

/** Records every write; select filters by eq / in. */
function database(tables, { failInsert = null } = {}) {
  const writes = []
  const from = table => {
    const call = { filters: [] }
    const match = item => call.filters.every(([key, values]) => values.includes(item[key]))
    const run = () => {
      if (call.insert) { if (failInsert) return { data: null, error: failInsert }; writes.push({ table, insert: call.insert }); return { data: null, error: null } }
      const rows = (tables[table] ?? []).filter(match)
      if (call.update) { writes.push({ table, update: call.update, ids: rows.map(item => item.id) }); return { data: rows.map(item => ({ id: item.id })), error: null } }
      return { data: rows, error: null }
    }
    const q = {
      select: () => q, limit: () => q, order: () => q,
      eq: (key, value) => { call.filters.push([key, [value]]); return q },
      in: (key, values) => { call.filters.push([key, values]); return q },
      insert: rows => { call.insert = rows; return q },
      update: values => { call.update = values; return q },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  const calls = []
  const rpc = async (name, args) => { calls.push([name, args]); return { data: (args.target_cheetahs ?? []).length, error: null } }
  return { client: { from, rpc }, writes, calls }
}

test('one number plate is one car, however it is typed, and a placeholder is not a plate', () => {
  const cars = [car('1', { registration_number: 'ABC-123 XY' }), car('2', { registration_number: 'TBA', reg_no: 'TBA' }), car('3', { registration_number: null, reg_no: 'LSD 55 AA' })]
  assert.equal(fleet.cheetahWithPlate('abc123xy', cars).id, '1')
  assert.equal(fleet.cheetahWithPlate('LSD-55-AA', cars).id, '3')
  for (const plate of ['TBA', '', 'N/A', 'ABC-124-XY', '12']) assert.equal(fleet.cheetahWithPlate(plate, cars), undefined, plate)
})

test('a driver entered twice is offered once, as the record that can work', () => {
  const people = fleet.knownDrivers([
    driver('a', 'Ade Bello', '0803 123 4567', { off: true }), driver('b', 'ade  bello', '+234 803 123 4567'),
    driver('c', 'Ade Bello', '0809 999 9999'), driver('d', 'Chidi Obi', '1'),
  ], item => !item.off)
  assert.deepEqual(plain(people.map(person => [person.key, person.ids])), [['c', ['c']], ['b', ['a', 'b']], ['d', ['d']]].sort((x, y) => people.findIndex(p => p.key === x[0]) - people.findIndex(p => p.key === y[0])))
  assert.equal(fleet.driverWithPhone('2348031234567', [driver('a', 'Ade', '0803-123-4567')]).id, 'a')
  assert.equal(fleet.driverWithPhone('0801', [driver('a', 'Ade', '0801')]), undefined, 'too short to compare')
})

test('a car is found by plate without the dashes, a driver by phone, and both by past programme', () => {
  const text = 'CHEETAH-004 ABC-123-XY Toyota Hiace Black Ade Bello 0803 123 4567 Easter Retreat 2025'
  for (const search of ['', 'hiace black', 'abc123', 'ABC-123-XY', 'cheetah 4'.replace('4', '004'), '08031234567', '0803 123', 'easter retreat', 'bello ade']) assert.equal(fleet.matchesFleetSearch(text, search), true, search)
  for (const search of ['ford', 'hiace ford', 'abc999']) assert.equal(fleet.matchesFleetSearch(text, search), false, search)
})

test('a Cheetah is put on a programme by changing its programme and nothing else', async () => {
  const db = database({ cheetahs: [car('1'), car('2', { program_id: 'p1' }), car('3')] })
  assert.equal(await fleet.putCheetahsOnProgramme(db.client, ['1', '2'], 'p2'), 2)
  assert.deepEqual(plain(db.writes), [{ table: 'cheetahs', update: { program_id: 'p2' }, ids: ['1', '2'] }], 'no copy, and mileage, status and call sign are not sent')
  await assert.rejects(fleet.putCheetahsOnProgramme(db.client, ['gone'], 'p2'), UserFacingError, 'a save that changed nothing is not a success')
})

test('a driver brings the usual Cheetah only when it is free for this programme', () => {
  const pick = (cars, rows = []) => fleet.usualCheetah(['d'], 'p2', cars, { rows, openProgrammeIds: ['p2', 'p3'] })?.id
  const mine = (id, rest) => car(id, { default_driver_id: 'd', ...rest })
  assert.equal(pick([mine('1')]), '1')
  assert.equal(pick([mine('1'), mine('2', { program_id: 'p2' })]), '2', 'the one on this programme first')
  assert.equal(pick([mine('1', { program_id: 'old' })]), '1', 'its last programme is over')
  assert.equal(pick([mine('1', { program_id: 'p3' })]), undefined, 'busy on another open programme')
  assert.equal(pick([mine('1', { status: 'retired' })]), undefined)
  assert.equal(pick([mine('1')], [row('x', { cheetah_id: '1' })]), undefined, 'it has a primary driver here')
  assert.equal(pick([mine('1')], [row('x', { cheetah_id: '1', status: 'released' })]), '1')
  assert.equal(pick([car('9', { default_driver_id: 'other' })]), undefined)
})

test('drivers join the roster in one insert; whoever a colleague just added is skipped', async () => {
  const people = fleet.knownDrivers([driver('a', 'Ade', '08031234567'), driver('b', 'Bisi', '08031234568'), driver('c', 'Chidi', '08031234569')], () => true)
  const db = database({ tango_driver_assignments: [row('b'), row('a', { status: 'released' }), row('c', { program_id: 'p1' })] })
  const result = await fleet.rosterKnownDrivers(db.client, people, 'p2', { userId: 'me', cheetahs: [car('1', { default_driver_id: 'a' })], openProgrammeIds: ['p2'] })
  assert.deepEqual(plain([result.added.map(p => p.key), result.skipped.map(p => p.key)]), [['a', 'c'], ['b']])
  assert.equal(db.writes.length, 1)
  assert.deepEqual(plain(db.writes[0].insert.map(item => [item.program_id, item.driver_id, item.cheetah_id, item.role, item.status, item.assigned_by])), [
    ['p2', 'a', '1', 'primary', 'assigned', 'me'], ['p2', 'c', null, 'primary', 'assigned', 'me'],
  ])
  const again = database({ tango_driver_assignments: [row('a'), row('b'), row('c')] })
  assert.equal((await fleet.rosterKnownDrivers(again.client, people, 'p2', { userId: 'me', cheetahs: [], openProgrammeIds: [] })).added.length, 0)
  assert.equal(again.writes.length, 0)
  const refused = database({}, { failInsert: { code: '23514', hint: 'tango_driver_guard', message: 'Ade is suspended' } })
  await assert.rejects(fleet.rosterKnownDrivers(refused.client, people, 'p2', { userId: 'me', cheetahs: [], openProgrammeIds: [] }), error => error.hint === 'tango_driver_guard')
})

test('a Tango member saves through the functions made for members', async () => {
  const db = database({ tango_driver_assignments: [row('b')] })
  assert.equal(await fleet.putCheetahsOnProgramme(db.client, ['1', '2'], 'p2', true), 2)
  const people = fleet.knownDrivers([driver('a', 'Ade', '08031234567'), driver('b', 'Bisi', '08031234568'), driver('c', 'Chidi', '08031234569')], () => true)
  const result = await fleet.rosterKnownDrivers(db.client, people, 'p2', { userId: 'me', cheetahs: [car('1', { default_driver_id: 'a' })], openProgrammeIds: ['p2'], asMember: true })
  assert.deepEqual(plain([result.added.map(p => p.key), result.skipped.map(p => p.key)]), [['a', 'c'], ['b']])
  assert.deepEqual(plain(db.calls[1]), ['tango_roster_drivers', { target_program: 'p2', target_drivers: ['a', 'c'], target_cheetahs: ['1', null] }])
  assert.equal(db.writes.length, 0)
  const none = { rpc: async () => ({ data: 0, error: null }) }
  await assert.rejects(fleet.putCheetahsOnProgramme(none, ['gone'], 'p2', true), UserFacingError)
})

test('who may add: asked of the database for Tango members and a HOP, never for Command', () => {
  const access = ({ role = 'viewer', memberships = [], answers = {}, loading = false }) => {
    const asked = []
    const useQuery = options => {
      const key = options.queryKey[1]
      if (options.enabled === false) return { data: undefined, isLoading: false, isError: false, fetchStatus: 'idle' }
      asked.push(key)
      const data = key === 'my-memberships' ? (loading ? undefined : memberships) : answers[key]
      return { data, isLoading: data === undefined, isError: false, fetchStatus: data === undefined ? 'fetching' : 'idle' }
    }
    const { useUnitAccess } = compile('hooks/useUnitAccess.ts', {
      '@tanstack/react-query': { useQuery }, '@/lib/supabase/client': { createClient: () => ({}) },
      '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me', role }, isLoading: false, isError: false, refetch() {} }) },
      '@/lib/unit-access': compile('lib/unit-access.ts', {}),
    })
    return { ...useUnitAccess('tango'), asked }
  }
  const HOP = { 'tango-programme-member': true, 'tango-programmes-to-add-to': ['p3'] }
  const hop = access({ answers: HOP })
  assert.deepEqual([hop.isProgrammeHop, hop.canAddRecords, hop.canManage, hop.canCoordinate, plain(hop.addToProgrammeIds)], [true, true, false, false, ['p3']])
  const nobody = access({ answers: { 'tango-programme-member': false } })
  assert.deepEqual([nobody.isProgrammeHop, nobody.canAddRecords, plain(nobody.addToProgrammeIds)], [false, false, []])
  // In Tango as well: an ordinary member, who keeps every tab.
  const both = access({ memberships: [{ slug: 'tango', access_level: 'member' }], answers: { ...HOP, 'tango-programme-lead': false } })
  assert.deepEqual([both.isProgrammeHop, both.canAddRecords], [false, true])
  assert.ok(!access({ role: 'head_of_command', answers: HOP }).asked.includes('tango-programme-member'))
  const early = access({ answers: HOP, loading: true })
  assert.deepEqual([early.isProgrammeHop, early.isLoading, early.asked.includes('tango-programme-member')], [false, true, false])
})

// ─── The Cheetahs page in jsdom ──────────────────────────────────────────────

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('Cheetahs page: tick cars onto a programme, or create a new one', { skip: !JSDOM }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/tango', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
  const h = React.createElement
  const cheetahs = [
    { ...car('001', { program_id: 'p2', programs: { name: 'New Year' } }), make: 'Toyota', model: 'Hiace' },
    { ...car('002', { program_id: 'old', programs: { name: 'Easter' } }), make: 'Toyota', model: 'Prado', mileage: 12000 },
    { ...car('003', { status: 'retired' }), make: 'Kia', model: 'Rio' },
    { ...car('004'), make: 'Ford', model: 'Transit' },
  ]
  const programmes = [{ id: 'p2', name: 'New Year', status: 'active' }, { id: 'p3', name: 'Retreat', status: 'planning' }, { id: 'old', name: 'Easter', status: 'completed' }]
  const papas = [{ id: 'ada', title: 'Pastor ', full_name: 'Ada Obi', program_id: 'p2' }, { id: 'ben', title: null, full_name: 'Ben Eze Jnr', program_id: 'p3' }]
  let access = { canManage: true, addToProgrammeIds: [] }, said = []
  let db = database({ cheetahs }), operations = null
  const box = tag => ({ children, className }) => h(tag, { className }, children)
  const imports = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@/lib/supabase/client': { createClient: () => ({ from: table => db.client.from(table), rpc: (...args) => db.client.rpc(...args) }) },
    '@/lib/notify': { notifyError: error => said.push(error.message), UserFacingError },
    sonner: { toast: { success: message => said.push(message), info: message => said.push(message), error: message => said.push(message) } },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/hooks/useUnitAccess': { useUnitAccess: () => access },
    '@/lib/use-programmes': { isOpenProgramme: p => p.status !== 'completed', useProgrammes: ({ openOnly } = {}) => ({ programmes: programmes.filter(p => !openOnly || p.status !== 'completed') }) },
    '@/lib/save-check': saveCheck, '@/lib/fleet-reuse': fleet, '@/lib/cheetah-name': cheetahNames,
    '@/lib/lagos-date': { formatLagosTime: () => '' },
    '@/components/cheetahs/FlowerChecklist': { __esModule: true, default: () => null, useTodaysFlowerLogs: () => ({}) },
    '@/components/cheetahs/CheetahPrerequisites': { __esModule: true, default: () => null },
    '@/components/cheetahs/next-call-sign': compile('components/cheetahs/next-call-sign.ts'),
    '@/components/tango/TangoOperations': { __esModule: true, default: props => { operations = props; return null } },
    '@/components/tango/DriversPanel': { useTangoDriverRoster: () => ({ data: [] }), lagosDate: () => '2027-01-01', driverShortBlocker: () => null, driverOptionLabel: () => '', rethrowDriverError: error => { throw error } },
    '@/components/ui/card': { Card: box('section'), CardHeader: box('div'), CardContent: box('div'), CardTitle: box('h3'), CardDescription: box('p') },
    '@/components/ui/button': { Button: ({ children, onClick, type = 'button', disabled, 'aria-label': label }) => h('button', { onClick, type, disabled, 'aria-label': label }, children) },
    '@/components/ui/badge': { Badge: box('span') },
    '@/components/ui/page-header': { PageHeader: ({ actions }) => h('header', null, actions) },
    '@/components/ui/stat-card': { StatCard: () => null, StatGrid: () => null },
    '@/components/ui/dialog': { Dialog: ({ open, children }) => (open ? h('div', { role: 'dialog' }, children) : null), DialogContent: box('div'), DialogHeader: box('div'), DialogTitle: box('h2'), DialogDescription: box('p'), DialogClose: ({ children }) => h('button', { type: 'button' }, children) },
    '@/components/ui/input': { Input: props => h('input', props) },
    '@/components/ui/label': { Label: ({ children, htmlFor }) => h('label', { htmlFor }, children) },
    '@/components/ui/textarea': { Textarea: props => h('textarea', props) },
    '@/components/ui/date-picker': { DatePicker: () => null },
    '@/components/ui/error-state': { ErrorState: () => null },
    '@/components/ui/list-state': { ListState: ({ isEmpty, empty, children }) => (isEmpty ? empty : children) },
    'framer-motion': { motion: { div: box('div') }, AnimatePresence: ({ children }) => children },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries: () => {} }),
      useQuery: options => {
        const [, which] = options.queryKey
        if (options.enabled === false) return { data: options.initialData }
        if (options.queryKey[0] === 'cheetah-papa-names') return { data: papas.filter(papa => which.includes(papa.id)) }
        if (options.queryKey[0] === 'cheetah-form-papas') return { data: papas.filter(papa => papa.program_id === which) }
        return { data: options.initialData }
      },
      useMutation: options => {
        const ref = React.useRef(options); ref.current = options
        return { isPending: false, mutate: async value => { try { const result = await ref.current.mutationFn(value); ref.current.onSuccess?.(result, value) } catch (error) { ref.current.onError?.(error) } } }
      },
    },
  }
  imports['@/lib/default-programme'] = compile('lib/default-programme.ts')
  imports['@/lib/use-default-programme'] = { useDefaultProgrammeId: () => null }
  imports['@/components/tango/FleetPicker'] = compile('components/tango/FleetPicker.tsx', imports)
  const Page = compile('app/(dashboard)/tango/CheetahsClient.tsx', imports, { window: dom.window, document }).default
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  let opened = 0
  const open = async (given = { canManage: true }, fleetNow = cheetahs) => {
    access = { addToProgrammeIds: [], ...given }; said = []; db = database({ cheetahs: fleetNow })
    await act(async () => root.render(h(Page, { key: opened += 1, initialCheetahs: fleetNow })))
    await act(async () => button('Add Cheetahs').click())
  }
  const dialog = () => document.querySelector('[role="dialog"]')
  const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label)
  const line = name => [...dialog().querySelectorAll('li')].find(node => node.textContent.includes(name))
  const set = (element, value) => act(async () => {
    const proto = element.tagName === 'SELECT' ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value)
    element.dispatchEvent(new dom.window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const fillNew = async plate => {
    for (const [id, value] of [['registration_number', plate], ['make', 'Kia'], ['model', 'Rio'], ['color', 'Red']]) await set(document.getElementById(id), value)
    await act(async () => button('Add Cheetah').click())
  }

  await t.test('two cars go onto the chosen programme in one save', async () => {
    await open()
    assert.equal(document.getElementById('fleet-picker-programme').value, '', 'two open programmes: the officer chooses')
    await set(document.getElementById('fleet-picker-programme'), 'p2')
    assert.match(line('CHEETAH-001').textContent, /Already added/)
    assert.match(line('CHEETAH-003').textContent, /Retired/)
    assert.match(line('CHEETAH-002').textContent, /Last on Easter/)
    assert.equal(line('CHEETAH-003').querySelector('input').disabled, true)
    await act(async () => line('CHEETAH-002').querySelector('input').click())
    await set(document.getElementById('fleet-picker-search'), 'abc004')
    assert.equal(dialog().querySelectorAll('li').length, 1)
    await act(async () => line('CHEETAH-004').querySelector('input').click())
    await act(async () => button('Add 2 Cheetahs').click())
    assert.deepEqual(plain(db.writes), [{ table: 'cheetahs', update: { program_id: 'p2' }, ids: ['002', '004'] }])
    assert.deepEqual(said, ['2 Cheetahs added to New Year.'])
    assert.equal(dialog(), null)
  })

  await t.test('a car on another open programme says so before it is moved', async () => {
    await open()
    await set(document.getElementById('fleet-picker-programme'), 'p3')
    assert.match(line('CHEETAH-001').textContent, /Now on New Year/)
    assert.equal(line('CHEETAH-001').querySelector('input').disabled, false)
  })

  await t.test('a new car keeps what was typed, and a plate on record is never saved twice', async () => {
    await open()
    await set(document.getElementById('fleet-picker-programme'), 'p3')
    await set(document.getElementById('fleet-picker-search'), 'KJA 900 BB')
    await act(async () => button('Create new Cheetah').click())
    assert.equal(document.getElementById('registration_number').value, 'KJA 900 BB')
    assert.equal(document.getElementById('program_id').value, 'p3')
    await fillNew('abc 002 xy')
    assert.match(said[0], /CHEETAH-002 already has the plate ABC-002-XY\..*tick it/)
    assert.equal(db.writes.length, 0)
    said = []
    await fillNew('ABC003XY')
    assert.match(said[0], /retired: edit it/)
    await fillNew('KJA 900 BB')
    assert.equal(db.writes.length, 1)
    assert.deepEqual(plain([db.writes[0].insert[0].call_sign, db.writes[0].insert[0].program_id]), ['CHEETAH-005', 'p3'])
  })

  await t.test('a Tango member uses cars again, on their own programme only, without writing the record', async () => {
    await open({ canManage: false, canAddRecords: true, addToProgrammeIds: ['p3', 'old'] })
    const choices = [...document.getElementById('fleet-picker-programme').options].map(option => option.value)
    assert.deepEqual(choices, ['', 'p3'], 'not the other open programme, nor one that is over')
    assert.equal(document.getElementById('fleet-picker-programme').value, 'p3')
    assert.match(line('CHEETAH-001').textContent, /Now on New Year/, 'still running, though they are not on it')
    await act(async () => line('CHEETAH-004').querySelector('input').click())
    await act(async () => button('Add 1 Cheetah').click())
    assert.deepEqual(plain(db.calls), [['tango_put_cheetahs_on_programme', { target_program: 'p3', target_cheetahs: ['004'] }]])
    assert.equal(db.writes.length, 0)
    assert.deepEqual(said, ['CHEETAH-004 added to Retreat.'])
    await open({ canManage: false, canAddRecords: true, addToProgrammeIds: ['p3'] })
    await act(async () => button('Create new Cheetah').click())
    await fillNew('ABC-003-XY')
    assert.match(said[0], /retired: ask the Tango head to set/)
  })

  await t.test('a programme\'s HOP who is not in Tango gets the same list, for the programme they head', async () => {
    await open({ canManage: false, canAddRecords: true, isProgrammeHop: true, addToProgrammeIds: ['p3'] })
    assert.deepEqual([...document.getElementById('fleet-picker-programme').options].map(option => option.value), ['', 'p3'])
    await act(async () => line('CHEETAH-004').querySelector('input').click())
    await act(async () => button('Add 1 Cheetah').click())
    assert.deepEqual(plain(db.calls), [['tango_put_cheetahs_on_programme', { target_program: 'p3', target_cheetahs: ['004'] }]])
    assert.equal(db.writes.length, 0)
    await open({ canManage: false, canAddRecords: true, isProgrammeHop: true, addToProgrammeIds: ['p3'] })
    await act(async () => button('Create new Cheetah').click())
    assert.deepEqual([...document.getElementById('program_id').options].map(option => option.value), ['', 'p3'], 'a new car joins their own programme only')
  })

  await t.test('only the registration number is required, and what is left empty is saved as empty', async () => {
    await open({ canManage: false, canAddRecords: true })
    assert.deepEqual([...dialog().querySelectorAll('[required]')].map(field => field.id), ['registration_number'])
    assert.deepEqual([...dialog().querySelectorAll('label')].filter(label => label.textContent.includes('*')).map(label => label.htmlFor), ['registration_number'])
    await set(document.getElementById('registration_number'), '   ')
    await act(async () => button('Add Cheetah').click())
    assert.deepEqual([said, db.writes.length], [['Enter the registration number'], 0])
    await set(document.getElementById('registration_number'), ' KJA 901 BB ')
    await act(async () => button('Add Cheetah').click())
    const { registration_number, reg_no, make, model, year, color, capacity, mileage, status } = db.writes[0].insert[0]
    assert.deepEqual(plain({ registration_number, reg_no, make, model, year, color, capacity, mileage, status }), {
      registration_number: 'KJA 901 BB', reg_no: 'KJA 901 BB', make: null, model: null, year: null, color: null, capacity: null, mileage: null, status: 'available',
    })
  })

  await t.test('the Papa comes after the programme, is one of its Papas, and is saved with the car', async () => {
    await open({ canManage: false, canAddRecords: true })
    const fields = [...dialog().querySelectorAll('select')].map(field => field.id)
    assert.equal(fields.indexOf('papa_id'), fields.indexOf('program_id') + 1)
    const papa = () => document.getElementById('papa_id'), choices = () => [...papa().options].map(option => option.textContent)
    assert.deepEqual([papa().disabled, choices()], [true, ['Choose a programme first']])
    await set(document.getElementById('registration_number'), 'KJA 902 BB')
    await set(document.getElementById('program_id'), 'p2')
    assert.deepEqual([papa().disabled, choices()], [false, ['Select Papa (optional)', 'All Music Ministers', 'Pastor Ada Obi']])
    await set(papa(), 'ada')
    await set(document.getElementById('program_id'), 'p3')
    assert.equal(papa().value, '', 'another programme, so nobody is chosen yet')
    await set(papa(), 'ben')
    await act(async () => button('Add Cheetah').click())
    const saved = db.writes[0].insert[0]
    assert.deepEqual(plain([saved.program_id, saved.papa_id, saved.call_sign]), ['p3', 'ben', 'CHEETAH-005'])
  })

  await t.test('the list and the picker show whose car it is, and an edit keeps the Papa', async () => {
    const his = { ...car('011', { program_id: 'p2', papa_id: 'ada' }), make: 'Lexus' }
    await open({ canManage: true }, [his])
    assert.match(document.getElementById('root').textContent, /CHEETAH-011 \(Obi\)/)
    assert.ok(line('CHEETAH-011 (Obi)'))
    await act(async () => document.querySelector('[aria-label="Edit CHEETAH-011"]').click())
    assert.equal(document.getElementById('papa_id').value, 'ada')
    await act(async () => button('Update Cheetah').click())
    assert.deepEqual(plain([db.writes[0].update.papa_id, 'call_sign' in db.writes[0].update, 'papa_name' in db.writes[0].update]), ['ada', false, false])
  })

  await t.test('a car for all the music ministers is saved as that, not as a Papa, and can be changed', async () => {
    await open({ canManage: false, canAddRecords: true })
    await set(document.getElementById('registration_number'), 'KJA 903 BB')
    await set(document.getElementById('program_id'), 'p2')
    await set(document.getElementById('papa_id'), 'music-ministers')
    await act(async () => button('Add Cheetah').click())
    assert.deepEqual(plain([db.writes[0].insert[0].papa_id, db.writes[0].insert[0].music_ministers_program_id]), [null, 'p2'])
    await open({ canManage: true }, [car('012', { program_id: 'p2', papa_id: null, music_ministers_program_id: 'p2' })])
    assert.ok(line('CHEETAH-012 (Music Ministers)'))
    await act(async () => document.querySelector('[aria-label="Edit CHEETAH-012"]').click())
    assert.equal(document.getElementById('papa_id').value, 'music-ministers')
    await set(document.getElementById('papa_id'), 'ada')
    await act(async () => button('Update Cheetah').click())
    assert.deepEqual(plain([db.writes[0].update.papa_id, db.writes[0].update.music_ministers_program_id]), ['ada', null])
  })

  await t.test('cars from a finished programme show by default, can be hidden, and can still be used again', async () => {
    const at = (id, name, status, rest) => car(id, { program_id: name, programs: { name, status }, ...rest })
    const all = [at('021', 'Easter', 'archived'), at('022', 'Lent', 'completed', { status: 'maintenance' }), at('023', 'New Year', 'active'), at('024', 'Retreat', 'planning'), car('025'), car('026', { program_id: 'p9', programs: null })]
    const onPage = () => all.map(one => one.call_sign).filter(name => document.querySelector(`[aria-label="Edit ${name}"]`))
    await open({ canManage: true }, all)
    assert.equal(onPage().length, 6, 'every Cheetah shows, whatever its programme')
    assert.equal(operations.listed.length, 6)
    assert.match(document.getElementById('root').textContent, /Programme: Easter/, 'the card says which programme it is from')
    await act(async () => button('Hide Cheetahs from finished programmes').click())
    assert.deepEqual(onPage(), ['CHEETAH-023', 'CHEETAH-024', 'CHEETAH-025', 'CHEETAH-026'])
    assert.deepEqual(operations.listed.map(one => one.id), ['023', '024', '025', '026'])
    assert.equal(operations.cheetahs.length, 6, 'past allocations still find their car')
    assert.ok(line('CHEETAH-021') && line('CHEETAH-022'), 'Add Cheetahs offers them')
    await act(async () => button('Show 2 from finished programmes').click())
    assert.equal(onPage().length, 6)
    await open({ canManage: true }, all.slice(0, 2))
    assert.equal(onPage().filter(name => /02[12]/.test(name)).length, 2)
    await act(async () => button('Hide Cheetahs from finished programmes').click())
    assert.match(document.getElementById('root').textContent, /No Cheetahs on a current programme/)
    await open({ canManage: true }, all.slice(2))
    assert.doesNotMatch(document.getElementById('root').textContent, /finished programmes/, 'nothing hidden, nothing to say')
  })

  await t.test('a car with only a plate reads cleanly in the list and can be edited', async () => {
    const bare = { ...car('009'), make: null, model: null, year: null, color: null, capacity: null }
    const full = { ...car('010'), make: 'Toyota', model: 'Prado', year: 2023, color: 'Black', capacity: 4 }
    await open({ canManage: true }, [bare, full])
    const page = document.getElementById('root').textContent
    assert.doesNotMatch(page, /null|\(\)|Capacity:\s+passengers/)
    assert.match(page, /Toyota Prado \(2023\) • ABC-010-XY/)
    assert.match(page, /Black • Capacity: 4 passengers/)
    await open({ canManage: true }, [bare, full])
    await act(async () => document.querySelector('[aria-label="Edit CHEETAH-009"]').click())
    await set(document.getElementById('year'), '2024')
    await act(async () => button('Update Cheetah').click())
    assert.deepEqual(plain([db.writes[0].update.make, db.writes[0].update.year, db.writes[0].update.capacity]), [null, 2024, null])
  })

  await t.test('a member who may only add goes straight to the form', async () => {
    await open({ canManage: false, canAddRecords: true })
    assert.ok(document.getElementById('registration_number'))
    await fillNew('ABC-002-XY')
    assert.match(said[0], /Ask the Tango head/)
    assert.equal(db.writes.length, 0)
  })
})
