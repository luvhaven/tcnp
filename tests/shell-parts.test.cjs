const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('the notices and the inbox around every page', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const { window } = dom, { document } = window
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.HTMLElement.prototype.scrollIntoView = () => {}
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : name === 'getComputedStyle' ? window[name].bind(window) : window[name] })
  }
  Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement } })

  const React = require('react'), { act } = React, h = React.createElement
  const { createRoot } = require('react-dom/client')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')

  // The database: each read or save is recorded, and `answer` decides what comes back.
  // The running Undo timers, so a test can see one cancelled without racing it.
  let undoTime = 8000
  const undoTimers = new Set()
  const requests = [], said = [], went = [], questions = [], sent = []
  let answer = () => ({ data: [], error: null }), agree = true, pathname = '/dashboard', inbox, user = { id: 'officer', role: 'delta_oscar' }
  const from = table => {
    const request = { table, action: 'select', filters: {} }
    const query = { then: (yes, no) => { requests.push(request); return Promise.resolve(answer(request)).then(yes, no) } }
    query.select = () => query
    query.update = values => { request.action = 'update'; request.values = values; return query }
    query.eq = (column, value) => { request.filters[column] = value; return query }
    query.in = (column, value) => { request.filters[column] = value; return query }
    query.limit = n => { request.limit = n; return query }
    query.order = () => query
    query.maybeSingle = () => query
    return query
  }
  const channel = { on: () => channel, subscribe: () => channel }
  const client = { from, channel: () => channel, removeChannel() {} }
  const toast = Object.fromEntries(['success', 'info', 'warning', 'error'].map(kind => [kind, (title, options) => { said.push([kind, title, options]) }]))
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, {
      module: mod, exports: mod.exports, window, document, navigator: window.navigator, localStorage: window.localStorage, Event: window.Event, console, process, setTimeout: (run, ms, ...rest) => { const timer = setTimeout(run, ms === 8000 ? undoTime : ms, ...rest); if (ms === 8000) undoTimers.add(timer); return timer }, clearTimeout: timer => { undoTimers.delete(timer); clearTimeout(timer) }, Date, Intl,
      fetch: async (url, options) => { sent.push([url, JSON.parse(options.body)]); return { ok: true, json: async () => ({ success: true }) } },
      require(name) {
        if (name === '@/lib/supabase/client') return { createClient: () => client }
        if (name === '@/hooks/useCurrentUser') return { useCurrentUser: () => ({ data: user }) }
        if (name === '@/hooks/useNotifications') return { useNotifications: () => inbox, resolveNotificationRoute: n => n.route ?? null }
        if (name === '@/components/providers/ConfirmProvider') return { useConfirm: () => async options => { questions.push(options); return agree } }
        if (name === '@/lib/journey-updates') return { broadcastJourneyUpdate: (id, kind) => sent.push([id, kind]) }
        if (name === '@/lib/monitoring/report-error') return { reportError() {} }
        if (name === '@/lib/device-push') return { syncAppBadge() {} }
        if (name === '@/lib/sign-out') return { OPEN_NOTIFICATIONS_EVENT: 'open-inbox', UNREAD_NOTIFICATIONS_EVENT: 'unread' }
        if (name === '@/lib/password-reset-handoff') return { startForgotPasswordFlow: async () => false }
        if (name === '@/components/layout/nav-config') return { canReadAuditLogs: () => false }
        if (name === 'sonner') return { toast }
        if (name === 'framer-motion') {
          const plain = tag => ({ initial: _i, animate: _a, exit: _e, transition: _t, layout: _l, layoutId: _d, children, ...props }) => h(tag, props, children)
          const parts = {}
          return { AnimatePresence: ({ children }) => children, motion: new Proxy(parts, { get: (_, tag) => parts[tag] ??= plain(tag) }) }
        }
        const router = load.router ??= { push: href => went.push(href) }
        if (name === 'next/navigation') return { useRouter: () => router, usePathname: () => pathname }
        if (name.startsWith('@/')) { const next = name.slice(2); return load(fs.existsSync(`${next}.tsx`) ? `${next}.tsx` : `${next}.ts`) }
        return require(name)
      },
    }, { filename: file })
    cache.set(file, mod.exports)
    return mod.exports
  }

  let root, provider
  const settle = (ms = 5) => act(async () => new Promise(resolve => setTimeout(resolve, ms)))
  const mount = async element => {
    if (root) await act(async () => root.unmount())
    for (const list of [requests, said, went, questions, sent]) list.length = 0
    agree = true
    root = createRoot(document.getElementById('root'))
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } })
    provider = child => h(QueryClientProvider, { client: queries }, child)
    await act(async () => root.render(provider(element)))
    await settle()
  }
  const text = () => document.body.textContent
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(label) || b.getAttribute('aria-label') === label)
  const click = async label => { await act(async () => button(label).click()); await settle() }
  const type = async (label, value) => act(async () => {
    const input = document.getElementById([...document.querySelectorAll('label')].find(node => node.textContent.startsWith(label)).htmlFor)
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  t.after(async () => {
    await act(async () => root?.unmount())
    window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  // ── A new duty assignment ──────────────────────────────────────────────────
  const Mission = load('components/missions/MissionNotificationHandler.tsx').default
  const duty = { id: 'a1', journey_id: 'j1', is_lead: true, journeys: { papa_id: 'p1', status: 'planned', origin: 'Eagle Square', destination: 'The Nest', etd: '2026-12-27T14:30:00Z', papas: { title: 'Pastor', full_name: 'Test Papa' } } }
  const missionDatabase = changed => request => request.action === 'update' ? { data: changed, error: null } : { data: [duty], error: null }

  await t.test('the assignment says who, when and where', async () => {
    answer = missionDatabase([{ id: 'a1', journey_id: 'j1' }])
    await mount(h(Mission))
    assert.match(text(), /Pastor Test Papa.*Lead duty officer.*27 Dec 2026, 15:30.*Eagle Square to The Nest/)
    assert.ok(document.documentElement.hasAttribute('data-mission-alert'))
  })

  await t.test('declining asks first, and changes only an assignment that is still waiting', async () => {
    await mount(h(Mission))
    agree = false
    await click('Decline')
    assert.equal(questions.length, 1)
    assert.ok(!requests.some(r => r.action === 'update'), 'a stray tap declines nothing')
    agree = true
    await click('Decline')
    const save = requests.find(r => r.action === 'update')
    assert.equal(save.values.status, 'rejected')
    assert.deepEqual(save.filters, { id: 'a1', status: 'pending' })
    assert.deepEqual(sent, [['j1', 'declined']])
    assert.match(said[0][1], /Assignment declined/)
  })

  await t.test('an assignment that has gone, or no signal, is never reported as done', async () => {
    answer = missionDatabase([])
    await mount(h(Mission))
    await click('Accept')
    assert.deepEqual(said.map(s => s[0]), ['error'])
    assert.match(JSON.stringify(said), /already changed/)
    assert.deepEqual(sent, [])
    answer = request => request.action === 'update' ? { data: null, error: { message: 'TypeError: Failed to fetch' } } : { data: [duty], error: null }
    await mount(h(Mission))
    await click('Decline')
    assert.deepEqual(said.map(s => s[0]), ['error'])
  })

  await t.test('it plays nothing and asks the phone for nothing', () => {
    const source = fs.readFileSync('components/missions/MissionNotificationHandler.tsx', 'utf8')
    assert.doesNotMatch(source, /new Audio|requestPermission|Principal/)
  })

  // ── The inbox ──────────────────────────────────────────────────────────────
  const row = (id, extra = {}) => ({ id, user_id: 'officer', title: `Alert ${id}`, message: `Message ${id}`, type: 'info', is_read: true, metadata: null, journey_id: null, created_at: new Date(Date.UTC(2026, 11, 27, 12) - Number(id) * 60_000).toISOString(), ...extra })
  const bell = (rows, unreadCount) => ({ notifications: rows, unreadCount, loading: false, error: false, userId: 'officer', reload() {}, markAsRead: async () => {}, markAllAsRead: async () => {}, deleteNotifications: async () => true, dismissAll: async () => true })
  const newest = Array.from({ length: 10 }, (_, i) => row(String(i + 1)))
  const Center = load('components/notifications/NotificationCenter.tsx').default
  const openInbox = async () => { await act(async () => document.getElementById('notification-bell').click()); await settle() }

  await t.test('Unread and Emergency look past the ten newest', async () => {
    inbox = bell(newest, 34)
    const older = [row('40', { is_read: false }), row('41', { is_read: false, type: 'broken_arrow', title: 'Broken Arrow' })]
    answer = request => ({ error: null, data: older.filter(n => request.filters.is_read === undefined ? n.type === request.filters.type : n.is_read === request.filters.is_read) })
    await mount(h(Center))
    await openInbox()
    assert.equal(requests.length, 0, 'the newest ten need no second read')
    await click('Unread')
    assert.match(text(), /Alert 40/)
    assert.doesNotMatch(text(), /all caught up/)
    await click('Emergency')
    assert.match(text(), /Broken Arrow/)
    assert.doesNotMatch(text(), /Alert 40/)
    assert.deepEqual(requests.map(r => r.filters), [{ user_id: 'officer', is_read: false }, { user_id: 'officer', type: 'broken_arrow' }])
  })

  await t.test('a tab that could not be read says so, and Retry reads it', async () => {
    answer = () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } })
    await mount(h(Center))
    await openInbox()
    await click('Unread')
    assert.match(text(), /couldn't load/)
    assert.doesNotMatch(text(), /all caught up/)
    answer = () => ({ data: [], error: null })
    await click('Retry')
    assert.match(text(), /all caught up/)
  })

  await t.test('a save that finishes after moving to another tab does not leave that tab loading for ever', async () => {
    const later = (ms, value) => new Promise(resolve => setTimeout(resolve, ms, value))
    inbox = { ...bell(newest, 34), markAsRead: () => later(30) }
    answer = request => later(request.filters.type ? 60 : 0, { error: null, data: [request.filters.type ? row('41', { type: 'broken_arrow', title: 'Broken Arrow' }) : row('40', { is_read: false })] })
    await mount(h(Center))
    await openInbox()
    await click('Unread')
    await click('Mark notification as read')
    await click('Emergency')
    await settle(200)
    assert.match(text(), /Broken Arrow/)
    assert.equal(document.querySelector('.skeleton'), null)
    inbox = bell(newest, 34)
  })

  await t.test('older alerts can be reached, and one that leads nowhere opens in place', async () => {
    answer = request => ({ error: null, data: Array.from({ length: Math.min(request.limit, 12) }, (_, i) => row(String(i + 1))) })
    await mount(h(Center))
    await openInbox()
    await click('Load older')
    assert.match(text(), /Alert 12/)
    assert.equal(button('Load older'), undefined, 'nothing older is left')
    const alert = button('Alert 12')
    assert.equal(alert.getAttribute('aria-expanded'), 'false')
    await click('Alert 12')
    assert.equal(button('Alert 12').getAttribute('aria-expanded'), 'true')
    assert.deepEqual(went, [])
  })

  await t.test('a dismissed alert can be brought back, and is deleted only when Undo is over or the inbox closes', async () => {
    const deleted = []
    answer = () => ({ data: [], error: null })
    const rows = [row('1', { is_read: false }), row('2')]
    inbox = { ...bell(rows, 1), deleteNotifications: async ids => { deleted.push([...ids]); inbox = bell(inbox.notifications.filter(n => !ids.includes(n.id)), 0); return true } }
    await mount(h(Center))
    await openInbox()
    // Waits for the result, not for a number of milliseconds a busy machine can miss.
    const until = async done => { for (let i = 0; i < 1000 && !done(); i++) await settle(5) }
    const badge = () => document.getElementById('notification-bell').getAttribute('aria-label')

    // The first row is Alert 1, the unread one.
    await click('Dismiss notification')
    assert.doesNotMatch(text(), /Alert 1/)
    assert.match(text(), /Notification dismissed/)
    assert.equal(badge(), 'Notifications', 'it stops counting at once')
    await settle(60)
    assert.deepEqual(deleted, [], 'nothing is deleted while Undo is offered')
    await click('Undo')
    assert.match(text(), /Alert 1/)
    assert.equal(badge(), 'Notifications (1 unread)')
    assert.equal(button('Undo'), undefined)

    // Both, then the inbox is closed: one request for the two of them.
    await click('Dismiss notification')
    await click('Dismiss notification')
    assert.match(text(), /2 notifications dismissed/)
    await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })))
    await until(() => deleted.length > 0)
    assert.deepEqual(deleted, [['1', '2']])

    // Left open, it is deleted when the time is over.
    undoTime = 20
    inbox = { ...bell([row('3')], 0), deleteNotifications: async ids => { deleted.push([...ids]); return true } }
    await mount(h(Center))
    await openInbox()
    await click('Dismiss notification')
    await until(() => deleted.length > 1 && !button('Undo'))
    assert.deepEqual(deleted.at(-1), ['3'])
    assert.equal(button('Undo'), undefined)
    undoTime = 8000
  })

  await t.test('leaving the app before Undo is over deletes nothing', async () => {
    const deleted = []
    inbox = { ...bell([row('1')], 0), deleteNotifications: async ids => { deleted.push(ids); return true } }
    await mount(h(Center))
    await openInbox()
    undoTimers.clear()
    await click('Dismiss notification')
    assert.equal(undoTimers.size, 1, 'it would be deleted later')
    await mount(null)
    assert.equal(undoTimers.size, 0, 'and now it will not be')
    await settle(30)
    assert.deepEqual(deleted, [])
  })

  await t.test('alerts sit under the Lagos day they came in, with a clock time', async () => {
    const { groupByDay } = load('lib/notification-days.ts')
    const now = new Date('2026-12-30T10:00:00Z')
    const at = created_at => ({ created_at })
    // 23:30 UTC is 00:30 the next day in Lagos.
    const groups = groupByDay([at('2026-12-30T09:00:00Z'), at('2026-12-29T23:30:00Z'), at('2026-12-29T22:30:00Z'), at('2026-12-27T08:00:00Z')], now)
    assert.equal(JSON.stringify(groups.map(g => [g.day, g.rows.length])), JSON.stringify([['Today', 2], ['Yesterday', 1], ['27 Dec 2026', 1]]))
    inbox = bell([row('1', { created_at: '2020-03-01T13:05:00Z' })], 0)
    await mount(h(Center))
    await openInbox()
    assert.match(text(), /1 Mar 2020/)
    assert.match(text(), /14:05/)
    assert.doesNotMatch(text(), /years ago/)
  })

  // ── The password that is 180 days old ──────────────────────────────────────
  const { PasswordEnforcer } = load('components/security/PasswordEnforcer.tsx')
  const passwords = (duties, error = null) => request => request.table === 'users'
    ? { data: { password_last_changed: '2020-01-01T00:00:00Z', password_last_notified: null }, error: null }
    : { data: duties, error }

  await t.test('an officer on duty is reminded, not locked out; not knowing counts as on duty', async () => {
    for (const database of [passwords([{ id: 'a1', journeys: { status: 'in_transit', etd: null, scheduled_departure: null } }]), passwords(null, { message: 'timeout' })]) {
      answer = database
      await mount(h(PasswordEnforcer))
      assert.equal(document.querySelector('[role="dialog"]'), null)
      assert.equal(said[0][1], 'Your password has expired')
      said[0][2].action.onClick()
      assert.deepEqual(went, ['/change-password'])
    }
  })

  await t.test('off duty, the sheet asks for it, has no dead Close button, and leaves the officer signed in', async () => {
    answer = passwords([])
    await mount(h(PasswordEnforcer))
    assert.ok(document.querySelector('[role="dialog"]'))
    assert.equal(button('Close'), undefined)
    assert.ok(button('Show new password'))
    assert.deepEqual([...document.querySelectorAll('input')].map(i => i.autocomplete), ['current-password', 'new-password'])
    await type('Current password', 'old-password')
    await type('New password', 'short')
    await click('Update password')
    assert.match(text(), /at least 8 characters/)
    assert.equal(sent.length, 0)
    await type('New password', 'long-enough')
    await click('Update password')
    assert.deepEqual(sent, [['/api/auth/change-password', { current_password: 'old-password', new_password: 'long-enough' }]])
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.match(said[0][1], /still signed in/)
  })

  // ── Your profile ───────────────────────────────────────────────────────────
  await t.test('the profile request is a card on the Dashboard, once a day, for what the officer can add', async () => {
    const { ProfileCompletionEnforcer } = load('components/security/ProfileCompletionEnforcer.tsx')
    const { FloatingStack } = load('components/layout/FloatingStack.tsx')
    const page = shown => h(React.Fragment, null, h(FloatingStack, null, null), shown && h(ProfileCompletionEnforcer))
    // As in the app: the column is on the page before the request is mounted.
    const visit = async () => { await mount(page(false)); await act(async () => root.render(provider(page(true)))); await settle() }
    user = { id: 'officer', role: 'delta_oscar', full_name: 'Ada', photo_url: null, phone: '0800', oscar: null, team: null }
    for (const elsewhere of ['/my-operations', '/chat', '/tracking/live']) {
      pathname = elsewhere
      await visit()
      assert.equal(document.querySelector('.profile-prompt'), null)
    }
    pathname = '/dashboard'
    await visit()
    const card = document.querySelector('#floating-stack > .profile-prompt')
    assert.match(card.textContent, /Still needed: professional headshot\./)
    assert.equal(document.querySelector('[role="dialog"]'), null)
    await click('Ask me tomorrow')
    await visit()
    assert.equal(document.querySelector('.profile-prompt'), null)
    window.localStorage.setItem('profile-prompt-answered', 'officer:2020-01-01')
    await visit()
    assert.ok(document.querySelector('.profile-prompt'), 'the next day it asks again')
    user = { ...user, photo_url: 'x' }
    await visit()
    assert.equal(document.querySelector('.profile-prompt'), null, 'a unit still to be assigned is not theirs to add')
  })
})

