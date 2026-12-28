// The officer's home screens, rendered: the distress button, the unsent Broken
// Arrow, driver ratings, the availability prompt and roster, and the dashboard.
// The clock times below are Lagos times, whatever the machine is set to.
process.env.TZ = 'Africa/Lagos'
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
const plain = value => JSON.parse(JSON.stringify(value))
const needsDom = { skip: !JSDOM }

/** Renders one component of a real file; `imports` stands in for the database and what is around it. */
async function open(t, file, name, props, imports, globals = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/', pretendToBeVisual: true })
  // A phone: jsdom has no matchMedia of its own.
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  const previous = new Map()
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === 'window' ? dom.window : key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
  const query = require('@tanstack/react-query')
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const pass = ({ children }) => h(React.Fragment, null, children)
  const passAll = new Proxy({}, { get: (_, key) => key === '__esModule' ? true : pass })
  const nothing = new Proxy({}, { get: (_, key) => key === '__esModule' ? true : () => null })
  const tag = name => ({ children, pending, variant, size, asChild, ...rest }) => h(name, { ...rest, disabled: rest.disabled || pending || undefined }, children)
  const Close = React.createContext(null)
  const all = {
    'lucide-react': nothing, 'next/link': { __esModule: true, default: tag('a') },
    '@/components/ui/card': passAll, '@/components/ui/badge': { Badge: pass }, '@/components/ui/select': passAll, '@/components/ui/switch': nothing,
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') }, '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/error-state': { ErrorState: ({ title, onRetry }) => h('div', { 'data-error': '' }, title, h('button', { onClick: onRetry }, 'Try again')) },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(key => [key, pass])), Dialog: ({ open: shown, onOpenChange, children }) => shown ? h(Close.Provider, { value: () => onOpenChange(false) }, h('div', { role: 'dialog' }, children)) : null, DialogClose: ({ children }) => h('button', { type: 'button', onClick: React.useContext(Close) }, children) },
    '@/lib/monitoring/report-error': { reportError() {} },
    ...imports(h, nothing, React),
  }
  const cache = new Map()
  const load = source => {
    if (cache.has(source)) return cache.get(source)
    const mod = { exports: {} }
    cache.set(source, mod.exports)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText, {
      module: mod, exports: mod.exports, console: { ...console, log() {}, warn() {}, error() {} }, document: dom.window.document, window: dom.window, navigator: dom.window.navigator, URL, URLSearchParams, Set, Map, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, performance, crypto: globalThis.crypto,
      requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }), ...globals,
      require: name => name in all ? all[name] : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : name.startsWith('./') ? load(`${source.slice(0, source.lastIndexOf('/'))}/${name.slice(2)}.tsx`) : require(name),
    })
    cache.set(source, mod.exports)
    return mod.exports
  }
  const root = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount()); client.clear(); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
  })
  const settle = (ms = 30) => act(async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, ms / 6)) })
  await act(async () => root.render(h(query.QueryClientProvider, { client }, h(typeof name === 'function' ? name(load(file)) : load(file)[name], props))))
  await settle()
  const doc = dom.window.document
  const buttons = () => [...doc.querySelectorAll('button')].filter(button => !button.closest('[hidden]'))
  const button = label => { const node = buttons().find(node => (node.getAttribute('aria-label') ?? node.textContent.trim()).startsWith(label)); assert.ok(node, `${label} among ${buttons().map(node => node.getAttribute('aria-label') ?? node.textContent.trim()).join(' | ')}`); return node }
  return {
    doc, settle, button, buttons, dom,
    text: () => { const copy = doc.body.cloneNode(true); copy.querySelectorAll('[hidden]').forEach(node => node.remove()); return copy.textContent },
    click: async label => { await act(async () => button(label).click()); await settle() },
    fire: async (node, type, init = {}) => { await act(async () => { const event = new dom.window.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, init); node.dispatchEvent(event) }) },
    type: async (node, value) => act(async () => {
      Object.getOwnPropertyDescriptor(dom.window[node.tagName === 'TEXTAREA' ? 'HTMLTextAreaElement' : 'HTMLInputElement'].prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }),
  }
}

/** A stand-in for the database: `answer(table, calls)` gives { data } or { error } for each finished query. */
const database = (answer, writes = []) => {
  const from = table => {
    const calls = {}
    const chain = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return (resolve, reject) => Promise.resolve({ data: null, error: null, count: null, ...answer(table, calls) }).then(resolve, reject)
      return (...args) => { (calls[key] ??= []).push(args); if (key === 'insert') writes.push([table, plain(args[0])]); return chain }
    } })
    return chain
  }
  return { from, rpc: () => from('rpc'), auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } }, error: null }), getUser: async () => ({ data: { user: { id: 'me' } } }) } }
}

