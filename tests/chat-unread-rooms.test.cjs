const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, mocks = {}) {
  const source = fs.readFileSync(file, 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports, require: id => { if (id in mocks) return mocks[id]; throw new Error(`Unexpected import ${id}`) }, Object, Array, Number, Math, String, RegExp, Boolean })
  return loaded.exports
}

const utils = { isPlatformAdministrator: () => false, OFFICER_TEAMS: [{ value: 'strength' }, { value: 'wisdom' }, { value: 'swift' }] }
const access = load('lib/chat-access.ts', { '@/lib/utils': utils })
const rooms = load('lib/chat-unread-rooms.ts', { '@/lib/chat-access': access })
const plain = value => JSON.parse(JSON.stringify(value))

const ME = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const PROGRAM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PAPA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

test('a message is filed under the same room id the room list uses', () => {
  assert.equal(rooms.roomIdOfMessage({ team: 'swift' }), 'team:swift')
  assert.equal(rooms.roomIdOfMessage({ team: 'oscar:tango' }), 'oscar:tango')
  assert.equal(rooms.roomIdOfMessage({ program_id: PROGRAM, papa_id: null, team: null }), `program:${PROGRAM}`)
  assert.equal(rooms.roomIdOfMessage({ program_id: PROGRAM, papa_id: PAPA }), `papa:${PAPA}`)
  assert.equal(rooms.roomIdOfMessage({ team: 'everyone' }), null)
  assert.equal(rooms.roomIdOfMessage({ program_id: 'nope' }), null)
  for (const scope of [{ programId: null, papaId: null, team: 'wisdom' }, { programId: PROGRAM, papaId: PAPA, team: null }]) {
    assert.equal(rooms.roomIdOfMessage({ program_id: scope.programId, papa_id: scope.papaId, team: scope.team }), access.getChatRoomId(scope))
  }
})

test('the database answer becomes one entry per room, and bad rows are dropped', () => {
  const parsed = rooms.parseUnreadRooms([
    { program_id: null, papa_id: null, team: 'swift', unread: 3, mentions: 1 },
    { program_id: PROGRAM, papa_id: null, team: null, unread: '2', mentions: 0 },
    { program_id: null, papa_id: null, team: 'swift2', unread: 9, mentions: 0 },
    { program_id: PROGRAM, papa_id: PAPA, team: null, unread: 0, mentions: 0 },
    { program_id: null, papa_id: null, team: 'wisdom', unread: 1, mentions: 5 },
    null,
  ])
  assert.deepEqual(plain(parsed), {
    'team:swift': { unread: 3, mentions: 1 },
    [`program:${PROGRAM}`]: { unread: 2, mentions: 0 },
    'team:wisdom': { unread: 1, mentions: 1 },
  })
  assert.deepEqual(plain(rooms.parseUnreadRooms(null)), {})
  assert.deepEqual(plain(rooms.parseUnreadRooms({ error: true })), {})
})

test('a new message adds one to its room and notes a mention of this officer', () => {
  let state = rooms.NO_UNREAD_ROOMS
  state = rooms.withIncomingMessage(state, { sender_id: OTHER, team: 'swift', mentions: [] }, ME)
  state = rooms.withIncomingMessage(state, { sender_id: OTHER, team: 'swift', mentions: [ME] }, ME)
  state = rooms.withIncomingMessage(state, { sender_id: OTHER, program_id: PROGRAM, mentions: null }, ME)
  assert.deepEqual(plain(state), { 'team:swift': { unread: 2, mentions: 1 }, [`program:${PROGRAM}`]: { unread: 1, mentions: 0 } })
  assert.equal(rooms.anyMention(state), true)
})

test('own, deleted, archived and restricted-to-others messages do not count', () => {
  const start = rooms.NO_UNREAD_ROOMS
  assert.equal(rooms.withIncomingMessage(start, { sender_id: ME, team: 'swift' }, ME), start)
  assert.equal(rooms.withIncomingMessage(start, { sender_id: OTHER, team: 'swift', deleted_at: '2026-12-14T10:00:00Z' }, ME), start)
  assert.equal(rooms.withIncomingMessage(start, { sender_id: OTHER, team: 'swift', is_archived: true }, ME), start)
  assert.equal(rooms.withIncomingMessage(start, { sender_id: OTHER, team: 'swift', is_private: true, mentions: [OTHER] }, ME), start)
  assert.equal(rooms.withIncomingMessage(start, { sender_id: OTHER, team: 'nowhere' }, ME), start)
  const restricted = rooms.withIncomingMessage(start, { sender_id: OTHER, team: 'swift', is_private: true, mentions: [ME] }, ME)
  assert.deepEqual(plain(restricted), { 'team:swift': { unread: 1, mentions: 1 } })
})