test('the column of notices stays under dialogs and shows one request at a time', () => {
  const stack = fs.readFileSync('components/layout/FloatingStack.tsx', 'utf8')
  assert.match(stack, /fixed inset-x-4 z-\[35\]/)
  const order = ['mission-assignment-alert', '[role=alert]', 'notification-reminder', 'profile-prompt']
  const requests = [...stack.matchAll(/name: "(\w+)", find: "(?::scope > )?\.?([^"]+)"/g)]
  assert.deepEqual(requests.map(match => match[2]), order)
  // Each one hides every request after it, and the install card gives way to all.
  for (const [at, [, name]] of requests.entries()) {
    const hidden = stack.match(new RegExp(`data-asking=${name}\\]>(?::is\\()?([^\\]]*(?:\\][^\\]]*)?)\\]:hidden`))[1]
    for (const later of [...order.slice(at + 1), 'install-prompt']) assert.ok(hidden.includes(later), `${name} hides ${later}`)
  }
  assert.doesNotMatch(stack, /&:has\(/, 'iOS 15 has no :has()')
  for (const [file, name] of [['components/notifications/NotificationPermissionBanner.tsx', 'notification-reminder'], ['components/security/ProfileCompletionEnforcer.tsx', 'profile-prompt'], ['components/pwa/PWAInstallPrompt.tsx', 'install-prompt'], ['components/missions/MissionNotificationHandler.tsx', 'mission-assignment-alert']]) {
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`className="${name}[ "]`), `${file} carries the name the column looks for`)
  }
})
