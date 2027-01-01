const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const plain = value => JSON.parse(JSON.stringify(value))

/** Loads a source file and everything it imports from the app, with `imports` standing in for the rest. */
function loader(imports = {}, globals = {}) {
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: mod, exports: mod.exports, console, URL, ...globals,
      require: name => name in imports ? imports[name] : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : require(name),
    })
    cache.set(file, mod.exports)
    return mod.exports
  }
  return load
}
const music = loader()('lib/music-ministers.ts')

test('the mark is asked for, and the page still works on a database without it', async () => {
  assert.equal(music.papaColumns(true), `${music.papaColumns(false)}, is_music_minister`)
  assert.doesNotMatch(music.papaColumns(true), /passport/)
  const run = answers => { const asked = []; return [asked, hasMark => { asked.push(hasMark); return Promise.resolve(answers[asked.length - 1]) }] }

  const [once, ready] = run([{ data: ['a'], error: null }])
  assert.deepEqual((await music.withMusicMinisterMark(ready)).data, ['a']); assert.deepEqual(once, [true])

  for (const error of [{ code: '42703', message: 'column papas.is_music_minister does not exist' }, { code: 'PGRST204', message: "Could not find the 'is_music_minister' column of 'papas' in the schema cache" }]) {
    const [twice, before] = run([{ data: null, error }, { data: ['b'], error: null }])
    assert.deepEqual((await music.withMusicMinisterMark(before)).data, ['b']); assert.deepEqual(twice, [true, false])
  }
  // Any other refusal is the answer: nothing is tried again.
  for (const error of [{ code: '42703', message: 'column papas.other does not exist' }, { code: '42501', message: 'is_music_minister: permission denied' }]) {
    const [asked, refused] = run([{ data: null, error }])
    assert.equal((await music.withMusicMinisterMark(refused)).error, error); assert.deepEqual(asked, [true])
  }
})