test('opening a room clears only that room', () => {
  const state = { 'team:swift': { unread: 2, mentions: 1 }, 'team:wisdom': { unread: 1, mentions: 0 } }
  assert.deepEqual(plain(rooms.withRoomRead(state, 'team:swift')), { 'team:wisdom': { unread: 1, mentions: 0 } })
  assert.equal(rooms.withRoomRead(state, 'team:strength'), state)
  assert.equal(rooms.anyMention(rooms.withRoomRead(state, 'team:swift')), false)
})

test('totals for a tab, and the text shown beside a room name', () => {
  const state = { 'team:swift': { unread: 2, mentions: 1 }, 'team:wisdom': { unread: 120, mentions: 0 } }
  assert.deepEqual(plain(rooms.unreadAcross(state, ['team:swift', 'team:wisdom', 'team:strength'])), { unread: 122, mentions: 1 })
  assert.equal(rooms.unreadSuffix(state['team:swift']), ' (@ 2 new)')
  assert.equal(rooms.unreadSuffix(state['team:wisdom']), ' (99+ new)')
  assert.equal(rooms.unreadSuffix(undefined), '')
  assert.equal(rooms.unreadLabel(0), '')
})

test('the unread line sits above the oldest unread message from someone else', () => {
  const list = [
    { sender_id: OTHER }, { sender_id: ME }, { sender_id: OTHER }, { sender_id: OTHER, deleted_at: 'x' }, { sender_id: ME }, { sender_id: OTHER },
  ]
  assert.equal(rooms.firstUnreadIndex(list, 1, ME), 5)
  assert.equal(rooms.firstUnreadIndex(list, 2, ME), 2)
  assert.equal(rooms.firstUnreadIndex(list, 3, ME), 0)
  assert.equal(rooms.firstUnreadIndex(list, 4, ME), -1, 'older than what is loaded')
  assert.equal(rooms.firstUnreadIndex(list, 0, ME), -1)
  assert.equal(rooms.firstUnreadIndex(list, 2, undefined), -1)
})

test('the room count uses the same rules as the total badge', () => {
  const norm = text => text.replace(/\r\n/g, '\n').replace(/\buser_uuid\b/g, 'reader').replace(/\s+/g, ' ')
  const total = norm(fs.readFileSync('supabase/migrations/20261203150000_unread_badge_running_count.sql', 'utf8'))
  const perRoom = norm(fs.readFileSync('supabase/migrations/20261214110000_unread_chat_rooms.sql', 'utf8'))
  const rules = `FROM public.chat_messages message WHERE message.created_at > now() - interval '7 days' AND message.deleted_at IS NULL AND coalesce(message.is_archived, false) = false AND message.sender_id IS DISTINCT FROM reader AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? reader::text) AND NOT EXISTS ( SELECT 1 FROM public.chat_message_reads receipt WHERE receipt.message_id = message.id AND receipt.user_id = reader ) GROUP BY message.program_id, message.papa_id, message.team`
  assert.ok(total.includes(rules), 'the total badge still counts this way')
  assert.ok(perRoom.includes(rules), 'the per-room count matches it')
  assert.match(perRoom, /WHERE public\.can_access_chat_room\(grouped\.program_id, grouped\.papa_id, grouped\.team\)/)
  assert.match(perRoom, /REVOKE ALL ON FUNCTION public\.get_unread_chat_rooms\(\) FROM PUBLIC, anon;/)
  assert.doesNotMatch(perRoom, /\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/)
})

test('the app reads the rooms once and keeps them current without a timer', () => {
  const store = fs.readFileSync('hooks/useChatUnreadRooms.ts', 'utf8')
  assert.doesNotMatch(store, /setInterval|\.channel\(|postgres_changes/)
  const counter = fs.readFileSync('hooks/useUnreadChatCount.ts', 'utf8')
  assert.match(counter, /noteIncomingChatMessage\(message\)/)
  assert.match(counter, /loadChatUnreadRooms\(userId, true\)/)
  const conversation = fs.readFileSync('hooks/useChatConversation.ts', 'utf8')
  assert.equal((conversation.match(/noteChatRoomRead\(/g) || []).length, 2)
})
