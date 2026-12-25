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

test('the group is known by its name, however it was typed, and no person is taken for it', () => {
  for (const name of ['Music Ministers', ' music ministers ', 'The Music Ministers', 'Music Ministers Group', 'MUSIC-MINISTERS', 'Music Minister']) assert.equal(music.isMusicMinisters(name), true, name)
  for (const name of ['Grace Adeyemi', 'Minister of Music Ade', 'Music Ministers Choir Director', 'Music', '', null, undefined]) assert.equal(music.isMusicMinisters(name), false, String(name))
  assert.equal(music.guestName({ title: '', full_name: 'Music Ministers' }), 'Music Ministers')
  assert.equal(music.guestName({ title: 'Group', full_name: 'the music ministers' }), 'Music Ministers')
  assert.equal(music.guestName({ title: 'Pastor', full_name: 'Grace Adeyemi' }), 'Pastor Grace Adeyemi')
  assert.equal(music.guestName({ title: null, full_name: 'Grace Adeyemi' }), 'Grace Adeyemi')
  assert.equal(music.guestName(null, 'Unknown Papa'), 'Unknown Papa')
})

test('the list of people is read safely, and rows without a name are left out', () => {
  assert.deepEqual(plain(music.groupMembers([{ name: ' Tolu ', role: 'Lead vocals', phone: null }, { name: '', role: 'Drums' }, null, 'x'])), [{ name: 'Tolu', role: 'Lead vocals', phone: '' }])
  for (const value of [null, undefined, {}, 'Tolu']) assert.deepEqual(plain(music.groupMembers(value)), [])
})

test('a programme finds its own group, never another programme’s', () => {
  const papas = [{ id: 'a', full_name: 'Music Ministers', program_id: 'p1' }, { id: 'b', full_name: 'Grace', program_id: 'p2' }]
  assert.equal(music.musicMinistersOf(papas, 'p1').id, 'a')
  assert.equal(music.musicMinistersOf(papas, 'p2'), undefined)
  assert.equal(music.musicMinistersOf(papas, ''), undefined)
})

test('the duty sentences read correctly for the group and are untouched for a Papa', () => {
  const pairs = [
    ['Stay with Papa until he is settled at the Nest.', 'Stay with the music ministers until they are settled at the Nest.'],
    ['Stay with Papa at Eagle Square until he has boarded. The plane does not have to take off first. Going with him? Report it below.', 'Stay with the music ministers at Eagle Square until they have boarded. The plane does not have to take off first. Going with them? Report it below.'],
    ['Stay with Papa until he finishes speaking. Then record where you are escorting him.', 'Stay with the music ministers until they finish speaking. Then record where you are escorting them.'],
    ['Papa is coming in his own transport. Your duty starts when he reaches the Theatre gate.', 'The music ministers are coming in their own transport. Your duty starts when they reach the Theatre gate.'],
    ['Waiting for Papa’s flight to land.', 'Waiting for the music ministers’ flight to land.'],
    ['I am travelling with Papa', 'I am travelling with the music ministers'],
    ['Ada closed the duty: the Papa has boarded his flight and his sessions are over. This journey is accomplished.', 'Ada closed the duty: the music ministers have boarded their flight and their sessions are over. This journey is accomplished.'],
    ["Ada is at Eagle Square, waiting for Music Ministers's flight to land.", 'Ada is at Eagle Square, waiting for Music Ministers’ flight to land.'],
    ['Report this when you are leaving Eagle Square with him. This shows other things.', 'Report this when you are leaving Eagle Square with them. This shows other things.'],
  ]
  for (const [one, many] of pairs) {
    assert.equal(music.guestText(one, true), many)
    assert.equal(music.guestText(one, false), one)
  }
  // Every sentence the duty screens and alerts can say: none keeps the singular.
  const duty = loader()('lib/duty-workflow.ts')
  const said = Object.keys(duty.DO_COMPLETION_LABELS).flatMap(reason => [duty.completionLabel(reason, null, true), duty.completionLabel(reason, { city: 'Abuja' }, true), duty.completionOutcome(reason)])
  const card = read('components/operations/CurrentMissionCard.tsx')
  const guidance = card.slice(card.indexOf('const guidanceText'), card.indexOf('const guidance ='))
  said.push(...[...guidance.matchAll(/'([^'\n]*Papa[^'\n]*)'/g)].map(match => match[1]))
  assert.ok(said.length > 18)
  for (const sentence of said) assert.doesNotMatch(music.guestText(sentence, true), /\bPapa\b|\bhe\b|\bhim\b|\bhis\b|ministers (is|has)\b/, sentence)
})

