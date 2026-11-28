const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, { module: mod, exports: mod.exports, console: { warn() {}, error() {} }, require: name => name in imports ? imports[name] : require(name) })
  return mod.exports
}
const read = file => fs.readFileSync(file, 'utf8')
const plain = value => JSON.parse(JSON.stringify(value))

const lib = load('lib/officer-participation.ts')
const TODAY = '2027-06-15'
const wofbec = { id: 'wofbec27', name: 'WOFBEC 2027', start_date: '2026-12-31', end_date: '2027-01-11', status: 'completed' }
const easter = { id: 'easter27', name: 'Easter Retreat', start_date: '2027-03-26', end_date: null, status: 'completed' }
const mens = { id: 'mens27', name: 'Mens Conference 2027', start_date: '2027-11-13', end_date: '2027-11-13', status: 'planning' }
const old = { id: 'mens26', name: 'Mens Conference Nov. 2026', start_date: '2026-11-09', end_date: '2026-11-24', status: 'active' }
const next = { id: 'wofbec28', name: 'WOFBEC 2028', start_date: '2027-12-31', end_date: '2028-01-10', status: 'planning' }
const programs = [mens, easter, old, next, wofbec]
const officer = (id, full_name, extra = {}) => ({ id, full_name, role: 'viewer', oscar: 'Alpha Oscar', team: null, photo_url: null, is_active: true, ...extra })

test('who may open participation: admins, the executive and the Head of Command', () => {
  for (const role of ['super_admin', 'admin', 'dev_admin', 'captain', 'vice_captain', 'head_of_command']) assert.equal(lib.canViewOfficerParticipation(role), true, role)
  for (const role of ['command', 'head_of_operations', 'head_alpha_oscar', 'delta_oscar', 'viewer', null, undefined]) assert.equal(lib.canViewOfficerParticipation(role), false, String(role))
  assert.equal(lib.canViewOfficerParticipation('tango_oscar', true), true, 'the admin grant admits')
})

test('counting starts with WOFBEC 2027 and only for programmes that have opened', () => {
  const held = lib.selectPrograms(programs, TODAY)
  assert.deepEqual(held.map(p => p.id), ['wofbec27', 'easter27'], 'oldest first; the Nov 2026 programme and unopened ones are left out')
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { includeUpcoming: true }).map(p => p.id), ['wofbec27', 'easter27', 'mens27', 'wofbec28'])
  // The opening day itself counts.
  assert.deepEqual(lib.selectPrograms(programs, '2026-12-31').map(p => p.id), ['wofbec27'])
  assert.deepEqual(lib.selectPrograms(programs, '2026-12-30').map(p => p.id), [])
})

test('a programme belongs to the year it ends in; a date range matches on overlap', () => {
  assert.equal(lib.programYear(wofbec), 2027)
  assert.equal(lib.programYear(easter), 2027, 'a one-day programme uses its start date')
  assert.equal(lib.programYear(next), 2028)
  const all = { includeUpcoming: true }
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { ...all, year: 2027 }).map(p => p.id), ['wofbec27', 'easter27', 'mens27'])
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { ...all, year: 2028 }).map(p => p.id), ['wofbec28'])
  assert.deepEqual(plain(lib.participationYears(programs, TODAY)), [2027])
  assert.deepEqual(plain(lib.participationYears(programs, TODAY, true)), [2028, 2027])
  // Overlap: WOFBEC 2027 runs to 11 Jan, so a range starting 5 Jan still includes it.
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { from: '2027-01-05', to: '2027-03-25' }).map(p => p.id), ['wofbec27'])
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { from: '2027-01-12', to: '2027-03-26' }).map(p => p.id), ['easter27'])
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { from: '2027-01-12' }).map(p => p.id), ['easter27'])
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { to: '2027-01-01' }).map(p => p.id), ['wofbec27'])
  assert.deepEqual(lib.selectPrograms(programs, TODAY, { programId: 'easter27' }).map(p => p.id), ['easter27'])
})

