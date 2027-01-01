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
const utils = load('lib/utils.ts', { clsx: { clsx: () => '' }, 'tailwind-merge': { extendTailwindMerge: () => value => value } })
const photos = load('lib/chat-photos.ts', { '@/lib/utils': utils })
const plain = value => JSON.parse(JSON.stringify(value))

const ME = '11111111-1111-4111-8111-111111111111'
const MESSAGE = '22222222-2222-4222-8222-222222222222'

test('who is offered the photo button', () => {
  const can = (user, team) => photos.canPostChatPhoto({ id: ME, ...user }, team)
  // Admins and executives: any team chat.
  for (const role of ['super_admin', 'admin', 'captain', 'vice_captain']) assert.equal(can({ role, team: null }, 'swift'), true, role)
  assert.equal(can({ role: 'alpha_oscar', has_admin_access: true, team: 'wisdom' }, 'swift'), true, 'an officer granted admin access')
  // Head of Command and team heads: their own team's chat only.
  assert.equal(can({ role: 'head_of_command', team: 'swift' }, 'swift'), true)
  assert.equal(can({ role: 'head_of_command', team: 'swift' }, 'wisdom'), false)
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: true }, 'swift'), true)
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: true }, 'strength'), false)
  // Everyone else: no.
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: false }, 'swift'), false)
  assert.equal(can({ role: 'command', team: 'swift' }, 'swift'), false)
  // Team chats only.
  assert.equal(can({ role: 'admin' }, 'oscar:tango'), false)
  assert.equal(can({ role: 'admin' }, null), false)
  assert.equal(photos.canPostChatPhoto(null, 'swift'), false)
})

test('a message photo is read only from a well-formed attachment', () => {
  const path = photos.chatPhotoPath('swift', ME, MESSAGE, 'jpg')
  assert.equal(path, `swift/${ME}/${MESSAGE}.jpg`)
  assert.deepEqual(plain(photos.chatPhotoOf([{ type: 'image', path, width: 1200, height: 900 }])), { path, width: 1200, height: 900 })
  for (const bad of [
    null, [], 'x', [{ type: 'file', path, width: 1, height: 1 }],
    [{ type: 'image', path: `oscar:tango/${ME}/${MESSAGE}.jpg`, width: 1, height: 1 }],
    [{ type: 'image', path: `swift/${ME}/../secret.jpg`, width: 1, height: 1 }],
    [{ type: 'image', path: `https://example.com/x.jpg`, width: 1, height: 1 }],
    [{ type: 'image', path, width: '1200', height: 900 }],
    [{ type: 'image', path, width: 0, height: 900 }],
    [{ type: 'image', path, width: 1, height: 1 }, { type: 'image', path, width: 1, height: 1 }],
  ]) assert.equal(photos.chatPhotoOf(bad), null, JSON.stringify(bad))
})

test('a photo sent without a caption shows no text, and previews say Photo', () => {
  assert.equal(photos.chatPhotoCaption(photos.CHAT_PHOTO_PLACEHOLDER), '')
  assert.equal(photos.chatPhotoCaption('  Team outing  '), 'Team outing')
  assert.equal(photos.chatPhotoCaption(null), '')
  assert.match(photos.CHAT_PHOTO_PLACEHOLDER, /Photo/)
})

test('the photo frame fits the bubble without upscaling or extreme shapes', () => {
  assert.deepEqual(plain(photos.chatPhotoBox({ width: 1600, height: 1200 })), { width: 300, height: 225 })
  assert.deepEqual(plain(photos.chatPhotoBox({ width: 1200, height: 1600 })), { width: 255, height: 340 })
  assert.deepEqual(plain(photos.chatPhotoBox({ width: 200, height: 200 })), { width: 200, height: 200 })
  const tall = photos.chatPhotoBox({ width: 400, height: 4000 })
  assert.ok(tall.height <= 340 && tall.width >= 200, 'a very tall photo is cropped, not a sliver')
  const wide = photos.chatPhotoBox({ width: 4000, height: 300 })
  assert.ok(wide.width <= 300 && wide.height >= 150, 'a very wide photo is cropped, not a strip')
})

test('ordinary messages are sent exactly as before; only a photo names attachments', () => {
  const hook = fs.readFileSync('hooks/useChatConversation.ts', 'utf8')
  assert.match(hook, /\.\.\.\(draft\.photo \? \{ attachments: \[\{ type: 'image', path: draft\.photo\.path, width: draft\.photo\.width, height: draft\.photo\.height \}\] \} : \{\}\)/)
  const system = fs.readFileSync('components/chat/ChatSystem.tsx', 'utf8')
  assert.match(system, /const canPhoto = canPostChatPhoto\(chat\.me, \{ team, programId, papaId \}, maySendDocuments\)/)
  assert.match(system, /\{canPhoto && !editingMessage && <>/)
})

test('the migration adds no column and guards the existing attachments field', () => {
  const sql = fs.readFileSync('supabase/migrations/20261214130000_team_chat_photos.sql', 'utf8').replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /ALTER TABLE|ADD COLUMN|\bUPDATE\b|DELETE FROM/)
  assert.match(sql, /CREATE TRIGGER chat_messages_guard_photo BEFORE INSERT ON public\.chat_messages/)
  assert.match(sql, /VALUES \('chat-photos', 'chat-photos', false, 3145728/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.can_post_chat_photo\(text\) FROM PUBLIC, anon;/)
})