async function mount(t, build, imports = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
  const tag = name => ({ children, pending, variant, size, asChild, ...props }) => h(name, { ...props, disabled: props.disabled || pending }, children)
  const pass = ({ children }) => h(React.Fragment, null, children)
  const load = loader({
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') },
    '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(name => [name, pass])), DialogClose: tag('button'), Dialog: ({ open, children }) => open ? h('div', { role: 'dialog' }, children) : null },
    ...imports,
  }, { document: dom.window.document, window: dom.window })
  const root = createRoot(dom.window.document.getElementById('root'))
  const show = async element => act(async () => root.render(element))
  t.after(async () => {
    await act(async () => root.unmount()); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  await show(build(h, load))
  const doc = dom.window.document
  const find = label => [...doc.querySelectorAll('button, input, textarea, select')].find(node => (node.getAttribute('aria-label') ?? node.textContent.trim()) === label)
  return {
    doc, h, load, show, find, text: () => doc.body.textContent,
    click: async label => { assert.ok(find(label), label); await act(async () => find(label).click()) },
    set: async (node, value) => act(async () => {
      const type = { INPUT: 'HTMLInputElement', TEXTAREA: 'HTMLTextAreaElement', SELECT: 'HTMLSelectElement' }[node.tagName]
      Object.getOwnPropertyDescriptor(dom.window[type].prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    }),
    submit: async () => act(async () => doc.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))),
  }
}

test('several journeys for one Papa are told apart by where they go', { skip: !JSDOM }, async t => {
  const journey = (id, papa_id, full_name, origin, destination) => ({ id, papa_id, status: 'planned', origin, destination, papas: { full_name, title: 'Pastor' }, duty_officers: [] })
  const page = await mount(t, (h, load) => h(load('components/operations/MissionStrip.tsx').default, {
    selectedId: 'a', onSelect() {}, currentUserId: 'me',
    journeys: [journey('a', 'grace', 'Grace', 'Eagle Square', 'Nest'), journey('b', 'grace', 'Grace', 'Nest', 'Theatre'), journey('c', 'john', 'John', 'Nest', 'Eagle Square')],
  }))
  const chips = [...page.doc.querySelectorAll('button[aria-pressed]')].map(node => node.textContent)
  assert.match(chips[0], /Grace.*Eagle Square → Nest/); assert.match(chips[1], /Grace.*Nest → Theatre/)
  assert.doesNotMatch(chips[2], /→/, 'one journey needs no route')
})

test('finishing at Eagle Square: the officer is told what each answer leads to', { skip: !JSDOM }, async t => {
  const sent = []
  const dialog = (h, load, papaName) => h(load('components/operations/DutyCompletionDialog.tsx').DutyCompletionDialog, {
    open: true, onOpenChange() {}, papaName, hasPapa: true, reasons: load('lib/duty-workflow.ts').dutyCompletionReasons({ destination: 'Eagle Square' }), onConfirm: async reason => { sent.push(reason); return false },
  })
  const page = await mount(t, (h, load) => dialog(h, load, 'Pastor Grace'))
  const choose = async index => { await require('react').act(async () => page.doc.querySelectorAll('input[type=radio]')[index].click()) }
  assert.deepEqual([...page.doc.querySelectorAll('input[type=radio]')].map(node => node.value), ['flight_departed', 'flight_onward'])
  assert.equal(page.find('Complete duty').disabled, true)
  await choose(0); assert.match(page.text(), /plane does not have to take off first.*write the post-op report/)
  await choose(1); assert.match(page.text(), /still with us, so the post-op report waits/)
  assert.equal(page.find('Complete duty').disabled, true, 'still to be confirmed in person')
  await require('react').act(async () => page.doc.querySelector('input[type=checkbox]').click())
  await page.click('Complete duty')
  assert.deepEqual(sent, ['flight_onward'])
})

test('an older database is never told his operation ended when the officer said he is still with us', () => {
  const hook = read('hooks/useJourneyStatus.ts')
  assert.match(hook, /if \(reason === 'flight_onward' && err\?\.code === '22023'\) \{[\s\S]{0,260}not switched on yet[\s\S]{0,80}return\n/)
})

// ── What a music minister is not asked for ──────────────────────────────────

const SPEAKER_ONLY = ['has_slides', 'needs_clicker', 'uses_stage_props', 'stage_props_details', 'presentation_style']
const speaker = { id: 's1', title: 'Pastor', full_name: 'Sam Speaker', program_id: 'p1', mic_preference: 'Podium / Fixed', has_slides: true, needs_clicker: true, uses_stage_props: true, stage_props_details: 'A ladder', presentation_style: 'Seated', needs_water_on_stage: true, needs_face_towels: true, special_requirements: 'A stool', speaking_schedule: [{ day: 'Friday', time: '18:00', topic: 'Grace' }], personal_assistants: [{ name: 'Ada', role: 'PA', phone: '' }] }
const singer = { ...speaker, id: 'm1', title: '', full_name: 'Tolu Bello', is_music_minister: true }
const allTabs = React => { const h = React.createElement, box = tag => ({ children }) => h(tag, null, children); return { Tabs: box('div'), TabsList: box('nav'), TabsTrigger: box('button'), TabsContent: box('section') } }

test('briefings: a music minister has no speaker-only fields, a speaker keeps every one', () => {
  const fields = loader()('lib/constants/papaBriefingFields.ts')
  for (const [role, config] of Object.entries(fields.ROLE_BRIEFING_CONFIG)) {
    assert.equal(fields.briefingConfigFor(config, speaker), config, role)
    const his = fields.briefingConfigFor(config, singer)
    const wanted = keys => plain(keys).filter(key => !SPEAKER_ONLY.includes(key))
    assert.deepEqual(plain(his.viewFields.map(field => field.key)), wanted(config.viewFields.map(field => field.key)), role)
    assert.deepEqual(plain(his.editableFields), wanted(config.editableFields), role)
  }
  const echo = fields.briefingConfigFor(fields.ROLE_BRIEFING_CONFIG.head_echo_oscar, singer)
  assert.deepEqual(plain(echo.viewFields.map(field => field.label)), ['Microphone Preference', 'Ministration Schedule', 'Special Requirements'])
  // No podium for a singer, but a value already saved is never dropped.
  assert.equal(fields.micOptionsFor(true).includes('Podium / Fixed'), false)
  assert.equal(fields.micOptionsFor(true, 'Podium / Fixed').includes('Podium / Fixed'), true)
  assert.deepEqual(plain(fields.micOptionsFor(false, 'Own mic')), [...plain(fields.MIC_PREF_OPTIONS), 'Own mic'])

  // Hidden for showing only: the Papa itself is not touched.
  const before = plain(singer), shown = fields.withoutSpeakerDetails(singer)
  assert.deepEqual(plain(singer), before)
  for (const key of SPEAKER_ONLY) assert.equal(shown[key], null, key)
  assert.deepEqual(plain(shown.speaking_schedule), [{ day: 'Friday', time: '18:00' }])
  assert.equal(shown.special_requirements, 'A stool')
  assert.equal(fields.withoutSpeakerDetails(speaker), speaker)
})

test('the Papa form changes with the box, and clearing it brings everything back', { skip: !JSDOM }, async t => {
  const React = require('react'), sent = []
  const native = ({ children, value, onValueChange }) => React.createElement('select', { 'data-value': value, value, onChange: event => onValueChange(event.target.value) }, React.createElement('option', { value: '' }), children)
  const page = await mount(t, (h, load) => h(load('components/papas/PapaFormTabs.tsx').default, { events: [{ id: 'p1', name: 'Retreat' }], initialData: { ...speaker, event_id: 'p1' }, isEditing: true, onSubmit: async data => { sent.push(plain(data)) }, onCancel() {} }), {
    '@/components/ui/tabs': allTabs(React), '@/components/ui/card': { Card: ({ children }) => children, CardContent: ({ children }) => children }, '@/components/ui/badge': { Badge: ({ children }) => children },
    '@/components/ui/select': { Select: native, SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }) => children, SelectItem: ({ value, children }) => React.createElement('option', { value }, children) },
  })
  const tabs = () => [...page.doc.querySelectorAll('nav button')].map(node => node.textContent)
  const has = id => Boolean(page.doc.getElementById(id))
  const tick = () => React.act(async () => page.doc.getElementById('is_music_minister').click())
  const speakerIds = ['uses_stage_props', 'has_slides', 'needs_clicker', 'stage_props_details', 'presentation_style']
  const everyone = ['needs_water_on_stage', 'needs_face_towels', 'special_requirements', 'phone', 'flight_number', 'food_preferences']
  const topics = () => page.doc.querySelectorAll('input[placeholder="Topic"]').length

  assert.deepEqual(tabs(), ['Basic Info', 'Presentation', 'Preferences', 'Speaking', 'Entourage'])
  for (const id of [...speakerIds, ...everyone]) assert.ok(has(id), id)
  assert.equal(topics(), 1); assert.equal(page.doc.getElementById('title').required, true)

  await tick()
  assert.deepEqual(tabs(), ['Basic Info', 'Stage', 'Preferences', 'Ministration', 'Entourage'])
  for (const id of speakerIds) assert.equal(has(id), false, id)
  for (const id of everyone) assert.ok(has(id), id)
  assert.equal(topics(), 0)
  assert.equal(page.doc.querySelector('input[placeholder^="Day"]').value, 'Friday', 'when he ministers is still asked')
  assert.equal(page.doc.getElementById('title').required, false, 'a singer may have no title')
  assert.doesNotMatch(page.text(), /speaking|slides|clicker|props|presentation/i)

  // Saved while ticked: what was filled in before is sent as it was.
  await page.submit()
  const [saved] = sent
  assert.equal(saved.is_music_minister, true)
  for (const key of [...SPEAKER_ONLY, 'speaking_schedule', 'mic_preference']) assert.deepEqual(saved[key], speaker[key], key)

  await tick()
  for (const id of speakerIds) assert.ok(has(id), id)
  assert.equal(page.doc.getElementById('stage_props_details').value, 'A ladder'); assert.equal(topics(), 1)
})