test('the four sources merge into one record per officer per programme', () => {
  const records = lib.buildParticipationRecords({
    roster: [
      { user_id: 'ada', program_id: 'wofbec27', title: 'Team Lead - Alpha' },
      { user_id: 'ada', program_id: 'wofbec27', title: 'Alpha Oscar' },
      { user_id: 'ben', program_id: 'wofbec27', title: null },
      { user_id: null, program_id: 'wofbec27', title: 'Ghost' },
    ],
    duty: [
      { user_id: 'ada', program_id: 'wofbec27' }, { user_id: 'ada', program_id: 'wofbec27' },
      { user_id: 'cy', program_id: 'easter27' }, { user_id: 'cy', program_id: null },
    ],
    unitWork: [
      { user_id: 'dee', program_id: 'easter27', unit: 'Tango' }, { user_id: 'dee', program_id: 'easter27', unit: 'Tango' },
      { user_id: 'dee', program_id: 'easter27', unit: 'Victor' }, { user_id: 'eve', program_id: 'easter27', unit: null },
    ],
    denShifts: [{ user_id: 'ada', program_id: 'wofbec27' }, { user_id: 'fay', program_id: 'wofbec27' }],
  })
  const of = (user, program) => plain(records.find(r => r.user_id === user && r.program_id === program))
  assert.equal(records.length, 6)
  assert.deepEqual(of('ada', 'wofbec27'), { user_id: 'ada', program_id: 'wofbec27', rostered_as: 'Team Lead - Alpha', duty_journeys: 2, unit_work: [], den_shifts: 1 })
  assert.equal(of('ben', 'wofbec27').rostered_as, 'Protocol Officer')
  assert.deepEqual(of('dee', 'easter27').unit_work, ['Tango', 'Victor'])
  assert.deepEqual(of('eve', 'easter27').unit_work, ['Unit'], 'a grant with no readable unit still counts')
  assert.deepEqual(plain(lib.describeParticipation(of('ada', 'wofbec27'))), ['On the roster as Team Lead - Alpha', 'Duty officer on 2 journeys', '1 Den shift'])
  assert.deepEqual(plain(lib.describeParticipation(of('dee', 'easter27'))), ['Tango programme team', 'Victor programme team'])
  assert.deepEqual(plain(lib.describeParticipation(of('cy', 'easter27'))), ['Duty officer on 1 journey'])
})

test('one row per officer, most programmes first, with those who took part in none', () => {
  const officers = [officer('zed', 'Zed None'), officer('ada', 'Ada Two'), officer('ben', 'Ben One'), officer('abe', 'Abe One')]
  const records = lib.buildParticipationRecords({
    roster: [
      { user_id: 'ada', program_id: 'wofbec27', title: 'Alpha Oscar' }, { user_id: 'ada', program_id: 'easter27', title: 'Alpha Oscar' },
      { user_id: 'ben', program_id: 'easter27', title: 'Tango Oscar' }, { user_id: 'abe', program_id: 'wofbec27', title: 'Tango Oscar' },
      // Outside the selected programmes: must not be counted.
      { user_id: 'zed', program_id: 'mens26', title: 'Alpha Oscar' }, { user_id: 'zed', program_id: 'wofbec28', title: 'Alpha Oscar' },
    ],
  })
  const selected = lib.selectPrograms(programs, TODAY)
  const rows = lib.summariseParticipation(officers, selected, records)
  assert.deepEqual(rows.map(r => [r.officer.id, r.count]), [['ada', 2], ['abe', 1], ['ben', 1], ['zed', 0]])
  assert.deepEqual(rows[0].entries.map(e => e.program.id), ['wofbec27', 'easter27'])
  assert.deepEqual(plain(lib.programHeadcounts(selected, rows).map(h => [h.program.id, h.officers])), [['wofbec27', 2], ['easter27', 2]])

  const csv = lib.participationCsv(selected, rows).split('\n')
  assert.equal(csv[0], 'Officer,Oscar,Team,Programmes,WOFBEC 2027,Easter Retreat')
  assert.equal(csv[1], 'Ada Two,Alpha Oscar,,2,On the roster as Alpha Oscar,On the roster as Alpha Oscar')
  assert.equal(csv[4], 'Zed None,Alpha Oscar,,0,,')
  // Spreadsheet formulas and commas in names are neutralised.
  const risky = lib.participationCsv(selected, lib.summariseParticipation([officer('x', '=HYPERLINK("a"), Jr')], selected, []))
  assert.ok(risky.split('\n')[1].startsWith('"\'=HYPERLINK(""a""), Jr",'))
})

