const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
const plain = value => JSON.parse(JSON.stringify(value))

/**
 * Renders a real page with the database and the building blocks around it stood
 * in for. Anything not listed in `imports` is the app's own code.
 */
async function open(t, file, props, imports, { fetch = async () => ({ ok: true, json: async () => ({}) }) } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
  const pass = ({ children }) => h(React.Fragment, null, children), CloseContext = React.createContext(null)
  const passAll = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : pass })
  const nothing = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : () => null })
  const tag = name => ({ children, pending, variant, size, asChild, ...rest }) => h(name, { ...rest, disabled: rest.disabled || pending || undefined }, children)
  const all = {
    'lucide-react': nothing,
    '@/components/ui/card': passAll, '@/components/ui/badge': { Badge: pass }, '@/components/ui/stat-card': nothing, '@/components/ui/tabs': passAll, '@/components/ui/select': passAll,
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') }, '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/page-header': { PageHeader: ({ actions }) => h('header', null, actions) },
    '@/components/ui/empty-state': nothing, '@/components/ui/error-state': nothing, '@/components/ui/skeleton': nothing, '@/components/ui/call-sign-chip': nothing, '@/components/ui/date-time-picker': nothing,
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription'].map(name => [name, pass])), Dialog: ({ open: shown, onOpenChange, children }) => shown ? h(CloseContext.Provider, { value: () => onOpenChange(false) }, h('div', { role: 'dialog' }, children)) : null, DialogClose: ({ children }) => h('button', { type: 'button', onClick: React.useContext(CloseContext) }, children) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/lib/use-default-programme': { useDefaultProgrammeId: () => null },
    ...imports(h, nothing),
  }
  const cache = new Map()
  const load = source => {
    if (cache.has(source)) return cache.get(source)
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: mod, exports: mod.exports, console: { ...console, warn() {}, error() {} }, document: dom.window.document, window: dom.window, navigator: dom.window.navigator, URL, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, fetch,
      require: name => name in all ? (all[name].default && !all[name].__esModule ? { __esModule: true, ...all[name] } : all[name]) : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : require(name),
    })
    cache.set(source, mod.exports)
    return mod.exports
  }
  const Page = load(file).default, root = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount()); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 5)) })
  const render = async next => { await act(async () => root.render(h(Page, next))); await settle() }
  await render(props)
  const doc = dom.window.document
  return {
    doc, render, settle,
    click: async label => { const node = [...doc.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent.trim()) === label); assert.ok(node, label); await act(async () => node.click()); await settle() },
    set: async (id, value) => act(async () => {
      const node = doc.getElementById(id); assert.ok(node, id)
      Object.getOwnPropertyDescriptor(dom.window[{ SELECT: 'HTMLSelectElement', TEXTAREA: 'HTMLTextAreaElement', INPUT: 'HTMLInputElement' }[node.tagName]].prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    }),
    submit: async () => { await act(async () => doc.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))); await settle() },
  }
}