// ── Broken Arrow button ──────────────────────────────────────────────────────
async function distress(t, answer) {
  const sent = [], asked = []
  const page = await open(t, 'components/operations/DistressButton.tsx', 'default', { onTrigger: () => sent.push('sent') }, () => ({
    '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { asked.push(options.title); return answer } },
  }))
  return { page, sent, asked, node: page.button('Broken Arrow') }
}
test('a single press of Broken Arrow asks first, so a screen reader or a switch can send it too', needsDom, async t => {
  const yes = await distress(t, true)
  await yes.page.click('Broken Arrow')
  assert.deepEqual([yes.asked, yes.sent], [['Send Broken Arrow?'], ['sent']])
})
test('a pocket tap sends nothing', needsDom, async t => {
  const no = await distress(t, false)
  await no.page.fire(no.node, 'keydown', { key: 'Enter' })
  await no.page.fire(no.node, 'keyup', { key: 'Enter' })
  await no.page.settle()
  assert.deepEqual([no.asked, no.sent], [['Send Broken Arrow?'], []])
})
test('holding sends once and is not asked about', needsDom, async t => {
  const held = await distress(t, true)
  await held.page.fire(held.node, 'pointerdown', { pointerId: 1 })
  await held.page.settle(1900)
  await held.page.fire(held.node, 'pointerup', { pointerId: 1 })
  await held.page.click('Broken Arrow')
  assert.deepEqual([held.asked, held.sent], [[], ['sent']])
  assert.ok(held.page.doc.documentElement.hasAttribute('data-distress-bar'))
})

// ── An unsent Broken Arrow ───────────────────────────────────────────────────
async function card(t, lastReport, more = {}) {
  const sent = [], answers = []
  const journey = { id: 'j1', status: 'cocktail', origin: 'Nest', destination: 'Theatre', papa_id: 'papa', papas: { title: 'Pastor', full_name: 'Ade' }, duty_officers: [{ user_id: 'me', status: more.answer ?? 'acknowledged', is_lead: true }], cheetahs: null, etd: null, eta: null }
  const never = () => {}
  const page = await open(t, 'components/operations/CurrentMissionCard.tsx', 'MissionCardView', {
    journey, currentUserId: 'me', status: more.status ?? 'cocktail', updatedAt: more.updatedAt ?? null, sending: more.sending ?? false, lastReport, emergencyStatus: more.emergencyStatus ?? null, returnDestination: null, travel: null,
    location: { state: 'on', enabled: true, on: true, toggle: never }, acknowledging: false, declining: false, onAcknowledge: () => answers.push('accept'), onDecline: () => answers.push('decline'), onSend: key => sent.push(key), onEscort: never, onTravel: never, onComplete: never,
  }, (h, nothing) => ({
    '@/lib/supabase/client': { createClient: () => ({}) }, '@/components/ui/call-sign-chip': nothing, '@/components/providers/CelebrateProvider': nothing, '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/hooks/useJourneyStatus': { STATUS_CALL_SIGNS: ['first_course', 'cocktail', 'chapman', 'dessert'], EVENT_CALL_SIGNS: ['blue_cocktail', 'red_cocktail', 're_order', 'vanguard', 'arrived'] },
    '@/hooks/useLocationSharing': nothing, '@/components/operations/DutyCompletionDialog': nothing, '@/components/operations/TravelWithPapaDialog': nothing, '@/components/operations/SitrepTimer': nothing, '@/components/operations/DistressButton': nothing,
  }))
  return { page, sent, answers }
}
test('a Broken Arrow this phone did not send is never said to have been sent from it', needsDom, async t => {
  const open = { incidentId: 'i1', openedAt: '2026-12-27T10:00:00Z', acknowledgedAt: null, acknowledgedBy: null }
  const theirs = await card(t, null, { status: 'broken_arrow', updatedAt: '2026-12-27T10:00:00Z', emergencyStatus: open, sending: true })
  assert.match(theirs.page.text(), /Broken Arrow is active.*Reported 11:00.*If you hear nothing, call Command.*Command: not yet/)
  assert.doesNotMatch(theirs.page.text(), /On this phone|Broken Arrow sent|Sending Broken Arrow/, 'another report on its way is not a Broken Arrow')
})
test('Command is said to be waited for only when its record was read', needsDom, async t => {
  const unread = await card(t, null, { status: 'broken_arrow', updatedAt: '2026-12-27T10:00:00Z' })
  assert.doesNotMatch(unread.page.text(), /not yet|cknowledged/)
})
test('an answered Broken Arrow names who answered and when', needsDom, async t => {
  const answered = await card(t, null, { status: 'broken_arrow', updatedAt: '2026-12-27T10:00:00Z', emergencyStatus: { incidentId: 'i1', openedAt: null, acknowledgedAt: '2026-12-27T10:02:00Z', acknowledgedBy: 'Bola' } })
  assert.match(answered.page.text(), /Command acknowledged at 11:02.*Acknowledged by Bola/)
})
test('one sent from this phone keeps its receipt', needsDom, async t => {
  const mine = await card(t, { callSign: 'broken_arrow', at: '2026-12-27T10:00:00Z', state: 'received', incidentId: 'i1', note: null }, { status: 'broken_arrow', updatedAt: '2026-12-27T10:00:00Z' })
  assert.match(mine.page.text(), /Broken Arrow sent.*On this phone.*Server.*incident opened.*Command: not yet/)
})
test('an assignment can still be accepted or declined while the journey is in Broken Arrow', needsDom, async t => {
  const asked = await card(t, null, { status: 'broken_arrow', answer: 'pending', updatedAt: '2026-12-27T10:00:00Z' })
  await asked.page.click('Accept assignment')
  await asked.page.click('Decline')
  assert.deepEqual(asked.answers, ['accept', 'decline'])
})
test('a Broken Arrow that did not go out says so in words, and a refused one can be sent again', needsDom, async t => {
  const refused = await card(t, { callSign: 'broken_arrow', at: '2026-12-27T10:00:00Z', state: 'refused', reason: 'This journey is already closed.', note: null })
  assert.match(refused.page.text(), /Broken Arrow NOT SENT\. Command does not know\..*This journey is already closed\..*radio or phone/)
  await refused.page.click('Send Broken Arrow again')
  assert.deepEqual(refused.sent, ['broken_arrow'])
})
test('one still waiting on the phone names the time it was saved', needsDom, async t => {
  const waiting = await card(t, { callSign: 'broken_arrow', at: '2026-12-27T10:00:00Z', state: 'queued', queuedAt: '2026-12-27T10:00:00Z', note: null })
  assert.match(waiting.page.text(), /Broken Arrow NOT SENT YET\. Command does not know\..*Saved on this phone at/)
  assert.ok(!waiting.page.buttons().some(button => button.textContent.includes('again')))
})