test('the API route checks the caller, hides contact details and reads the roster as required', () => {
  const route = read('app/api/officers/participation/route.ts')
  assert.ok(route.includes("if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })"))
  assert.ok(route.includes("caller.activation_status !== 'active' || caller.is_active === false"))
  assert.ok(route.includes('if (!canViewOfficerParticipation(caller.role, caller.has_admin_access))'))
  // The caller is checked before the service-role client is created.
  assert.ok(route.indexOf('canViewOfficerParticipation(caller.role') < route.indexOf('createAdminClient()'))
  const selected = route.match(/\.from\('users'\)\s+\.select\('([^']+)'\)\s+\.eq\('is_directory_hidden', false\)/)
  assert.ok(selected, 'officers are read without hidden profiles')
  for (const column of ['phone', 'date_of_birth', 'address', 'gender', 'state']) assert.ok(!selected[1].split(/,\s*/).includes(column), column)
  assert.ok(route.includes(".gte('start_date', PARTICIPATION_START)"))
  assert.match(route, /\.from\('title_assignments'\)[\s\S]*?\.eq\('is_active', true\)/)
  assert.ok(route.includes("row.status === 'rejected'"))
  assert.ok(route.includes(".is('revoked_at', null)"))
  assert.doesNotMatch(route, /\.(insert|update|delete|upsert)\(/, 'the route never writes')
})

test('the Officers page admits the Head of Command to participation only', () => {
  const page = read('app/(dashboard)/officers/page.tsx')
  const gate = page.indexOf('canViewOfficerParticipation(caller.role, caller.has_admin_access)) return <OfficerParticipationPage />')
  assert.ok(gate > 0)
  assert.ok(gate < page.indexOf('const { data: initialOfficers'), 'the directory with contact details is not read for them')
  const client = read('app/(dashboard)/officers/OfficersClient.tsx')
  assert.ok(client.includes('{canManageOfficers && <TabsTrigger value="participation">Participation</TabsTrigger>}'))
  assert.match(client, /<TabsContent value="participation"[^>]*>\s*<OfficerParticipation \/>/)
})

test('a completed or archived programme leaves My Operations at once', () => {
  const hook = read('hooks/useMyOperations.ts')
  const rule = hook.match(/export function isOpenProgramStatus[\s\S]*?\n}/)
  assert.ok(rule, 'the rule is exported')
  const isOpenProgramStatus = new Function(`${ts.transpileModule(rule[0].replace('export ', ''), {}).outputText}; return isOpenProgramStatus`)()
  for (const status of ['planning', 'active', null, undefined]) assert.equal(isOpenProgramStatus(status), true, String(status))
  for (const status of ['completed', 'archived']) assert.equal(isOpenProgramStatus(status), false, status)
  // Both ways a programme reaches the page are filtered, and so are its journeys.
  assert.equal((hook.match(/!programIds\.has\(p\.id\) && isOpenProgramStatus\(p\.status\)/g) || []).length, 2)
  assert.ok(hook.includes('closed.has(j.program_id)'))
  // A status change reloads the page without the officer refreshing.
  assert.ok(hook.includes("{ event: 'UPDATE', schema: 'public', table: 'programs' }, scheduleReload"))
})