// ── The route ────────────────────────────────────────────────────────────────
const P1 = '11111111-1111-4111-8111-111111111111'
function route({ user = { id: 'me' }, caller = {}, heads = false, programme = { id: P1, is_test: false }, papas = [], insertError = null, race = null } = {}) {
  const inserts = []
  const query = (table, session) => {
    const filters = []
    const chain = {
      select: () => chain, order: () => chain,
      eq: (key, value) => { filters.push([key, value]); return chain }, ilike: (key, value) => { filters.push([key, value]); return chain },
      insert: row => { inserts.push(row); chain.inserted = row; return chain },
      single: async () => { if (insertError) { if (race) papas.push(race); return { data: null, error: insertError } } return { data: { id: 'new', ...chain.inserted }, error: null } },
      maybeSingle: async () => {
        assert.ok(session, `${table} is read as the caller`)
        return { data: table === 'users' ? { role: 'viewer', has_admin_access: false, activation_status: 'active', is_active: true, ...caller } : programme, error: null }
      },
      then: (resolve, reject) => { assert.deepEqual(filters.slice(0, 2), [['program_id', P1], ['is_deleted', false]]); return Promise.resolve({ data: papas, error: null }).then(resolve, reject) },
    }
    return chain
  }
  const { POST } = loader({
    'next/server': { NextResponse: { json: (body, init) => ({ status: init?.status ?? 200, body }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, from: table => query(table, true), rpc: async () => ({ data: heads, error: null }) }) },
    '@/lib/supabase/admin': { createAdminClient: () => ({ from: table => query(table, false) }) },
    '@/lib/utils': { isAdmin: (role, grant) => grant === true || ['admin', 'command'].includes(role) },
  }, { console: { error() {} } })('app/api/programs/[id]/music-ministers/route.ts')
  return { inserts, post: (id = P1) => POST({}, { params: Promise.resolve({ id }) }) }
}

test('the route: Command and the programme’s own HOP may set up the group, nobody else', async () => {
  for (const [who, status] of [
    [{ caller: { role: 'command' } }, 200], [{ caller: { has_admin_access: true } }, 200], [{ heads: true }, 200],
    [{}, 403], [{ caller: { role: 'command', is_active: false } }, 403], [{ heads: true, caller: { activation_status: 'pending' } }, 403], [{ user: null }, 401],
  ]) {
    const call = route(who), response = await call.post()
    assert.equal(response.status, status, JSON.stringify(who))
    assert.equal(call.inserts.length, status === 200 ? 1 : 0)
  }
  assert.equal((await route({ caller: { role: 'admin' } }).post('not-a-programme')).status, 400)
  assert.equal((await route({ caller: { role: 'admin' }, programme: null }).post()).status, 404, 'a programme the caller cannot see')
})

