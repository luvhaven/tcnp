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
