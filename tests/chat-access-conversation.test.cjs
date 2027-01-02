const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(path, imports = {}, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: mod, exports: mod.exports, URLSearchParams, console,
    require: name => name in imports ? imports[name] : require(name), ...globals,
  })
  return mod.exports
}
const utils = load('lib/utils.ts')
const conversation = load('lib/chat-conversation.ts', { '@/lib/utils': utils })
const history = load('lib/chat-history.ts', { '@/lib/chat-conversation': conversation })
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROGRAM = uuid(1), PAPA = uuid(2), ME = uuid(3), MEMBER = uuid(4), MESSAGE = uuid(5)
const row = (id = MESSAGE, extra = {}) => ({ id, sender_id: MEMBER, content: 'Message', created_at: '2026-10-25T10:00:00.000+00:00', program_id: PROGRAM, papa_id: null, team: null, mentions: [], read_by: [], users: { full_name: 'Member' }, ...extra })

// A deterministic hook lifecycle harness, without browser rendering or network.
function lifecycle() {
  const slots = []
  let cursor = 0, dirty = true, render, current
  const effects = []
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((value, i) => !Object.is(value, b[i]))
  const react = {
    useState(initial) {
      const index = cursor++
      const slot = slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }
      return [slot.value, update => {
        const next = typeof update === 'function' ? update(slot.value) : update
        if (!Object.is(next, slot.value)) { slot.value = next; dirty = true }
      }]
    },
    useRef(value) { return slots[cursor++] ??= { current: value } },
    useMemo(fn, deps) {
      const index = cursor++
      if (!slots[index] || changed(slots[index].deps, deps)) slots[index] = { value: fn(), deps }
      return slots[index].value
    },
    useEffect(fn, deps) {
      const index = cursor++
      const previous = slots[index]
      if (!previous || changed(previous.deps, deps)) {
        slots[index] = { deps, cleanup: previous?.cleanup }
        effects.push(() => { slots[index].cleanup?.(); slots[index].cleanup = fn() })
      }
    },
  }
  react.useLayoutEffect = react.useEffect
  react.useCallback = (fn, deps) => react.useMemo(() => fn, deps)
  return {
    react, setRender(fn) { render = fn }, get current() { return current },
    async flush() {
      for (let i = 0; i < 40; i++) {
        if (dirty) { dirty = false; cursor = 0; current = render() }
        while (effects.length) effects.shift()()
        await new Promise(resolve => setImmediate(resolve))
        if (!dirty && !effects.length) return
      }
      throw new Error('Hook failed to settle')
    },
    async rerender() { dirty = true; await this.flush() },
    unmount() { for (const slot of slots) slot?.cleanup?.() },
  }
}

function surface() {
  const listeners = { window: new Map(), document: new Map() }, timers = new Map()
  let timerId = 0, online = true
  const heard = new Set()
  const events = kind => ({
    addEventListener(name, fn) { const set = listeners[kind].get(name) ?? new Set(); set.add(fn); listeners[kind].set(name, set) },
    removeEventListener(name, fn) { listeners[kind].get(name)?.delete(fn) },
  })
  const setTimer = fn => { timers.set(++timerId, fn); return timerId }
  const clearTimer = id => timers.delete(id)
  const window = { ...events('window'), dispatchEvent() {}, setInterval: setTimer, clearInterval: clearTimer }
  const document = { ...events('document'), visibilityState: 'visible', getElementById() { return null } }
  return {
    window, document, setTimeout: setTimer, clearTimeout: clearTimer, Event,
    navigator: { onLine: true },
    // What lib/connection says: here it follows the phone's events at once.
    connection: {
      isConnected: () => online,
      subscribeConnection(fn) { heard.add(fn); return () => heard.delete(fn) },
    },
    emit(kind, event) {
      if (kind === 'window' && (event === 'online' || event === 'offline')) { online = event === 'online'; for (const fn of [...heard]) fn() }
      for (const fn of listeners[kind].get(event) ?? []) fn()
    },
    runTimers() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()) },
  }
}

function hook(options = {}) {
  const runner = lifecycle(), browser = surface()
  const config = { rows: [row()], members: [{ id: MEMBER }], ...options }
  const reads = [], inserts = [], rpcs = [], fetches = [], channels = [], invalidations = [], queries = {}, retries = {}
  // The room's hint feed and the listener it shares with the badge and banner.
  const feed = { rooms: [], hint: null, stopped: 0 }, shared = { users: [], insert: null, stopped: 0 }
  const user = { id: ME, role: 'tango_oscar' }
  const membersData = { members: config.members }
  const cache = new Map(Object.entries(config.held ?? {}))
  const queryClient = {
    setQueryDefaults() {},
    async cancelQueries() {},
    async invalidateQueries(input) { invalidations.push(input); config.onInvalidate?.(input.queryKey) },
    getQueryData: key => key[0] === 'chat-room-members' && config.membersHeld ? membersData : cache.get(key.join('|')),
    setQueryData(key, update) { cache.set(key.join('|'), typeof update === 'function' ? update(cache.get(key.join('|'))) : update) },
  }
  function from(table) {
    const query = { table, action: 'select', filters: [] }
    async function result(single = false) {
      if (query.action === 'insert') {
        inserts.push(query.value)
        await config.pendingInsert
        if (config.insertError) return { data: null, error: config.insertError }
        if (config.duplicate) return { data: null, error: { code: '23505' } }
        return { data: row(query.value.id, query.value), error: null }
      }
      reads.push(query)
      if (config.failReads?.includes(table)) return { data: null, error: new Error('Offline') }
      if (config.pendingRead && !single) return new Promise(resolve => { config.resolveRead = resolve })
      let rows = table === 'message_reactions' ? config.reactions ?? [] : config.rows
      // Newest first up to a limit, and older than a cursor, as the real reads ask.
      if (config.paged && query.limit) rows = rows.filter(row => !query.before || conversation.compareChatMessages(row, query.before) < 0).slice().sort(conversation.compareChatMessages).reverse().slice(0, query.limit)
      for (const [method, field, value] of query.filters) rows = rows.filter(row => method === 'in' ? value.includes(row[field]) : row[field] === value)
      if (query.range) rows = rows.slice(query.range[0], query.range[1] + 1)
      return { data: single ? rows[0] ?? null : rows, error: null }
    }
    return {
      select(columns) { query.columns = columns; return this }, order() { return this }, limit(count) { query.limit = count; return this },
      or(filter) { const cursor = /^created_at\.lt\.([^,]+),.*id\.lt\.([^)]+)\)/.exec(filter); if (cursor) query.before = { created_at: cursor[1], id: cursor[2] }; return this },
      range(start, end) { query.range = [start, end]; return this },
      eq(field, value) { query.filters.push(['eq', field, value]); return this },
      is(field, value) { query.filters.push(['is', field, value]); return this },
      in(field, value) { query.filters.push(['in', field, value]); return this },
      insert(value) { query.action = 'insert'; query.value = value; return this },
      abortSignal() { return this },
      single: () => result(true), maybeSingle: () => result(true),
      then(resolve, reject) { return result().then(resolve, reject) },
    }
  }
  const supabase = {
    from, async removeChannel() {},
    async rpc(name, args) {
      rpcs.push({ name, args })
      // The API stops every answer at 1,000 rows and does not say so.
      const data = config.rpcData?.[name]?.(args) ?? null
      return { data: Array.isArray(data) ? data.slice(0, 1000) : data, error: config.failRpcAt === rpcs.length ? new Error('Read failed') : null }
    },
    channel() { const channel = { handlers: [], on(kind, filter, fn) { this.handlers.push({ kind, filter, fn }); return this }, subscribe(fn) { this.status = fn; return this } }; channels.push(channel); return channel },
  }
  // The unread store: what was announced to it, and what it reports unread at opening.
  const readRooms = [], restored = []
  const store = {
    announceChatRoomRead(roomId, settled, left) { readRooms.push({ roomId, settled, ...(left && { left }) }); return settled ? 0 : config.unreadAtOpen ?? 0 },
    chatUnreadRoomsSettled: () => config.figures ?? Promise.resolve(),
    restoreChatUnread(userId, roomId) { restored.push({ userId, roomId }) },
  }
  const hookModule = load('hooks/useChatConversation.ts', {
    react: runner.react,
    '@tanstack/react-query': { useQueryClient: () => queryClient, useQuery: input => {
      queries[input.queryKey[0]] = input.queryFn; retries[input.queryKey[0]] = input.retry
      return input.queryKey[0] === 'chat-room-members' ? config.membersPending ? { isPending: true, refetch() {} } : config.membersError ? { error: Object.assign(new hookModule.ChatRoomError('No', config.membersError)), isPending: false, refetch() {} } : { data: membersData, isPending: false, refetch() {} } : { data: {} }
    } },
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/connection': browser.connection,
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user, isLoading: false }) },
    '@/lib/chat-access': load('lib/chat-access.ts', { '@/lib/utils': utils }),
    '@/hooks/useChatUnreadRooms': store,
    '@/lib/chat-history': history,
    '@/lib/chat-pins': { chatPinsKey: (userId, roomKey) => ['chat-pins', userId, roomKey] },
    '@/lib/realtime/topic': { uniqueTopic: input => input },
    '@/lib/realtime/chat-feed': { listenForChatFeed: (roomKey, onHint, onPins) => { feed.rooms.push(roomKey); feed.hint = onHint; feed.pins = onPins; return () => { feed.stopped += 1 } } },
    '@/lib/realtime/chat-inserts': { listenForChatInserts: (userId, listener) => { shared.users.push(userId); shared.insert = listener.onInsert; return () => { shared.stopped += 1 } } },
    '@/lib/chat-conversation': conversation,
  }, { ...browser, AbortSignal, fetch: async (url, init) => { fetches.push({ url, init }); if (config.answerFetch) return config.answerFetch(fetches.length); return { ok: true, json: async () => { if (config.cutOff) throw new DOMException('signal timed out', 'TimeoutError'); return {} } } } })
  runner.setRender(() => hookModule.useChatConversation({ programId: PROGRAM }))
  return { runner, browser, config, cache, retries, ChatRoomError: hookModule.ChatRoomError, reads, inserts, rpcs, fetches, channels, invalidations, queries, feed, shared, readRooms, restored }
}

test('keyset pagination traverses hundreds of messages with identical timestamps without gaps', () => {
  const rows = Array.from({ length: 157 }, (_, i) => row(uuid(100 + i))).sort(conversation.compareChatMessages)
  let remaining = rows.slice(), seen = []
  while (remaining.length) {
    const page = remaining.slice(-50)
    seen = [...page, ...seen]
    const cursor = page[0]
    assert.match(conversation.chatCursorFilter(cursor), new RegExp(`id\\.lt\\.${cursor.id}`))
    remaining = remaining.filter(message => conversation.compareChatMessages(message, cursor) < 0)
  }
  assert.deepEqual(seen.map(message => message.id), rows.map(message => message.id))
  assert.equal(new Set(seen.map(message => message.id)).size, 157)
  assert.throws(() => conversation.chatCursorFilter({ id: 'invalid', created_at: 'today' }))
})

test('the Music Ministers room is told apart from the Program chat and the officer teams', () => {
  const music = { programId: PROGRAM, team: 'music_ministers' }
  assert.equal(conversation.conversationKey(music), `music:${PROGRAM}`)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { team: 'music_ministers' }), music), true)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { team: 'music_ministers' }), { programId: PROGRAM }), false)
  assert.equal(conversation.matchesConversation(row(), music), false)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { program_id: PAPA, team: 'music_ministers' }), music), false, 'another program')
})

test('room matching isolates program-level, Papa and team message coordinates', () => {
  assert.equal(conversation.matchesConversation(row(), { programId: PROGRAM }), true)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { papa_id: PAPA }), { programId: PROGRAM }), false)
  assert.equal(conversation.matchesConversation(row(), { programId: PROGRAM, papaId: PAPA }), false)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { papa_id: PAPA }), { programId: PROGRAM, papaId: PAPA }), true)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { team: 'strength' }), { team: 'strength' }), false)
  assert.equal(conversation.matchesConversation(row(MESSAGE, { program_id: null, team: 'strength' }), { team: 'strength' }), true)
})

test('duplicate send recovery preserves one message and requests idempotent notifications', async () => {
  const app = hook({ duplicate: true, rows: [row(MESSAGE, { sender_id: ME, mentions: [MEMBER] })] })
  await app.runner.flush()
  await app.runner.current.sendMessage({ id: MESSAGE, content: 'Original', mentions: [MEMBER], isPrivate: false, replyId: null })
  await app.runner.flush()
  assert.equal(app.inserts.length, 1)
  assert.equal(app.runner.current.messages.filter(message => message.id === MESSAGE).length, 1)
  assert.equal(app.fetches.length, 1)
  assert.equal(app.fetches[0].url, '/api/chat/mention-notifications')
  assert.equal(JSON.parse(app.fetches[0].init.body).messageId, MESSAGE)
  app.runner.unmount()
})

test('an answer asks the server to tell its author, also when the send has to be repeated; a plain message asks too, for the rest of the room', async () => {
  const app = hook()
  await app.runner.flush()
  await app.runner.current.sendMessage({ id: uuid(80), content: 'Good morning', mentions: [], isPrivate: false, replyId: null })
  assert.deepEqual(app.fetches.splice(0).map(call => JSON.parse(call.init.body)), [{ messageId: uuid(80) }])
  await app.runner.current.sendMessage({ id: uuid(81), content: 'On my way', mentions: [], isPrivate: false, replyId: MESSAGE })
  assert.deepEqual(app.fetches.map(call => JSON.parse(call.init.body)), [{ messageId: uuid(81) }])
  assert.equal(app.fetches[0].init.keepalive, true, 'it still goes out when the officer leaves the app at once')
  app.runner.unmount()
  const again = hook({ duplicate: true, rows: [row(MESSAGE, { sender_id: ME, reply_to_id: uuid(82) })] })
  await again.runner.flush()
  await again.runner.current.sendMessage({ id: MESSAGE, content: 'On my way', mentions: [], isPrivate: false, replyId: uuid(82) })
  assert.equal(again.fetches.length, 1)
  again.runner.unmount()
})