// ── Journeys ─────────────────────────────────────────────────────────────────
async function openJourneys(t, { papas, journeys = [], programmes = PROGRAMMES, latestProgrammes = programmes, user = { id: 'me', role: 'admin', has_admin_access: false }, calls = [] }) {
  const writes = [], errors = []
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) }, removeChannel() {},
    channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel },
    from: table => {
      const data = { papas_basic: papas, journeys, programs: latestProgrammes, cheetahs: CHEETAHS }[table] ?? []
      const chain = new Proxy({}, { get: (_, name) => {
        if (name === 'then') return (resolve, reject) => Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject)
        if (name === 'single' || name === 'maybeSingle') return async () => ({ data: { id: 'made', role: 'admin' }, error: null })
        return (...args) => { if (['insert', 'update'].includes(name)) writes.push([table, name, plain(args[0])]); return chain }
      } })
      return chain
    },
  }
  const page = await open(t, 'app/(dashboard)/journeys/JourneysClient.tsx', { initialJourneys: journeys, initialPrograms: programmes }, (h, nothing) => ({
    'next/navigation': { useSearchParams: () => new URLSearchParams() }, 'next/link': { default: () => null },
    sonner: { toast: { success() {}, warning: message => errors.push(message), error: message => errors.push(message) } },
    '@/lib/supabase/client': { createClient: () => db }, '@/lib/notify': { notifyError: error => errors.push(error.message), UserFacingError: Error },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user }) }, '@/components/command/useCallOfficer': { useCallOfficer: () => ({ callingId: null, call: async (...who) => { calls.push(who) } }) },
    '@/hooks/useHeadedProgrammes': { useHeadedProgrammes: () => new Set() }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} },
    '@/components/journeys/JourneyTimelineDialog': nothing, '@/components/journeys/JourneySummaryDialog': nothing, '@/components/journeys/OperationalReadiness': nothing, '@/components/journeys/DutyOfficerPicker': nothing, '@/components/operations/DutyJourneyActions': nothing,
  }), { fetch: async () => ({ ok: true, json: async () => ({ officers: [], duty_officers: [] }) }) })
  return { page, writes, errors, journeyWrites: () => writes.filter(([table]) => table === 'journeys') }
}
const PROGRAMMES = [{ id: 'p1', name: 'Retreat', status: 'active', theatre_id: null }, { id: 'p2', name: 'Crusade', status: 'planning', theatre_id: null }]
const CHEETAHS = [{ id: 'car', call_sign: 'C1', registration_number: 'ABC', papa_id: 'grace' }, { id: 'spare', call_sign: 'C2', registration_number: 'DEF', papa_id: null }, { id: 'band', call_sign: 'C3', registration_number: 'GHI', papa_id: null, music_ministers_program_id: 'p1' }]
const PAPAS = [{ id: 'grace', full_name: 'Grace Adeyemi', title: 'Pastor', program_id: 'p1' }, { id: 'tolu', full_name: 'Tolu Bello', title: '', program_id: 'p1' }]
const fill = async (page, programme, papa) => {
  await page.click('Create Journey')
  for (const [id, value] of [['program_id', programme], ['origin', 'Eagle Square'], ['destination', 'Nest'], ['papa_id', papa], ['assigned_cheetah_id', 'car']]) await page.set(id, value)
}

test('a Papa, music minister or not, is chosen by name and can have journey after journey', { skip: !JSDOM }, async t => {
  const { page, errors, journeyWrites } = await openJourneys(t, { papas: PAPAS })
  await page.click('Create Journey')
  await page.set('program_id', 'p1')
  assert.deepEqual([...page.doc.getElementById('papa_id').options].map(option => option.value).filter(Boolean).sort(), ['grace', 'tolu'], 'only Papas, no group to choose')
  await page.click('Cancel')
  for (const papa of ['tolu', 'tolu', 'grace']) { await fill(page, 'p1', papa); await page.submit() }
  assert.deepEqual(journeyWrites().map(([, action, rows]) => [action, rows[0].papa_id, rows[0].status]), [['insert', 'tolu', 'planned'], ['insert', 'tolu', 'planned'], ['insert', 'grace', 'planned']])
  assert.deepEqual(errors, [])
})

test('a Cheetah is chosen by call sign, its Papa and plate, in Create and in Edit', { skip: !JSDOM }, async t => {
  const { page } = await openJourneys(t, { papas: PAPAS, journeys: [{ id: 'trip', status: 'planned', created_at: '2026-12-01T10:00:00Z', program_id: 'p1', papa_id: 'grace', assigned_cheetah_id: 'car', origin: 'Nest', destination: 'Theatre', cheetahs: { call_sign: 'C1', registration_number: 'ABC' } }] })
  const names = id => [...page.doc.getElementById(id).options].map(option => option.textContent)
  await page.click('Create Journey')
  assert.deepEqual(names('assigned_cheetah_id'), ['Select Cheetah', 'C1 (Adeyemi) - ABC', 'C2 - DEF', 'C3 (Music Ministers) - GHI'])
  await page.click('Cancel')
  await page.click('Edit')
  assert.deepEqual(names('edit_assigned_cheetah_id'), ['No Cheetah', 'C1 (Adeyemi) - ABC', 'C2 - DEF', 'C3 (Music Ministers) - GHI'])
  assert.equal(page.doc.getElementById('edit_assigned_cheetah_id').value, 'car')
})