// The card with its own data: what the phone still holds, and what the server says about it.
async function liveCard(t, { saved = [], answer, status = 'cocktail' }) {
  const changed = new Set(), removed = [], sent = [], entries = [...saved]
  const offlineQueue = {
    getAllPending: async () => [...entries], onChange: listener => { changed.add(listener); return () => changed.delete(listener) },
    removeFromQueue: async id => { removed.push(id); entries.splice(entries.findIndex(entry => entry.id === id), 1); changed.forEach(listener => listener()) },
    addToQueue: async (type, data, about) => { entries.push({ id: `new-${entries.length}`, type, data, about, timestamp: Date.now() }); changed.forEach(listener => listener()) },
  }
  const reads = []
  const db = { ...database((table, calls) => { if (table === 'journeys' && calls.single) reads.push('status'); return { data: table === 'journeys' ? { status, status_updated_at: '2026-12-27T08:00:00Z' } : [] } }), removeChannel() {} }
  const channel = { on: () => channel, subscribe: () => channel }
  db.channel = () => channel
  db.rpc = (name, args) => {
    const reply = Promise.resolve(name === 'report_journey_call_sign' ? (sent.push(plain(args)), answer(args)) : { data: null, error: null })
    reply.abortSignal = () => reply
    return reply
  }
  const journey = { id: 'j1', status, origin: 'Nest', destination: 'Theatre', papa_id: 'papa', papas: { title: 'Pastor', full_name: 'Ade' }, duty_officers: [{ user_id: 'me', status: 'acknowledged', is_lead: true }], cheetahs: null, etd: null, eta: null }
  const never = () => {}
  const page = await open(t, 'components/operations/CurrentMissionCard.tsx', 'default', { journey, currentUserId: 'me', onChanged: never, onStatusPatched: never, onAcknowledged: never }, (h, nothing) => ({
    '@/lib/supabase/client': { createClient: () => db }, '@/lib/offline-queue': { offlineQueue }, sonner: { toast: { success: never, error: never, info: never, warning: never } },
    '@/components/ui/call-sign-chip': nothing, '@/components/providers/CelebrateProvider': nothing, '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled: true, pending: false, setEnabled: never }) }, '@/components/operations/DutyCompletionDialog': nothing, '@/components/operations/TravelWithPapaDialog': nothing,
    '@/components/operations/SitrepTimer': nothing, '@/components/operations/DistressButton': { __esModule: true, default: ({ onTrigger }) => h('button', { onClick: onTrigger }, 'Hold') },
  }))
  return { page, removed, sent, entries, reads, tell: async () => { changed.forEach(listener => listener()); await page.settle() } }
}
const savedReport = (id, call_sign, timestamp, extra = {}) => ({ id, type: 'journey_report', timestamp, data: { journey_id: 'j1', call_sign, client_at: `2026-12-27T09:0${timestamp}:00Z` }, ...extra })
const received = args => ({ data: { report_id: args.p_report_id, journey_id: 'j1', call_sign: args.p_call_sign, status: args.p_call_sign, status_changed: true, received_at: new Date().toISOString() }, error: null, status: 200 })