test('the alert for a mention is asked for again after a lost connection or a busy server, without holding up the send', async () => {
  // Lets every wait pass, more rounds than there are tries: no clock is involved.
  const drain = async app => { for (let i = 0; i < 30; i++) { app.browser.runTimers(); await new Promise(resolve => setImmediate(resolve)) } }
  const send = async answerFetch => {
    const app = hook({ answerFetch })
    await app.runner.flush()
    await app.runner.current.sendMessage({ id: uuid(83), content: 'Hello', mentions: [MEMBER], isPrivate: false, replyId: null })
    return app
  }
  // No answer, then too many, then a check that could not be made, then done.
  const app = await send(async n => { if (n === 1) throw new TypeError('Failed to fetch'); return { status: [429, 503, 200][n - 2] } })
  assert.equal(app.fetches.length, 1, 'the message was sent without waiting for the alert')
  await drain(app)
  assert.equal(app.fetches.length, 4, 'nothing more once the server has it')
  app.runner.unmount()
  const offline = await send(async () => { throw new TypeError('Failed to fetch') })
  await drain(offline)
  assert.equal(offline.fetches.length, 4, 'it gives up after the last wait')
  offline.runner.unmount()
  const refused = await send(async () => ({ status: 403 }))
  await drain(refused)
  assert.equal(refused.fetches.length, 1, 'a refusal is an answer')
  refused.runner.unmount()
  assert.match(fs.readFileSync('hooks/useChatConversation.ts', 'utf8'), /for \(const wait of \[4_000, 15_000, 45_000, null\]\)/, 'well inside the ten minutes the server allows')
})

test('restricted sends fail closed when their intended recipient is no longer in the room', async () => {
  const app = hook({ members: [] })
  await app.runner.flush()
  await assert.rejects(app.runner.current.sendMessage({ id: MESSAGE, content: 'Private update', mentions: [MEMBER], isPrivate: true, replyId: null }), /current room member/)
  assert.equal(app.inserts.length, 0)
  app.runner.unmount()
})

test('read receipts deduplicate and process every loaded message in batches of at most100', async () => {
  const app = hook()
  await app.runner.flush()
  const ids = Array.from({ length: 250 }, (_, i) => uuid(i + 100))
  app.rpcs.length = 0
  const marks = () => app.rpcs.filter(call => call.name === 'mark_chat_messages_read')
  await app.runner.current.markRead([...ids, ids[0]])
  assert.deepEqual(marks().map(call => call.args.message_ids.length), [100, 100, 50])
  assert.deepEqual(marks().flatMap(call => Array.from(call.args.message_ids)), ids)
  app.rpcs.length = 0
  app.config.failRpcAt = 2
  await assert.rejects(app.runner.current.markRead(ids), /Read failed/)
  assert.equal(marks().length, 2)
  app.runner.unmount()
})

test('opening a room marks the whole room read in one call, with no unread-id query', async () => {
  const app = hook()
  await app.runner.flush()
  const roomReads = app.rpcs.filter(call => call.name === 'mark_chat_room_read')
  assert.equal(roomReads.length, 1)
  assert.deepEqual({ ...roomReads[0].args }, { target_program_id: PROGRAM, target_papa_id: null, target_team: null })
  assert.ok(!app.reads.some(query => query.table === 'chat_messages' && query.columns === 'id' && !query.filters.some(([method]) => method === 'in')), 'no per-message unread scan')
  assert.ok(app.runner.current.messages.every(message => message.sender_id === ME || message.read_by.includes(ME)), 'loaded messages show as read straight away')
  app.runner.unmount()
})

const ROOM = `program:${PROGRAM}`

test('opening a room clears its marker before the database answers, and keeps how many were unread', async () => {
  let announcedAtWrite = -1
  const app = hook({ unreadAtOpen: 3, rpcData: { mark_chat_room_read: () => { announcedAtWrite = app.readRooms.length; return 3 } } })
  await app.runner.flush()
  assert.equal(announcedAtWrite, 1, 'the marker and the badge were cleared before the receipts were written')
  assert.deepEqual(app.readRooms, [{ roomId: ROOM, settled: false }, { roomId: ROOM, settled: true }])
  assert.equal(app.runner.current.unreadAtOpen, 3, 'for the "unread messages" line')
  assert.equal(app.restored.length, 0)
  // Coming back to the app with the room still open does not read the whole room again.
  app.browser.emit('document', 'visibilitychange')
  await app.runner.flush()
  assert.equal(app.rpcs.filter(call => call.name === 'mark_chat_room_read').length, 1)
  assert.equal(app.runner.current.unreadAtOpen, 3)
  app.runner.unmount()
})

test('a room opened in the background is not read until the officer is looking at it', async () => {
  const app = hook({ unreadAtOpen: 2 })
  app.browser.document.visibilityState = 'hidden'
  await app.runner.flush()
  assert.equal(app.rpcs.filter(call => call.name === 'mark_chat_room_read').length, 0)
  assert.deepEqual(app.readRooms, [])
  assert.equal(app.runner.current.unreadAtOpen, null, 'not known yet, so no line is placed')
  await app.runner.current.markRead([MESSAGE])
  assert.equal(app.rpcs.filter(call => call.name === 'mark_chat_messages_read').length, 0, 'nothing is marked read while hidden')
  app.browser.document.visibilityState = 'visible'
  app.browser.emit('document', 'visibilitychange')
  await app.runner.flush()
  assert.equal(app.rpcs.filter(call => call.name === 'mark_chat_room_read').length, 1)
  assert.equal(app.runner.current.unreadAtOpen, 2)
  app.runner.unmount()
})

test('an officer who leaves before the room is marked read has not seen what came after', async () => {
  let figures
  const app = hook({ figures: new Promise(resolve => { figures = resolve }) })
  await app.runner.flush()
  assert.deepEqual(app.readRooms, [])
  app.runner.unmount()
  figures()
  for (let i = 0; i < 200 && !app.readRooms.length; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(app.readRooms[0], { roomId: ROOM, settled: false, left: true }, 'the room is read, its alerts are left alone')
})

test('receipts that cannot be written put the unread figures back', async () => {
  const app = hook({ unreadAtOpen: 1, rpcData: { mark_chat_room_read: () => { throw new Error('offline') }, mark_chat_messages_read: () => { throw new Error('offline') } } })
  const warn = console.warn
  console.warn = () => {}
  try { await app.runner.flush() } finally { console.warn = warn }
  assert.deepEqual(app.readRooms, [{ roomId: ROOM, settled: false }], 'never confirmed')
  assert.deepEqual(app.restored, [{ userId: ME, roomId: ROOM }])
  assert.ok(app.runner.current.messages.every(message => !message.read_by.includes(ME)), 'nothing shows as read')
  await assert.rejects(app.runner.current.markRead([MESSAGE]), /offline/)
  assert.deepEqual(app.restored, [{ userId: ME, roomId: ROOM }, { userId: ME, roomId: ROOM }])
  assert.equal(app.readRooms.filter(call => call.settled).length, 0)
  app.runner.unmount()
})

test('reading what arrives clears the marker first and confirms it when the receipts are saved', async () => {
  let announcedAtWrite = -1
  const app = hook({ rpcData: { mark_chat_messages_read: () => { announcedAtWrite = app.readRooms.length } } })
  await app.runner.flush()
  app.readRooms.length = 0
  await app.runner.current.markRead([MESSAGE])
  assert.equal(announcedAtWrite, 1)
  assert.deepEqual(app.readRooms, [{ roomId: ROOM, settled: false }, { roomId: ROOM, settled: true }])
  app.runner.unmount()
})

test('everyone who read a post is shown in a busy room, though one answer stops at 1,000 rows', async () => {
  const readers = Array.from({ length: 40 }, (_, i) => uuid(300 + i))
  const mine = Array.from({ length: 50 }, (_, i) => row(uuid(200 + i), { sender_id: ME, created_at: `2026-10-25T10:${String(i).padStart(2, '0')}:00.000+00:00` }))
  const app = hook({ rows: mine, members: readers.map(id => ({ id })), rpcData: { get_chat_message_reads: args => Array.from(args.message_ids).flatMap(id => readers.map(user_id => ({ message_id: id, user_id }))) } })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages).filter(message => message.read_by.length !== 40).map(message => message.id), [], 'no post lost its readers')
  const calls = app.rpcs.filter(call => call.name === 'get_chat_message_reads')
  assert.ok(calls.length <= 3, `${calls.length} calls`)
  app.runner.unmount()
})

test('readers are still complete when the room holds far more readers than it lists', async () => {
  const readers = Array.from({ length: 120 }, (_, i) => uuid(300 + i))
  const mine = Array.from({ length: 20 }, (_, i) => row(uuid(200 + i), { sender_id: ME, created_at: `2026-10-25T10:${String(i).padStart(2, '0')}:00.000+00:00` }))
  const app = hook({ rows: mine, rpcData: { get_chat_message_reads: args => Array.from(args.message_ids).flatMap(id => readers.map(user_id => ({ message_id: id, user_id }))) } })
  await app.runner.flush()
  assert.ok(app.runner.current.messages.every(message => message.read_by.length === 120))
  app.runner.unmount()
})

test('opening Seen by asks who read that one post, whoever wrote it', async () => {
  const app = hook({ rpcData: { get_chat_message_reads: args => Array.from(args.message_ids, id => ({ message_id: id, user_id: uuid(77) })) } })
  await app.runner.flush()
  assert.equal(app.rpcs.filter(call => call.name === 'get_chat_message_reads').length, 0, 'the count is only drawn on the officer\'s own posts')
  assert.equal(await app.runner.current.readSeen(MESSAGE), true)
  await app.runner.flush()
  assert.deepEqual(app.rpcs.filter(call => call.name === 'get_chat_message_reads').map(call => Array.from(call.args.message_ids)), [[MESSAGE]])
  assert.ok(app.runner.current.messages[0].read_by.includes(uuid(77)))
  app.config.failRpcAt = app.rpcs.length + 1
  assert.equal(await app.runner.current.readSeen(MESSAGE), false, 'a failed check says so')
  app.runner.unmount()
})

test('a message that arrives while the room is being marked read is not taken as read', async () => {
  let arrive
  const late = row(uuid(90), { created_at: '2026-10-25T11:00:00.000+00:00', users: undefined })
  const app = hook({ rpcData: { mark_chat_room_read: () => { arrive(); return 1 } } })
  arrive = () => app.shared.insert(late)
  await app.runner.flush()
  const held = id => app.runner.current.messages.find(message => message.id === id)
  assert.ok(held(MESSAGE).read_by.includes(ME))
  assert.ok(held(late.id), 'it is on screen')
  assert.equal(held(late.id).read_by.includes(ME), false, 'its receipt is still to be written')
  app.runner.unmount()
})

test('a restricted post the room mark leaves out stays unread until its own receipt is written', async () => {
  const other = row(uuid(91), { is_private: true, mentions: [uuid(77)], created_at: '2026-10-25T10:01:00.000+00:00' })
  const forMe = row(uuid(92), { is_private: true, mentions: [ME], created_at: '2026-10-25T10:02:00.000+00:00' })
  const app = hook({ rows: [row(), other, forMe] })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.read_by.includes(ME)), [true, false, true])
  await app.runner.current.markRead([other.id])
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.read_by.includes(ME)), [true, true, true])
  app.runner.unmount()
})

test('earlier pages of a room already marked read are not marked again', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => row(uuid(100 + i), { created_at: `2026-10-25T10:${String(i).padStart(2, '0')}:00.000+00:00` }))
  const app = hook({ paged: true, rows })
  await app.runner.flush()
  await app.runner.current.loadEarlier()
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 60)
  assert.ok(app.runner.current.messages.every(message => message.read_by.includes(ME)))
  app.runner.unmount()
})

test('a like shows at once, and only a failed one is taken back, leaving the others alone', async () => {
  const key = `chat-reactions|${ME}|program:${PROGRAM}`
  let release
  const app = hook({ pendingInsert: new Promise(resolve => { release = resolve }) })
  await app.runner.flush()
  const name = [...app.cache.keys()].find(entry => entry.startsWith('chat-reactions|')) ?? key
  app.cache.set(name, { [MESSAGE]: [{ emoji: '👍', count: 1, userIds: [MEMBER] }] })
  const liking = app.runner.current.toggleReaction(MESSAGE, '👍')
  await app.runner.flush()
  assert.deepEqual(JSON.parse(JSON.stringify(app.cache.get(name)[MESSAGE])), [{ emoji: '👍', count: 2, userIds: [MEMBER, ME] }], 'before the server answered')
  app.config.insertError = { code: '42501', message: 'refused' }
  release()
  await assert.rejects(liking)
  assert.deepEqual(JSON.parse(JSON.stringify(app.cache.get(name)[MESSAGE])), [{ emoji: '👍', count: 1, userIds: [MEMBER] }])
  app.runner.unmount()
})

test('a like being saved stays on screen while others react', async () => {
  let release
  const app = hook({ pendingInsert: new Promise(resolve => { release = resolve }) })
  await app.runner.flush()
  const name = [...app.cache.keys()].find(entry => entry.startsWith('chat-reactions|')) ?? `chat-reactions|${ME}|program:${PROGRAM}`
  const liking = app.runner.current.toggleReaction(MESSAGE, '🔥')
  await app.runner.flush()
  const read = await app.queries['chat-reactions']({})
  assert.deepEqual(JSON.parse(JSON.stringify(read[MESSAGE])), [{ emoji: '🔥', count: 1, userIds: [ME] }], 'a read from before it was saved does not take it away')
  void app.runner.current.toggleReaction(MESSAGE, '🔥')
  await app.runner.flush()
  assert.equal(app.inserts.length, 1, 'a second tap meanwhile sends nothing')
  release()
  await liking
  const later = await app.queries['chat-reactions']({})
  assert.equal(later[MESSAGE]?.length ?? 0, 0, 'afterwards the server decides')
  app.runner.unmount()
})

