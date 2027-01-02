// Unread chat messages behave as on WhatsApp (2026-12-20):
//   - opening a room reads it, and its marker and the Chat badge clear at
//     once, not when the database answers;
//   - a room that was read stays read, whatever answer was already on its way;
//   - a message arriving in the room on screen is not counted at all, while
//     one arriving with the room scrolled up, or the app in the background,
//     is;
//   - the officer's own messages never count.
// The store (hooks/useChatUnreadRooms.ts) and the badge counter
// (hooks/useUnreadChatCount.ts) run here for real, against a pretend database.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports, globals = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, console: { warn() {} },
    require: name => { if (name in imports) return imports[name]; throw new Error(`Unexpected import ${name}`) },
    ...globals,
  })
  return mod.exports
}

const ME = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const SWIFT = { program_id: null, papa_id: null, team: 'swift' }
const WISDOM = { program_id: null, papa_id: null, team: 'wisdom' }
const plain = value => JSON.parse(JSON.stringify(value))
const settle = () => new Promise(resolve => setImmediate(resolve))

/** One open app: the unread store, the badge counter, and a database that answers when told to. */
function app() {
  const calls = [], events = [], timers = new Map(), intervals = []
  const listeners = { window: new Map(), document: new Map() }
  let timerId = 0
  const target = kind => ({
    addEventListener(name, fn) { const set = listeners[kind].get(name) ?? new Set(); set.add(fn); listeners[kind].set(name, set) },
    removeEventListener(name, fn) { listeners[kind].get(name)?.delete(fn) },
  })
  const window = {
    ...target('window'),
    dispatchEvent(event) {
      if (event.type === 'tcnp:chat-read') events.push({ ...event.detail })
      for (const fn of listeners.window.get(event.type) ?? []) fn(event)
    },
  }
  const document = { ...target('document'), visibilityState: 'visible', title: '' }
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail ?? null } }
  const browser = {
    window, document, CustomEvent, Date, Math,
    setTimeout: fn => { timers.set(++timerId, fn); return timerId }, clearTimeout: id => timers.delete(id),
    setInterval: fn => { intervals.push(fn); return intervals.length }, clearInterval() {},
  }
  const supabase = {
    rpc(name, args) {
      return new Promise(resolve => calls.push({
        name, args, done: false,
        answer(data) { this.done = true; resolve({ data, error: null }) },
        fail(message = 'offline') { this.done = true; resolve({ data: null, error: { message } }) },
      }))
    },
    auth: {
      getSession: async () => ({ data: { session: { user: { id: ME } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }
  const react = { useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useCallback: fn => fn, useEffect: fn => { if (!react.started) { react.started = true; fn() } } }
  const utils = { isPlatformAdministrator: () => false, OFFICER_TEAMS: [{ value: 'strength' }, { value: 'wisdom' }, { value: 'swift' }] }
  const access = load('lib/chat-access.ts', { '@/lib/utils': utils })
  const rules = load('lib/chat-unread-rooms.ts', { '@/lib/chat-access': access })
  const client = { createClient: () => supabase }
  const store = load('hooks/useChatUnreadRooms.ts', { react, '@/lib/supabase/client': client, '@/lib/chat-unread-rooms': rules }, browser)
  const shared = { insert: null }
  const counter = load('hooks/useUnreadChatCount.ts', {
    react, '@/lib/supabase/client': client, '@/hooks/useChatUnreadRooms': store,
    '@/lib/realtime/chat-inserts': { listenForChatInserts: (_userId, listener) => { shared.insert = listener.onInsert; return () => {} } },
  }, browser)
  const waiting = name => calls.filter(call => call.name === name && !call.done)
  return {
    store, document, events, calls,
    rooms: () => plain(store.useChatUnreadRooms()),
    badge: () => counter.useUnreadChatCount().count,
    waiting,
    /** Answers the oldest unanswered call of this kind. */
    async answer(name, data) { const [call] = waiting(name); assert.ok(call, `a ${name} call is waiting`); call.answer(data); await settle() },
    async runTimers() { const due = [...timers.values()]; timers.clear(); due.forEach(fn => fn()); await settle() },
    async poll() { intervals.forEach(fn => fn()); await settle() },
    arrive(message) { shared.insert({ id: `m${Math.random()}`, sender_id: OTHER, mentions: [], is_private: false, ...message }) },
    /** Signs in and answers the two reads the app makes when it opens. */
    async open({ rooms = [], unread = 0 } = {}) {
      counter.useUnreadChatCount()
      await settle()
      await this.answer('get_unread_chat_rooms', rooms)
      await this.answer('get_unread_message_count', unread)
    },
  }
}

test('opening a room clears its marker and takes its messages off the Chat badge at once', async () => {
  const a = app()
  await a.open({ rooms: [{ ...SWIFT, unread: 3, mentions: 1 }, { ...WISDOM, unread: 2, mentions: 0 }], unread: 5 })
  assert.equal(a.badge(), 5)

  // The room is opened: nothing has been written to the database yet.
  assert.equal(a.store.announceChatRoomRead('team:swift', false), 3, 'how many were unread, for the line in the room')
  assert.deepEqual(a.rooms(), { 'team:wisdom': { unread: 2, mentions: 0 } })
  assert.equal(a.badge(), 2, 'no waiting for a count')
  assert.deepEqual(a.events, [{ cleared: 3, settled: false, roomId: 'team:swift' }])
  await a.runTimers()
  assert.equal(a.waiting('get_unread_message_count').length, 0, 'no count before the receipts are saved: it would still include them')

  // The receipts are saved: now the badge is counted again, once.
  assert.equal(a.store.announceChatRoomRead('team:swift', true), 0)
  await a.runTimers()
  assert.equal(a.waiting('get_unread_message_count').length, 1)
  await a.answer('get_unread_message_count', 2)
  assert.equal(a.badge(), 2)
  assert.equal(a.calls.filter(call => call.name === 'get_unread_chat_rooms').length, 1, 'the rooms are not read again')
})

test('a room that was read stays read when figures already on their way still count it', async () => {
  const a = app()
  await a.open({ rooms: [], unread: 0 })
  // Back in the app after a while: the rooms are read again...
  const reading = a.store.loadChatUnreadRooms(ME, true)
  assert.equal(a.waiting('get_unread_chat_rooms').length, 1)
  // ...and before the answer comes, the officer opens Swift and its receipts are saved.
  a.store.announceChatRoomRead('team:swift', false)
  a.store.announceChatRoomRead('team:swift', true)
  // The answer was worked out before that, so it still counts Swift.
  await a.answer('get_unread_chat_rooms', [{ ...SWIFT, unread: 1, mentions: 1 }, { ...WISDOM, unread: 4, mentions: 0 }])
  await reading
  assert.deepEqual(a.rooms(), { 'team:wisdom': { unread: 4, mentions: 0 } }, 'Swift does not come back; the other room is updated')
  assert.equal(a.store.announceChatRoomRead('team:swift', false), 0, 'so reopening Swift finds nothing unread: no line')

  // A later read of the figures is believed again.
  const later = a.store.loadChatUnreadRooms(ME, true)
  await a.answer('get_unread_chat_rooms', [{ ...SWIFT, unread: 2, mentions: 0 }])
  await later
  assert.deepEqual(a.rooms(), { 'team:swift': { unread: 2, mentions: 0 } })
})

test('a count that set off before a read is dropped and asked again', async () => {
  const a = app()
  await a.open({ rooms: [{ ...SWIFT, unread: 3, mentions: 0 }], unread: 3 })
  await a.poll()
  assert.equal(a.waiting('get_unread_message_count').length, 1, 'the slow safety-net count is on its way')
  a.store.announceChatRoomRead('team:swift', false)
  assert.equal(a.badge(), 0)
  await a.answer('get_unread_message_count', 3)
  assert.equal(a.badge(), 0, 'the old answer does not put the badge back')
  await a.runTimers()
  await a.answer('get_unread_message_count', 0)
  assert.equal(a.badge(), 0)
})

test('receipts that did not reach the database put the room and the badge back', async () => {
  const a = app()
  await a.open({ rooms: [{ ...SWIFT, unread: 2, mentions: 0 }], unread: 2 })
  a.store.announceChatRoomRead('team:swift', false)
  assert.deepEqual(a.rooms(), {})
  assert.equal(a.badge(), 0)
  a.store.restoreChatUnread(ME, 'team:swift')
  await a.answer('get_unread_chat_rooms', [{ ...SWIFT, unread: 2, mentions: 0 }])
  assert.deepEqual(a.rooms(), { 'team:swift': { unread: 2, mentions: 0 } }, 'still unread in the database, so still marked')
  await a.runTimers()
  await a.answer('get_unread_message_count', 2)
  assert.equal(a.badge(), 2)
})

test('a message arriving in the room on screen is not counted; scrolled up or in the background it is', async () => {
  const a = app()
  await a.open()
  // Swift is open, in view and at its newest message.
  a.store.setChatRoomOnScreen('team:swift')
  a.arrive(SWIFT)
  assert.equal(a.badge(), 0, 'read as it arrives: no badge')
  assert.deepEqual(a.rooms(), {}, 'and no marker')
  // Another room is still counted.
  a.arrive({ ...WISDOM, mentions: [ME] })
  assert.equal(a.badge(), 1)
  assert.deepEqual(a.rooms(), { 'team:wisdom': { unread: 1, mentions: 1 } })
  // Leaving another room does not take Swift off the screen.
  a.store.clearChatRoomOnScreen('team:wisdom')
  a.arrive(SWIFT)
  assert.equal(a.badge(), 1)

  // Scrolled up to older messages: what arrives is unread until the officer reaches the bottom.
  a.store.clearChatRoomOnScreen('team:swift')
  a.arrive(SWIFT)
  assert.equal(a.badge(), 2)
  assert.deepEqual(a.rooms()['team:swift'], { unread: 1, mentions: 0 })
  // Reaching the bottom reads it, at once.
  a.store.setChatRoomOnScreen('team:swift')
  assert.equal(a.store.announceChatRoomRead('team:swift', false), 1)
  assert.equal(a.badge(), 1)
  assert.equal(a.rooms()['team:swift'], undefined)

  // The app goes to the background with the room still open: unread until the officer returns.
  a.document.visibilityState = 'hidden'
  a.arrive(SWIFT)
  a.arrive(SWIFT)
  assert.equal(a.badge(), 3)
  assert.deepEqual(a.rooms()['team:swift'], { unread: 2, mentions: 0 })
  assert.equal(a.waiting('get_unread_message_count').length, 0, 'new messages never cost a count')
})

test('the officer\'s own messages never count as unread', async () => {
  const a = app()
  await a.open()
  a.store.noteIncomingChatMessage({ ...SWIFT, sender_id: ME, mentions: [] })
  assert.deepEqual(a.rooms(), {})
  a.store.noteIncomingChatMessage({ ...SWIFT, sender_id: OTHER, mentions: [] })
  assert.deepEqual(a.rooms(), { 'team:swift': { unread: 1, mentions: 0 } })
  // The shared listener only asks the database for other officers' messages...
  assert.match(fs.readFileSync('lib/realtime/chat-inserts.ts', 'utf8'), /filter: `sender_id=neq\.\$\{userId\}`/)
  // ...and both counts in the database leave the reader's own messages out.
  for (const file of ['20261203150000_unread_badge_running_count.sql', '20261214110000_unread_chat_rooms.sql']) {
    assert.match(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'), /message\.sender_id IS DISTINCT FROM (user_uuid|reader)/)
  }
})

test('the unread store still opens no timer and no listener of its own', () => {
  const store = fs.readFileSync('hooks/useChatUnreadRooms.ts', 'utf8')
  assert.doesNotMatch(store, /setInterval|setTimeout|\.channel\(|postgres_changes/)
  const counter = fs.readFileSync('hooks/useUnreadChatCount.ts', 'utf8')
  assert.equal((counter.match(/setInterval\(/g) || []).length, 1, 'one slow safety-net poll, as before')
  assert.equal((counter.match(/listenForChatInserts\(/g) || []).length, 1, 'the one shared listener, as before')
  assert.match(counter, /const POLL_MS = 60_000/)
})