test('an unsent Broken Arrow is still on the card after the app was closed, until the server has it', needsDom, async t => {
  const ctx = await liveCard(t, { saved: [savedReport('a', 'broken_arrow', 1)], answer: received })
  assert.match(ctx.page.text(), /Broken Arrow NOT SENT YET. Command does not know/)
  ctx.entries.length = 0
  await ctx.tell()
  assert.doesNotMatch(ctx.page.text(), /NOT SENT/)
})
test('once a second Broken Arrow is received, the refused one does not come back as "Command does not know"', needsDom, async t => {
  const ctx = await liveCard(t, { saved: [savedReport('old', 'broken_arrow', 1, { refused: { reason: 'You have not accepted this journey.', at: 1 } }), savedReport('other', 'cocktail', 0)], answer: received })
  assert.match(ctx.page.text(), /Broken Arrow NOT SENT..*You have not accepted this journey./)
  await ctx.page.click('Send Broken Arrow again')
  assert.equal(ctx.sent[0].p_call_sign, 'broken_arrow')
  assert.deepEqual(ctx.removed, ['old'], 'nothing else is taken out of the Outbox')
  assert.doesNotMatch(ctx.page.text(), /NOT SENT/)
})
test('a Broken Arrow the server refuses at once stays on the card with the reason', needsDom, async t => {
  const ctx = await liveCard(t, { answer: () => ({ data: null, error: { code: '23514', message: 'This journey is already closed' }, status: 400 }) })
  await ctx.page.click('Hold')
  assert.match(ctx.page.text(), /Broken Arrow NOT SENT. Command does not know..*This journey is already closed./)
  assert.equal(ctx.entries.length, 0, 'a refusal is not saved to be sent for ever')
})
test('a report refused only when the outbox sent it: the card reads the real status again', needsDom, async t => {
  const ctx = await liveCard(t, { answer: () => ({ data: null, error: { message: 'upstream request timeout' }, status: 504 }) })
  await ctx.page.click('Hold')
  assert.match(ctx.page.text(), /NOT SENT YET/)
  const before = ctx.reads.length
  ctx.entries[0].refused = { reason: 'This journey is already closed.', at: 1 }
  await ctx.tell()
  assert.match(ctx.page.text(), /Broken Arrow NOT SENT. /)
  assert.equal(ctx.reads.length, before + 1)
})

// ── My Operations on a weak signal ───────────────────────────────────────────
const SIGNED_IN = { data: { user: { id: 'me' } }, error: null }
const NO_ANSWER = { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } }
async function operations(t, signIn = SIGNED_IN) {
  const server = { signIn, session: { data: { session: { user: { id: 'me' } } }, error: null }, down: [] }
  const seen = { state: null, toasts: [], channels: [], listeners: {}, went: [], reads: 0 }
  const row = (id, extra = {}) => ({ id, status: 'planned', origin: 'Nest', destination: 'Theatre', program_id: 'p1', papa_id: 'papa', papas: { title: 'Pastor', full_name: id }, cheetahs: null, assigned_duty_officer_id: null, ...extra })
  const tables = {
    users: [{ id: 'me', role: 'delta_oscar', has_admin_access: false }],
    title_assignments: [{ program_id: 'p1', assigned_at: '2026-12-01', official_titles: { name: 'DO' }, programs: { id: 'p1', name: 'Retreat', status: 'active' } }],
    journeys: [row('Mine'), row('Theirs')], journey_duty_officers: [{ journey_id: 'Mine', user_id: 'me', is_lead: false, status: 'acknowledged' }],
  }
  const db = database((table, calls) => {
    seen.reads += 1
    if (server.down.includes(table) || (server.down.includes('team') && table === 'journey_duty_officers' && calls.in)) return { error: { message: 'busy' } }
    const rows = (table === 'journeys' && JSON.stringify(calls).includes('"completed') && !calls.not) ? [] : tables[table] ?? []
    return { data: calls.single || calls.maybeSingle ? rows[0] ?? null : rows }
  })
  db.auth = { getUser: async () => server.signIn, getSession: async () => server.session }
  db.removeChannel = () => {}
  db.channel = topic => {
    seen.channels.push(topic)
    const channel = { on: (_, filter, listener) => { (seen.listeners[filter.table] ??= []).push(listener); return channel }, subscribe: told => { told?.('SUBSCRIBED'); return channel } }
    return channel
  }
  const router = { replace: to => seen.went.push(to) }
  const page = await open(t, 'hooks/useMyOperations.ts', hooks => () => { seen.state = hooks.useMyOperations(); return null }, {}, () => ({
    'next/navigation': { useRouter: () => router }, sonner: { toast: { info: message => seen.toasts.push(message), error() {} } }, '@/lib/supabase/client': { createClient: () => db },
    '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} }, '@/hooks/useBrowserSnapshot': { useOnlineStatus: () => true }, '@/lib/services/notificationService': { notificationService: { showNotification: async () => {} } },
    '@/lib/unit-access': { fetchActiveUnitMemberships: async () => ({ memberships: [], error: null }), memberUnitSlugs: () => [] },
  }))
  return { page, server, seen, again: async () => { await page.fire(page.dom.window, 'online'); await page.settle() }, mine: () => seen.state.journeys.map(journey => `${journey.id}:${journey.status}`).join() }
}

