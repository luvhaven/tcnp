const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const load = (file, requireStub) => {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require: requireStub })
  return mod.exports
}
const utils = {
  isExecutiveRole: role => role === 'captain' || role === 'vice_captain',
  canAccessCommandCentre: (role, _oscar, admin) => Boolean(admin) || ['super_admin', 'dev_admin', 'admin', 'command', 'head_of_command'].includes(role),
}
const { canSeeWhoSaw, seenBreakdown, seenCount } = load('lib/chat-seen.ts', name => name === '@/lib/utils' ? utils : require(name))
const plain = value => JSON.parse(JSON.stringify(value))
const member = (id, extra = {}) => ({ id, full_name: id, role: 'protocol_officer', oscar: null, is_online: false, accessType: 'program', ...extra })
const names = list => plain(list).map(m => m.id)

test('the author, moderators, Admin, Command and executives can see who saw a post; other officers cannot', () => {
  assert.equal(canSeeWhoSaw({ isOwn: true, canModerate: false, role: 'protocol_officer' }), true)
  assert.equal(canSeeWhoSaw({ isOwn: false, canModerate: true, role: 'protocol_officer' }), true)
  for (const role of ['super_admin', 'admin', 'command', 'head_of_command', 'captain', 'vice_captain']) {
    assert.equal(canSeeWhoSaw({ isOwn: false, canModerate: false, role }), true, role)
  }
  assert.equal(canSeeWhoSaw({ isOwn: false, canModerate: false, role: 'protocol_officer', hasAdminAccess: true }), true)
  assert.equal(canSeeWhoSaw({ isOwn: false, canModerate: false, role: 'protocol_officer' }), false)
  assert.equal(canSeeWhoSaw({ isOwn: false, canModerate: false, role: null }), false)
})

test('a post splits the room into seen and not yet, never counting the author', () => {
  const members = [member('Ada'), member('Bola'), member('Chidi', { is_online: true }), member('Dayo'), member('Author')]
  const result = seenBreakdown({ sender_id: 'Author', read_by: ['Author', 'Bola', 'Ada'], mentions: [], is_private: false }, members)
  assert.deepEqual(names(result.seen), ['Ada', 'Bola'])
  assert.deepEqual(names(result.waiting), ['Chidi', 'Dayo'], 'online officers come first')
  assert.equal(result.seenCount, 2)
  assert.equal(result.audience, 4)
})

test('executives and admins are listed once they have seen a post, never as not yet', () => {
  const members = [member('Ada'), member('Cap', { accessType: 'executive' }), member('Adm', { accessType: 'admin' })]
  const unseen = seenBreakdown({ sender_id: 'x', read_by: [], mentions: [], is_private: false }, members)
  assert.deepEqual(names(unseen.waiting), ['Ada'])
  assert.equal(unseen.audience, 1)
  const seen = seenBreakdown({ sender_id: 'x', read_by: ['Cap'], mentions: [], is_private: false }, members)
  assert.deepEqual(names(seen.seen), ['Cap'])
  assert.equal(seen.audience, 2)
})

test('someone who reacted has seen the post, even when their receipt never arrived', () => {
  const members = [member('Ada'), member('Bola'), member('Author')]
  const post = { sender_id: 'Author', read_by: ['Ada'], mentions: [], is_private: false }
  const result = seenBreakdown(post, members, ['Bola', 'Ada', 'Author', 'left-1'])
  assert.deepEqual(names(result.seen), ['Ada', 'Bola'])
  assert.deepEqual(names(result.waiting), [])
  assert.equal(result.seenCount, 3, 'the one who left is counted too')
  assert.equal(seenCount(post, [{ userIds: ['Bola', 'Ada'] }, { userIds: ['Bola', 'Author'] }]), 2, 'the tick on the post says the same')
  assert.equal(seenCount(post, []), 1)
})

test('a restricted post expects only the people it mentions', () => {
  const members = [member('Ada'), member('Bola'), member('Chidi')]
  const result = seenBreakdown({ sender_id: 'x', read_by: ['Ada'], mentions: ['Ada', 'Bola'], is_private: true }, members)
  assert.deepEqual(names(result.seen), ['Ada'])
  assert.deepEqual(names(result.waiting), ['Bola'])
})

test('readers who left the room are counted, and removed members are not chased', () => {
  const members = [member('Ada'), member('Gone', { removed: true })]
  const result = seenBreakdown({ sender_id: 'x', read_by: ['Ada', 'left-1', 'left-2'], mentions: [], is_private: false }, members)
  assert.equal(result.others, 2)
  assert.equal(result.seenCount, 3)
  assert.deepEqual(names(result.waiting), [])
})

test('the list itself asks for nothing and nothing is live: the chat reads that one post when it is opened', () => {
  for (const file of ['lib/chat-seen.ts', 'components/chat/SeenByDialog.tsx']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /supabase|fetch\(|useQuery|\.rpc\(|channel\(|setInterval/, file)
  }
  const system = fs.readFileSync('components/chat/ChatSystem.tsx', 'utf8')
  assert.match(system, /showSeenBy=\{!message\.deleted_at && canSeeWhoSaw\(\{ isOwn: message\.sender_id === chat\.me\?\.id, canModerate,/)
  assert.match(system, /<SeenByDialog message=\{seenId \? messageMap\.get\(seenId\) \?\? null : null\}/)
})

test('the emoji box and the action bar close on a click elsewhere and on Escape', () => {
  const bubble = fs.readFileSync('components/chat/MessageBubble.tsx', 'utf8')
  assert.match(bubble, /document\.addEventListener\('pointerdown', onPointerDown\)/)
  assert.match(bubble, /document\.removeEventListener\('pointerdown', onPointerDown\)/)
  assert.match(bubble, /event\.key !== 'Escape'/)
  assert.match(bubble, /if \(isPickerOpen\) setShowReactionPicker\(null\)/)
  assert.match(bubble, /if \(!isPickerOpen && !actionsOpen\) return/, 'no listener while nothing is open')
  assert.equal(bubble.match(/data-chat-popup/g).length, 3, 'the bar and the box are the only parts a click does not close')
  assert.match(bubble, /\{showSeenBy && <button type="button" aria-label="Seen by"/)
})