test('a members answer cut off half-way is a failure, not an empty room', async () => {
  const app = hook()
  await app.runner.flush()
  app.config.cutOff = true
  await assert.rejects(app.queries['chat-room-members']({}))
  app.runner.unmount()
})

test('a message that ran out of time but did arrive is not called unsent', async () => {
  const app = hook({ insertError: { code: '', message: 'TimeoutError: signal timed out' }, rows: [row(MESSAGE, { sender_id: ME })] })
  await app.runner.flush()
  await app.runner.current.sendMessage({ id: MESSAGE, content: 'Original', mentions: [], isPrivate: false, replyId: null })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.filter(message => message.id === MESSAGE).length, 1)
  app.runner.unmount()
  const lost = hook({ insertError: { code: '', message: 'TimeoutError: signal timed out' }, rows: [] })
  await lost.runner.flush()
  await assert.rejects(lost.runner.current.sendMessage({ id: MESSAGE, content: 'Original', mentions: [], isPrivate: false, replyId: null }))
  lost.runner.unmount()
})

test('the members check is asked again after a dropped request, never after a refusal', async () => {
  const app = hook()
  await app.runner.flush()
  const again = app.retries['chat-room-members']
  assert.equal(again(0, new TypeError('Load failed')), true)
  assert.equal(again(1, new app.ChatRoomError('Busy', 503)), true)
  assert.equal(again(2, new TypeError('Load failed')), false)
  for (const status of [401, 403, 404, 409, 429]) assert.equal(again(0, new app.ChatRoomError('No', status)), false)
  app.config.membersHeld = true
  assert.equal(again(0, new TypeError('Load failed')), false, 'with a list already held nothing is switched off: no hurry')
  app.runner.unmount()
})

test('reacting to a post also counts as having seen it', async () => {
  const app = hook({ rpcData: { mark_chat_room_read: () => { throw new Error('offline') } } })
  const warn = console.warn
  console.warn = () => {}
  try { await app.runner.flush() } finally { console.warn = warn }
  assert.equal(app.runner.current.messages[0].read_by.includes(ME), false)
  await app.runner.current.toggleReaction(MESSAGE, 'x')
  await app.runner.flush()
  assert.deepEqual(app.rpcs.filter(call => call.name === 'mark_chat_messages_read').map(call => Array.from(call.args.message_ids)), [[MESSAGE]])
  assert.ok(app.runner.current.messages[0].read_by.includes(ME))
  app.runner.unmount()
})

test('a room that could not be marked read is tried again while it stays open', async () => {
  let fail = true
  const app = hook({ rpcData: { mark_chat_room_read: () => { if (fail) throw new Error('offline'); return 1 } } })
  const warn = console.warn
  console.warn = () => {}
  try { await app.runner.flush() } finally { console.warn = warn }
  const tries = () => app.rpcs.filter(call => call.name === 'mark_chat_room_read').length
  assert.equal(tries(), 1)
  fail = false
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(tries(), 2)
  assert.ok(app.runner.current.messages[0].read_by.includes(ME))
  app.runner.unmount()
})

test('read ticks come from get_chat_message_reads for the officer\'s own messages, never from a live UPDATE per reader', async () => {
  const app = hook({ rows: [row(MESSAGE, { sender_id: ME })], rpcData: { get_chat_message_reads: args => Array.from(args.message_ids, id => ({ message_id: id, user_id: uuid(77) })) } })
  await app.runner.flush()
  const calls = app.rpcs.filter(call => call.name === 'get_chat_message_reads')
  assert.ok(calls.length >= 1)
  assert.deepEqual(Array.from(calls[0].args.message_ids), [MESSAGE])
  assert.ok(app.runner.current.messages[0].read_by.includes(uuid(77)))
  app.runner.unmount()
})

test('a new message from a known member is shown from the realtime event without re-reading it', async () => {
  const app = hook()
  await app.runner.flush()
  const before = app.reads.length
  const handler = app.channels[0].handlers.find(handler => handler.filter.table === 'chat_messages').fn
  handler({ eventType: 'INSERT', new: row(uuid(80), { created_at: '2026-10-25T11:00:00.000+00:00', users: undefined }) })
  await app.runner.flush()
  assert.equal(app.reads.length, before, 'no REST read per viewer per message')
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.id), [MESSAGE, uuid(80)])
  // An unknown sender is still read through the API so their name is right.
  handler({ eventType: 'INSERT', new: row(uuid(81), { sender_id: uuid(99), created_at: '2026-10-25T12:00:00.000+00:00' }) })
  await app.runner.flush()
  assert.equal(app.reads.length, before + 1)
  app.runner.unmount()
})

test('an open room is told about messages by hints, and reads each burst of them in one request', async () => {
  const app = hook()
  await app.runner.flush()
  assert.deepEqual(app.feed.rooms, [`program:${PROGRAM}`], 'one feed, for this room')
  // Postgres Changes makes Supabase check access once per listener for every
  // message, so the room only keeps it for restricted messages.
  const binding = app.channels[0].handlers.find(handler => handler.filter.table === 'chat_messages')
  assert.equal(binding.filter.filter, 'is_private=eq.true')

  const first = row(uuid(82), { created_at: '2026-10-25T11:00:00.000+00:00', users: undefined })
  const second = row(uuid(83), { created_at: '2026-10-25T11:00:01.000+00:00', users: undefined })
  app.config.rows.push(first, second)
  const before = app.reads.length
  app.feed.hint({ messageId: first.id, op: 'INSERT' })
  app.feed.hint({ messageId: second.id, op: 'INSERT' })
  app.feed.hint({ messageId: MESSAGE, op: 'INSERT' }) // already on screen
  assert.equal(app.reads.length, before, 'nothing is read until the burst has settled')
  app.browser.runTimers()
  await app.runner.flush()
  const hintReads = app.reads.slice(before).filter(query => query.table === 'chat_messages' && query.columns === '*')
  assert.equal(hintReads.length, 1, 'one request for the whole burst')
  assert.deepEqual(Array.from(hintReads[0].filters.find(([method]) => method === 'in')[2]), [first.id, second.id])
  assert.ok(hintReads[0].filters.some(([method, field, value]) => method === 'eq' && field === 'program_id' && value === PROGRAM), 'read inside this room only')
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.id), [MESSAGE, first.id, second.id])

  // An edit is read again; a message this officer may no longer read goes.
  app.config.rows = app.config.rows.filter(item => item.id !== second.id).map(item => item.id === first.id ? { ...item, content: 'Edited' } : item)
  app.feed.hint({ messageId: first.id, op: 'UPDATE' })
  app.feed.hint({ messageId: second.id, op: 'UPDATE' })
  app.browser.runTimers()
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => `${message.id}:${message.content}`), [`${MESSAGE}:Message`, `${first.id}:Edited`])

  // A deletion needs no read at all.
  const beforeDelete = app.reads.length
  app.feed.hint({ messageId: first.id, op: 'DELETE' })
  await app.runner.flush()
  assert.equal(app.reads.length, beforeDelete)
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.id), [MESSAGE])

  app.runner.unmount()
  assert.equal(app.feed.stopped, 1, 'the feed closes with the room')
})

test('a hint that brings the message with it is shown at once, with no read', async () => {
  const app = hook()
  await app.runner.flush()
  const before = app.reads.length
  const carried = row(uuid(84), { created_at: '2026-10-25T11:00:02.000+00:00', users: undefined, content: 'Carried' })
  // Not in the database stub at all: only the hint can have supplied it.
  app.feed.hint({ messageId: carried.id, op: 'INSERT', row: carried })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => `${message.id}:${message.content}`), [`${MESSAGE}:Message`, `${carried.id}:Carried`])
  // An edit that arrives the same way replaces the words.
  app.feed.hint({ messageId: carried.id, op: 'UPDATE', row: { ...carried, content: 'Carried, edited' } })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.find(message => message.id === carried.id).content, 'Carried, edited')
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(app.reads.slice(before).filter(query => query.table === 'chat_messages' && query.columns === '*').length, 0, 'the message was not read back')

  // A row for another room, or a restricted one, is never shown from a hint: it is read under row-level security.
  const elsewhere = row(uuid(85), { users: undefined, program_id: uuid(999), content: 'Other room' })
  const restricted = row(uuid(86), { users: undefined, is_private: true, content: 'Restricted' })
  app.feed.hint({ messageId: elsewhere.id, op: 'INSERT', row: elsewhere })
  app.feed.hint({ messageId: restricted.id, op: 'INSERT', row: restricted })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.some(message => message.id === elsewhere.id || message.id === restricted.id), false)
  app.browser.runTimers()
  await app.runner.flush()
  const reads = app.reads.slice(before).filter(query => query.table === 'chat_messages' && query.columns === '*')
  assert.equal(reads.length, 1, 'both went to the ordinary read')
  assert.equal(app.runner.current.messages.some(message => message.id === elsewhere.id || message.id === restricted.id), false, 'and the read did not return them')
  app.runner.unmount()
})

test('the listener shared with the badge keeps the room live if a hint is missed', async () => {
  const app = hook()
  await app.runner.flush()
  assert.deepEqual(app.shared.users, [ME])
  const before = app.reads.length
  app.shared.insert(row(uuid(84), { created_at: '2026-10-25T11:00:00.000+00:00', users: undefined }))
  app.shared.insert(row(uuid(85), { program_id: uuid(999) })) // another room
  app.shared.insert(row(MESSAGE, { content: 'Already shown' }))
  await app.runner.flush()
  assert.equal(app.reads.length, before, 'shown from the event, without a read')
  assert.deepEqual(Array.from(app.runner.current.messages, message => `${message.id}:${message.content}`), [`${MESSAGE}:Message`, `${uuid(84)}:Message`])
  app.runner.unmount()
  assert.equal(app.shared.stopped, 1)
})

test('reconnect keeps the conversation readable and swaps in the fresh authorized rows once they are here', async () => {
  const kept = row(uuid(30)), removed = row(uuid(31))
  const app = hook({ rows: [kept, removed] })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 2)
  app.config.pendingRead = true
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 2, 'still readable while the page is on its way')
  assert.equal(app.runner.current.loading, false)
  assert.equal(app.runner.current.updating, true)
  app.config.pendingRead = false
  app.config.resolveRead({ data: [kept], error: null })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, row => row.id), [kept.id])
  assert.equal(app.runner.current.updating, false)
  assert.equal(app.runner.current.refreshes, 1)
  app.runner.unmount()
})

const chatReads = app => app.reads.filter(query => query.table === 'chat_messages' && query.limit)

test('a reload that fails keeps the messages, says they may be old, and is tried again on return', async () => {
  const app = hook()
  await app.runner.flush()
  app.channels[0].state = 'joined'
  app.config.failReads = ['chat_messages']
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 1)
  assert.equal(app.runner.current.error, null, 'no error screen over readable messages')
  assert.equal(app.runner.current.behind, true)
  app.config.failReads = []
  app.browser.emit('document', 'visibilitychange')
  await app.runner.flush()
  assert.equal(app.runner.current.behind, false)
  app.runner.unmount()

  // With nothing held there is nothing to keep: the error shows.
  const first = hook({ failReads: ['chat_messages'] })
  await first.runner.flush()
  assert.match(first.runner.current.error, /could not load/)
  assert.equal(first.runner.current.behind, false)
  first.runner.unmount()
})

const HELD = ['chat-history', ME, `program:${PROGRAM}`].join('|')

test('messages are read and shown without waiting for the member list', async () => {
  const app = hook({ membersPending: true })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.id), [MESSAGE])
  assert.equal(app.runner.current.loading, false)
  assert.equal(app.runner.current.allowed, false, 'sending still waits for the check')
  assert.equal(app.runner.current.unreadAtOpen, 0, 'how many were unread is known by now, to open at the oldest of them')
  assert.equal(app.feed.rooms.length, 1, 'news is heard from the start, so nothing falls between')
  app.config.membersPending = false
  await app.runner.rerender()
  assert.equal(app.runner.current.allowed, true)
  assert.equal(chatReads(app).length, 1, 'the check brings no second read')
  assert.equal(app.feed.rooms.length, 1)
  app.runner.unmount()

  // An empty room is not called empty until the check has answered.
  const empty = hook({ membersPending: true, rows: [] })
  await empty.runner.flush()
  assert.equal(empty.runner.current.loading, true)
  empty.runner.unmount()
})

test('a refusal clears what was shown, stops listening and forgets the room', async () => {
  const app = hook({ membersPending: true, held: { [HELD]: [row()] } })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 1)
  app.config.membersPending = false
  app.config.membersError = 403
  await app.runner.rerender()
  assert.equal(app.runner.current.denied, true)
  assert.equal(app.runner.current.messages.length, 0)
  assert.equal(app.cache.get(HELD).length, 0)
  assert.equal(app.feed.stopped, 1)
  const before = app.reads.length
  app.feed.hint({ op: 'INSERT', messageId: uuid(80) })
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(app.reads.length, before)
  assert.equal(app.runner.current.messages.length, 0)
  app.runner.unmount()

  // No answer is not a refusal: readable messages stay, with a way to retry.
  const weak = hook({ membersError: 500 })
  await weak.runner.flush()
  assert.equal(weak.runner.current.messages.length, 1)
  assert.equal(weak.runner.current.error, null)
  assert.equal(weak.runner.current.behind, true)
  weak.runner.unmount()
})