test('a sign-in that cannot be checked is a failed load, and live updates start once one succeeds', needsDom, async t => {
  const ctx = await operations(t, NO_ANSWER)
  assert.deepEqual([ctx.seen.state.loading, ctx.seen.state.loadFailed, ctx.seen.state.userId], [false, true, null], 'not "No active mission"')
  assert.equal(ctx.seen.channels.length, 0)
  ctx.server.signIn = SIGNED_IN
  await ctx.again()
  assert.equal(ctx.seen.state.liveState, 'live')
  assert.equal(ctx.mine(), 'Mine:planned,Theirs:planned')
  assert.equal(ctx.seen.channels.length, 1)
  ctx.server.signIn = NO_ANSWER
  await ctx.again()
  assert.equal(ctx.seen.state.loadFailed, true)
  assert.equal(ctx.seen.state.liveState, 'stale')
  assert.equal(ctx.mine(), 'Mine:planned,Theirs:planned', 'the mission stays on the screen')
  assert.deepEqual(ctx.seen.went, [], 'he is still signed in')
  ctx.server.session = { data: { session: null }, error: null }
  await ctx.again()
  assert.deepEqual(ctx.seen.went, ['/login'], 'only a phone with no session is signed out')
})
test('a failed team or assignment read keeps the mission, says it is out of date, and does not announce it as new later', needsDom, async t => {
  const ctx = await operations(t)
  for (const table of ['journey_duty_officers', 'team', 'title_assignments', 'users']) {
    ctx.server.down = [table]
    await ctx.again()
    assert.equal(ctx.seen.state.liveState, 'stale', table)
    assert.equal(ctx.mine(), 'Mine:planned,Theirs:planned', table)
    ctx.server.down = []
    await ctx.again()
    assert.equal(ctx.seen.state.liveState, 'live', table)
  }
  assert.deepEqual(ctx.seen.toasts, [])
})
test('another officer’s call sign changes the feed without asking the server again', needsDom, async t => {
  const ctx = await operations(t)
  const before = ctx.seen.reads
  await require('react').act(async () => ctx.seen.listeners.journeys.at(-1)({ eventType: 'UPDATE', new: { id: 'Theirs', status: 'cocktail', program_id: 'p1', papa_id: 'papa', assigned_duty_officer_id: null }, old: { id: 'Theirs' } }))
  assert.equal(ctx.mine(), 'Mine:planned,Theirs:cocktail')
  assert.equal(ctx.seen.reads, before)
})

// ── Driver ratings ───────────────────────────────────────────────────────────
const trips = ['a', 'b', 'c'].map(id => ({ id, origin: 'Nest', destination: 'Theatre', papa_id: 'papa', papas: { title: 'Pastor', full_name: id.toUpperCase() } }))
async function ratings(t, rated) {
  const db = database(table => table === 'driver_feedback' ? rated() : { data: trips.map(trip => ({ journey_id: trip.id, cheetah_id: `car-${trip.id}`, driver_name: `Driver ${trip.id}`, assignment_role: 'primary', status: 'active' })) })
  return open(t, 'components/operations/DriverRatings.tsx', 'default', { journeys: trips, userId: 'me', pendingOnly: true }, () => ({ '@/lib/supabase/client': { createClient: () => db }, sonner: { toast: {} } }))
}
test('three trips to rate are one form and two lines, and switching keeps what was given', needsDom, async t => {
  const page = await ratings(t, () => ({ data: [] }))
  const shownForms = () => page.buttons().filter(button => (button.getAttribute('aria-label') ?? '').length && !button.closest('[hidden]')).length
  assert.ok(shownForms() > 0)
  assert.equal(page.buttons().filter(button => button.textContent.startsWith('Rate Driver')).map(button => button.textContent.trim()).join('|'), 'Rate Driver b · Pastor B|Rate Driver c · Pastor C')
  assert.ok(!page.buttons().some(button => button.textContent === 'Send rating'), 'nothing to send before a star is given')
  const star = page.doc.querySelector('[aria-label^="Overall rating for Driver a"]')
  await page.fire([...star.querySelectorAll('button,input')].at(-1), 'click')
  await page.settle()
  assert.ok(page.button('Send rating'))
  await page.click('Rate Driver b')
  assert.ok(!page.buttons().some(button => button.textContent === 'Send rating'))
  await page.click('Rate Driver a')
  assert.ok(page.button('Send rating'), 'the star given before is still there')
})
test('a check that failed is not "not rated yet": it says so and can be tried again', needsDom, async t => {
  let answer = { error: { message: 'busy' } }
  const page = await ratings(t, () => answer)
  assert.match(page.text(), /Could not check which drivers/)
  assert.doesNotMatch(page.text(), /Rate your driver/)
  answer = { data: trips.slice(0, 2).map(trip => ({ journey_id: trip.id, cheetah_id: `car-${trip.id}`, rating: 5 })) }
  await page.click('Try again')
  assert.match(page.text(), /Driver c/)
  assert.doesNotMatch(page.text(), /Driver a/)
})

