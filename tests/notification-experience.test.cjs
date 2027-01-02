const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
function compile(file, imports = {}, globals = {}) {
 const mod = { exports: {} }
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, { module: mod, exports: mod.exports, require: name => imports[name] || require(name), console, ...globals })
 return mod.exports
}
test('push uses device sound and vibration in background, stays silent in foreground, and protects account ownership', async () => {
 const handlers = {}, shown = [], messages = [], navigations = [], closed = []
 let foreground = false, owner = 'officer', failClients = false
 const self = { location: { origin: 'https://tcnp.example' }, addEventListener: (type, fn) => handlers[type] = fn, registration: { showNotification: async (title, options) => shown.push({ title, ...options }) }, clients: {
  matchAll: async () => { if (failClients) throw Error('unavailable'); return [{ url: 'https://tcnp.example/chat', focused: foreground, visibilityState: foreground ? 'visible' : 'hidden', postMessage: value => messages.push(value), navigate: async url => navigations.push(url), focus: async () => {} }] }, openWindow: async url => navigations.push(url),
 } }
 vm.runInNewContext(fs.readFileSync('public/notification-worker.js', 'utf8'), { self, URL, caches: { open: async () => ({ match: async () => owner ? new Response(owner) : undefined }) } })
 const payload = { targetUserId: 'officer', notificationId: 'notice-one', url: '/chat?programId=program', tag: 'notice-one', critical: false }
 async function push(changes = {}) { let pending; handlers.push({ data: { json: () => ({ ...payload, ...changes }) }, waitUntil: work => pending = work }); await pending }
 await push()
 assert.equal(shown[0].silent, false)
 assert.deepEqual(Array.from(shown[0].vibrate), [200,100,200])
 assert.equal(shown[0].requireInteraction, false)
 assert.equal(shown[0].badge, '/notification-badge.png')
 assert.equal(shown[0].data.notificationId, 'notice-one')
 assert.equal(shown[0].body.includes('new update'), true)
 assert.equal(messages.length, 0)
 foreground = true
 await push()
 assert.equal(shown[1].silent, true)
 assert.equal('vibrate' in shown[1], false, 'silent and vibrate cannot be combined')
 assert.equal(messages[0].type, 'TCNP_NOTIFICATION')
 assert.equal(messages[0].notificationId, 'notice-one')
 foreground = false
 await push({ critical: true })
 assert.deepEqual(Array.from(shown[2].vibrate), [200,100,200,100,400])
 owner = 'another-officer'
 await push(); assert.equal(shown.length, 4)
 assert.equal(shown[3].silent, true, 'another account on a shared device is announced quietly')
 assert.equal(shown[3].data.notificationId, undefined)
 owner = 'officer'; failClients = true
 await push({ url: 'https://attacker.example/secret' })
 assert.equal(shown[4].data.url, '/dashboard')
 assert.equal(shown[4].silent, false, 'client lookup failure must not prevent background delivery')
 failClients = false
 let pending
 handlers.notificationclick({ notification: { data: shown[0].data, close: () => closed.push(true) }, waitUntil: work => pending = work })
 await pending
 // An open app is focused and told where to go; it is not controlled by the push worker, so it routes itself.
 assert.equal(messages[messages.length - 1].type, 'TCNP_OPEN'); assert.equal(messages[messages.length - 1].url, '/chat?programId=program')
 assert.deepEqual(navigations, [])
 assert.equal(closed.length, 1)
})
test('a test push is heard with TCNP open and never counted; the icon counts only what the page has not', async () => {
 const handlers = {}, shown = [], messages = [], badges = [], store = new Map([['/__tcnp_push_owner__', 'officer']])
 let windows = [{ url: 'https://tcnp.example/settings', focused: true, visibilityState: 'visible', postMessage: value => messages.push(value), focus: async () => {} }]
 const opened = []
 const self = { location: { origin: 'https://tcnp.example' }, navigator: { setAppBadge: async count => { badges.push(count) } }, addEventListener: (type, fn) => handlers[type] = fn, registration: { showNotification: async (title, options) => shown.push({ title, ...options }) }, clients: { matchAll: async () => windows, openWindow: async url => opened.push(url) } }
 vm.runInNewContext(fs.readFileSync('public/notification-worker.js', 'utf8'), { self, URL, Response, caches: { open: async () => ({ match: async key => store.has(key) ? new Response(store.get(key)) : undefined, put: async (key, value) => { store.set(key, await value.text()) }, delete: async key => store.delete(key) }) } })
 const send = async (name, event) => { let pending; handlers[name]({ ...event, waitUntil: work => pending = work }); await pending }
 const push = changes => send('push', { data: { json: () => ({ targetUserId: 'officer', notificationId: 'n', url: '/chat', tag: 't', ...changes }) } })
 await push({ test: true, notificationId: undefined })
 assert.equal(shown[0].silent, false); assert.deepEqual(badges, []); assert.equal(messages.length, 0)
 // In front, the page has already counted a real one.
 await push()
 assert.equal(shown[1].silent, true); assert.deepEqual(badges, []); assert.equal(messages[0].notificationId, 'n')
 // A test meant for another officer on a shared phone stays as quiet as anything else of theirs.
 await push({ test: true, targetUserId: 'someone-else' })
 assert.equal(shown[2].silent, true); assert.equal(shown[2].data.notificationId, undefined)
 await send('notificationclick', { notification: { data: shown[1].data, close() {} } })
 assert.equal(messages.at(-1).type, 'TCNP_OPEN'); assert.equal(messages.at(-1).notificationId, 'n')
 assert.equal(store.has('/__tcnp_push_opened__'), false, 'the open page was told')
 windows = []
 await push(); await push()
 assert.deepEqual(badges, [1, 2])
 await send('notificationclick', { notification: { data: shown.at(-1).data, close() {} } })
 assert.deepEqual(opened, ['https://tcnp.example/chat'])
 assert.equal(JSON.parse(store.get('/__tcnp_push_opened__')).id, 'n', 'left for the page that is about to open')
})
test('custom tones schedule short composed audio, and mute prevents all their oscillators', () => {
 const tones = [], local = new Map()
 class Context {
  state = 'running'; currentTime = 1; destination = {}
  createOscillator() { const osc = { frequency: {}, connect() {}, start(at) { tones.push({ frequency: osc.frequency.value, at, type: osc.type }) }, stop() {} }; return osc }
  createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
  suspend() { this.state = 'suspended'; return Promise.resolve() }
 }
 const { audioManager: audio } = compile('lib/audio/AudioManager.ts', { '@/lib/haptics': compile('lib/haptics.ts') }, { window: { AudioContext: Context, addEventListener() {} }, localStorage: { getItem: key => local.get(key), setItem: (key,value) => local.set(key,value) } })
 for (const [tone, count] of [['signature',4],['soft',2],['clear',3]]) {
  tones.length = 0; audio.playChime(`notification_${tone}`)
  assert.equal(tones.length, count)
  assert.ok(tones.every(note => note.frequency > 500 && note.at <= 1.28))
 }
 audio.setMuted(true); tones.length = 0
 audio.playChime('notification_signature'); audio.playChime('notification_soft'); audio.playChime('notification_clear')
 assert.equal(tones.length, 0)
})
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
test('real notification banner, inbox and feedback controls work together without deleting or duplicating updates', { skip: !JSDOM }, async t => {
 const dom = new JSDOM('<!doctype html><html><body><button id="before">Before</button><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
 dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })
 dom.window.document.hasFocus = () => documentHasFocus
 const previous = new Map()
 for (const name of ['window','document','navigator','HTMLElement','Event','IS_REACT_ACT_ENVIRONMENT']) {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
 }
 const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
 let documentHasFocus = true, rows = [], writeError = null, deletes = [], sounds = [], vibrations = [], routes = [], muted = false
 const systemAlerts = [], badges = [], reads = [], marks = [], asked = []
 let chatChoices = { supported: false, rooms: {} }
 const native = { opened: null, arrived: null }
 let trayClosed = [], openedFromTray = null, pushConnected = false, desktop = false, writeHold = null
 const audioListeners = new Set(), toastListeners = new Set(), toasts = new Map(), channels = [], errors = [], workerListeners = new Set()
 const workerHandlers = { message: async event => { for (const listener of workerListeners) await listener(event) } }
 Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => true })
 Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { addEventListener: (_, fn) => workerListeners.add(fn), removeEventListener: (_, fn) => workerListeners.delete(fn) } })
 const audio = { subscribe: fn => { audioListeners.add(fn); return () => audioListeners.delete(fn) }, getMuted: () => muted, playChime: tone => { if (!muted) sounds.push(tone) }, vibrate: pattern => vibrations.push(pattern) }
 const toast = { custom: (render, options) => { toasts.set(options.id, { render, options }); toastListeners.forEach(fn => fn()); return options.id }, dismiss: id => { toasts.delete(id); toastListeners.forEach(fn => fn()) }, error: message => errors.push(message) }
 const db = { auth: { getUser: async () => ({ data: { user: { id: 'officer' } } }) }, from: table => {
  asked.push(table)
  const filters = {}; let writing = false, removing = false
  const chain = { select: () => chain, eq: (key,value) => { filters[key] = value; return chain }, order: () => chain, limit: async () => ({ data: rows }), maybeSingle: async () => ({ data: rows.find(row => Object.entries(filters).every(([key,value]) => row[key] === value)) }), update: () => { writing = true; return chain }, delete: () => { writing = removing = true; return chain }, lte: (key,value) => { filters[`${key}<=`] = value; return chain }, in: (key,value) => { filters[`${key} in`] = [...value]; return chain },
   then: resolve => {
    // A write on a slow line: answered when the test lets it.
    if (writing && writeHold) { const hold = writeHold; void hold.then(() => { chain.settled(resolve) }); return }
    chain.settled(resolve)
   }, settled: resolve => {
    if (writing && !removing) marks.push({ ...filters })
    if (writing && !removing && !writeError && filters['id in']) {
     reads.push(filters['id in'])
     rows = rows.map(row => filters['id in'].includes(row.id) ? { ...row, is_read: true } : row)
    }
    if (removing) deletes.push({ ...filters })
    if (removing && !writeError && filters['id in']) {
     const gone = rows.filter(row => row.user_id === filters.user_id && filters['id in'].includes(row.id))
     rows = rows.filter(row => !gone.includes(row))
     return resolve({ data: gone, error: null })
    }
    if (removing && !writeError) rows = rows.filter(row => !(row.user_id === filters.user_id && row.created_at <= filters['created_at<=']))
    resolve({ error: writing ? writeError : null })
   } }
  return chain
 }, channel: name => { const callbacks = { name }; const channel = { on: (_, filter, fn) => { callbacks[filter.event] = fn; return channel }, subscribe: () => { channels.push(callbacks); return channel } }; return channel }, removeChannel() {} }
 const cache = new Map()
 const motionTags = new Map()
 const motion = new Proxy({}, { get(_, tag) {
  if (!motionTags.has(tag)) motionTags.set(tag, React.forwardRef(({ children, initial, animate, exit, transition, layout, layoutId, ...props }, ref) => React.createElement(tag, { ...props, ref }, children)))
  return motionTags.get(tag)
 } })
 const imports = new Proxy({}, { get(_, name) {
  // jsdom has no layout/animation engine; exercise actual React UI and events.
  if (name === 'framer-motion') return { motion, AnimatePresence: ({ children }) => children }
  if (name === '@/lib/supabase/client') return { createClient: () => db }
  if (name === '@/lib/realtime/topic') return { uniqueTopic: value => value }
  if (name === 'next/navigation') return { useRouter: () => router, usePathname: () => '/chat' }
  if (name === '@/lib/device-push') return { devicePushConnected: async () => pushConnected, syncAppBadge: async count => { badges.push(count) }, closeDeviceNotifications: async tags => { trayClosed.push(...tags) }, takeOpenedNotification: async () => openedFromTray }
  if (name === '@/lib/native-shell') return { isDesktopShell: () => desktop, isNativeShell: () => false, onNativeAlertOpened: listener => { native.opened = listener; return () => { native.opened = null } }, onNativeAlertArrived: listener => { native.arrived = listener; return () => { native.arrived = null } } }
  if (name === '@tanstack/react-query') return { useQueryClient: () => ({}) }
  if (name === '@/hooks/useChatAlertChoices') return { ALL_CHATS: '*', chatAlertChoicesFor: async () => chatChoices, roomAlerts: (choices, room, belongs) => choices.rooms[room] ?? choices.rooms['*'] ?? belongs }
  if (name === '@/lib/services/system-notification') return { showSystemNotification: async (title, options) => systemAlerts.push({ title, ...options }) }
  if (name === 'sonner') return { toast }
  if (name === '@/lib/utils') return { cn: require('clsx').clsx }
  if (name === '@/lib/audio/AudioManager') return { audioManager: audio }
  // The activity-log link is leadership-only; this test runs as leadership.
  if (name === '@/hooks/useCurrentUser') return { useCurrentUser: () => ({ data: { id: 'officer', role: 'super_admin', has_admin_access: true } }) }
  if (name === '@/components/layout/nav-config') return { canReadAuditLogs: () => true }
  if (name.startsWith('@/')) {
   const source = name.slice(2)
   return load(fs.existsSync(`${source}.ts`) ? `${source}.ts` : `${source}.tsx`)
  }
 } })
 const globals = { URLSearchParams, setTimeout, clearTimeout, window: dom.window, document, navigator, localStorage: dom.window.localStorage, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent }
 function load(file) { if (!cache.has(file)) cache.set(file, compile(file, imports, globals)); return cache.get(file) }
 const router = { push: url => routes.push(url) }
 const Center = load('components/notifications/NotificationCenter.tsx').default
 const Feedback = load('components/notifications/NotificationFeedbackControl.tsx').NotificationFeedbackControl
 const { presentNotification } = load('lib/notification-presentation.tsx')
 const { useChatNotifications } = load('hooks/useChatNotifications.ts')
 function ChatListener() { useChatNotifications('officer'); return null }
 function BannerHost() {
  React.useSyncExternalStore(fn => { toastListeners.add(fn); return () => toastListeners.delete(fn) }, () => [...toasts.keys()].join(','))
  return [...toasts].map(([id, value]) => React.createElement('div', { key: id }, value.render(id)))
 }
 const root = createRoot(document.getElementById('root'))
 t.after(async () => { await act(async () => root.unmount()); dom.window.close(); for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] } })
 await act(async () => root.render(React.createElement(React.Fragment, null, React.createElement(Center), React.createElement(Feedback), React.createElement(BannerHost), React.createElement(ChatListener))))
 const button = label => [...document.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label || node.textContent === label)
 const base = { id: 'notice-one', user_id: 'officer', title: 'Added to Program chat', message: 'You can now join the program.', type: 'chat', metadata: { url: '/chat?programId=program' }, created_at: new Date().toISOString(), is_read: false }
 await t.test('new alert appears at top, sounds once, and hiding its banner retains the unread bell entry', async () => {
  rows = [base]
  document.getElementById('before').focus()
  await act(async () => channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: base }))
  assert.equal(sounds.length, 1); assert.equal(vibrations.length, 1)
  assert.equal(document.activeElement.id, 'before', 'arrival must not steal focus')
  assert.equal(document.querySelectorAll('[data-notification-banner]').length, 1)
  assert.equal([...toasts.values()][0].options.duration, 6500)
  await act(async () => channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: base }))
  assert.equal(sounds.length, 1); assert.equal(toasts.size, 1)
  await act(async () => button('Hide notification banner').click())
  assert.equal(toasts.size, 0)
  await act(async () => button('Notifications (1 unread)').click())
  assert.ok(document.getElementById('notification-panel').textContent.includes(base.title))
  assert.equal(button('Notifications (1 unread)').getAttribute('aria-expanded'), 'true')
 })
 await t.test('failed read writes retain the unread entry; Escape returns keyboard focus to the bell', async () => {
  writeError = Error('offline')
  await act(async () => button('Mark all read').click())
  assert.ok(button('Notifications (1 unread)'))
  assert.ok(errors.includes('Failed to mark notifications as read'))
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
  assert.ok(!document.getElementById('notification-panel'))
  assert.equal(document.activeElement.id, 'notification-bell')
 })
 await t.test('a dismissed alert that could not be deleted comes back with its count, and the next try deletes it', async () => {
  // Waits for the result, not for a number of milliseconds a busy machine can miss.
  const closeUntil = async done => {
   await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
   for (let i = 0; i < 1000 && !done(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  }
  // The other alert is the officer's own: it must be left alone.
  const other = { ...base, id: 'kept', title: 'Kept', is_read: true, created_at: '2020-01-01T00:00:00.000Z' }
  rows = [base, other]
  await act(async () => button('Notifications (1 unread)').click())
  await act(async () => button('Dismiss notification').click())
  assert.ok(button('Notifications'))
  await closeUntil(() => errors.some(message => message.includes('back in your list')) && button('Notifications (1 unread)'))
  assert.deepEqual(deletes.at(-1), { user_id: 'officer', 'id in': [base.id] })
  assert.ok(errors.includes('Could not dismiss that notification. It is back in your list.'))
  assert.ok(button('Notifications (1 unread)'), 'the alert still counts')

  writeError = null
  await act(async () => button('Notifications (1 unread)').click())
  await act(async () => button('Dismiss notification').click())
  await closeUntil(() => rows.length === 1)
  assert.deepEqual(rows.map(row => row.id), ['kept'])
  assert.ok(button('Notifications'))

  // Leave things as the next check expects them.
  writeError = Error('offline'); deletes.length = 0; rows = [base]
  await act(async () => { channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: base }) })
  toasts.clear(); await act(async () => toastListeners.forEach(fn => fn()))
 })
 await t.test('Dismiss all asks first, keeps everything when it fails, and spares an alert that arrives meanwhile', async () => {
  const panel = () => document.getElementById('notification-panel').textContent
  await act(async () => button('Notifications (1 unread)').click())
  await act(async () => button('Dismiss all').click())
  assert.equal(deletes.length, 0, 'one press only asks')
  await act(async () => button('Keep').click())
  assert.ok(button('Dismiss all')); assert.equal(deletes.length, 0)

  await act(async () => button('Dismiss all').click())
  await act(async () => button('Yes, dismiss all').click())
  assert.equal(deletes.length, 1)
  assert.ok(errors.includes('Could not dismiss your notifications. Please retry.'))
  assert.ok(panel().includes(base.title), 'a failed dismiss removes nothing')
  assert.ok(button('Notifications (1 unread)'))

  writeError = null
  const late = { ...base, id: 'late', title: 'Broken Arrow just now', created_at: new Date(Date.now() + 60_000).toISOString() }
  rows = [late, { ...base, id: 'someone-else', title: 'Not yours', user_id: 'other', created_at: '2020-01-01T00:00:00.000Z' }, base]
  await act(async () => button('Yes, dismiss all').click())
  assert.deepEqual(deletes.at(-1), { user_id: 'officer', 'created_at<=': base.created_at })
  assert.deepEqual(rows.map(row => row.id), ['late', 'someone-else'])
  assert.ok(!panel().includes(base.title)); assert.ok(panel().includes(late.title))

  // Leave the inbox as the next checks expect it.
  rows = []
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
 })
 await t.test('tone selection persists and preview respects mute and vibration preferences', async () => {
  const select = document.getElementById('notification-tone')
  await act(async () => { select.value = 'soft'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await act(async () => button('Preview sound').click())
  assert.equal(sounds.at(-1), 'notification_soft')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('tcnp-notification-feedback')).tone, 'soft')
  await act(async () => document.getElementById('notification-vibration').click())
  const before = vibrations.length
  await act(async () => button('Preview sound').click())
  assert.equal(vibrations.length, before)
  await act(async () => { muted = true; audioListeners.forEach(fn => fn()) })
  assert.equal(button('Preview sound').disabled, true)
 })
 await t.test('hidden/unfocused tabs do not play a competing foreground cue or queue stale banners', async () => {
  documentHasFocus = false
  await act(async () => channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: { ...base, id: 'notice-background' } }))
  assert.equal(toasts.size, 0)
  documentHasFocus = true
  await act(async () => presentNotification({ id: 'fresh-click', title: 'Fresh update', message: 'Open the program.', onOpen: () => routes.push('/chat?programId=program') }))
  await act(async () => document.querySelector('[data-notification-banner] button').click())
  assert.equal(routes.at(-1), '/chat?programId=program')
  assert.equal(toasts.size, 0)
 })
 await t.test('push fallback reads only the signed-in user row and deduplicates against realtime', async () => {
  rows = [{ ...base, id: 'push-fallback' }]
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_NOTIFICATION', notificationId: 'push-fallback' } }))
  assert.equal(toasts.size, 1)
  await act(async () => channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: rows[0] }))
  assert.equal(toasts.size, 1)
  await act(async () => button('Hide notification banner').click())
  rows = [{ ...base, id: 'another-user', user_id: 'someone-else' }]
  // The Android app says the same through its bridge.
  await act(async () => native.arrived('another-user'))
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_NOTIFICATION', notificationId: 'another-user' } }))
  assert.equal(toasts.size, 0)
 })
 await t.test('chat-page foreground suppresses routine noise, background still alerts, and mentions share a delivery key', async () => {
  const message = { id: 'chat-one', sender_id: 'other-officer', content: 'Hello team', mentions: [], program_id: 'program' }
  await act(async () => channels.find(channel => channel.name === 'chat-new-messages').INSERT({ new: message }))
  assert.equal(toasts.size, 0)
  documentHasFocus = false
  await act(async () => channels.find(channel => channel.name === 'chat-new-messages').INSERT({ new: message }))
  assert.equal(systemAlerts.length, 1)
  assert.ok(systemAlerts[0].onClickUrl.includes('programId=program'))
  // A connected phone has it from the server, once the server sends these at all.
  const PROGRAM_ID = '00000000-0000-4000-8000-000000000009', again = n => act(async () => channels.find(channel => channel.name === 'chat-new-messages').INSERT({ new: { ...message, id: `chat-${n}`, program_id: PROGRAM_ID } }))
  pushConnected = true
  await again('two'); assert.equal(systemAlerts.length, 2, 'not yet on this database')
  // No choice made: the server alerts those who belong to the chat, not those in
  // it by position, and the page cannot tell. It raises the chat's own alert,
  // which the server's joins: heard once, then updated quietly.
  chatChoices = { supported: true, rooms: {} }
  await again('three'); assert.equal(systemAlerts.length, 3)
  assert.equal(systemAlerts[2].tag, `room-program:${PROGRAM_ID}`); assert.equal(systemAlerts[2].renotify, true); assert.ok(systemAlerts[2].data.heardAt > 0)
  await again('three-b'); assert.equal(systemAlerts.length, 4)
  assert.deepEqual([systemAlerts[3].tag, systemAlerts[3].renotify, systemAlerts[3].silent, systemAlerts[3].data.heardAt], [systemAlerts[2].tag, false, true, systemAlerts[2].data.heardAt])
  // Switched on by this officer: the server is sure to send it.
  chatChoices = { supported: true, rooms: { [`program:${PROGRAM_ID}`]: true } }
  await again('three-c'); assert.equal(systemAlerts.length, 4)
  systemAlerts.length = 2
  // Switched off here: silent in every way, whether or not the phone is connected.
  pushConnected = false; chatChoices = { supported: true, rooms: { [`program:${PROGRAM_ID}`]: false } }
  const banners = toasts.size
  await again('four'); assert.equal(systemAlerts.length, 2); assert.equal(toasts.size, banners)
  // An answer to this officer still comes through; one to somebody else does not.
  const answer = (n, to) => act(async () => channels.find(channel => channel.name === 'chat-new-messages').INSERT({ new: { ...message, id: `chat-${n}`, program_id: PROGRAM_ID, reply_to_id: to } }))
  const inbox = rows; rows = [...rows, { id: 'mine', sender_id: 'officer' }, { id: 'theirs', sender_id: 'third-officer' }]
  await answer('five', 'theirs'); assert.equal(systemAlerts.length, 2)
  await answer('six', 'mine'); assert.equal(systemAlerts.length, 3); systemAlerts.length = 2
  rows = inbox
  chatChoices = { supported: false, rooms: {} }; toasts.clear()
  documentHasFocus = true
  await act(async () => channels.find(channel => channel.name === 'chat-new-messages').INSERT({ new: { ...message, mentions: ['officer'] } }))
  assert.equal(toasts.size, 1)
  await act(async () => channels.find(channel => channel.name === 'notifications:officer').INSERT({ new: { ...base, id: 'stored-mention', metadata: { message_id: 'chat-one', kind: 'mention', url: '/chat?programId=program' } } }))
  assert.equal(toasts.size, 1)
 })

 const PROGRAM = '10000000-0000-4000-8000-000000000001'
 const inbox = () => channels.find(channel => channel.name === 'notifications:officer')
 const until = async done => { for (let i = 0; i < 1000 && !done(); i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) }) }
 const unreadRooms = load('hooks/useChatUnreadRooms.ts')
 const alertRow = (id, metadata, extra = {}) => ({ ...base, id, title: `Alert ${id}`, metadata, ...extra })
 const clear = async () => { toasts.clear(); systemAlerts.length = 0; reads.length = 0; trayClosed = []; await act(async () => toastListeners.forEach(fn => fn())) }
 const hook = (id, kind = 'reply') => ({ kind, message_id: id, program_id: PROGRAM, url: '/chat?programId=program' })

 await t.test('opening a push marks that alert read and closes it in the tray, app open or closed', async () => {
  await clear(); rows = [alertRow('tapped', hook('m1'))]
  await act(async () => inbox().INSERT({ new: rows[0] }))
  for (const [url, goes] of [['/journeys?x=1', '/journeys?x=1'], ['//evil.example', '/dashboard'], ['https://evil.example', '/dashboard'], ['/\\evil', '/dashboard']]) {
   await act(async () => native.opened({ id: '', url }))
   assert.equal(routes.pop(), goes)
  }
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_OPEN', url: '/chat' } }))
  assert.equal(reads.length, 0, 'an older worker names no alert')
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_OPEN', url: '/chat', notificationId: 'tapped' } }))
  await until(() => rows[0].is_read && trayClosed.includes('tcnp-tapped'))
  assert.deepEqual(reads, [['tapped']]); assert.ok(trayClosed.includes('chat-m1'))

  // A failed save is quiet and leaves it unread.
  await clear(); writeError = Error('offline'); errors.length = 0; rows = [alertRow('tapped-offline', hook('m2'))]
  await act(async () => inbox().INSERT({ new: rows[0] }))
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_OPEN', url: '/chat', notificationId: 'tapped-offline' } }))
  assert.equal(rows[0].is_read, false); assert.deepEqual(errors, [])
  writeError = null

  await clear(); rows = [alertRow('cold-start', hook('m3'))]; openedFromTray = 'cold-start'
  const host = document.createElement('div'), second = createRoot(host)
  await act(async () => second.render(React.createElement(load('components/notifications/NotificationCenter.tsx').default)))
  await until(() => rows[0].is_read)
  assert.equal(rows[0].is_read, true)
  openedFromTray = null
  await act(async () => second.unmount())
 })

 await t.test('reading the room clears its mentions and replies, and nothing else', async () => {
  const roomId = load('lib/chat-unread-rooms.ts').roomIdOfMessage({ program_id: PROGRAM })
  await clear(); rows = [alertRow('reply-here', hook('m4')), alertRow('mention-here', hook('m5', 'mention')), alertRow('reply-elsewhere', { ...hook('m6'), program_id: '10000000-0000-4000-8000-000000000002' }), alertRow('journey', { url: '/dashboard' })]
  for (const row of rows) await act(async () => inbox().INSERT({ new: row }))
  await act(async () => unreadRooms.announceChatRoomRead(roomId, false))
  assert.equal(reads.length, 0, 'not before the read is saved')
  await act(async () => unreadRooms.announceChatRoomRead(roomId, true))
  await until(() => rows[0].is_read)
  assert.deepEqual(rows.map(row => row.is_read), [true, true, false, false])
  assert.equal(reads.length, 1, 'one write for the whole room')

  // Arriving in the room being read: no banner for an answer, and read at once.
  await clear(); rows = [alertRow('live-reply', hook('m7'))]
  unreadRooms.setChatRoomOnScreen(roomId)
  await act(async () => inbox().INSERT({ new: rows[0] }))
  await until(() => rows[0].is_read)
  assert.equal(toasts.size, 0); assert.equal(rows[0].is_read, true)
  // The same room in a window behind another one is not being read.
  await clear(); rows = [alertRow('behind', hook('m8'))]; documentHasFocus = false
  await act(async () => inbox().INSERT({ new: rows[0] }))
  assert.equal(rows[0].is_read, false)
  documentHasFocus = true
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  await until(() => rows[0].is_read)
  assert.equal(rows[0].is_read, true)
  unreadRooms.clearChatRoomOnScreen(roomId)
 })

 await t.test('read on another device closes the alert here, and coming back writes the icon number again', async () => {
  await clear()
  await act(async () => inbox().UPDATE({ new: alertRow('elsewhere', hook('m9'), { is_read: true }) }))
  assert.deepEqual(trayClosed, ['tcnp-elsewhere', 'chat-m9'])
  const before = badges.length
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.ok(badges.length > before)
 })

 await t.test('the desktop program raises inbox alerts itself while its window is behind, a mention or reply only once', async () => {
  await clear(); desktop = true; documentHasFocus = true
  await act(async () => inbox().INSERT({ new: alertRow('in-front', { kind: 'mission_request' }) }))
  assert.equal(systemAlerts.length, 0, 'in front, the banner is enough')
  documentHasFocus = false
  await act(async () => inbox().INSERT({ new: alertRow('mission', { kind: 'mission_request' }, { message: 'Private wording' }) }))
  assert.equal(systemAlerts.length, 1)
  assert.equal(systemAlerts[0].tag, 'tcnp-mission')
  assert.equal(JSON.stringify(systemAlerts[0]).includes('Private wording'), false)
  await act(async () => inbox().INSERT({ new: alertRow('desk-mention', hook('m10', 'mention')) }))
  assert.equal(systemAlerts.length, 1, 'left to the chat listener')
  const chat = channels.find(channel => channel.name === 'chat-new-messages')
  await act(async () => chat.INSERT({ new: { id: 'm10', sender_id: 'other-officer', content: 'Hello', mentions: ['officer'], program_id: 'program' } }))
  assert.equal(systemAlerts.length, 2)
  rows = [alertRow('mission', { kind: 'mission_request' })]
  await act(async () => systemAlerts[0].onClick())
  await until(() => rows[0].is_read)
  assert.equal(rows[0].is_read, true)
  desktop = false
  await act(async () => inbox().INSERT({ new: alertRow('browser', { kind: 'mission_request' }) }))
  assert.equal(systemAlerts.length, 2, 'a browser has push for this')
  documentHasFocus = true
 })

 await t.test('with push connected only a mention is left to push: an answer is always shown by the page', async () => {
  // A page opened before this version never asks the server to push an answer.
  await clear(); documentHasFocus = false; pushConnected = true; asked.length = 0
  const chat = channels.find(channel => channel.name === 'chat-new-messages')
  const answer = (id, extra) => ({ id, sender_id: 'other-officer', content: 'Noted', mentions: [], program_id: 'program', reply_to_id: 'my-message', ...extra })
  await act(async () => chat.INSERT({ new: answer('a1') }))
  assert.equal(systemAlerts.length, 1)
  await act(async () => chat.INSERT({ new: answer('a2', { mentions: ['officer'] }) }))
  assert.equal(systemAlerts.length, 1)
  assert.equal(asked.includes('chat_messages'), false, 'nothing is looked up')
  pushConnected = false; documentHasFocus = true
 })

 await t.test('a slow receipt does not mark read what arrived after the officer left the room', async () => {
  const roomId = load('lib/chat-unread-rooms.ts').roomIdOfMessage({ program_id: PROGRAM })
  await clear(); rows = [alertRow('seen', hook('s1')), alertRow('unseen', hook('s2', 'mention'))]
  await act(async () => inbox().INSERT({ new: rows[0] }))
  await act(async () => unreadRooms.announceChatRoomRead(roomId, false))
  await act(async () => inbox().INSERT({ new: rows[1] }))
  await act(async () => unreadRooms.announceChatRoomRead(roomId, true))
  await until(() => rows[0].is_read)
  assert.deepEqual(rows.map(row => row.is_read), [true, false])
  assert.equal(trayClosed.includes('tcnp-unseen'), false)
  // Saved, with no reading before it: nothing new is covered.
  await act(async () => unreadRooms.announceChatRoomRead(roomId, true))
  assert.equal(reads.flat().includes('unseen'), false)
 })

 await t.test('an alert realtime missed is shown and stays unread, even with its chat open', async () => {
  const roomId = load('lib/chat-unread-rooms.ts').roomIdOfMessage({ program_id: PROGRAM })
  await clear(); rows = [alertRow('missed-live', hook('s3'))]
  unreadRooms.setChatRoomOnScreen(roomId)
  await act(async () => workerHandlers.message({ data: { type: 'TCNP_NOTIFICATION', notificationId: 'missed-live' } }))
  await until(() => toasts.size === 1)
  assert.equal(toasts.size, 1); assert.equal(rows[0].is_read, false)
  // Nor is one that a reload brought, then or when the window is next focused.
  await clear(); rows = [alertRow('missed-load', hook('s4', 'mention'))]
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('online')))
  await act(async () => document.getElementById('notification-bell').click())
  await until(() => document.getElementById('notification-panel')?.textContent.includes('Alert missed-load'))
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.equal(rows[0].is_read, false); assert.equal(reads.length, 0)
  // Once the chat has read it, it is dealt with like any other.
  await act(async () => { unreadRooms.announceChatRoomRead(roomId, false); unreadRooms.announceChatRoomRead(roomId, true) })
  await until(() => rows[0].is_read)
  assert.equal(rows[0].is_read, true)
  unreadRooms.clearChatRoomOnScreen(roomId)
 })

 await t.test('Mark all read covers what the panel shows, also an alert realtime missed', async () => {
  await clear()
  const older = alertRow('older', { kind: 'mission_request' }, { created_at: '2030-01-01T00:00:00.000Z' })
  rows = [older]
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('online')))
  await until(() => document.getElementById('notification-bell').getAttribute('aria-label') === 'Notifications (1 unread)')
  await act(async () => document.getElementById('notification-bell').click())
  const missed = alertRow('missed-row', { kind: 'mission_request' }, { created_at: '2030-01-01T00:00:03.000Z' })
  rows = [missed, older]
  const tab = [...document.querySelectorAll('#notification-panel button')].find(node => /^Unread/.test(node.textContent))
  await act(async () => tab.click())
  await until(() => document.getElementById('notification-panel').textContent.includes('Alert missed-row'))
  await act(async () => button('Mark all read').click())
  await until(() => marks.length)
  assert.equal(marks.at(-1)['created_at<='], missed.created_at)
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
 })

 await t.test('an emergency that arrives while Mark all read is being saved stays unread and in the tray', async () => {
  await clear()
  const before = alertRow('before', { kind: 'mission_request' }, { created_at: '2030-01-01T00:00:00.000Z' })
  rows = [before]
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('online')))
  const label = () => document.getElementById('notification-bell').getAttribute('aria-label')
  await until(() => label() === 'Notifications (1 unread)')
  await act(async () => document.getElementById('notification-bell').click())
  let release; writeHold = new Promise(resolve => { release = resolve })
  await act(async () => button('Mark all read').click())
  await act(async () => inbox().INSERT({ new: alertRow('emergency', {}, { type: 'broken_arrow', created_at: '2030-01-01T00:00:05.000Z' }) }))
  await act(async () => { release(); await writeHold; writeHold = null })
  await until(() => trayClosed.includes('tcnp-before'))
  assert.deepEqual(trayClosed, ['tcnp-before'])
  assert.equal(marks.at(-1)['created_at<='], before.created_at, 'the database keeps it unread too')
  assert.equal(label(), 'Notifications (1 unread)')

  // The same while everything is being dismissed: the true count comes back from the server.
  await act(async () => button('Dismiss all').click())
  writeHold = new Promise(resolve => { release = resolve })
  await act(async () => button('Yes, dismiss all').click())
  const later = alertRow('emergency-two', {}, { type: 'broken_arrow', created_at: '2030-01-01T00:00:09.000Z' })
  rows = [later, ...rows]
  await act(async () => inbox().INSERT({ new: later }))
  await act(async () => { release(); await writeHold; writeHold = null })
  await until(() => trayClosed.includes('tcnp-emergency'))
  assert.equal(trayClosed.includes('tcnp-emergency-two'), false)
  assert.deepEqual(rows.map(row => row.id), ['emergency-two'])
  assert.equal(label(), 'Notifications (1 unread)')
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })))
 })

 await t.test('after a gap the desktop program raises what it missed: three at most, every emergency, never the first load', async () => {
  await clear(); desktop = true
  const at = seconds => new Date(Date.UTC(2031, 0, 1, 0, 0, seconds)).toISOString()
  const mission = (id, seconds, extra) => alertRow(id, { kind: 'mission_request' }, { created_at: at(seconds), ...extra })
  const host = document.createElement('div'), second = createRoot(host)
  rows = [mission('old', 1)]
  await act(async () => second.render(React.createElement(load('components/notifications/NotificationCenter.tsx').default)))
  await until(() => host.querySelector('#notification-bell')?.getAttribute('aria-label') === 'Notifications (1 unread)')
  assert.equal(systemAlerts.length, 0, 'nothing on the first load')
  // The bell mounted first in this test has loads of its own behind it.
  await act(async () => root.render(null))
  const back = async () => { await act(async () => dom.window.dispatchEvent(new dom.window.Event('online'))); await act(async () => { await new Promise(resolve => setImmediate(resolve)) }) }
  await act(async () => channels.filter(channel => channel.name === 'notifications:officer').at(-1).INSERT({ new: mission('live', 2) }))
  rows = [mission('m5', 9), mission('m4', 8), mission('m3', 7), mission('m2', 6), mission('read', 5, { is_read: true }), mission('live', 2), mission('old', 1), mission('older', 0)]
  await back()
  assert.deepEqual(systemAlerts.map(alert => alert.tag), ['tcnp-m5', 'tcnp-m4', 'tcnp-m3'])
  await back()
  assert.equal(systemAlerts.length, 3, 'once each')
  systemAlerts.length = 0
  const arrow = (id, seconds) => mission(id, seconds, { type: 'broken_arrow', metadata: {} })
  rows = [mission('n3', 16), mission('n2', 15), mission('n1', 14), arrow('e2', 13), arrow('e1', 12), ...rows]
  await back()
  assert.deepEqual(systemAlerts.map(alert => alert.tag), ['tcnp-e2', 'tcnp-e1', 'tcnp-n3'])
  systemAlerts.length = 0; desktop = false
  rows = [mission('browser-gap', 20), ...rows]
  await back()
  assert.equal(systemAlerts.length, 0, 'a browser has push for this')
  await act(async () => second.unmount())
 })
})