test('a room seen before opens with its messages at once, then takes the truth from the database', async () => {
  const gone = row(uuid(60), { content: 'Deleted since' }), edited = row(uuid(61), { content: 'Before' })
  const app = hook({ pendingRead: true, held: { [HELD]: [gone, edited] }, rows: [] })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.content), ['Deleted since', 'Before'])
  assert.equal(app.runner.current.loading, false)
  assert.equal(app.runner.current.fromMemory, true)
  app.config.resolveRead({ data: [row(uuid(61), { content: 'After' }), row(uuid(62), { content: 'New' })], error: null })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.content), ['After', 'New'])
  assert.equal(app.runner.current.fromMemory, false)
  assert.equal(app.runner.current.refreshes, 0, 'not taken for a reconnect')
  assert.deepEqual(Array.from(app.cache.get(HELD), message => message.content), ['After', 'New'], 'held for next time')
  assert.equal(chatReads(app).length, 1)
  app.runner.unmount()

  // That read failed: the messages stay, marked as possibly out of date, and Retry reads again.
  const weak = hook({ failReads: ['chat_messages'], held: { [HELD]: [gone] } })
  await weak.runner.flush()
  assert.equal(weak.runner.current.messages.length, 1)
  assert.equal(weak.runner.current.behind, true)
  assert.equal(weak.runner.current.error, null)
  weak.config.failReads = []
  weak.runner.current.retry()
  await weak.runner.flush()
  assert.deepEqual(Array.from(weak.runner.current.messages, message => message.id), [MESSAGE])
  assert.equal(weak.runner.current.behind, false)
  weak.runner.unmount()
})

test('a held room can still load earlier messages', async () => {
  const rows = many(130)
  const app = hook({ rows, paged: true, held: { [HELD]: rows.slice(70, 120) } })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 50)
  assert.equal(app.runner.current.messages.at(-1).id, rows.at(-1).id)
  assert.equal(app.runner.current.hasMore, true)
  await app.runner.current.loadEarlier()
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 100)
  assert.equal(app.cache.get(HELD).length, 50, 'only the newest page is held')
  app.runner.unmount()
})

test('at most three chats are made ready, never one held already, and a failure ends it', async () => {
  const cache = new Map(), asked = []
  let failing = false
  const client = { setQueryDefaults() {}, getQueryData: key => cache.get(key.join('|')), setQueryData: (key, value) => cache.set(key.join('|'), value) }
  const supabase = { from: () => {
    const query = { select() { return this }, eq(field, value) { if (field === 'team') asked.push(value); return this }, is() { return this }, or() { return this }, order() { return this }, limit(count) { this.count = count; return this },
      then(resolve, reject) { return Promise.resolve(failing ? { error: new Error('Offline') } : { data: [row()] }).then(resolve, reject) } }
    return query
  } }
  const rooms = ['a', 'b', 'c', 'd'].map(team => ({ team }))
  cache.set(['chat-history', ME, 'team:b'].join('|'), [row()])
  await history.warmChatHistory(client, supabase, ME, rooms)
  assert.deepEqual(asked, ['a', 'c'])
  await history.warmChatHistory(client, supabase, ME, rooms)
  assert.deepEqual(asked, ['a', 'c'], 'nothing is read twice')
  cache.clear(); failing = true
  await history.warmChatHistory(client, supabase, ME, rooms)
  assert.deepEqual(asked, ['a', 'c', 'a'])
  assert.equal(cache.size, 0)
  failing = false
  await history.warmChatHistory(client, supabase, ME, rooms, () => false)
  assert.equal(asked.length, 3, 'nothing once the officer has left')
})

test('one outage is one read, and the header says connected when the live connection survived it', async () => {
  // The connection dropped: the read happens as it returns, not before as well.
  const app = hook()
  await app.runner.flush()
  app.channels[0].status('SUBSCRIBED')
  const before = chatReads(app).length
  app.browser.emit('window', 'offline')
  app.channels[0].status('CHANNEL_ERROR')
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.equal(chatReads(app).length, before)
  app.channels[0].status('SUBSCRIBED')
  await app.runner.flush()
  assert.equal(chatReads(app).length, before + 1)
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(chatReads(app).length, before + 1, 'the fallback was cancelled')
  assert.equal(app.runner.current.connection, 'connected')

  // A blip the connection survived announces nothing more: read once, and say connected.
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'offline')
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.equal(chatReads(app).length, before + 2)
  assert.equal(app.runner.current.connection, 'connected')

  // Online, but the live connection stays away: read without it after a moment.
  app.channels[0].state = 'errored'
  app.browser.emit('window', 'offline')
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.equal(chatReads(app).length, before + 2)
  assert.equal(app.runner.current.connection, 'reconnecting')
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(chatReads(app).length, before + 3)
  app.runner.unmount()
})

const many = (count, from = 100) => Array.from({ length: count }, (_, i) => row(uuid(from + i), { created_at: new Date(Date.parse('2026-10-25T10:00:00.000Z') + (from + i) * 1000).toISOString() }))

test('earlier pages the officer loaded survive a reconnect; a gap is never hidden', async () => {
  const rows = many(130)
  const app = hook({ rows, paged: true })
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 50)
  await app.runner.current.loadEarlier()
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 100)
  app.config.rows = [...rows, ...many(3, 230)]
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'online')
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, message => message.id), app.config.rows.slice(-103).map(message => message.id))
  assert.equal(app.runner.current.hasMore, true)
  await app.runner.current.loadEarlier()
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 133, 'paging goes on from the oldest one held')
  // So many arrived meanwhile that the new page does not reach what was held.
  app.config.rows = [...app.config.rows, ...many(400, 300)]
  app.browser.emit('window', 'online')
  await app.runner.flush()
  const ids = Array.from(app.runner.current.messages, message => message.id)
  assert.deepEqual(ids, app.config.rows.slice(-ids.length).map(message => message.id), 'no gap in the middle')
  assert.equal(app.runner.current.hasMore, true)
  app.runner.unmount()
})

test('a message that arrives while the page is on its way, or is still being sent, is kept', () => {
  const plain = value => JSON.parse(JSON.stringify(value))
  const a = row(uuid(1), { created_at: '2026-10-25T10:00:01.000Z', read_by: [ME] }), gone = row(uuid(2), { created_at: '2026-10-25T10:00:02.000Z' })
  const live = row(uuid(3), { created_at: '2026-10-25T10:00:03.000Z' }), mine = row(uuid(4), { created_at: '2026-10-25T10:00:04.000Z', pending: true })
  const result = conversation.refreshedHistory([a, gone, live, mine], new Set([a.id, gone.id, mine.id]), [row(a.id, { created_at: a.created_at, content: 'Edited' })], false)
  assert.deepEqual(plain(result.messages.map(message => [message.id, message.content])), [[a.id, 'Edited'], [live.id, 'Message'], [mine.id, 'Message']])
  assert.deepEqual(plain(result.messages[0].read_by), [ME], 'receipts are kept')
})

test('a message saved while the history is read again is not dropped by an answer from before it', async () => {
  const app = hook()
  await app.runner.flush()
  let saved
  app.config.pendingInsert = new Promise(resolve => { saved = resolve })
  const sending = app.runner.current.sendMessage({ id: uuid(70), content: 'On my way', mentions: [], isPrivate: false, replyId: null })
  await app.runner.flush()
  app.config.pendingRead = true
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'online')
  await app.runner.flush()
  saved()
  await sending
  await app.runner.flush()
  app.config.pendingRead = false
  app.config.resolveRead({ data: [row()], error: null })
  await app.runner.flush()
  assert.ok(app.runner.current.messages.some(message => message.id === uuid(70) && !message.pending))
  app.runner.unmount()
})

test('reading the history again asks for the reactions of the messages that were missed', async () => {
  const app = hook()
  await app.runner.flush()
  const missed = row(uuid(71), { created_at: '2026-10-25T11:00:00.000Z' })
  app.config.rows = [row(), missed]
  app.reads.length = 0
  app.config.onInvalidate = key => { if (key[0] === 'chat-reactions') void app.queries['chat-reactions']() }
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'online')
  await app.runner.flush()
  const asked = app.reads.filter(read => read.table === 'message_reactions').flatMap(read => Array.from(read.filters.find(([op]) => op === 'in')[2]))
  assert.deepEqual(asked, [MESSAGE, missed.id])
  app.runner.unmount()
})

test('going offline again cancels the read that was waiting for the live connection', async () => {
  const app = hook()
  await app.runner.flush()
  const before = chatReads(app).length
  app.channels[0].state = 'errored'
  app.browser.emit('window', 'online')
  app.browser.emit('window', 'offline')
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(chatReads(app).length, before)
  app.runner.unmount()
})

test('reactions belong to the room, not to the list of messages: a new message reads none of them again', async () => {
  const app = hook({ paged: true, rows: many(60), reactions: many(60).map(message => ({ id: message.id, message_id: message.id, user_id: MEMBER, emoji: '👍' })) })
  await app.runner.flush()
  const source = fs.readFileSync('hooks/useChatConversation.ts', 'utf8').replace(/\r\n/g, '\n')
  assert.match(source, /queryKey: reactionKey,\n/)
  app.cache.set(['chat-reactions', ME, `program:${PROGRAM}`].join('|'), await app.queries['chat-reactions']())
  app.reads.length = 0
  app.feed.hint({ messageId: uuid(900), op: 'INSERT', row: row(uuid(900), { created_at: '2026-10-25T12:00:00.000Z', users: undefined }) })
  await app.runner.flush()
  assert.equal(app.reads.filter(read => read.table === 'message_reactions').length, 0)
  // An earlier page asks for its own messages only, and what was held stays.
  await app.runner.current.loadEarlier()
  await app.runner.flush()
  const reads = app.reads.filter(read => read.table === 'message_reactions')
  assert.equal(reads.length, 1)
  assert.equal(reads[0].filters.find(([op]) => op === 'in')[2].length, 10)
  assert.equal(Object.keys(app.cache.get(['chat-reactions', ME, `program:${PROGRAM}`].join('|'))).length, 60)
  app.runner.unmount()
})

test('a linked message is paged back to, within a limit', async () => {
  const rows = many(400)
  const app = hook({ rows, paged: true })
  await app.runner.flush()
  assert.equal(await app.runner.current.loadBackTo(rows[260].id), 'shown')
  await app.runner.flush()
  assert.ok(app.runner.current.messages.some(message => message.id === rows[260].id))
  assert.equal(await app.runner.current.loadBackTo(uuid(9999)), 'gone')
  app.runner.unmount()
  const far = hook({ rows, paged: true })
  await far.runner.flush()
  assert.equal(await far.runner.current.loadBackTo(rows[5].id), 'further')
  assert.equal(chatReads(far).length, 5, 'the opening page and four more')
  far.runner.unmount()
})

test('a second look back waits for the page on its way, and the first one stops', async () => {
  const rows = many(400)
  const app = hook({ rows, paged: true })
  await app.runner.flush()
  let first = true
  const one = app.runner.current.loadBackTo(rows[20].id, 8, () => first)
  const two = app.runner.current.loadBackTo(rows[320].id, 8)
  first = false
  assert.equal(await two, 'shown', 'not turned away because a page was already loading')
  assert.equal(await one, 'further')
  await app.runner.flush()
  assert.ok(app.runner.current.messages.some(message => message.id === rows[320].id))
  assert.equal(chatReads(app).length, 2, 'one page serves both')
  // Nor by one the officer asked for.
  const page = app.runner.current.loadEarlier()
  assert.equal(await app.runner.current.loadBackTo(rows[270].id), 'shown')
  await page
  assert.equal(chatReads(app).length, 3)
  app.runner.unmount()
})

test('socket resubscription and foreground consistency checks remove rows hidden by RLS', async () => {
  const app = hook()
  await app.runner.flush()
  app.channels[0].status('SUBSCRIBED')
  app.config.rows = []
  app.browser.runTimers()
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 0)
  app.config.rows = [row()]
  app.channels[0].status('CHANNEL_ERROR')
  app.channels[0].status('SUBSCRIBED')
  await app.runner.flush()
  assert.equal(app.runner.current.messages.length, 1)
  app.runner.unmount()
})

test('a history request started before reconnect cannot restore stale rows afterwards', async () => {
  const kept = row(), stale = row(uuid(60), { created_at: '2026-10-25T09:00:00.000+00:00' })
  const app = hook({ rows: [kept] })
  await app.runner.flush()
  app.config.pendingRead = true
  const earlier = app.runner.current.loadEarlier()
  await app.runner.flush()
  const resolveEarlier = app.config.resolveRead
  app.channels[0].state = 'joined'
  app.browser.emit('window', 'online')
  await app.runner.flush()
  const resolveReconnect = app.config.resolveRead
  resolveEarlier({ data: [stale], error: null })
  await earlier
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, row => row.id), [kept.id])
  app.config.pendingRead = false
  resolveReconnect({ data: [kept], error: null })
  await app.runner.flush()
  assert.deepEqual(Array.from(app.runner.current.messages, row => row.id), [kept.id])
  app.runner.unmount()
})

test('reaction DELETE uses the old row and invalidates safely when only the primary key is provided', async () => {
  const app = hook()
  await app.runner.flush()
  const handler = app.channels[0].handlers.find(handler => handler.filter.table === 'message_reactions').fn
  handler({ eventType: 'DELETE', new: {}, old: { id: uuid(70), message_id: MESSAGE } })
  handler({ eventType: 'DELETE', new: {}, old: { id: uuid(71) } })
  handler({ eventType: 'INSERT', new: { message_id: uuid(72) }, old: {} })
  assert.equal(app.invalidations.length, 2)
  assert.equal(app.invalidations.every(call => call.queryKey[0] === 'chat-reactions'), true)
  app.runner.unmount()
})