// ── Availability ─────────────────────────────────────────────────────────────
const LATER = new Date(Date.now() + 86_400_000).toISOString()
const missionImports = (db, said, extra = {}) => h => ({
  '@/lib/supabase/client': { createClient: () => db }, sonner: { toast: { success: m => said.push(m), info: m => said.push(m), error: m => said.push(m) } },
  '@/hooks/usePlatformState': { usePlatformState: () => ({ testMode: false }) }, '@/components/platform/OfficerPicker': { OfficerPicker: () => null },
  '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { extra.asked?.push(options.title); return extra.answer ?? true } },
  '@/lib/notify': { notifyError: (error, message) => said.push(message), UserFacingError: Error },
})
const request = (id, extra = {}) => ({ id, program_id: 'p1', title: `Request ${id}`, message: null, status: 'open', audience: 'all', deadline: LATER, created_at: '2026-12-27T08:00:00Z', mission_request_recipients: [{ user_id: 'me' }], ...extra })

test('a note belongs to one answer, and a second answer is told the first one stands', needsDom, async t => {
  const writes = [], said = []
  const db = database((table, calls) => calls.insert ? { error: { code: '23505', message: 'duplicate key' } } : { data: table === 'mission_requests' ? [request('r1')] : [] }, writes)
  const page = await open(t, 'components/missions/MissionAvailability.tsx', 'MissionRequestPrompt', { currentUserId: 'me' }, missionImports(db, said))
  await page.click('Not available')
  await page.type(page.doc.querySelector('textarea'), 'I am travelling')
  await page.click('Cancel')
  await page.click('Yes, available')
  assert.equal(page.doc.querySelector('textarea').value, '', 'the note of the answer that was cancelled')
  await page.click('Confirm')
  assert.deepEqual(writes, [['mission_responses', { request_id: 'r1', user_id: 'me', response: 'yes', note: null }]])
  assert.match(said.join(), /already answered.*first answer stands/)
})
test('an answered request is not asked again when the answers could not be read', needsDom, async t => {
  const db = database(table => table === 'mission_requests' ? { data: [request('r1')] } : { error: { message: 'busy' } })
  const page = await open(t, 'components/missions/MissionAvailability.tsx', 'MissionRequestPrompt', { currentUserId: 'me' }, missionImports(db, []))
  assert.equal(page.buttons().length, 0)
})
async function roster(t, answer) {
  const page = await open(t, 'components/missions/MissionAvailability.tsx', 'AvailabilityRosterButton', { programId: 'p1', programName: 'Retreat', programStatus: 'active' }, missionImports(database(answer), []))
  await openRoster(page)
  return page
}
const openRoster = async page => { await page.fire(page.buttons()[0], 'click'); await page.settle() }
test('a roster that could not be read never says nobody was asked', needsDom, async t => {
  const page = await roster(t, table => table === 'mission_requests' ? { error: { message: 'busy' } } : { data: [] })
  assert.ok(page.doc.querySelector('[data-error]'), page.text())
  assert.doesNotMatch(page.text(), /No availability request has been sent|Nobody has been asked/)
})
test('answers to an earlier open request stay on the roster after a second one is sent', needsDom, async t => {
  const officer = (id, name) => ({ id: `answer-${id}`, user_id: id, response: 'yes', note: null, responded_at: '2026-12-27T09:00:00Z', users: { id, full_name: name, oscar: null, team: null, photo_url: null } })
  const asked = []
  const page = await roster(t, (table, calls) => {
    if (table === 'mission_requests') return { data: [request('second', { audience: 'female' }), request('first', { audience: 'male' })] }
    if (table === 'mission_responses') { asked.push(plain(calls.in)); return { data: [officer('ben', 'Ben Male'), officer('ada', 'Ada Female')] } }
    return { data: [] }
  })
  assert.deepEqual(asked[0], [['request_id', ['second', 'first']]])
  assert.match(page.text(), /Ben Male/)
  assert.match(page.text(), /Ada Female/)
  assert.match(page.text(), /Answers to 2 open requests/)
})

test('a broadcast says how many officers it reaches before it goes, and the form is clean afterwards', needsDom, async t => {
  const posted = [], extra = { asked: [], answer: false }, said = []
  const db = database(table => table === 'users' ? { count: 42 } : { data: [] })
  const imports = missionImports(db, said, extra)
  const page = await open(t, 'components/missions/MissionAvailability.tsx', 'RequestAvailabilityButton', { programId: 'p1', programName: 'Retreat' }, imports,
    { fetch: async (url, init) => { posted.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ recipients: 42 }) } } })
  const sendButton = () => page.buttons().filter(button => !button.disabled).at(-1)
  await openRoster(page)
  await page.type(page.doc.querySelector('textarea'), 'Please help')
  await page.fire(sendButton(), 'click'); await page.settle()
  assert.deepEqual([extra.asked, posted.length], [['Ask 42 officers?'], 0], 'nobody is alerted when the answer is no')
  extra.answer = true
  await page.fire(sendButton(), 'click'); await page.settle()
  assert.equal(posted[0].message, 'Please help')
  assert.match(said.join(), /Request sent to 42 officers/)
  await openRoster(page)
  assert.equal(page.doc.querySelector('textarea').value, '')
})

