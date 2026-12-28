const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const PROGRAMMES = [
  { id: 'retreat', name: 'Retreat', description: null, theatre_id: null, start_date: '2026-12-28', end_date: null, status: 'active', created_at: '2026-12-01', hop_user_id: 'hope', theatres: null },
  { id: 'crusade', name: 'Crusade', description: null, theatre_id: null, start_date: '2026-12-29', end_date: null, status: 'planning', created_at: '2026-12-01', hop_user_id: null, theatres: null },
  { id: 'closed', name: 'Closed', description: null, theatre_id: null, start_date: '2026-11-01', end_date: null, status: 'completed', created_at: '2026-11-01', hop_user_id: 'hope', theatres: null },
]

async function open(t, user) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/programs', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), query = require('@tanstack/react-query')
  const h = React.createElement, writes = [], errors = []
  const db = { from: table => {
    const chain = { select: () => chain, order: () => chain, eq: () => chain, in: () => chain,
      insert: rows => { writes.push(['insert', { ...rows[0] }]); return chain }, update: row => { writes.push(['update', { ...row }]); return chain },
      then: (resolve, reject) => Promise.resolve({ error: null, data: table === 'programs' ? PROGRAMMES : table === 'users' ? [{ id: 'hope', full_name: 'Hope Ade' }] : [] }).then(resolve, reject) }
    return chain
  } }
  const plain = tag => ({ children, onSelect, variant, size, asChild, ...props }) => h(tag, onSelect ? { ...props, type: 'button', onClick: onSelect } : props, children)
  const pass = ({ children }) => h(React.Fragment, null, children)
  const passAll = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : pass })
  const imports = {
    'framer-motion': { motion: { div: ({ children }) => h('div', null, children) }, AnimatePresence: pass },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    sonner: { toast: { success() {}, error: message => errors.push(message) } },
    '@tanstack/react-query': query,
    '@/lib/supabase/client': { createClient: () => db },
    '@/lib/notify': { notifyError: error => errors.push(error.message), databaseRefusal: () => null, UserFacingError: Error },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user }) },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription'].map(name => [name, pass])), DialogClose: plain('button'), Dialog: ({ open: shown, children }) => shown ? h('div', { role: 'dialog' }, children) : null },
    '@/components/ui/select': passAll,
    '@/components/ui/card': passAll,
    '@/components/ui/page-header': { PageHeader: ({ actions }) => h('header', null, actions) },
    '@/components/ui/badge': { Badge: pass },
    '@/components/ui/error-state': { ErrorState: () => null },
    '@/components/ui/button': { Button: plain('button') },
    '@/components/ui/input': { Input: plain('input') },
    '@/components/ui/textarea': { Textarea: plain('textarea') },
    '@/components/ui/label': { Label: plain('label') },
    '@/components/ui/dropdown-menu': { ...Object.fromEntries(['DropdownMenu', 'DropdownMenuContent', 'DropdownMenuTrigger'].map(name => [name, pass])), DropdownMenuSeparator: () => null, DropdownMenuItem: plain('button') },
    '@/components/programs/ProgramExport': { __esModule: true, default: () => null, canExportProgram: () => false },
    '@/components/programs/ProgramSchedule': () => null,
    '@/components/programs/AddProgramOfficersDialog': { AddProgramOfficersDialog: () => null },
    '@/components/missions/MissionAvailability': { RequestAvailabilityButton: () => null, AvailabilityRosterButton: () => null },
  }
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: mod, exports: mod.exports, console, document, window: dom.window,
      fetch: async url => ({ ok: true, json: async () => url === '/api/officers/list' ? { officers: ['Hope Ade', 'Tolu Bello'].map(name => ({ id: name.split(' ')[0].toLowerCase(), full_name: name, role: 'viewer', is_active: true, activation_status: 'active' })) } : {} }),
      require: name => name in imports ? imports[name] : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : require(name),
    })
    cache.set(file, mod.exports)
    return mod.exports
  }
  const Page = load('app/(dashboard)/programs/ProgramsClient.tsx').default
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount()); client.clear(); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 5)) })
  await act(async () => root.render(h(query.QueryClientProvider, { client }, h(Page, { initialPrograms: PROGRAMMES, initialTheatres: [] }))))
  await settle()
  const buttons = label => [...document.querySelectorAll('button')].filter(node => (node.getAttribute('aria-label') ?? node.textContent.trim()) === label)
  return {
    writes, errors, buttons, text: () => document.body.textContent, form: () => document.querySelector('form').textContent,
    click: async label => { assert.ok(buttons(label)[0], `button "${label}"`); await act(async () => buttons(label)[0].click()); await settle() },
    pick: async name => { const row = [...document.querySelectorAll('[role=checkbox]')].find(node => node.textContent.includes(name)); assert.ok(row, name); await act(async () => row.click()) },
    /** Tapping a row opens its panel, where the programme's own actions are. */
    row: async name => { const node = [...document.querySelectorAll('li > button')].find(button => button.textContent.includes(name)); assert.ok(node, name); await act(async () => node.click()); await settle() },
    submit: async () => { await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))); await settle() },
  }
}