test('large reaction histories chunk message ids and paginate past the default1000-row limit', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => row(uuid(100 + i)))
  const reactions = [
    ...Array.from({ length: 1205 }, (_, i) => ({ id: uuid(1000 + i), message_id: rows[0].id, user_id: uuid(3000 + i), emoji: '👍' })),
    ...rows.slice(1).map((row, i) => ({ id: uuid(5000 + i), message_id: row.id, user_id: MEMBER, emoji: '👍' })),
  ]
  const app = hook({ rows, reactions })
  await app.runner.flush()
  const result = await app.queries['chat-reactions']()
  assert.equal(result[rows[0].id][0].count, 1205)
  assert.equal(Object.keys(result).length, 120)
  const requests = app.reads.filter(read => read.table === 'message_reactions')
  assert.equal(requests.length, 4)
  assert.equal(requests.every(read => read.filters.find(([op]) => op === 'in')[2].length <= 100), true)
  assert.equal(requests.every(read => read.columns === 'message_id,user_id,emoji'), true)
  assert.deepEqual(requests.map(read => read.range), [[0, 499], [500, 999], [1000, 1499], [0, 499]])
  app.runner.unmount()
})

test('scrolling near the oldest message fetches earlier ones; a failure waits for a tap', async () => {
  let calls = 0, fail = false
  const app = ui({ chat: { hasMore: true, loadingEarlier: false, async loadEarlier() { calls += 1; if (fail) throw new Error('Offline') } } })
  const runner = app.mount()
  await runner.flush()
  const pane = () => runner.find(node => node.props?.role === 'log')
  const box = { scrollHeight: 5000, clientHeight: 600, scrollTop: 3000, getBoundingClientRect: () => ({ top: 0, bottom: 600 }) }
  pane().props.ref.current = box
  await runner.rerender()
  box.scrollTop = 3000; pane().props.onScroll(); await runner.flush()
  assert.equal(calls, 0)
  box.scrollTop = 300; pane().props.onScroll(); await runner.flush()
  assert.equal(calls, 1)
  fail = true
  box.scrollTop = 200; pane().props.onScroll(); await runner.flush()
  assert.equal(calls, 2)
  box.scrollTop = 100; pane().props.onScroll(); await runner.flush()
  assert.equal(calls, 2)
  runner.unmount()
})

test('Connecting shows only when it takes long, and never hides the room detail before that', async () => {
  const app = ui({ chat: { connection: 'connecting' } })
  const runner = app.mount({ roomDetail: 'Team chat' })
  await runner.flush()
  const status = () => runner.find(node => node.type === 'p' && node.props?.role === 'status').props.children
  assert.equal(status(), 'Team chat')
  app.browser.runTimers()
  await runner.flush()
  assert.equal(status(), 'Connecting…')
  app.chat.connection = 'connected'
  await runner.rerender()
  assert.equal(status(), 'Team chat')
  runner.unmount()
})

test('the bell in a chat says what this officer gets from it, and changes that chat only', async () => {
  const options = { alerts: { supported: false, rooms: {} }, chat: { membersData: { belongs: false } } }
  const app = ui(options), runner = app.mount()
  await runner.flush()
  const bell = () => runner.find(node => node.props?.['aria-label'] === 'Alerts from this chat')
  const press = async () => { bell().props.onClick(); await runner.flush(); await runner.rerender() }
  assert.equal(bell(), undefined, 'not before the database has it')
  options.alerts = { supported: true, rooms: {} }; await runner.rerender()
  // In this chat by position only: nothing with TCNP closed unless asked for.
  assert.equal(bell().props['aria-pressed'], false); assert.match(bell().props.title, /only while TCNP is open/)
  await press(); assert.equal(bell().props['aria-pressed'], true); assert.deepEqual(options.alerts.rooms, { [`program:${PROGRAM}`]: true })
  await press(); assert.equal(bell().props['aria-pressed'], false); assert.match(bell().props.title, /are off/)
  options.failAlerts = true; await press(); assert.equal(bell().props['aria-pressed'], false); assert.equal(app.errors.length, 1); assert.equal(bell().props.disabled, false)
  app.chat.membersData = { belongs: true }; options.alerts = { supported: true, rooms: {} }; await runner.rerender(); assert.equal(bell().props['aria-pressed'], true)
  runner.unmount()
})

function ui(options = {}) {
  const browser = surface()
  let activeRunner
  const react = Object.fromEntries(['useState', 'useRef', 'useMemo', 'useCallback', 'useEffect', 'useLayoutEffect'].map(name => [name, (...args) => activeRunner.react[name](...args)]))
  const markCalls = [], sends = [], edits = [], errors = [], infos = [], announced = [], onScreen = []
  const chat = {
    me: { id: ME, role: 'tango_oscar' }, members: [], messages: [row(MESSAGE, { read_by: [ME] })],
    allowed: true, denied: false, loading: false, connection: 'connected', reactions: {}, unreadAtOpen: 0,
    async markRead(ids) { markCalls.push(ids); if (options.failMark) throw new Error('Offline') },
    async sendMessage(message) { sends.push(message); if (options.failSend) throw new Error('Offline') },
    async editMessage(id, content) { edits.push({ id, content }) },
    async loadBackTo() { return 'gone' }, async loadEarlier() { return null }, refreshes: 0,
    ...options.chat,
  }
  // Both keep their identity between renders, as the real ones do.
  const confirm = async question => { asked.push(question); return options.confirm ?? true }
  const pinStore = { pins: options.pins ?? [], ready: options.pinsReady !== false, async setPinned(pin, on) { pinned.push([pin.message_id, on]); if (options.failPin) throw new Error('Offline') } }
  const jsx = (type, props) => ({ type, props })
  const componentModule = load('components/chat/ChatSystem.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'next/navigation': { useSearchParams: () => new URLSearchParams(options.search ?? '') },
    'lucide-react': new Proxy({}, { get: (_target, name) => name }),
    sonner: { toast: { error(message) { errors.push(message) }, info(message) { infos.push(message) }, success(message, extra) { done.push({ message, action: extra?.action }) } } },
    '@/hooks/useChatConversation': { useChatConversation: () => chat },
    '@/hooks/useChatAlertChoices': { roomAlerts: (choices, room, belongs) => choices.rooms[room] ?? choices.rooms['*'] ?? belongs, useChatAlertChoices: () => ({ choices: options.alerts ?? { supported: false, rooms: {} }, async choose(room, on) { if (options.failAlerts) throw new Error('Offline'); options.alerts = { supported: true, rooms: { ...options.alerts.rooms, [room]: on } } } }) },
    '@/hooks/useChatTyping': { useChatTyping: () => ({ names: [], announce() {} }) },
    '@/hooks/useUnitAccess': { useMyUnitMemberships: () => ({ memberships: [] }) },
    '@/lib/chat-access': load('lib/chat-access.ts', { '@/lib/utils': utils }),
    // The real rules for the unread line; the store only records what it is told.
    '@/lib/chat-unread-rooms': load('lib/chat-unread-rooms.ts', { '@/lib/chat-access': load('lib/chat-access.ts', { '@/lib/utils': utils }) }),
    '@/hooks/useChatUnreadRooms': {
      announceChatRoomRead(roomId, settled) { announced.push({ roomId, settled }); return 0 },
      setChatRoomOnScreen(roomId) { onScreen.push(roomId) },
      clearChatRoomOnScreen() { onScreen.push(null) },
    },
    '@/lib/chat-photos': { canPostChatPhoto: () => Boolean(options.uploadPhoto), chatPhotoOf: () => null, photoRoomKey: () => options.uploadPhoto ? 'swift' : null, CHAT_PHOTO_PLACEHOLDER: 'Photo' },
    '@/hooks/useChatPhotoUrl': { stageChatPhoto: async file => ({ file, previewUrl: `blob:${file}`, width: 4, height: 3 }), uploadChatPhoto: (...args) => options.uploadPhoto(...args) },
    '@/lib/chat-conversation': conversation, '@/lib/utils': utils,
    '@/components/ui/button': { Button: 'Button' }, '@/components/ui/input': { Input: 'Input' },
    '@/components/ui/avatar': { Avatar: 'Avatar', AvatarFallback: 'AvatarFallback' },
    '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogHeader', 'DialogTitle'].map(name => [name, name])),
    '@/components/providers/ConfirmProvider': { useConfirm: () => confirm },
    './MessageBubble': { MessageBubble: 'MessageBubble' },
    './ChatDocumentTray': { ChatDocumentTray: 'ChatDocumentTray' },
    './ChatPersonAvatar': { ChatPersonAvatar: 'ChatPersonAvatar' }, './ChatPinnedBar': { ChatPinnedBar: 'ChatPinnedBar' },
    '@/lib/chat-pins': load('lib/chat-pins.ts', { '@/lib/chat-documents': { CHAT_DOCUMENT_PLACEHOLDER: 'Document', chatDocumentsOf: () => [] } }),
    '@/hooks/useChatPins': { useChatPins: () => pinStore },
    '@/lib/chat-documents': { CHAT_DOCUMENT_PLACEHOLDER: 'Document' },
    '@/lib/documents/client': { deleteDocument: async () => {} },
    '@/hooks/useChatDocumentUploads': { useChatDocumentUploads: () => ({ items: [], ready: [], busy: false, message: '', add: () => null, retry() {}, dismiss() {}, sent() {} }) },
    '@/hooks/useCanSendDocuments': { useCanSendDocuments: () => options.documents !== false },
    './SeenByDialog': { SeenByDialog: () => null },
    './MessageActionsSheet': { MessageActionsSheet: 'MessageActionsSheet', ChatActionsHint: 'ChatActionsHint', rememberChatActions() {} },
    '@/lib/chat-seen': { canSeeWhoSaw: () => false, seenCount: () => 0 },
    // The real rules: they are dependency-free, and @all must not disturb ordinary mentions.
    '@/lib/chat-mention-all': load('lib/chat-mention-all.ts'),
    '@/lib/chat-mention-text': load('lib/chat-mention-text.ts'),
  }, { ...browser, ResizeObserver: class { constructor(fn) { resized.push(fn) } observe() {} disconnect() {} }, requestAnimationFrame: fn => fn(), URL: { revokeObjectURL: url => released.push(url) } })
  const released = [], resized = [], pinned = [], done = [], asked = []
  function elements(node) {
    if (!node || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(elements)
    return [node, ...elements(node.props?.children)]
  }
  return {
    chat, browser, markCalls, sends, edits, errors, infos, announced, onScreen, released, resized, pinned, done, asked,
    mount(props = {}) {
      const runner = lifecycle()
      runner.setRender(() => { activeRunner = runner; return componentModule.default({ programId: PROGRAM, ...props }) })
      runner.find = predicate => elements(runner.current).find(predicate)
      return runner
    },
  }
}

test('the documents button is offered only to officers who may send documents', async () => {
  const shown = async options => {
    const runner = ui(options).mount()
    await runner.flush()
    const button = runner.find(node => node.props?.['aria-label'] === 'Send documents')
    // Dropping a file must not open the panel for anyone else either.
    let accepted = false
    const frame = runner.find(node => node.props?.onDragOver)
    frame.props.onDragOver({ dataTransfer: { types: ['Files'] }, preventDefault() { accepted = true } })
    await runner.flush()
    const tray = runner.find(node => node.type === 'ChatDocumentTray')
    runner.unmount()
    return [Boolean(button), accepted, Boolean(tray)]
  }
  assert.deepEqual(await shown({ documents: true }), [true, true, true])
  assert.deepEqual(await shown({ documents: false }), [false, false, false])
})

const pinOf = (id, extra = {}) => ({ message_id: id, sender_id: MEMBER, content: `Pinned ${id}`, attachments: [], created_at: '', pinned_by: null, pinned_at: '', ...extra })

test('leaders may pin from the message and unpin from the bar; others only see the bar', async () => {
  const app = ui({ pins: [pinOf(MESSAGE)] })
  const runner = app.mount()
  await runner.flush()
  const bubble = () => runner.find(node => node.type === 'MessageBubble').props
  const bar = () => runner.find(node => node.type === 'ChatPinnedBar').props
  assert.equal(bubble().isPinned, true)
  bubble().togglePin(app.chat.messages[0], false)
  await runner.flush()
  assert.deepEqual(app.pinned, [[MESSAGE, false]])
  app.done[0].action.onClick()
  await runner.flush()
  assert.deepEqual(app.pinned.at(-1), [MESSAGE, true], 'Undo pins it again')
  bar().onUnpin(bar().pins[0])
  await runner.flush()
  assert.deepEqual(app.pinned.at(-1), [MESSAGE, false])
  runner.unmount()

  for (const options of [{ documents: false }, { pinsReady: false }, { chat: { messages: [row(MESSAGE, { is_private: true, read_by: [ME] })] } }]) {
    const other = ui({ pins: [pinOf(MESSAGE)], ...options }).mount()
    await other.flush()
    assert.equal(other.find(node => node.type === 'MessageBubble').props.togglePin, undefined, JSON.stringify(options))
    if (!options.chat) assert.equal(other.find(node => node.type === 'ChatPinnedBar').props.onUnpin, undefined)
    other.unmount()
  }
})

test('a fourth pin asks before it takes the place of the oldest, and a refusal is said', async () => {
  const pins = [pinOf(uuid(91)), pinOf(uuid(92)), pinOf(uuid(93))]
  const no = ui({ pins, confirm: false }), first = no.mount()
  await first.flush()
  first.find(node => node.type === 'MessageBubble').props.togglePin(no.chat.messages[0], true)
  await first.flush()
  assert.match(no.asked[0].message, new RegExp(`Pinned ${uuid(93)}`))
  assert.deepEqual(no.pinned, [])
  first.unmount()
  const failing = ui({ failPin: true }), second = failing.mount()
  await second.flush()
  second.find(node => node.type === 'MessageBubble').props.togglePin(failing.chat.messages[0], true)
  await second.flush()
  assert.equal(failing.asked.length, 0)
  assert.match(failing.errors[0], /could not be pinned/)
  assert.equal(failing.done.length, 0)
  second.unmount()
})