// ── Dashboard ────────────────────────────────────────────────────────────────
async function dashboard(t, tables, { role = 'delta_oscar', globals = {}, live = [] } = {}) {
  const db = database(table => tables[table] ? tables[table]() : { data: [], count: 0 })
  const router = { push() {}, replace() {} }, me = { id: 'me', full_name: 'Ada Obi', role, has_admin_access: false, is_active: true, oscar: null, team: null }
  return open(t, 'app/(dashboard)/dashboard/page.tsx', 'default', {}, (h, nothing) => ({
    'next/navigation': { useRouter: () => router }, 'next/dynamic': { __esModule: true, default: () => () => null }, sonner: { toast: {} },
    '@/lib/supabase/client': { createClient: () => db }, '@/lib/supabase/error-utils': { retryTransientRead: run => run() },
    '@/hooks/useMyOperations': { isOpenProgramStatus: status => status !== 'completed' && status !== 'archived' },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: me, isLoading: false, refetch: async () => ({ data: me }) }) },
    '@/hooks/useUnitAccess': { useMyUnitMemberships: () => ({ memberships: [] }) }, '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} }, '@/hooks/usePWAInstall': { usePWAInstall: () => ({ isInstalled: true }) },
    '@/components/route/Hood': { Hood: ({ title, description, status, actions, children }) => h('header', null, title, ' ', description, status, actions, children) },
    '@/components/route/Circuit': { Circuit: () => null }, '@/components/route/shell': { useNavWide: () => false, useMedia: () => false },
    '@/components/route/PageParts': {
      Section: ({ title, count, actions, children }) => h('section', null, title, ': ', count, actions, children), Rows: ({ children }) => h('ul', null, children),
      Row: ({ title, detail, trailing, href, onOpen }) => h('li', null, h(href ? 'a' : onOpen ? 'button' : 'div', { href, onClick: onOpen }, title, ' ', detail, trailing)),
      Facts: ({ children }) => h('dl', null, children), Fact: ({ name, detail, children }) => h('p', null, name, ': ', children, ' (', detail, ')'),
    },
    '@/components/ErrorBoundary': { ErrorBoundary: ({ children }) => children },
    '@/components/operations/ConnectionStatusPill': { __esModule: true, default: ({ state }) => h('i', { 'data-pill': state ?? 'quiet' }) },
    '@/components/dashboard/JourneyAlerts': {
      useLiveJourneys: () => ({ journeys: live, failed: false, checkedAt: Date.now() }), circuitJourneys: () => [], roadCounts: () => ({ moving: 0, theatre: 0, planned: 0, broken: 0 }),
      withoutDutyOfficer: () => live, journeyHref: journey => `/journeys?highlight=${journey.id}`, JourneysNotChecked: () => null, PlannedArrivals: () => null, AlsoNeedsYou: ({ children }) => h('ul', null, children),
    },
    ...Object.fromEntries(['dashboard/OfficerStatusReportButton', 'dashboard/OnlineNow', 'pwa/PWAInstallModal', 'missions/MissionAvailability', 'den/MyDenWork'].map(name => [`@/components/${name}`, nothing])),
  }), globals)
}
const trip = (id, status, extra = {}) => ({ id, status, origin: 'Nest', destination: 'Theatre', etd: null, papa_id: 'papa', papas: { title: 'Pastor', full_name: id }, programs: { status: 'active' }, ...extra })
const duties = (...rows) => () => ({ data: rows.map(([journey_id, status]) => ({ journey_id, status })) })