test('his dossier and briefing card show the stage, not a talk', { skip: !JSDOM }, async t => {
  const React = require('react'), imports = {
    'sonner': { toast: {} }, '@/lib/supabase/client': { createClient: () => ({}) }, '@/lib/notify': { notifyError() {}, UserFacingError: Error },
    '@/components/ui/badge': { Badge: ({ children }) => React.createElement('span', null, children) }, '@/components/ui/skeleton': { Skeleton: () => null }, '@/components/ui/error-state': { ErrorState: () => null },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardContent', 'CardDescription', 'CardHeader', 'CardTitle'].map(name => [name, ({ children }) => React.createElement('div', null, children)])),
    '@/components/ui/select': Object.fromEntries(['Select', 'SelectContent', 'SelectItem', 'SelectTrigger', 'SelectValue'].map(name => [name, ({ children }) => React.createElement('div', null, children)])),
  }
  const page = await mount(t, (h, load) => h(load('components/papas/PapaDetailsView.tsx').default, { papa: singer }), imports)
  const speech = /Presentation|Slides|Clicker|Stage props|A ladder|Seated|Speaking|Grace/
  assert.doesNotMatch(page.text(), speech)
  assert.match(page.text(), /Music minister/); assert.match(page.text(), /Water on stage/); assert.match(page.text(), /A stool/); assert.match(page.text(), /Ministration schedule.*Friday · 18:00/)
  await page.show(page.h(page.load('components/papas/PapaDetailsView.tsx').default, { papa: speaker }))
  for (const word of ['Presentation', 'Slides', 'Clicker', 'A ladder', 'Seated', 'Speaking schedule', 'Grace']) assert.ok(page.text().includes(word), word)

  const Card = page.load('components/papas/PapaBriefingCard.tsx').default, config = page.load('lib/constants/papaBriefingFields.ts').ROLE_BRIEFING_CONFIG.head_victor_oscar
  await page.show(page.h(Card, { papa: singer, config, canEdit: true, key: 'm' }))
  assert.doesNotMatch(page.text(), speech); assert.match(page.text(), /Ministration Schedule/)
  await page.show(page.h(Card, { papa: speaker, config, canEdit: true, key: 's' }))
  assert.match(page.text(), /Has Presentation Slides/); assert.match(page.text(), /Grace/)
})