test('a tap on a pin looks back for a message that is not loaded, and says when it is gone', async () => {
  const asked = []
  const answers = ['gone', 'further']
  const app = ui({ pins: [pinOf(uuid(95))], chat: { hasMore: true, async loadBackTo(id, pages) { asked.push([id, pages]); return answers.shift() } } })
  const runner = app.mount()
  await runner.flush()
  const bar = () => runner.find(node => node.type === 'ChatPinnedBar').props
  bar().onOpen(uuid(95))
  await runner.flush()
  assert.deepEqual(asked, [[uuid(95), 8]])
  assert.deepEqual(app.infos, ['That message is no longer in this chat.'])
  assert.equal(bar().findingId, null)
  const further = () => runner.find(node => node.props?.['aria-label'] === 'Stop looking for that message')
  assert.ok(!further())
  bar().onOpen(uuid(95))
  await runner.flush()
  assert.ok(further(), 'older than that: the officer is asked')
  further().props.onClick()
  await runner.flush()
  assert.ok(!further())
  // One already on the page is not fetched.
  runner.find(node => node.type === 'MessageBubble').props.showMessage(MESSAGE)
  await runner.flush()
  assert.equal(asked.length, 2)
  runner.unmount()
})

test('only the latest jump counts: what an earlier one ends with is not said or shown', async () => {
  const waiting = []
  const app = ui({ chat: { hasMore: true, loadBackTo: (id, _pages, wanted) => new Promise(answer => waiting.push({ id, wanted, answer })) } })
  const runner = app.mount()
  await runner.flush()
  const bar = () => runner.find(node => node.type === 'ChatPinnedBar').props
  const further = () => runner.find(node => node.props?.['aria-label'] === 'Stop looking for that message')
  bar().onOpen(uuid(95))
  await runner.flush()
  bar().onOpen(uuid(96))
  await runner.flush()
  assert.deepEqual(waiting.map(item => item.wanted()), [false, true])
  waiting[0].answer('gone')
  await runner.flush()
  assert.deepEqual(app.infos, [])
  assert.equal(bar().findingId, uuid(96))
  waiting[1].answer('further')
  await runner.flush()
  assert.equal(bar().findingId, null)
  assert.ok(further())
  runner.unmount()
})

test('earlier messages are added above the place being read, page after page', async () => {
  const newest = row(MESSAGE, { read_by: [ME] })
  const app = ui({ chat: { messages: [newest] } }), runner = app.mount()
  await runner.flush()
  const log = () => runner.find(node => node.props?.role === 'log').props
  const pane = { scrollHeight: 3000, scrollTop: 1000, clientHeight: 500, getBoundingClientRect: () => ({ top: 0, bottom: 500 }) }
  log().ref.current = pane
  log().onScroll()
  const draw = async (messages, height) => { app.chat.messages = messages; pane.scrollHeight = height; await runner.rerender() }
  const older = n => row(uuid(n), { read_by: [ME], created_at: `2026-10-2${n % 10}T08:00:00.000+00:00` })
  await draw([older(803), newest], 8000)
  assert.equal(pane.scrollTop, 6000)
  await draw([older(802), older(803), newest], 13000)
  assert.equal(pane.scrollTop, 11000, 'the last page as well as the first')
  await draw([older(802), older(803), newest, row(uuid(850), { read_by: [ME], created_at: '2026-10-29T08:00:00.000+00:00' })], 13100)
  assert.equal(pane.scrollTop, 11000, 'a new message below moves nothing')
  runner.unmount()
})

test('the room hears when its pins change, and when a pinned message is edited or removed', async () => {
  const app = hook({ rows: [row()] })
  await app.runner.flush()
  const refreshed = () => app.invalidations.filter(item => item.queryKey[0] === 'chat-pins').length
  assert.equal(refreshed(), 0)
  app.feed.pins()
  assert.equal(refreshed(), 1)
  app.cache.set(['chat-pins', ME, `program:${PROGRAM}`].join('|'), [{ message_id: MESSAGE }])
  app.feed.hint({ messageId: uuid(77), op: 'DELETE' })
  assert.equal(refreshed(), 1, 'another message leaves the pins alone')
  app.feed.hint({ messageId: MESSAGE, op: 'DELETE' })
  assert.equal(refreshed(), 2)
  app.runner.unmount()
  app.feed.pins()
  assert.equal(refreshed(), 2)
})

test('the header says where you are, searches on request, and shows Back only where there is a list to go back to', async () => {
  const runner = ui().mount()
  await runner.flush()
  const label = name => runner.find(node => node.props?.['aria-label'] === name)
  assert.ok(!label('Back to all chats'))
  assert.ok(!label('Search messages'), 'the search box waits until it is asked for')
  label('Search this conversation').props.onClick()
  await runner.flush()
  label('Search messages').props.onChange({ target: { value: 'nothing says this' } })
  await runner.flush()
  assert.ok(!runner.find(node => node.type === 'MessageBubble'))
  label('Search messages').props.onKeyDown({ key: 'Escape', stopPropagation() {} })
  await runner.flush()
  assert.ok(!label('Search messages'))
  assert.ok(runner.find(node => node.type === 'MessageBubble'), 'closing the search shows every message again')
  runner.unmount()
})

test('loading earlier history never inflates the new-message badge', async () => {
  const app = ui(), runner = app.mount()
  await runner.flush()
  const log = runner.find(node => node.props?.role === 'log')
  log.props.ref.current = { scrollHeight: 1000, scrollTop: 0, clientHeight: 100 }
  log.props.onScroll()
  await runner.flush()
  app.chat.messages = [row(uuid(30), { created_at: '2026-10-25T09:00:00.000+00:00' }), ...app.chat.messages]
  await runner.rerender()
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Jump to latest messages'))
  app.chat.messages = [...app.chat.messages, row(uuid(31), { created_at: '2026-10-25T11:00:00.000+00:00' })]
  await runner.rerender()
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Jump to latest, 1 new'))
  runner.unmount()
})

test('returning to a visible tab marks messages which arrived while hidden', async () => {
  const app = ui(), runner = app.mount()
  await runner.flush()
  app.browser.document.visibilityState = 'hidden'
  app.browser.emit('document', 'visibilitychange')
  app.chat.messages = [...app.chat.messages, row(uuid(40))]
  await runner.rerender()
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 0)
  app.browser.document.visibilityState = 'visible'
  app.browser.emit('document', 'visibilitychange')
  await runner.flush()
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 1)
  assert.deepEqual(Array.from(app.markCalls[0]), [uuid(40)])
  runner.unmount()
})

// The room as on WhatsApp: who was unread when it opened, and what happens next.
const minute = n => `2026-10-25T10:${String(n).padStart(2, '0')}:00.000+00:00`
const READ = uuid(50), FIRST_UNREAD = uuid(51), SECOND_UNREAD = uuid(52)
const openedWithUnread = () => [
  row(READ, { created_at: minute(1), read_by: [ME] }),
  row(FIRST_UNREAD, { created_at: minute(20), read_by: [ME] }),
  row(SECOND_UNREAD, { created_at: minute(21), read_by: [ME] }),
]
/** The unread line on screen: its wording and the message it sits above, or null. */
function unreadLine(runner) {
  const holder = runner.find(node => Array.isArray(node.props?.children) && node.props.children.some(child => child?.props?.role === 'separator'))
  if (!holder) return null
  return {
    label: holder.props.children.find(child => child?.props?.role === 'separator').props['aria-label'],
    above: holder.props.children.find(child => child?.type === 'MessageBubble').props.msg.id,
  }
}
const atBottom = runner => {
  const log = runner.find(node => node.props?.role === 'log')
  log.props.ref.current = { scrollHeight: 1000, scrollTop: 900, clientHeight: 100, getBoundingClientRect: () => ({ top: 0 }) }
  log.props.onScroll()
  return log
}
const scrolledUp = runner => {
  const log = runner.find(node => node.props?.role === 'log')
  log.props.ref.current = { scrollHeight: 1000, scrollTop: 0, clientHeight: 100, getBoundingClientRect: () => ({ top: 0 }) }
  log.props.onScroll()
  return log
}

test('the unread line is placed once when the room opens, stays put as messages arrive, and goes when the officer sends', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: null } }), runner = app.mount()
  await runner.flush()
  assert.equal(unreadLine(runner), null, 'not placed before the room knows how many were unread')
  app.chat.unreadAtOpen = 2
  await runner.rerender()
  assert.deepEqual(unreadLine(runner), { label: '2 unread messages', above: FIRST_UNREAD })

  // A message arrives while the officer is reading: the line does not move or recount.
  app.chat.messages = [...app.chat.messages, row(uuid(53), { created_at: minute(22) })]
  await runner.rerender()
  assert.deepEqual(unreadLine(runner), { label: '2 unread messages', above: FIRST_UNREAD })
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 1, 'and it is read, being on screen')

  // The officer answers: nothing is unread any more.
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: 'On my way', selectionStart: 9 } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 1)
  assert.equal(unreadLine(runner), null)
  // ...and it does not come back for those messages as more arrive.
  app.chat.messages = [...app.chat.messages, row(uuid(54), { created_at: minute(23) })]
  await runner.rerender()
  assert.equal(unreadLine(runner), null)
  runner.unmount()
})

test('one unread message: the line says so, above that message only', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 1 } }), runner = app.mount()
  await runner.flush()
  assert.deepEqual(unreadLine(runner), { label: '1 unread message', above: SECOND_UNREAD })
  runner.unmount()
  // Nothing unread at opening: no line, whatever is in the room.
  const quiet = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 0 } }), second = quiet.mount()
  await second.flush()
  assert.equal(unreadLine(second), null)
  second.unmount()
})

test('coming back to the app starts a new viewing: the old line goes, and only what arrived while away is marked', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 2 } }), runner = app.mount()
  await runner.flush()
  assert.deepEqual(unreadLine(runner), { label: '2 unread messages', above: FIRST_UNREAD })

  // Away and back with nothing new: those two were read, so the line is gone.
  app.browser.document.visibilityState = 'hidden'
  app.browser.emit('document', 'visibilitychange')
  await runner.flush()
  app.browser.document.visibilityState = 'visible'
  app.browser.emit('document', 'visibilitychange')
  await runner.flush()
  assert.equal(unreadLine(runner), null, 'never again for messages already read')

  // Away again; two messages arrive (and one of the officer's own, sent from another phone).
  app.browser.document.visibilityState = 'hidden'
  app.browser.emit('document', 'visibilitychange')
  await runner.flush()
  const announcedBefore = app.announced.length
  app.chat.messages = [...app.chat.messages, row(uuid(60), { created_at: minute(30) }), row(uuid(61), { created_at: minute(31), sender_id: ME }), row(uuid(62), { created_at: minute(32) })]
  await runner.rerender()
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 0, 'unread while the app is in the background')
  assert.equal(app.announced.length, announcedBefore, 'and the badge is not cleared for them')
  assert.equal(app.onScreen.at(-1), null, 'the room is not on screen')

  app.browser.document.visibilityState = 'visible'
  app.browser.emit('document', 'visibilitychange')
  await runner.flush()
  assert.deepEqual(unreadLine(runner), { label: '2 unread messages', above: uuid(60) })
  assert.deepEqual(app.announced.at(-1), { roomId: ROOM, settled: false }, 'read on return: the badge clears at once')
  app.browser.runTimers()
  assert.deepEqual(Array.from(app.markCalls.at(-1)), [uuid(60), uuid(62)], 'the officer\'s own message is never marked')
  runner.unmount()
})

test('history read again after a lost connection cannot bring the line back for messages already read', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 2 } }), runner = app.mount()
  await runner.flush()
  assert.ok(unreadLine(runner))
  // Reconnecting replaces the history; the fresh rows carry no receipts yet.
  app.chat.loading = true; app.chat.messages = []
  await runner.rerender()
  app.chat.loading = false
  app.chat.messages = [...openedWithUnread().map(message => ({ ...message, read_by: [] })), row(uuid(63), { created_at: minute(40) })]
  await runner.rerender()
  assert.deepEqual(unreadLine(runner), { label: '1 unread message', above: uuid(63) }, 'only the message that arrived while disconnected')
  runner.unmount()
})

test('a message arriving in a visible room at its newest message is read at once; scrolled up it waits for the bottom', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 0 } }), runner = app.mount()
  await runner.flush()
  atBottom(runner)
  await runner.flush()
  assert.equal(app.onScreen.at(-1), ROOM, 'the badge is told this room is being read')
  app.chat.messages = [...app.chat.messages, row(uuid(70), { created_at: minute(40) })]
  await runner.rerender()
  assert.deepEqual(app.announced, [{ roomId: ROOM, settled: false }], 'cleared as it arrives, before any timer')
  assert.equal(unreadLine(runner), null, 'no line for it')
  assert.equal(runner.find(node => String(node.props?.['aria-label']).startsWith('Jump to latest')), undefined)
  app.browser.runTimers()
  assert.deepEqual(Array.from(app.markCalls[0]), [uuid(70)])
  app.chat.messages = app.chat.messages.map(message => ({ ...message, read_by: [ME] }))
  await runner.rerender()

  // Scrolled up to older messages.
  scrolledUp(runner)
  await runner.flush()
  assert.equal(app.onScreen.at(-1), null, 'what arrives now counts as unread')
  app.chat.messages = [...app.chat.messages, row(uuid(71), { created_at: minute(41) }), row(uuid(72), { created_at: minute(42) })]
  await runner.rerender()
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 1, 'not read while out of sight')
  assert.equal(app.announced.length, 1)
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Jump to latest, 2 new'), 'the count is on the jump button instead')
  assert.equal(unreadLine(runner), null)

  // Reaching the bottom reads them.
  atBottom(runner)
  await runner.flush()
  assert.equal(app.onScreen.at(-1), ROOM)
  assert.deepEqual(app.announced.at(-1), { roomId: ROOM, settled: false })
  assert.equal(runner.find(node => String(node.props?.['aria-label']).startsWith('Jump to latest')), undefined)
  app.browser.runTimers()
  assert.deepEqual(Array.from(app.markCalls[1]), [uuid(71), uuid(72)])
  runner.unmount()
  assert.equal(app.onScreen.at(-1), null, 'leaving the room takes it off the screen')
})