// ───────────────────────── the screen, rendered ─────────────────────────

const path = require('node:path')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

function compileTsx(file, imports, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require: name => (name in imports ? imports[name] : require(name)), console, setTimeout, clearTimeout, URL, Blob, ...globals })
  return mod.exports
}

async function renderParticipation(t, respond) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/officers?tab=participation', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'Node', 'CustomEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity } } })
  const requests = []
  const fetch = async url => { requests.push(url); const { status = 200, body } = respond(); return { ok: status < 400, status, json: async () => body } }
  const selectAPI = {
    Select: ({ children, value, onValueChange }) => {
      const trigger = React.Children.toArray(children).find(entry => entry.type === selectAPI.SelectTrigger)
      return React.createElement('select', { id: trigger?.props.id, value: value ?? '', onChange: event => onValueChange(event.target.value) }, children)
    },
    SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }) => children,
    SelectItem: ({ children, value }) => React.createElement('option', { value }, children),
  }
  const cache = new Map()
  const imports = new Proxy({}, {
    has: () => true,
    get(_, name) {
      if (name === '@/components/ui/select') return selectAPI
      if (name === '@/components/ui/switch') return { Switch: ({ id, checked, onCheckedChange }) => React.createElement('input', { id, type: 'checkbox', role: 'switch', checked, onChange: event => onCheckedChange(event.target.checked) }) }
      if (name === '@/lib/notify') return { UserFacingError: class extends Error {} }
      if (typeof name === 'string' && name.startsWith('@/')) {
        const base = name.slice(2)
        const file = [base + '.tsx', base + '.ts'].find(candidate => fs.existsSync(candidate))
        if (!cache.has(file)) cache.set(file, compileTsx(file, imports))
        return cache.get(file)
      }
      return require(name)
    },
  })
  const { OfficerParticipation } = compileTsx('components/officers/OfficerParticipation.tsx', imports, { fetch })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount()); queryClient.clear(); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0)) })
  await act(async () => root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(OfficerParticipation))))
  await settle()
  const choose = async (id, value) => { const node = document.getElementById(id); await act(async () => { node.value = value; node.dispatchEvent(new dom.window.Event('change', { bubbles: true })) }); await settle() }
  const type = async (label, value) => {
    const node = document.querySelector('input[aria-label="' + label + '"]')
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(node, value); node.dispatchEvent(new dom.window.Event('input', { bubbles: true })) }); await settle()
  }
  const click = async node => { await act(async () => node.click()); await settle() }
  const button = label => [...document.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label || node.textContent.trim() === label || node.textContent.includes(label))
  const officerNames = () => [...document.querySelectorAll('ul[aria-label="Officers and the programmes they took part in"] > li > button')].map(node => node.textContent)
  return { requests, choose, type, click, button, officerNames, text: () => document.body.textContent, document }
}

const sample = () => ({
  since: '2026-12-31', today: TODAY,
  programs: [wofbec, easter, mens],
  officers: [
    officer('ada', 'Ada Two'), officer('ben', 'Ben One', { oscar: 'Tango Oscar' }), officer('zed', 'Zed None'),
    officer('old', 'Old Hand', { is_active: false }), officer('gone', 'Gone Quiet', { is_active: false }),
  ],
  records: plain(lib.buildParticipationRecords({
    roster: [
      { user_id: 'ada', program_id: 'wofbec27', title: 'Team Lead - Alpha' }, { user_id: 'ada', program_id: 'easter27', title: 'Alpha Oscar' },
      { user_id: 'ben', program_id: 'easter27', title: 'Tango Oscar' }, { user_id: 'old', program_id: 'wofbec27', title: 'Alpha Oscar' },
      { user_id: 'zed', program_id: 'mens27', title: 'Alpha Oscar' },
    ],
    duty: [{ user_id: 'ada', program_id: 'wofbec27' }, { user_id: 'ada', program_id: 'wofbec27' }],
  })),
})