test('a completed programme takes no new journeys, but a journey already on it keeps it', { skip: !JSDOM }, async t => {
  const closed = [{ id: 'p3', name: 'Finished', status: 'completed', theatre_id: null }, { id: 'p4', name: 'Shelved', status: 'archived', theatre_id: null }]
  const { page } = await openJourneys(t, {
    papas: PAPAS, programmes: [...PROGRAMMES, ...closed],
    // Crusade was completed after this page was loaded.
    latestProgrammes: [PROGRAMMES[0], { ...PROGRAMMES[1], status: 'completed' }, ...closed],
    journeys: [{ id: 'old', status: 'planned', created_at: '2026-12-01T10:00:00Z', program_id: 'p3', papa_id: 'grace', origin: 'Nest', destination: 'Theatre', programs: { name: 'Finished', status: 'completed' } }],
  })
  const choices = id => [...page.doc.getElementById(id).options].map(option => option.value).filter(Boolean)
  await page.click('Create Journey')
  assert.deepEqual(choices('program_id'), ['p1'])
  await page.click('Cancel')
  await page.click('Edit')
  assert.equal(page.doc.getElementById('edit_program_id').value, 'p3')
})

test('a live journey says when it is late, and leadership can call its duty officer', { skip: !JSDOM }, async t => {
  const from = minutes => new Date(Date.now() + minutes * 60_000 + 5_000).toISOString()
  const trip = (id, status, etd, eta, officer) => ({ id, status, etd, eta, created_at: from(-600), program_id: 'p1', papa_id: 'grace', origin: 'Nest', destination: 'Theatre', assigned_duty_officer_id: officer, assigned_do: officer ? { full_name: officer === 'me' ? 'Myself' : 'Ada Obi' } : null })
  const journeys = [trip('late', 'planned', from(-41), from(20), 'ada'), trip('road', 'first_course', from(-30), from(25), 'me'), trip('empty', 'planned', null, null, null)]
  const calls = [], card = (page, id) => page.doc.getElementById(`journey-${id}`)

  const { page } = await openJourneys(t, { papas: PAPAS, journeys, calls })
  assert.match(card(page, 'late').textContent, /ETD \S*\s?\d\d:\d\d late by 40 min/)
  assert.match(card(page, 'road').textContent, /ETA \S*\s?\d\d:\d\d in 25 min/)
  assert.doesNotMatch(card(page, 'road').textContent, /late by|min ago/, 'it has left, so its departure is not counted')
  assert.match(card(page, 'empty').textContent, /No ETD/)
  assert.doesNotMatch(card(page, 'road').textContent, /Call Myself/)
  await page.click('Call Ada Obi')
  assert.deepEqual(calls, [['ada', 'Ada Obi']])
  assert.equal(page.doc.querySelector('[role=dialog]'), null, 'calling does not open the call-sign dialog')
})

for (const role of ['delta_oscar', 'hod', 'hop']) test(`${role} may not read phone numbers, so is not offered the call`, { skip: !JSDOM }, async t => {
  const { page } = await openJourneys(t, {
    papas: PAPAS, user: { id: 'me', role, has_admin_access: false },
    journeys: [{ id: 'one', status: 'planned', etd: null, eta: null, created_at: '2026-12-01T10:00:00Z', program_id: 'p1', papa_id: 'grace', origin: 'Nest', destination: 'Theatre', assigned_duty_officer_id: 'ada', assigned_do: { full_name: 'Ada Obi' } }],
  })
  assert.match(page.doc.getElementById('journey-one').textContent, /DO: Ada Obi/)
  assert.doesNotMatch(page.doc.body.textContent, /Call Ada Obi/)
})