test('an administrator chooses the HOP when creating a programme, and changes or removes them when editing', { skip: !JSDOM }, async t => {
  const page = await open(t, { id: 'boss', role: 'admin', has_admin_access: false })
  assert.match(page.text(), /HOP: Hope Ade/, 'shown on the programme row')
  await page.click('Add programme')
  assert.match(page.text(), /No HOP chosen/)
  await page.click('Choose HOP'); await page.pick('Tolu Bello')
  await page.submit()
  assert.equal(page.writes.at(-1)[0], 'insert'); assert.equal(page.writes.at(-1)[1].hop_user_id, 'tolu')

  await page.row('Retreat')
  await page.click('Edit Retreat')
  await page.submit()
  assert.ok(!('hop_user_id' in page.writes.at(-1)[1]), 'an unchanged HOP is not sent')
  await page.click('Edit Retreat'); await page.click('Change HOP'); await page.pick('Tolu Bello'); await page.submit()
  assert.equal(page.writes.at(-1)[1].hop_user_id, 'tolu')
  await page.click('Edit Retreat'); await page.click('Remove HOP'); await page.submit()
  assert.equal(page.writes.at(-1)[1].hop_user_id, null)
  await page.click('Add programme')
  assert.match(page.text(), /No HOP chosen/, 'the last choice is not carried over')
  assert.deepEqual(page.errors, [])
})

test('the HOP can edit their own open programme, and is not offered the HOP choice, deleting or other programmes', { skip: !JSDOM }, async t => {
  const page = await open(t, { id: 'hope', role: 'viewer', has_admin_access: false })
  assert.match(page.text(), /Hope Ade \(you\)/)
  const refused = () => { for (const label of ['Edit Crusade', 'Edit Closed', 'Delete Retreat', 'Delete Crusade', 'Delete Closed', 'Delete programme', 'Add programme', 'Archive']) assert.equal(page.buttons(label).length, 0, label) }
  await page.click('Show all programmes')
  for (const name of ['Crusade', 'Closed']) { await page.row(name); refused(); assert.equal(page.buttons('Schedule').length, 1, 'he can read it'); assert.equal(page.buttons('Add officers').length, 0) }
  await page.row('Retreat'); refused()
  assert.equal(page.buttons('Edit Retreat').length, 1)
  assert.ok(page.buttons('Add officers').length > 0)
  await page.click('Edit Retreat')
  assert.doesNotMatch(page.form(), /Head of Operations \(HOP\)|Archived/)
  await page.submit()
  assert.equal(page.writes.at(-1)[0], 'update'); assert.ok(!('hop_user_id' in page.writes.at(-1)[1]))
})

test('Command creates programmes without choosing the HOP; other officers only read', { skip: !JSDOM }, async t => {
  await t.test('Head of Command', async s => {
    const page = await open(s, { id: 'hoc', role: 'head_of_command', has_admin_access: false })
    await page.click('Add programme')
    assert.equal(page.buttons('Choose HOP').length, 0)
  })
  await t.test('ordinary officer', async s => {
    const page = await open(s, { id: 'someone', role: 'viewer', has_admin_access: false })
    await page.row('Retreat')
    for (const label of ['Edit Retreat', 'Add officers', 'Add programme']) assert.equal(page.buttons(label).length, 0, label)
  })
})

test('server routes ask the database whether the caller is the HOP, for the programme named in the request', async () => {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/programme-head.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: mod, exports: mod.exports })
  const { callerHeadsProgramme, callerHeadsJourneyProgramme, isProgrammeHead } = mod.exports
  const client = answer => ({ rpc: async () => answer })
  assert.equal(await callerHeadsProgramme(client({ data: true, error: null }), 'p'), true)
  // A database without the function, any other failure and a missing id all mean no.
  for (const answer of [{ data: null, error: { code: 'PGRST202' } }, { data: true, error: {} }, { data: false, error: null }, { data: 'true', error: null }]) {
    assert.equal(await callerHeadsProgramme(client(answer), 'p'), false); assert.equal(await callerHeadsJourneyProgramme(client(answer), 'j'), false)
  }
  for (const missing of [undefined, null, '', ['p'], {}]) assert.equal(await callerHeadsProgramme(client({ data: true, error: null }), missing), false)
  assert.equal(isProgrammeHead({ hop_user_id: null, status: 'active' }, null), false)
  assert.equal(isProgrammeHead({ status: 'active' }, undefined), false)

  const source = file => fs.readFileSync(file, 'utf8')
  assert.match(source('app/api/admin/bulk-assign-program/route.ts'), /callerHeadsProgramme\(supabase, program_id\)/)
  assert.match(source('app/api/missions/request-availability/route.ts'), /callerHeadsProgramme\(supabase, program_id\)/)
  assert.equal((source('app/api/journey-duty-officers/route.ts').match(/callerHeadsJourneyProgramme\(supabase, journey_?[iI]d\)/g) || []).length, 2)
  // The HOP hears about journeys on their programme with leadership.
  assert.match(source('app/api/journeys/notify/route.ts'), /programme\?\.hop_user_id \? \[programme\.hop_user_id\] : \[\]/)
  // Deleting a programme stays with leadership.
  assert.doesNotMatch(source('app/api/programs/[id]/route.ts'), /callerHeadsProgramme|hop_user_id/)
})