test('leaving the room straight after a message arrives still writes its receipt', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 0 } }), runner = app.mount()
  await runner.flush()
  app.chat.messages = [...app.chat.messages, row(uuid(75), { created_at: minute(45) })]
  await runner.rerender()
  assert.equal(app.markCalls.length, 0, 'the receipts wait a moment for a burst of messages')
  runner.unmount()
  assert.deepEqual(app.markCalls.map(ids => Array.from(ids)), [[uuid(75)]], 'the officer saw it, so it is read')
  app.browser.runTimers()
  assert.equal(app.markCalls.length, 1, 'and only once')
})

test('receipts that fail are tried again a few times, then left to the next message or return', async () => {
  const app = ui({ failMark: true, chat: { messages: [...openedWithUnread(), row(uuid(76), { created_at: minute(46) })], unreadAtOpen: 0 } }), runner = app.mount()
  await runner.flush()
  // Each round lets one timer run: a try, then the wait before the next one.
  for (let round = 1; round <= 12; round += 1) {
    app.browser.runTimers()
    await runner.flush()
  }
  assert.equal(app.markCalls.length, 4, 'the first try and three more')
  runner.unmount()
})

test('a notification link picks its message out for a moment only, and a linked newest message keeps the room at the bottom', async () => {
  const app = ui({ search: `highlight=${SECOND_UNREAD}`, chat: { messages: openedWithUnread(), unreadAtOpen: 1 } })
  const bubble = (runner, id) => runner.find(node => node.type === 'MessageBubble' && node.props.msg.id === id)
  // The linked message is the newest one, already in view at the bottom.
  app.browser.document.getElementById = id => id === `msg-${SECOND_UNREAD}` ? { getBoundingClientRect: () => ({ top: 70 }) } : null
  let runner = app.mount()
  await runner.flush()
  atBottom(runner)
  app.chat.messages = [...app.chat.messages]
  await runner.rerender()
  assert.equal(bubble(runner, SECOND_UNREAD).props.isHighlighted, true)
  assert.equal(bubble(runner, FIRST_UNREAD).props.isHighlighted, false)
  assert.equal(runner.find(node => String(node.props?.['aria-label']).startsWith('Jump to latest')), undefined, 'still at the bottom')
  assert.equal(app.onScreen.at(-1), ROOM)
  // The next message is followed and read like any other.
  app.chat.messages = [...app.chat.messages, row(uuid(80), { created_at: minute(50) })]
  await runner.rerender()
  assert.deepEqual(app.announced.at(-1), { roomId: ROOM, settled: false })
  // The highlight fades by itself; the address still names the message.
  app.browser.runTimers()
  await runner.flush()
  assert.equal(bubble(runner, SECOND_UNREAD).props.isHighlighted, false, 'it is not an unread marker and does not stay')
  app.chat.messages = [...app.chat.messages]
  await runner.rerender()
  assert.equal(bubble(runner, SECOND_UNREAD).props.isHighlighted, false, 'and it is not picked out a second time')
  runner.unmount()

  // A linked message further up: the room scrolls to it and offers the way back down.
  app.chat.messages = openedWithUnread()
  runner = app.mount()
  await runner.flush()
  const log = runner.find(node => node.props?.role === 'log')
  log.props.ref.current = { scrollHeight: 2000, scrollTop: 1900, clientHeight: 100, getBoundingClientRect: () => ({ top: 0 }) }
  app.browser.document.getElementById = id => id === `msg-${SECOND_UNREAD}` ? { getBoundingClientRect: () => ({ top: -900 }) } : null
  app.chat.messages = [...app.chat.messages]
  await runner.rerender()
  // From the bottom (2000 here: this pretend pane does not clamp) up to 60 above the message.
  assert.equal(log.props.ref.current.scrollTop, 2000 - 900 - 60)
  assert.equal(bubble(runner, SECOND_UNREAD).props.isHighlighted, true)
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Jump to latest messages'))
  runner.unmount()
})

test('failed messages block new sends and draft snapshots survive room unmounts only for their owner', async () => {
  const options = { failSend: true }, app = ui(options)
  let runner = app.mount()
  await runner.flush()
  let textarea = runner.find(node => node.type === 'textarea')
  textarea.props.onChange({ target: { value: 'First unsent message', selectionStart: 20 } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 1)
  textarea = runner.find(node => node.type === 'textarea')
  textarea.props.onChange({ target: { value: 'Next draft stays safe', selectionStart: 20 } })
  await runner.flush()
  assert.equal(runner.find(node => node.props?.['aria-label'] === 'Send message').props.disabled, true)
  runner.find(node => node.type === 'textarea').props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} })
  await runner.flush()
  assert.equal(app.sends.length, 1)
  runner.unmount()

  // A keyed workspace room mounts a new component, retaining module memory.
  runner = app.mount()
  await runner.flush()
  assert.equal(runner.find(node => node.type === 'textarea').props.value, 'Next draft stays safe')
  assert.ok(runner.find(node => node.props?.children === 'First unsent message'))
  runner.unmount()

  app.chat.me = { id: uuid(99), role: 'tango_oscar' }
  runner = app.mount()
  await runner.flush()
  assert.equal(runner.find(node => node.type === 'textarea').props.value, '')
  runner.unmount()

  app.chat.me = { id: ME, role: 'tango_oscar' }
  app.chat.denied = true; app.chat.allowed = false
  runner = app.mount()
  await runner.flush()
  assert.equal(runner.find(node => node.type === 'textarea').props.value, '')
  runner.unmount()
  app.chat.denied = false; app.chat.allowed = true
  runner = app.mount()
  await runner.flush()
  assert.equal(runner.find(node => node.type === 'textarea').props.value, '')
  assert.equal(runner.find(node => node.props?.children === 'First unsent message'), undefined)
  runner.unmount()
})

test('public edits cannot add restricted recipients or imply a changed audience', async () => {
  const message = row(MESSAGE, { sender_id: ME, content: 'Public update', is_private: false })
  const app = ui({ chat: { messages: [message], members: [{ id: MEMBER, full_name: 'Member' }] } })
  const runner = app.mount()
  await runner.flush()
  runner.find(node => node.type === 'MessageBubble').props.handleEdit(message)
  await runner.flush()
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: '@@Member confidential update', selectionStart: 8 } })
  await runner.flush()
  assert.equal(runner.find(node => node.props?.role === 'listbox'), undefined)
  assert.equal(runner.find(node => node.type === 'textarea').props['aria-autocomplete'], undefined)
  assert.ok(runner.find(node => node.props?.children === 'Editing keeps the original audience. Send a new message to change it.'))
  assert.equal(runner.find(node => node.props?.children === 'Only mentioned members and executives can read this'), undefined)
  runner.find(node => node.props?.['aria-label'] === 'Save edited message').props.onClick()
  await runner.flush()
  assert.equal(app.edits.length, 0)
  assert.equal(app.sends.length, 0)
  assert.match(app.errors[0], /original audience.*new message.*@@/)
  assert.equal(runner.find(node => node.type === 'textarea').props.value, '@@Member confidential update')
  runner.unmount()
})

test('unchanged trimmed edits exit editing without a write or a validation error', async () => {
  const message = row(MESSAGE, { sender_id: ME, content: 'Literal @@example remains', is_private: false })
  const app = ui({ chat: { messages: [message] } }), runner = app.mount()
  await runner.flush()
  runner.find(node => node.type === 'MessageBubble').props.handleEdit(message)
  await runner.flush()
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: `  ${message.content}  `, selectionStart: 1 } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Save edited message').props.onClick()
  await runner.flush()
  assert.equal(app.edits.length, 0)
  assert.equal(app.errors.length, 0)
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Send message'))
  assert.equal(runner.find(node => node.type === 'textarea').props.value, '')
  runner.unmount()
})

test('existing literal @@ text may stay during a real edit, while additional or renamed markers are rejected', async () => {
  for (const [content, expectedWrites] of [['Literal @@example remains available', 1], ['Literal @@example remains @@Member', 0], ['Literal @@newRecipient remains', 0]]) {
    const message = row(MESSAGE, { sender_id: ME, content: 'Literal @@example remains', is_private: false })
    const app = ui({ chat: { messages: [message] } }), runner = app.mount()
    await runner.flush()
    runner.find(node => node.type === 'MessageBubble').props.handleEdit(message)
    await runner.flush()
    runner.find(node => node.type === 'textarea').props.onChange({ target: { value: content, selectionStart: content.length } })
    await runner.flush()
    runner.find(node => node.props?.['aria-label'] === 'Save edited message').props.onClick()
    await runner.flush()
    assert.equal(app.edits.length, expectedWrites)
    if (expectedWrites) assert.equal(app.edits[0].content, content)
    else assert.equal(app.errors.length, 1)
    runner.unmount()
  }
})

test('manual unresolved restricted mentions never send publicly; email text remains ordinary text', async () => {
  for (const text of ['@@John confidential update', 'Please check @@John', '@@']) {
    const app = ui({ chat: { members: [{ id: MEMBER, full_name: 'John' }] } }), runner = app.mount()
    await runner.flush()
    runner.find(node => node.type === 'textarea').props.onChange({ target: { value: text, selectionStart: text.length } })
    await runner.flush()
    runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
    await runner.flush()
    assert.equal(app.sends.length, 0)
    assert.match(app.errors[0], /Choose each @@ recipient from the suggestions/)
    assert.equal(runner.find(node => node.type === 'textarea').props.value, text)
    runner.unmount()
  }
  const app = ui(), runner = app.mount()
  await runner.flush()
  const text = 'Contact user@@example.com about the update'
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: text, selectionStart: text.length } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 1)
  assert.equal(app.sends[0].isPrivate, false)
  assert.equal(app.errors.length, 0)
  runner.unmount()
})

test('editing a selected restricted name breaks its binding instead of matching a name substring', async () => {
  const app = ui({ chat: { members: [{ id: MEMBER, full_name: 'John' }] } }), runner = app.mount()
  await runner.flush()
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: '@@John', selectionStart: 6 } })
  await runner.flush()
  runner.find(node => node.props?.role === 'option').props.onClick()
  await runner.flush()
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: '@@Johnny confidential', selectionStart: 21 } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 0)
  assert.match(app.errors[0], /Choose each @@ recipient from the suggestions/)
  runner.find(node => node.type === 'textarea').props.onChange({ target: { value: '@@John, confidential', selectionStart: 20 } })
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Send message').props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 1)
  assert.equal(app.sends[0].isPrivate, true)
  assert.deepEqual(Array.from(app.sends[0].mentions), [MEMBER])
  runner.unmount()
})

const type = async (runner, value) => { runner.find(node => node.type === 'textarea').props.onChange({ target: { value, selectionStart: value.length } }); await runner.flush() }
const box = runner => runner.find(node => node.type === 'textarea').props.value
const sendButton = runner => runner.find(node => node.props?.['aria-label'] === 'Send message')
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject }); return { promise, done, fail } }

test('Send works while the message before it is still going: it is queued and goes next', async () => {
  const first = later(), sends = []
  const app = ui({ chat: { sendMessage(message) { sends.push(message.content); return sends.length === 1 ? first.promise : Promise.resolve() } } }), runner = app.mount()
  await runner.flush()
  await type(runner, 'One')
  sendButton(runner).props.onClick()
  await runner.flush()
  await type(runner, 'Two')
  assert.equal(sendButton(runner).props.disabled, false)
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.deepEqual(sends, ['One'])
  assert.ok(runner.find(node => String(node.props?.children).startsWith('This goes as soon as')), 'the officer is told it is waiting')
  first.done()
  await runner.flush()
  assert.deepEqual(sends, ['One', 'Two'])
  assert.equal(box(runner), '')
  runner.unmount()
})

const pick = async (runner, file) => { runner.find(node => node.props?.type === 'file').props.onChange({ target: { files: [file], value: file } }); await runner.flush() }

test('a photo frees the box when it is sent: what is typed during the upload is kept, a failed upload can be retried', async () => {
  let upload = later()
  const app = ui({ uploadPhoto: () => upload.promise }), runner = app.mount()
  await runner.flush()
  await pick(runner, 'gate.jpg')
  await type(runner, 'The gate')
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.equal(box(runner), '')
  assert.ok(runner.find(node => node.props?.src === 'blob:gate.jpg'), 'the photo is in the room, uploading')
  await type(runner, 'Next message')
  upload.fail(new Error('Failed to fetch'))
  await runner.flush()
  assert.equal(app.sends.length, 0)
  assert.equal(box(runner), 'Next message')
  assert.match(app.errors[0], /photo could not be uploaded/)
  upload = later()
  runner.find(node => node.type === 'Button' && node.props.children === 'Retry').props.onClick()
  upload.done({ path: 'swift/a.jpg', width: 4, height: 3 })
  await runner.flush()
  assert.equal(app.sends.length, 1)
  assert.equal(app.sends[0].content, 'The gate')
  assert.equal(app.sends[0].photo.path, 'swift/a.jpg')
  assert.equal('staged' in app.sends[0], false)
  assert.equal(box(runner), 'Next message')
  runner.unmount()
})

