// The chat banner and the unread badge share one realtime listener per open
// app (lib/realtime/chat-inserts.ts). Supabase checks room access once per
// listener for every message sent, so a second listener doubles that work.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file, imports = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, console: { warn() {} }, queueMicrotask, require: name => imports[name] })
  return mod.exports
}

function harness() {
  const opened = [], removed = []
  const client = {
    channel(name) {
      const channel = { name, filter: null, onInsert: null, onStatus: null,
        on(_type, filter, fn) { channel.filter = filter; channel.onInsert = fn; return channel },
        subscribe(fn) { channel.onStatus = fn; opened.push(channel); return channel } }
      return channel
    },
    removeChannel(channel) { removed.push(channel) },
  }
  const { listenForChatInserts } = compile('lib/realtime/chat-inserts.ts', {
    '@/lib/supabase/client': { createClient: () => client },
    '@/lib/realtime/topic': { uniqueTopic: name => `${name}:${opened.length + 1}` },
  })
  return { listenForChatInserts, opened, removed }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('two listeners share one channel, which closes with the last of them', () => {
  const { listenForChatInserts, opened, removed } = harness()
  const banner = [], badge = []
  const stopBanner = listenForChatInserts('officer', { onInsert: message => banner.push(message.id) })
  const stopBadge = listenForChatInserts('officer', { onInsert: message => badge.push(message.id) })
  assert.equal(opened.length, 1, 'one channel for both')
  assert.deepEqual({ ...opened[0].filter }, { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: 'sender_id=neq.officer' })

  opened[0].onInsert({ new: { id: 'm1', sender_id: 'other' } })
  assert.deepEqual([banner, badge], [['m1'], ['m1']])

  stopBanner()
  assert.equal(removed.length, 0, 'the badge is still listening')
  opened[0].onInsert({ new: { id: 'm2', sender_id: 'other' } })
  assert.deepEqual([banner, badge], [['m1'], ['m1', 'm2']])

  stopBadge()
  assert.deepEqual(removed, [opened[0]])
  opened[0].onInsert({ new: { id: 'm3', sender_id: 'other' } })
  assert.deepEqual(badge, ['m1', 'm2'], 'a closed channel delivers nothing')
})

test('one failing listener does not stop the other', () => {
  const { listenForChatInserts, opened } = harness()
  const badge = []
  listenForChatInserts('officer', { onInsert: () => { throw new Error('banner broke') } })
  listenForChatInserts('officer', { onInsert: message => badge.push(message.id) })
  opened[0].onInsert({ new: { id: 'm1', sender_id: 'other' } })
  assert.deepEqual(badge, ['m1'])
})

test('connection status reaches every listener, including one that joins late', async () => {
  const { listenForChatInserts, opened } = harness()
  const first = [], late = []
  listenForChatInserts('officer', { onInsert() {}, onStatus: status => first.push(status) })
  opened[0].onStatus('SUBSCRIBED')
  listenForChatInserts('officer', { onInsert() {}, onStatus: status => late.push(status) })
  await tick()
  assert.deepEqual([first, late], [['SUBSCRIBED'], ['SUBSCRIBED']], 'the late listener learns the channel is already connected')
  opened[0].onStatus('CHANNEL_ERROR')
  assert.deepEqual([first, late], [['SUBSCRIBED', 'CHANNEL_ERROR'], ['SUBSCRIBED', 'CHANNEL_ERROR']])
})

test('a different officer signing in on the device gets a fresh channel', () => {
  const { listenForChatInserts, opened, removed } = harness()
  listenForChatInserts('first-officer', { onInsert() {} })
  listenForChatInserts('second-officer', { onInsert() {} })
  assert.equal(opened.length, 2)
  assert.deepEqual(removed, [opened[0]])
  assert.equal(opened[1].filter.filter, 'sender_id=neq.second-officer')
})

test('neither hook opens its own chat_messages channel', () => {
  for (const file of ['hooks/useChatNotifications.ts', 'hooks/useUnreadChatCount.ts']) {
    const source = fs.readFileSync(file, 'utf8')
    assert.match(source, /listenForChatInserts\(/, file)
    assert.doesNotMatch(source, /\.channel\(|postgres_changes/, `${file} must use the shared listener`)
  }
})

test('the chat room list is not polled through the server every few seconds', () => {
  const page = fs.readFileSync('app/(dashboard)/chat/page.tsx', 'utf8')
  assert.match(page, /staleTime: 30_000, refetchInterval: 60_000/)
})

// The room feed (lib/realtime/chat-feed.ts): hints on a private topic.
function feedHarness() {
  const joined = [], left = []
  let finishLeaving = null
  const client = {
    channel(name, options) {
      const channel = { name, options, event: null, deliver: null, subscribed: false,
        on(type, filter, fn) { channel.event = `${type}:${filter.event}`; channel.deliver = fn; return channel },
        subscribe() { channel.subscribed = true; joined.push(channel); return channel } }
      return channel
    },
    removeChannel(channel) { left.push(channel); return new Promise(resolve => { finishLeaving = resolve }) },
  }
  const { listenForChatFeed } = compile('lib/realtime/chat-feed.ts', { '@/lib/supabase/client': { createClient: () => client } })
  return { listenForChatFeed, joined, left, finishLeaving: () => finishLeaving?.() }
}

test('the room feed joins the room\'s private topic and passes on only well-formed hints', async () => {
  const { listenForChatFeed, joined } = feedHarness()
  const hints = []
  listenForChatFeed('oscar:alpha', hint => hints.push(`${hint.op} ${hint.messageId}`))
  await tick()
  assert.equal(joined.length, 1)
  assert.equal(joined[0].name, 'chat-feed:oscar:alpha')
  assert.equal(joined[0].options.config.private, true, 'Supabase checks room access when the app joins')
  assert.equal(joined[0].event, 'broadcast:message')

  const id = '00000000-0000-4000-8000-000000000001'
  joined[0].deliver({ payload: { message_id: id, op: 'INSERT' } })
  joined[0].deliver({ payload: { message_id: id, op: 'DELETE', id: 'added-by-the-server' } })
  for (const payload of [undefined, {}, { message_id: id }, { message_id: id, op: 'TRUNCATE' }, { message_id: 'id=eq.1', op: 'INSERT' }, { message_id: 7, op: 'INSERT' }]) {
    joined[0].deliver({ payload })
  }
  assert.deepEqual(hints, [`INSERT ${id}`, `DELETE ${id}`])
})

test('news about pins comes on the same topic, and stops with the room', async () => {
  const handlers = {}
  const channel = { on(type, filter, fn) { handlers[`${type}:${filter.event}`] = fn; return channel }, subscribe: () => channel }
  const { listenForChatFeed } = compile('lib/realtime/chat-feed.ts', { '@/lib/supabase/client': { createClient: () => ({ channel: () => channel, async removeChannel() {} }) } })
  let changed = 0
  const stop = listenForChatFeed('oscar:alpha', () => assert.fail('a pin is not a message'), () => { changed += 1 })
  await tick()
  handlers['broadcast:pins']({ payload: { message_id: 'any' } })
  assert.equal(changed, 1)
  stop()
  handlers['broadcast:pins']({ payload: {} })
  assert.equal(changed, 1)
})

test('a room that is reopened waits for the old feed to finish leaving', async () => {
  const { listenForChatFeed, joined, left, finishLeaving } = feedHarness()
  const first = [], second = []
  const stop = listenForChatFeed('team:strength', hint => first.push(hint.messageId))
  await tick()
  stop()
  listenForChatFeed('team:strength', hint => second.push(hint.messageId))
  await tick()
  assert.deepEqual([joined.length, left.length], [1, 1], 'the same topic is not joined again while it is leaving')
  finishLeaving()
  await tick(); await tick()
  assert.equal(joined.length, 2)
  const id = '00000000-0000-4000-8000-000000000002'
  joined[0].deliver({ payload: { message_id: id, op: 'INSERT' } })
  joined[1].deliver({ payload: { message_id: id, op: 'INSERT' } })
  assert.deepEqual([first, second], [[], [id]], 'a stopped feed delivers nothing')
})

test('a feed stopped before it joined never joins', async () => {
  const { listenForChatFeed, joined, left } = feedHarness()
  listenForChatFeed('team:swift', () => {})()
  await tick()
  assert.deepEqual([joined.length, left.length], [0, 0])
})

test('an open room no longer listens to every chat message through Postgres Changes', () => {
  const room = fs.readFileSync('hooks/useChatConversation.ts', 'utf8')
  assert.match(room, /listenForChatFeed\(roomKey,/)
  assert.match(room, /table: 'chat_messages', filter: 'is_private=eq\.true'/)
  assert.doesNotMatch(room, /team=eq\.|program_id=eq\.\$\{programId\}`\s*\n\s*const channel/, 'no per-room listener on all messages')
  const loadTest = fs.readFileSync('scripts/load-test.mjs', 'utf8')
  assert.match(loadTest, /chat-feed:team:\$\{TEAM\}/, 'the load test measures the same path as the app')
})