test('saving a briefing: the server refuses speaker-only fields for a music minister', async () => {
  const patch = async (papa, body, markMissing = false) => {
    const updates = []
    const admin = { from: table => {
      let columns = ''
      const q = { select: cols => { columns = cols; return q }, eq: () => q, insert: async () => ({ error: null }), update: values => { updates.push(plain(values)); return { eq: async () => ({ error: null }) } },
        maybeSingle: async () => markMissing && columns.includes('is_music_minister') ? { data: null, error: { code: '42703', message: 'column papas.is_music_minister does not exist' } } : { data: { ...papa, is_music_minister: columns.includes('is_music_minister') ? papa.is_music_minister : undefined }, error: null } }
      return q
    } }
    const session = { auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) }, from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { role: 'super_admin', has_admin_access: true, full_name: 'Me', activation_status: 'active', is_active: true }, error: null }) }; return q } }
    const route = loader({
      'next/server': { NextResponse: { json: (data, init) => ({ data: plain(data), status: init?.status ?? 200 }) } },
      '@/lib/supabase/server': { createClient: async () => session }, '@/lib/supabase/admin': { createAdminClient: () => admin },
      '@/lib/unit-access': { fetchActiveUnitMemberships: async () => ({ memberships: [], error: null }), isPlatformAdminAuthority: () => true, unitAccess: () => ({ isMember: true, canCoordinate: true }) },
    })('app/api/papas/[id]/role-update/route.ts')
    const answer = await route.PATCH({ json: async () => body }, { params: Promise.resolve({ id: papa.id }) })
    return { ...answer, updates }
  }
  const body = { mic_preference: 'Handheld', has_slides: true, needs_clicker: true, stage_props_details: 'x', needs_face_towels: true }
  assert.deepEqual((await patch(singer, body)).data.updated, ['mic_preference', 'needs_face_towels'])
  assert.deepEqual((await patch(speaker, body)).data.updated, Object.keys(body))
  const only = await patch(singer, { has_slides: true })
  assert.equal(only.status, 400); assert.deepEqual(only.updates, [])
  assert.equal((await patch(singer, body, true)).status, 200, 'a database without the mark still saves')
})