// ── My Operations ────────────────────────────────────────────────────────────
const mission = (id, status, extra = {}) => ({ id, status, origin: 'Nest', destination: 'Theatre', program_id: 'p1', papa_id: 'grace', papas: { full_name: 'Grace', title: 'Pastor' }, duty_officers: [{ user_id: 'me', status: 'acknowledged', is_lead: true }], cheetahs: null, etd: null, eta: null, ...extra })
test('after a trip the rating comes first, until the next mission is under way', { skip: !JSDOM }, async t => {
  const state = { loading: false, journeys: [], activePrograms: [], completedAssignments: [mission('done', 'completed', { do_completion_reason: 'nest_settled' })], submittedReportIds: new Set(), finishedPapaKeys: new Set(), userId: 'me', userRole: 'delta_oscar', isAdminUser: false, liveState: 'live', loadFailed: false, reload: async () => {}, patchJourney() {}, patchOwnDutyOfficer() {}, markReportSubmitted() {} }
  const React = require('react')
  let mounted = 0
  const page = await open(t, 'app/(dashboard)/my-operations/page.tsx', {}, (h, nothing) => {
    // Counts mounts, so a form that is only moved can be told from one that is thrown away.
    const Ratings = ({ journeys, pendingOnly }) => { React.useState(() => { mounted++ }); return h('div', { 'data-block': 'ratings' }, `${journeys.map(j => j.id)}:${pendingOnly}`) }
    return {
      'next/link': { default: () => null }, 'date-fns': { format: () => '', formatDistanceToNow: () => '' }, sonner: { toast: { warning() {} } },
      '@/hooks/useMyOperations': { useMyOperations: () => state, isOwnAssignment: () => true }, '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: null }) }, '@/hooks/useUnreadAssignments': { markMyOpsWorkRead: async () => {} },
      '@/lib/supabase/client': { createClient: () => ({}) }, '@/lib/services/notificationService': { notificationService: {} },
      ...Object.fromEntries(['den/MyDenWork', 'units/MyUnitTasksCard', 'operations/DOHelpPanel', 'operations/DOPresentationAssets', 'operations/ConnectionStatusPill', 'operations/MissionStrip', 'cheetahs/CheetahPrerequisites', 'cheetahs/FlowerChecklist'].map(name => [`@/components/${name}`, nothing])),
      '@/components/operations/DOFeedbackForm': { default: ({ journeyId }) => h('div', { 'data-report': journeyId }) },
      '@/components/operations/DriverRatings': { default: Ratings },
      '@/components/operations/CurrentMissionCard': { default: ({ journey }) => h('div', { 'data-block': `mission:${journey.id}` }) },
    }
  })
  const blocks = () => [...page.doc.querySelectorAll('[data-block]')].map(node => node.getAttribute('data-block'))
  const reports = () => [...page.doc.querySelectorAll('[data-report]')].map(node => node.getAttribute('data-report'))
  const show = async change => { Object.assign(state, change); await page.render({ tick: Math.random() }) }

  assert.deepEqual(blocks(), ['ratings'])
  assert.equal(page.doc.querySelector('[data-block=ratings]').textContent, 'done:true')
  assert.deepEqual(reports(), [], 'he is still with us: rate the driver, no report yet')
  assert.match(page.doc.body.textContent, /The post-op report for Grace opens once his sessions are over and he has boarded his flight\./)

  await show({ journeys: [mission('next', 'planned')] })
  assert.deepEqual(blocks(), ['ratings', 'mission:next'])
  await show({ journeys: [mission('next', 'first_course')] })
  assert.deepEqual(blocks(), ['mission:next', 'ratings'], 'on the road the mission comes first')
  assert.equal(mounted, 1, 'a half-written rating is moved, not thrown away')
  await show({ journeys: [mission('next', 'planned', { duty_officers: [{ user_id: 'me', status: 'pending' }] })] })
  assert.deepEqual(blocks(), ['mission:next', 'ratings'], 'a duty waiting for an answer comes first')

  await show({ journeys: [], completedAssignments: [mission('last', 'completed', { do_completion_reason: 'flight_departed', completed_at: '2027-01-03T10:00:00Z' }), ...state.completedAssignments], finishedPapaKeys: new Set(['papa:grace']) })
  assert.deepEqual(reports(), ['last'], 'one report, on his last trip')

  // Upcoming says when, exactly, and calls a journey that has not left late.
  const from = minutes => new Date(Date.now() + minutes * 60_000 + 5_000).toISOString()
  await show({ journeys: [mission('soon', 'planned', { etd: from(25) }), mission('late', 'planned', { etd: from(-41) })], completedAssignments: [] })
  assert.match(page.doc.querySelector('section[aria-label=Late]').textContent, /Yours.*\d\d:\d\dlate by 40 min/)
  assert.match(page.doc.body.textContent, /in 25 min/)
  assert.doesNotMatch(page.doc.body.textContent, /ago|about/)
})