test('participation screen: counts opened programmes per officer and explains each one', { skip: !JSDOM }, async t => {
  const ui = await renderParticipation(t, () => ({ body: sample() }))
  assert.deepEqual(ui.requests, ['/api/officers/participation'])
  const rows = ui.officerNames()
  // Most programmes first; a deactivated officer is listed only if they took part.
  assert.equal(rows.length, 4)
  assert.match(rows[0], /Ada Two.*2programmes/)
  assert.match(rows[1], /Ben One.*1programme/)
  assert.match(rows[2], /Old Hand.*Deactivated.*1programme/)
  assert.match(rows[3], /Zed None.*0programmes/)
  assert.ok(!ui.text().includes('Gone Quiet'))
  // The planned programme is not counted until it opens.
  assert.ok(!ui.text().includes('Mens Conference 2027'))
  assert.ok(ui.text().includes('WOFBEC 2027'))
  assert.ok(ui.text().includes('2 officers'), 'each programme shows its turnout')

  await ui.click(ui.button('Ada Two'))
  assert.ok(ui.text().includes('On the roster as Team Lead - Alpha · Duty officer on 2 journeys'))
  assert.ok(ui.text().includes('31 Dec 2026 – 11 Jan 2027'))
  assert.equal(ui.button('Zed None').disabled, true, 'nothing to expand for an officer with no programmes')
})

test('participation screen: programme, unit, search and planned-programme filters', { skip: !JSDOM }, async t => {
  const ui = await renderParticipation(t, () => ({ body: sample() }))
  await ui.choose('participation-program', 'wofbec27')
  assert.match(ui.officerNames()[0], /Ada Two.*1programme/)
  assert.match(ui.officerNames().join('|'), /Ben One.*0programmes/)
  await ui.choose('participation-program', 'all')

  await ui.choose('participation-unit', 'Tango Oscar')
  assert.equal(ui.officerNames().length, 1)
  assert.match(ui.officerNames()[0], /Ben One/)
  await ui.choose('participation-unit', 'all')

  await ui.type('Search officers by name', 'zed')
  assert.equal(ui.officerNames().length, 1)
  await ui.type('Search officers by name', '')

  await ui.choose('participation-sort', 'name')
  assert.match(ui.officerNames()[0], /Ada Two/)
  await ui.choose('participation-sort', 'fewest')
  assert.match(ui.officerNames()[0], /Zed None/)
  await ui.choose('participation-sort', 'most')

  // Planned programmes are opt-in, and then count.
  await ui.click(ui.document.getElementById('participation-upcoming'))
  assert.ok(ui.text().includes('Mens Conference 2027'))
  assert.ok(ui.text().includes('not yet opened'))
  assert.match(ui.officerNames().join('|'), /Zed None.*1programme/)

  await ui.choose('participation-period', 'custom')
  const from = ui.document.getElementById('participation-from'), to = ui.document.getElementById('participation-to')
  assert.ok(from && to, 'the date range appears')
  assert.equal(from.min, '2026-12-31', 'the range cannot start before counting begins')
})

test('participation screen: before the first programme opens it offers the planned roster', { skip: !JSDOM }, async t => {
  const before = { ...sample(), today: '2026-11-29', programs: [wofbec] }
  const ui = await renderParticipation(t, () => ({ body: before }))
  assert.ok(ui.text().includes('Nothing to count yet'))
  assert.ok(ui.text().includes('One programme is planned'))
  await ui.click(ui.button('Show planned programmes'))
  assert.ok(ui.text().includes('WOFBEC 2027'))
  assert.match(ui.officerNames()[0], /Ada Two.*1programme/)
})

test('participation screen: a refused or failed load says so and lists nobody', { skip: !JSDOM }, async t => {
  const refused = await renderParticipation(t, () => ({ status: 403, body: { error: 'Forbidden: leadership access required' } }))
  assert.ok(refused.text().includes('Participation could not be loaded'))
  assert.equal(refused.officerNames().length, 0)
})