/** Answers a Supabase query chain from `tables`; a view without the mark refuses to select it. */
const database = (tables, { without = [] } = {}) => {
  const asked = []
  return { asked, client: { rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'me' } }, error: null }), getSession: async () => ({ data: { session: null } }) }, channel: () => { const c = { on: () => c, subscribe: () => c }; return c }, removeChannel() {}, from: table => {
    let columns = ''
    const answer = () => without.includes(table) && columns.includes('is_music_minister')
      ? { data: null, error: { code: '42703', message: `column ${table}.is_music_minister does not exist` } }
      : { data: (tables[table] ?? []).map(row => without.includes(table) ? { ...row, is_music_minister: undefined } : row), error: null }
    const q = new Proxy({}, { get: (_, name) => name === 'then' ? (ok, no) => Promise.resolve(answer()).then(ok, no)
      : name === 'select' ? cols => { columns = cols ?? ''; asked.push([table, columns]); return q }
      : name === 'single' || name === 'maybeSingle' ? async () => ({ ...answer(), data: answer().data?.[0] ?? null }) : () => q })
    return q
  } } }
}
const settle = () => require('react').act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)) })
const people = [{ id: 's1', title: 'Pastor', full_name: 'Sam Speaker', is_music_minister: false }, { id: 'm1', title: '', full_name: 'Tolu Bello', is_music_minister: true }]

test('programme schedule: he is not offered as a speaker, and one already assigned stays listed', { skip: !JSDOM }, async t => {
  const React = require('react')
  const render = (without, expected, message) => t.test(message, async t => {
    const { client } = database({ program_days: [{ id: 'd1', date: '2026-12-26', name: 'Day 1' }], program_sessions: [{ id: 'x1', program_day_id: 'd1', day_id: 'd1', name: 'Evening', start_time: '18:00:00', end_time: '20:00:00' }], session_speakers: [{ id: 'k1', session_id: 'x1', papa_id: 'm1', topic: 'Song', time_slot: '18:00:00' }], papas_basic: people }, { without })
    const page = await mount(t, (h, load) => h(load('components/programs/ProgramSchedule.tsx').default, { programId: 'p1', canManage: true }), {
      sonner: { toast: { success() {}, error() {} } }, '@/lib/notify': { notifyError() {}, databaseRefusal: () => null, UserFacingError: Error }, '@/components/ui/error-state': { ErrorState: () => null }, '@/components/ui/skeleton': { Skeleton: () => null }, '@/lib/supabase/client': { createClient: () => client }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} }, '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
      '@/components/ui/tabs': allTabs(React), '@/components/ui/badge': { Badge: ({ children }) => children }, '@/components/ui/card': Object.fromEntries(['Card', 'CardContent', 'CardDescription', 'CardHeader', 'CardTitle'].map(name => [name, ({ children }) => React.createElement('div', null, children)])),
    })
    await settle()
    assert.match(page.text(), /Tolu Bello/, 'the assignment made before')
    await page.click('Add Speaker')
    assert.deepEqual([...page.doc.querySelectorAll('[role=dialog] select option')].map(node => node.textContent.trim()), expected)
  })
  await render([], ['Select Speaker', 'Pastor Sam Speaker'], 'speakers only')
  await render(['papas_basic'], ['Select Speaker', 'Pastor Sam Speaker', 'Tolu Bello'], 'before the database update the list still loads')
})