test('the dashboard names the mission being driven, and says when another needs an answer', needsDom, async t => {
  const page = await dashboard(t, {
    journey_duty_officers: duties(['New', 'pending'], ['Driving', 'acknowledged'], ['Ended', 'acknowledged']),
    journeys: () => ({ data: [trip('New', 'planned', { etd: '2026-12-27T06:00:00Z' }), trip('Ended', 'cocktail', { programs: { status: 'completed' } }), trip('Driving', 'cocktail', { etd: '2026-12-27T09:00:00Z' })] }),
  })
  assert.match(page.button('Current mission').textContent, /Pastor Driving.*Open My Ops/)
  assert.match([...page.doc.querySelectorAll('a[href="/my-operations"]')].map(link => link.textContent).join(), /1 more assignment needs your answer/)
  assert.match(page.text(), /My journeys: 2/)
  assert.doesNotMatch(page.text(), /Ended/, 'its programme is over, as in My Operations')
})
test('an assignment waiting for an answer is asked for, never called active', needsDom, async t => {
  const page = await dashboard(t, { journey_duty_officers: duties(['New', 'pending']), journeys: () => ({ data: [trip('New', 'planned')] }) })
  assert.match(page.button('Answer needed: accept or decline').textContent, /Answer now/)
})
test('a refresh that fails keeps the page and says how old it is; it recovers with one tap', needsDom, async t => {
  let down = false
  const page = await dashboard(t, { journey_duty_officers: () => down ? { error: { message: 'busy' } } : { data: [{ journey_id: 'Mine', status: 'acknowledged' }] }, journeys: () => ({ data: [trip('Mine', 'planned')] }) })
  assert.match(page.text(), /Next assignment/)
  down = true
  await page.click('Refresh dashboard')
  assert.match(page.text(), /Could not refresh\. Showing what was loaded at \d\d:\d\d/)
  assert.match(page.text(), /Next assignment/)
  assert.ok(page.doc.querySelector('[data-pill=stale]'))
  down = false
  await page.click('Try again')
  assert.doesNotMatch(page.text(), /Could not refresh/)
})
test('coming back to the dashboard reads it again only when it is more than two minutes old, without a skeleton', needsDom, async t => {
  let ahead = 0, reads = 0
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [Date.now() + ahead])) } static now() { return Date.now() + ahead } }
  const page = await dashboard(t, { journey_duty_officers: () => { reads += 1; return { data: [{ journey_id: 'Mine', status: 'acknowledged' }] } }, journeys: () => ({ data: [trip('Mine', reads > 1 ? 'cocktail' : 'planned')] }) }, { globals: { Date: Clock } })
  const comeBack = async () => { await page.fire(page.doc, 'visibilitychange'); await page.settle() }
  assert.equal(reads, 1)
  ahead = 60_000
  await comeBack()
  assert.equal(reads, 1)
  ahead = 3 * 60_000
  await comeBack()
  assert.equal(reads, 2)
  assert.match(page.text(), /Current mission/)
})
test('a first load that fails shows no counts, and a programme that was not read is not "none active"', needsDom, async t => {
  const failed = await dashboard(t, { journey_duty_officers: () => ({ error: { message: 'busy' } }) })
  assert.match(failed.text(), /Dashboard data unavailable/)
  assert.doesNotMatch(failed.text(), /My journeys/)
})
test('Command: open incidents ask for attention only when there are some, and an unread programme is said to be unread', needsDom, async t => {
  const count = value => () => ({ data: [], count: value })
  const page = await dashboard(t, { programs: () => ({ error: { message: 'busy' } }), papas: count(3), cheetahs: count(2), journeys: count(1), incidents: count(0) }, { role: 'admin' })
  assert.match(page.text(), /Incidents: 0 \(None open\)/)
  assert.match(page.text(), /The active programme could not be checked/)
  assert.doesNotMatch(page.text(), /nominal|No programme is active/)
})
test('Command: the first journey that leaves with nobody to escort it is the one action, and it opens that journey', needsDom, async t => {
  const leaves = new Date(Date.now() + 2 * 3600_000), clock = leaves.toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' })
  const page = await dashboard(t, {}, { role: 'admin', live: [trip('Ade', 'planned', { etd: leaves.toISOString() })] })
  const action = [...page.doc.querySelectorAll('a')].find(link => /Assign a duty officer/.test(link.textContent))
  assert.ok(action.textContent.includes(`Pastor Ade leaves at ${clock}`), action.textContent)
  assert.equal(action.getAttribute('href'), '/journeys?highlight=Ade')
})
test('Command: the list of what waits starts with the longest late, stays short, and has one orange button at most', needsDom, async t => {
  const now = Date.now(), at = minutes => new Date(now + minutes * 60_000).toISOString()
  const live = Array.from({ length: 9 }, (_, index) => trip(`P${index}`, 'planned', { etd: at(70 + index) })).concat(trip('Late', 'planned', { etd: at(-30), assigned_duty_officer_id: 'x' }))
  const page = await open(t, 'components/dashboard/JourneyAlerts.tsx', 'AlsoNeedsYou', { journeys: live, checkedAt: now, incidents: 2, orange: true }, h => ({
    '@/lib/supabase/client': { createClient: () => ({}) },
    '@/components/ui/button': { Button: ({ variant, asChild, children, className, ...rest }) => h(asChild ? 'div' : 'button', { ...rest, 'data-variant': variant }, children) },
  }))
  const rows = () => [...page.doc.querySelectorAll('li')].map(row => row.textContent)
  assert.match(rows()[0], /Late has not left yet/)
  assert.equal(rows().length, 7, 'six and the open incidents')
  assert.match(rows()[6], /2 open incidents/)
  assert.equal(page.doc.querySelectorAll('[data-variant="default"]').length, 1)
  await page.click('Show all 10')
  assert.equal(rows().length, 11)
  assert.equal(page.doc.querySelectorAll('[data-variant="default"]').length, 1)
})