test('the route: one group per programme, in the programme’s own scope', async () => {
  const admin = { caller: { role: 'admin' } }
  const fresh = route(admin), made = await fresh.post()
  assert.equal(made.body.created, true)
  assert.deepEqual(plain(fresh.inserts[0]), { full_name: 'Music Ministers', title: '', program_id: P1, created_by: 'me', is_test: false })
  const rehearsal = route({ ...admin, programme: { id: P1, is_test: true } }); await rehearsal.post()
  assert.equal(rehearsal.inserts[0].is_test, true)

  const typed = { id: 'old', full_name: 'music ministers group', title: 'Group', program_id: P1 }
  const known = route({ ...admin, papas: [{ id: 'x', full_name: 'Music Ministers Choir Director', program_id: P1 }, typed] }), found = await known.post()
  assert.equal(found.body.papa.id, 'old'); assert.equal(found.body.created, false); assert.equal(known.inserts.length, 0)

  const clash = await route({ ...admin, insertError: { code: '23505' }, race: { id: 'theirs', full_name: 'Music Ministers', program_id: P1 } }).post()
  assert.equal(clash.status, 200); assert.equal(clash.body.papa.id, 'theirs')
  const failed = await route({ ...admin, insertError: { code: '08006', message: 'secret detail' } }).post()
  assert.equal(failed.status, 500); assert.doesNotMatch(failed.body.error, /secret/)
})

test('asking for the group from the browser: the server’s sentence is shown as it is', async () => {
  const ask = (response) => loader({}, { fetch: async (url, init) => { assert.equal(url, `/api/programs/${P1}/music-ministers`); assert.equal(init.method, 'POST'); return response } })('lib/music-ministers.ts').ensureMusicMinisters(P1)
  assert.equal((await ask({ ok: true, json: async () => ({ papa: { id: 'g' } }) })).id, 'g')
  await assert.rejects(ask({ ok: false, json: async () => ({ error: 'Only Command.' }) }), error => error.message === 'Only Command.' && error.userFacing === true)
  await assert.rejects(ask({ ok: false, json: async () => { throw new Error('html') } }), error => /could not be set up/.test(error.message) && error.userFacing === true)
})

// ── The screens ──────────────────────────────────────────────────────────────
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
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(name => [name, pass])), Dialog: ({ open, children }) => open ? h('div', { role: 'dialog' }, children) : null },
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

test('the journey form offers Music Ministers once, for the chosen programme', { skip: !JSDOM }, async t => {
  const papas = [
    { id: 'g1', full_name: 'Music Ministers', title: '', program_id: 'p1' }, { id: 'g2', full_name: 'Music Ministers', title: '', program_id: 'p2' },
    { id: 'grace', full_name: 'Grace Adeyemi', title: 'Pastor', program_id: 'p1' },
  ]
  const chosen = []
  const picker = (h, load, props) => h(load('components/journeys/PapaPicker.tsx').PapaPicker, { id: 'papa_id', papas, programId: '', value: '', placeholder: 'Select Papa', onChange: value => chosen.push(value), ...props })
  const page = await mount(t, (h, load) => picker(h, load, {}))
  const options = () => [...page.doc.querySelectorAll('option')].map(option => [option.value, option.textContent.trim(), option.disabled])
  assert.deepEqual(options(), [['', 'Select Papa', false], [music.MUSIC_MINISTERS_OPTION, 'Music Ministers (choose the program first)', true], ['grace', 'Pastor Grace Adeyemi', false]])
  await page.show(picker(page.h, page.load, { programId: 'p2' }))
  assert.deepEqual(options()[1], [music.MUSIC_MINISTERS_OPTION, 'Music Ministers (group)', false])
  await page.set(page.doc.querySelector('select'), music.MUSIC_MINISTERS_OPTION)
  assert.deepEqual(chosen, [music.MUSIC_MINISTERS_OPTION])
  // A journey outside any programme keeps the group it has.
  await page.show(picker(page.h, page.load, { value: 'g2' }))
  assert.equal(page.doc.querySelector('select').value, 'g2')
})