test('My Operations: his duty officer is not asked for slides, and every name still loads without the update', { skip: !JSDOM }, async t => {
  const run = (without, expected, message) => t.test(message, async t => {
    let state
    const router = { replace() {} }
    const journey = (id, papa_id) => ({ id, papa_id, program_id: 'p1', status: 'planned', origin: 'Nest', destination: 'Theatre', assigned_duty_officer_id: 'me', papas: null })
    const { client, asked } = database({ users: [{ id: 'me', role: 'delta_oscar' }], journeys: [journey('a', 'm1'), journey('b', 's1')], papas_basic: people, programs: [{ id: 'p1', status: 'active', name: 'Retreat' }] }, { without })
    await mount(t, (h, load) => { const { useMyOperations } = load('hooks/useMyOperations.ts'); return h(() => { state = useMyOperations(); return null }) }, {
      'next/navigation': { useRouter: () => router },
      sonner: { toast: { info() {}, error() {} } }, '@/lib/supabase/client': { createClient: () => client }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} }, '@/hooks/useBrowserSnapshot': { useOnlineStatus: () => true },
      '@/lib/services/notificationService': { notificationService: { showNotification: async () => {} } }, '@/lib/unit-access': { fetchActiveUnitMemberships: async () => ({ memberships: [], error: null }), memberUnitSlugs: () => [] }, '@/lib/utils': { isAdmin: () => false },
    })
    await settle()
    assert.match(asked.find(([table]) => table === 'journeys')[1], /papas:papas!papa_id\(full_name, title, is_music_minister\)/)
    assert.deepEqual(Object.fromEntries(state.journeys.map(row => [row.papas.full_name, row.papas.is_music_minister])), expected)
  })
  await run([], { 'Tolu Bello': true, 'Sam Speaker': false }, 'the mark comes with the name')
  await run(['papas_basic'], { 'Tolu Bello': undefined, 'Sam Speaker': undefined }, 'before the database update the names still load')
  assert.match(read('app/(dashboard)/my-operations/page.tsx'), /\{selected\?\.papa_id && !selected\.papas\?\.is_music_minister && \(\n\s*<Section title="Presentation assets"/)
})

test('Victor desk: his card asks for no slides, and slides are uploaded only for a speaker', { skip: !JSDOM }, async t => {
  const React = require('react')
  const { client } = database({
    units: [{ id: 'u1', slug: 'victor' }], program_venues: [{ id: 'v1', program_id: 'p1', theatre_id: 't1', label: 'Main hall' }], programs: [{ id: 'p1', name: 'Retreat' }], theatres: [{ id: 't1', name: 'Main hall' }],
    papas: [singer, speaker], presentation_assets: [{ id: 'f1', papa_id: 'm1', program_id: 'p1', title: 'Lyrics' }],
  })
  const div = ({ children }) => React.createElement('div', null, children)
  // Each section reads its own data through React Query, so the desk needs a client.
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  t.after(() => queries.clear())
  const page = await mount(t, (h, load) => h(QueryClientProvider, { client: queries }, h(load('components/victor/VictorOperations.tsx').default, { canManage: true, currentUserId: 'me' })), {
    '@/components/ui/date-time-picker': { DateTimePicker: () => null },
    sonner: { toast: { success() {}, error() {} } }, '@/lib/supabase/client': { createClient: () => client, supabase: client }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} }, '@/hooks/useUnitAccess': { useUnitAccess: () => ({ canManage: true }) },
    '@/lib/notify': { notifyError() {}, UserFacingError: Error, databaseRefusal: () => null }, '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/components/ui/tabs': allTabs(React), '@/components/ui/badge': { Badge: ({ children }) => React.createElement('span', null, children) },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardContent', 'CardDescription', 'CardHeader', 'CardTitle'].map(name => [name, div])),
    '@/components/ui/select': { Select: ({ value, children }) => React.createElement('div', { 'data-select': value }, children), SelectTrigger: () => null, SelectValue: () => null, SelectContent: div, SelectItem: ({ children }) => React.createElement('i', null, children) },
  })
  await settle(); await settle()
  const card = name => { const cards = [...page.doc.querySelectorAll('div')].filter(node => node.textContent.includes(name) && /Microphone/.test(node.textContent)); return cards.at(-1).textContent }
  assert.match(card('Tolu Bello'), /Music minister/); assert.match(card('Tolu Bello'), /Special requirementsA stool/); assert.match(card('Tolu Bello'), /Lyrics/, 'a file sent earlier can still be opened')
  assert.doesNotMatch(card('Tolu Bello'), /slides|Clicker|props/i)
  assert.match(card('Sam Speaker'), /Slides expected/); assert.match(card('Sam Speaker'), /Clicker/); assert.match(card('Sam Speaker'), /A ladder/)
  const upload = page.doc.querySelector('input[type=file]').closest('form').querySelector('[data-select]')
  assert.equal(upload.dataset.select, 's1'); assert.deepEqual([...upload.querySelectorAll('i')].map(node => node.textContent), ['Sam Speaker'])
})
