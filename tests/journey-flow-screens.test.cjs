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
  const pass = ({ children }) => h(React.Fragment, null, children)
  const passAll = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : pass })
  const nothing = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : () => null })
  const tag = name => ({ children, pending, variant, size, asChild, ...rest }) => h(name, { ...rest, disabled: rest.disabled || pending || undefined }, children)
  const all = {
    'lucide-react': nothing,
    '@/components/ui/card': passAll, '@/components/ui/badge': { Badge: pass }, '@/components/ui/stat-card': nothing, '@/components/ui/tabs': passAll, '@/components/ui/select': passAll,
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') }, '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/page-header': { PageHeader: ({ actions }) => h('header', null, actions) },
    '@/components/ui/empty-state': nothing, '@/components/ui/error-state': nothing, '@/components/ui/skeleton': nothing, '@/components/ui/call-sign-chip': nothing, '@/components/ui/date-time-picker': nothing,
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription'].map(name => [name, pass])), Dialog: ({ open: shown, children }) => shown ? h('div', { role: 'dialog' }, children) : null },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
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
async function openJourneys(t, { papas, journeys = [], groupAnswer }) {
  const writes = [], asked = [], errors = []
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) }, removeChannel() {},
    channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel },
    from: table => {
      const data = { papas_basic: papas, journeys, programs: PROGRAMMES, cheetahs: CHEETAHS }[table] ?? []
      const chain = new Proxy({}, { get: (_, name) => {
        if (name === 'then') return (resolve, reject) => Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject)
        if (name === 'single' || name === 'maybeSingle') return async () => ({ data: { id: 'made', role: 'admin' }, error: null })
        return (...args) => { if (['insert', 'update'].includes(name)) writes.push([table, name, plain(args[0])]); return chain }
      } })
      return chain
    },
  }
  const page = await open(t, 'app/(dashboard)/journeys/JourneysClient.tsx', { initialJourneys: journeys, initialPapas: papas, initialCheetahs: CHEETAHS, initialPrograms: PROGRAMMES, initialOfficers: [], initialNests: [], initialEagleSquares: [] }, (h, nothing) => ({
    'next/navigation': { useSearchParams: () => new URLSearchParams() }, 'next/link': { default: () => null },
    sonner: { toast: { success() {}, warning: message => errors.push(message), error: message => errors.push(message) } },
    '@/lib/supabase/client': { createClient: () => db }, '@/lib/notify': { notifyError: error => errors.push(error.message), UserFacingError: Error },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me', role: 'admin', has_admin_access: false } }) },
    '@/hooks/useHeadedProgrammes': { useHeadedProgrammes: () => new Set() }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} },
    '@/components/journeys/JourneyTimelineDialog': nothing, '@/components/journeys/OperationalReadiness': nothing, '@/components/journeys/DutyOfficerPicker': nothing, '@/components/operations/DutyJourneyActions': nothing,
  }), { fetch: async (url, init) => {
    if (String(url).includes('music-ministers')) { asked.push([init.method, url]); return groupAnswer }
    return { ok: true, json: async () => ({ officers: [], duty_officers: [] }) }
  } })
  return { page, writes, asked, errors, journeyWrites: () => writes.filter(([table]) => table === 'journeys') }
}
const PROGRAMMES = [{ id: 'p1', name: 'Retreat', status: 'active', theatre_id: null }, { id: 'p2', name: 'Crusade', status: 'planning', theatre_id: null }]
const CHEETAHS = [{ id: 'car', call_sign: 'C1', registration_number: 'ABC' }]
const PAPAS = [{ id: 'grace', full_name: 'Grace Adeyemi', title: 'Pastor', program_id: 'p1' }, { id: 'g2', full_name: 'Music Ministers', title: '', program_id: 'p2' }]
const OPTION = '__music_ministers__'
const fill = async (page, programme, papa) => {
  await page.click('Create Journey')
  for (const [id, value] of [['program_id', programme], ['origin', 'Eagle Square'], ['destination', 'Nest'], ['papa_id', papa], ['assigned_cheetah_id', 'car']]) await page.set(id, value)
}

test('a journey for the Music Ministers: the group is made the first time and used after that', { skip: !JSDOM }, async t => {
  const made = { ok: true, json: async () => ({ papa: { id: 'g1', full_name: 'Music Ministers', title: '', program_id: 'p1' }, created: true }) }
  const { page, asked, errors, journeyWrites } = await openJourneys(t, { papas: PAPAS, groupAnswer: made })
  await fill(page, 'p1', OPTION)
  assert.equal(page.doc.getElementById('notes').placeholder, 'Which music ministers are on this journey?')
  await page.set('notes', 'Tolu and Bola'); await page.submit()
  assert.deepEqual(asked, [['POST', '/api/programs/p1/music-ministers']])
  const [, , [row]] = journeyWrites()[0]
  assert.equal(row.papa_id, 'g1'); assert.equal(row.program_id, 'p1'); assert.equal(row.notes, 'Tolu and Bola'); assert.equal(row.status, 'planned')
  assert.deepEqual(errors, [])

  await fill(page, 'p2', OPTION); await page.submit()
  assert.equal(asked.length, 1, 'a programme that has its group needs no request')
  assert.equal(journeyWrites()[1][2][0].papa_id, 'g2')
  // A Papa is chosen exactly as before.
  await fill(page, 'p1', 'grace'); await page.submit()
  assert.equal(journeyWrites()[2][2][0].papa_id, 'grace'); assert.equal(asked.length, 1)
})

test('when the group cannot be set up, the officer is told and no journey is written', { skip: !JSDOM }, async t => {
  const { page, errors, journeyWrites } = await openJourneys(t, { papas: PAPAS, groupAnswer: { ok: false, json: async () => ({ error: 'Only Command or the Head of Operations.' }) } })
  await fill(page, 'p1', OPTION); await page.submit()
  assert.deepEqual(errors, ['Only Command or the Head of Operations.'])
  assert.equal(journeyWrites().length, 0)
  assert.equal(page.doc.getElementById('papa_id').value, OPTION, 'what was filled in is still there')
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
})