test('the journey form resolves the group when it is saved, for a new journey and an edited one', () => {
  const form = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.equal((form.match(/papa_id: papaId,/g) || []).length, 2, 'the option itself is never written to a journey')
  assert.doesNotMatch(form, /papa_id: formData\.papa_id/)
  assert.match(form, /const known = musicMinistersOf\(papas, formData\.program_id\)\n    if \(known\) return known\.id\n    const group = await ensureMusicMinisters\(formData\.program_id\)/)
  assert.match(form, /journey\.program_id && isMusicMinisters\(journey\.papas\?\.full_name\) \? MUSIC_MINISTERS_OPTION : journey\.papa_id \|\| ''/)
  // The Papa is settled before the journey is written, so a refusal leaves nothing half made.
  const create = form.slice(form.indexOf('const handleCreateJourney'), form.indexOf('const handleEditClick'))
  assert.ok(create.indexOf('await resolvePapaId()') > 0 && create.indexOf('await resolvePapaId()') < create.indexOf(".from('journeys')"))
})

test('the short group form: a new group, and a programme that already has one', { skip: !JSDOM }, async t => {
  const saved = []
  const existing = { id: 'g1', full_name: 'Music Ministers', program_id: 'p1', personal_assistants: [{ name: 'Tolu', role: 'Keys', phone: '0801' }], additional_notes: 'Two keyboards' }
  const page = await mount(t, (h, load) => h(load('components/papas/MusicMinistersForm.tsx').default, {
    papas: [existing], programs: [{ id: 'p1', name: 'Retreat' }, { id: 'p2', name: 'Crusade' }], pending: false, onSubmit: input => saved.push(plain(input)), onCancel() {},
  }))
  assert.equal(page.doc.querySelector('form'), null, 'the programme comes first')
  await page.set(page.doc.getElementById('music-program'), 'p2')
  await page.set(page.find('Phone of music minister 1'), '0802')
  assert.match(page.text(), /Give each person a name/)
  await page.submit(); assert.equal(saved.length, 0)
  await page.set(page.find('Name of music minister 1'), ' Ada ')
  await page.click('Add a person')
  await page.submit()
  assert.deepEqual(saved.pop(), { id: null, program_id: 'p2', members: [{ name: 'Ada', role: '', phone: '0802' }], notes: '' })

  await page.set(page.doc.getElementById('music-program'), 'p1')
  assert.match(page.text(), /already has its Music Ministers group/)
  assert.equal(page.find('Name of music minister 1').value, 'Tolu', 'its own list, not the one just typed')
  await page.click('Add a person'); await page.set(page.find('Name of music minister 2'), 'Bola'); await page.submit()
  assert.deepEqual(saved.pop(), { id: 'g1', program_id: 'p1', members: [{ name: 'Tolu', role: 'Keys', phone: '0801' }, { name: 'Bola', role: '', phone: '' }], notes: 'Two keyboards' })
})

test('several journeys for one Papa are told apart by where they go', { skip: !JSDOM }, async t => {
  const journey = (id, papa_id, full_name, origin, destination) => ({ id, papa_id, status: 'planned', origin, destination, papas: { full_name, title: 'Pastor' }, duty_officers: [] })
  const page = await mount(t, (h, load) => h(load('components/operations/MissionStrip.tsx').default, {
    selectedId: 'a', onSelect() {}, currentUserId: 'me',
    journeys: [journey('a', 'grace', 'Grace', 'Eagle Square', 'Nest'), journey('b', 'grace', 'Grace', 'Nest', 'Theatre'), journey('c', 'john', 'John', 'Nest', 'Eagle Square')],
  }))
  const chips = [...page.doc.querySelectorAll('[role=tab]')].map(node => node.textContent)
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
  await page.show(dialog(page.h, page.load, 'Music Ministers'))
  assert.match(page.text(), /These music ministers have boarded, but the group still has sessions with us/)
  assert.doesNotMatch(page.text(), /\bPapa\b|\bhe\b|\bhis\b/)
})

test('an older database is never told his operation ended when the officer said he is still with us', () => {
  const hook = read('hooks/useJourneyStatus.ts')
  assert.match(hook, /if \(reason === 'flight_onward' && err\?\.code === '22023'\) \{[\s\S]{0,260}not switched on yet[\s\S]{0,80}return\n/)
  assert.match(read('app/api/journeys/notify/route.ts'), /const message = guestText\(written, isGroup\)/)
})