test('a photo chosen but not sent waits in its room', async () => {
  const app = ui({ uploadPhoto: async () => ({}) })
  let runner = app.mount()
  await runner.flush()
  await pick(runner, 'seat.jpg')
  runner.unmount()
  runner = app.mount()
  await runner.flush()
  assert.ok(runner.find(node => node.props?.src === 'blob:seat.jpg'))
  assert.deepEqual(app.released, [])
  runner.find(node => node.props?.['aria-label'] === 'Remove photo').props.onClick()
  await runner.flush()
  assert.deepEqual(app.released, ['blob:seat.jpg'])
  runner.unmount()
})

test('editing sets the half-written message aside, and cancel, save or reply bring it back', async () => {
  const mine = row(MESSAGE, { sender_id: ME, content: 'Old words' })
  for (const leave of ['cancel', 'save', 'reply']) {
    const app = ui({ chat: { messages: [mine] } }), runner = app.mount()
    await runner.flush()
    await type(runner, 'Half written')
    const bubble = () => runner.find(node => node.type === 'MessageBubble')
    bubble().props.handleEdit(mine)
    await runner.flush()
    assert.equal(box(runner), 'Old words')
    if (leave === 'cancel') runner.find(node => node.props?.['aria-label'] === 'Cancel editing').props.onClick()
    else if (leave === 'reply') bubble().props.handleReply(mine)
    else { await type(runner, 'New words'); runner.find(node => node.props?.['aria-label'] === 'Save edited message').props.onClick() }
    await runner.flush()
    assert.equal(box(runner), 'Half written', leave)
    assert.equal(app.edits.length, leave === 'save' ? 1 : 0)
    await type(runner, '')
    runner.unmount()
  }
})

test('typing does not hand the bubbles anything new, so they are not drawn again', async () => {
  const app = ui(), runner = app.mount()
  await runner.flush()
  const props = () => runner.find(node => node.type === 'MessageBubble').props
  const before = props()
  await type(runner, 'A')
  await type(runner, 'A b')
  for (const name of Object.keys(before)) if (!['confirm', 'setShowReactionPicker'].includes(name)) assert.ok(Object.is(before[name], props()[name]), name)
  await type(runner, '')
  runner.unmount()
})

test('a name typed without being picked is pointed out once, then sent as it is', async () => {
  const app = ui({ chat: { members: [{ id: MEMBER, full_name: 'John Obi' }] } }), runner = app.mount()
  await runner.flush()
  await type(runner, '@John please come')
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 0)
  assert.match(app.infos[0], /Choose John from the list/)
  assert.ok(runner.find(node => node.props?.role === 'option'), 'the list is open on him')
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.equal(app.sends.length, 1)
  assert.deepEqual(Array.from(app.sends[0].mentions), [])

  await type(runner, '@John please come')
  sendButton(runner).props.onClick()
  await runner.flush()
  // The same words were already offered: they go. A new wording is offered again, and he can be picked.
  await type(runner, '@John come now')
  sendButton(runner).props.onClick()
  await runner.flush()
  runner.find(node => node.props?.role === 'option').props.onClick()
  await runner.flush()
  assert.equal(box(runner), '@John Obi come now')
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.deepEqual(Array.from(app.sends.at(-1).mentions), [MEMBER])
  runner.unmount()
})

test('search ignores the space a phone keyboard adds, and finds a sender by name', async () => {
  const app = ui({ chat: { messages: [row(MESSAGE, { content: 'See the cocktail.', read_by: [ME] }), row(uuid(6), { content: 'Yes', users: { full_name: 'Ada Obi' }, read_by: [ME] })] } }), runner = app.mount()
  await runner.flush()
  runner.find(node => node.props?.['aria-label'] === 'Search this conversation').props.onClick()
  await runner.flush()
  const search = async value => { runner.find(node => node.props?.['aria-label'] === 'Search messages').props.onChange({ target: { value } }); await runner.flush(); return runner.find(node => node.type === 'MessageBubble')?.props }
  assert.equal((await search('cocktail ')).msg.id, MESSAGE)
  assert.equal((await search('cocktail ')).searchQuery, 'cocktail')
  assert.equal((await search('ada')).msg.id, uuid(6))
  runner.unmount()
})

test('more unread than are loaded: the line sits at the top, says so, and moves up with an earlier page', async () => {
  const at = n => row(uuid(200 + n), { created_at: `2026-10-25T10:${String(n).padStart(2, '0')}:00.000+00:00`, read_by: [ME] })
  const app = ui({ chat: { messages: [at(10), at(11)], unreadAtOpen: 3, hasMore: true } }), runner = app.mount()
  await runner.flush()
  assert.deepEqual(unreadLine(runner), { label: '3 unread messages', above: at(10).id })
  assert.ok(runner.find(node => node.props?.role === 'separator').props.children[1].props.children.includes(', more above'))
  app.chat.messages = [at(8), at(9), at(10), at(11), at(12)]
  await runner.rerender()
  assert.deepEqual(unreadLine(runner), { label: '3 unread messages', above: at(9).id }, 'the message that came since is not counted')
  runner.unmount()
})

test('a room opens at its oldest unread message, with a button down to the newest', async () => {
  const unread = many(12)
  const app = ui({ chat: { messages: unread, unreadAtOpen: 9 } }), runner = app.mount()
  await runner.flush()
  const pane = { scrollHeight: 3000, clientHeight: 500, scrollTop: 2500, getBoundingClientRect: () => ({ top: 60, bottom: 560 }) }
  const log = () => runner.find(node => node.props?.role === 'log')
  log().props.ref.current = pane
  // Drawn 1700 pixels above the top of the pane, which is at the newest message.
  runner.find(node => node.props?.role === 'separator').props.ref.current = { dataset: {}, getBoundingClientRect: () => ({ top: 60 - 1700 + (2500 - pane.scrollTop), bottom: 90 }) }
  await runner.rerender()
  app.chat.messages = [...unread]
  await runner.rerender()
  assert.equal(pane.scrollTop, 792, 'the line is just below the top edge')
  const jump = () => runner.find(node => node.type === 'button' && /^Jump to latest/.test(node.props['aria-label'] ?? ''))
  assert.equal(jump().props['aria-label'], 'Jump to latest, 9 new')
  // That place is settled: a new message does not move the officer.
  app.chat.messages = [...unread, row(uuid(300), { created_at: minute(59) })]
  await runner.rerender()
  assert.equal(pane.scrollTop, 792)
  assert.equal(jump().props['aria-label'], 'Jump to latest, 10 new')
  jump().props.onClick()
  await runner.flush()
  assert.equal(pane.scrollTop, 3000)
  assert.equal(jump(), undefined)
  runner.unmount()

  // Scrolled before the place was known: the officer is left where they are.
  const early = ui({ chat: { messages: unread, unreadAtOpen: null } }), second = early.mount()
  await second.flush()
  const other = { scrollHeight: 3000, clientHeight: 500, scrollTop: 400, getBoundingClientRect: () => ({ top: 60, bottom: 560 }) }
  second.find(node => node.props?.role === 'log').props.ref.current = other
  second.find(node => node.props?.role === 'log').props.onTouchMove()
  second.find(node => node.props?.role === 'log').props.onScroll()
  early.chat.unreadAtOpen = 9
  await second.rerender()
  assert.equal(other.scrollTop, 400)
  second.unmount()
})

test('more unread than one page: a few earlier pages are read to reach the oldest, and no more', async () => {
  let pages = 0
  const app = ui({ chat: { messages: many(3, 500), unreadAtOpen: 400, hasMore: true, async loadEarlier() { pages += 1; app.chat.messages = [...many(3, 500 - pages * 3), ...app.chat.messages]; return null } } }), runner = app.mount()
  for (let i = 0; i < 8; i++) { await runner.rerender() }
  assert.equal(pages, 4)
  runner.unmount()

  const few = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 0, hasMore: true, async loadEarlier() { pages += 1; return null } } }), quiet = few.mount()
  await quiet.flush()
  assert.equal(pages, 4, 'nothing extra is read when all is read already')
  quiet.unmount()
})

test('messages missed while the room stayed open are marked when the history is read again', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 0 } }), runner = app.mount()
  await runner.flush()
  assert.equal(unreadLine(runner), null)
  app.chat.messages = [...app.chat.messages, row(uuid(90), { created_at: minute(40) })]
  app.chat.refreshes = 1
  await runner.rerender()
  assert.deepEqual(unreadLine(runner), { label: '1 unread message', above: uuid(90) })
  runner.unmount()
})

test('a linked message older than the page is looked for, and the officer is told when it is too far or gone', async () => {
  for (const [answer, check] of [
    ['further', (app, runner) => { assert.ok(runner.find(node => node.props?.children === 'That message is further back.')); assert.equal(app.infos.length, 0) }],
    ['gone', (app, runner) => { assert.match(app.infos[0], /no longer in this chat/); assert.equal(runner.find(node => node.props?.children === 'That message is further back.'), undefined) }],
  ]) {
    const asked = []
    const app = ui({ search: `highlight=${uuid(77)}`, chat: { hasMore: true, async loadBackTo(id) { asked.push(id); return answer } } }), runner = app.mount()
    await runner.flush()
    app.chat.messages = [...app.chat.messages, row(uuid(91), { created_at: minute(50) })]
    await runner.rerender()
    assert.deepEqual(asked, [uuid(77)], 'asked once')
    check(app, runner)
    runner.unmount()
  }
})

test('the pane follows the newest message when its height or the list changes, and only then', async () => {
  const app = ui({ chat: { hasMore: true, async loadEarlier() { return null } } }), runner = app.mount()
  await runner.flush()
  const pane = atBottom(runner).props.ref.current
  runner.find(node => node.props?.className === 'w-full pb-1').props.ref({})
  await runner.flush()
  const resize = () => app.resized.at(-1)()
  // The keyboard opens: the pane is shorter, and no scroll event says so.
  pane.clientHeight = 40; pane.scrollHeight = 1100
  resize()
  assert.equal(pane.scrollTop, 1100)
  // An earlier page that never came does not stop it following.
  runner.find(node => node.type === 'Button' && String(node.props.children).includes('Load earlier messages')).props.onClick()
  await runner.flush()
  pane.scrollHeight = 1200
  resize()
  assert.equal(pane.scrollTop, 1200)
  // Reading further up: nothing moves.
  scrolledUp(runner)
  const up = runner.find(node => node.props?.role === 'log').props.ref.current
  up.scrollHeight = 1300
  resize()
  assert.equal(up.scrollTop, 0)
  runner.unmount()
})

test('the way to the first unread message is offered until the officer has been there', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 2 } }), runner = app.mount()
  await runner.flush()
  const button = () => runner.find(node => node.type === 'button' && String(node.props.children).includes(' unread, go to first'))
  let top = -500
  const line = runner.find(node => node.props?.role === 'separator')
  line.props.ref.current = { dataset: { line: line.props['data-line'] }, getBoundingClientRect: () => ({ top, bottom: top + 30 }) }
  const scroll = async () => {
    const log = runner.find(node => node.props?.role === 'log')
    log.props.ref.current = { scrollHeight: 2000, scrollTop: 1000, clientHeight: 300, getBoundingClientRect: () => ({ top: 0, bottom: 300 }) }
    log.props.onScroll()
    await runner.flush()
  }
  await scroll()
  assert.ok(button())
  top = 100
  await scroll()
  assert.equal(button(), undefined)
  top = -500
  await scroll()
  assert.equal(button(), undefined, 'not offered again on the way back down')
  runner.unmount()
})

test('"more above" goes when nothing older remains', async () => {
  const app = ui({ chat: { messages: openedWithUnread(), unreadAtOpen: 9, hasMore: true } }), runner = app.mount()
  await runner.flush()
  const words = () => runner.find(node => node.props?.role === 'separator').props.children[1].props.children
  assert.ok(words().includes(', more above'))
  app.chat.hasMore = false
  await runner.rerender()
  assert.ok(!words().includes(', more above'))
  runner.unmount()
})

test('a queued message waits when the officer turns to editing, and a finished save does not undo what came after it', async () => {
  const mine = row(MESSAGE, { sender_id: ME, content: 'Old words' })
  const first = later(), sends = []
  const app = ui({ chat: { messages: [mine], sendMessage(message) { sends.push(message.content); return first.promise } } }), runner = app.mount()
  await runner.flush()
  const bubble = () => runner.find(node => node.type === 'MessageBubble')
  await type(runner, 'One')
  sendButton(runner).props.onClick()
  await runner.flush()
  await type(runner, 'Two')
  sendButton(runner).props.onClick()
  await runner.flush()
  bubble().props.handleEdit(mine)
  await runner.flush()
  first.done()
  await runner.flush()
  assert.equal(box(runner), 'Old words', 'still editing')
  assert.deepEqual(sends, ['One'])

  const save = later()
  app.chat.editMessage = () => save.promise
  await type(runner, 'New words')
  runner.find(node => node.props?.['aria-label'] === 'Save edited message').props.onClick()
  await runner.flush()
  bubble().props.handleReply(mine)
  await runner.flush()
  assert.equal(box(runner), 'Two')
  save.done()
  await runner.flush()
  assert.ok(runner.find(node => node.props?.['aria-label'] === 'Cancel reply'), 'the reply is still open')
  await type(runner, '')
  runner.find(node => node.props?.['aria-label'] === 'Cancel reply').props.onClick()
  await runner.flush()
  runner.unmount()
})

test('a picked name followed by a phone keyboard apostrophe is still a mention', async () => {
  const app = ui({ chat: { members: [{ id: MEMBER, full_name: 'John Obi' }] } }), runner = app.mount()
  await runner.flush()
  await type(runner, '@Joh')
  runner.find(node => node.props?.role === 'option').props.onClick()
  await runner.flush()
  await type(runner, '@John Obi’s car is here')
  sendButton(runner).props.onClick()
  await runner.flush()
  assert.deepEqual(app.sends.map(message => Array.from(message.mentions)), [[MEMBER]])
  runner.unmount()
})
