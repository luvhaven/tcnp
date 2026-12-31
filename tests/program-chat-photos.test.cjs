const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, mocks = {}, globals = {}) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports, require: id => { if (id in mocks) return mocks[id]; throw new Error(`Unexpected import ${id}`) }, Object, Array, Number, Math, String, RegExp, Boolean, Set, Date, Promise, ...globals })
  return loaded.exports
}
const utils = load('lib/utils.ts', { clsx: { clsx: () => '' }, 'tailwind-merge': { extendTailwindMerge: () => value => value } })
const photos = load('lib/chat-photos.ts', { '@/lib/utils': utils })
const plain = value => JSON.parse(JSON.stringify(value))

const ME = '11111111-1111-4111-8111-111111111111'
const MESSAGE = '22222222-2222-4222-8222-222222222222'
const PROGRAM = '33333333-3333-4333-8333-333333333333'
const PAPA = '44444444-4444-4444-8444-444444444444'

test('where a room keeps its photos: team chats, programme chats and the rooms of a programme', () => {
  assert.equal(photos.photoRoomKey({ team: 'swift' }), 'swift')
  assert.equal(photos.photoRoomKey('wisdom'), 'wisdom')
  assert.equal(photos.photoRoomKey({ programId: PROGRAM }), `program/${PROGRAM}`)
  assert.equal(photos.photoRoomKey({ programId: PROGRAM, papaId: null, team: null }), `program/${PROGRAM}`)
  assert.equal(photos.photoRoomKey({ programId: PROGRAM, papaId: PAPA }), `papa/${PAPA}`)
  assert.equal(photos.photoRoomKey({ programId: PROGRAM, team: 'music_ministers' }), `music/${PROGRAM}`)
  // An Oscar room, and anything malformed, take no photos.
  assert.equal(photos.photoRoomKey({ programId: PROGRAM, papaId: '../etc' }), null)
  assert.equal(photos.photoRoomKey({ team: 'music_ministers' }), null, 'a Music Ministers room belongs to a programme')
  assert.equal(photos.photoRoomKey({ team: 'oscar:tango' }), null)
  assert.equal(photos.photoRoomKey({ team: 'oscar:tango', programId: PROGRAM }), null, 'the team decides when both are named')
  assert.equal(photos.photoRoomKey({ programId: '../etc' }), null)
  assert.equal(photos.photoRoomKey({ programId: 'program' }), null)
  assert.equal(photos.photoRoomKey({}), null)
  assert.equal(photos.photoRoomKey(null), null)
})

test('everyone in a programme chat is offered the photo button; team chats keep their rule', () => {
  const can = (user, room) => photos.canPostChatPhoto({ id: ME, ...user }, room)
  for (const role of ['protocol_officer', 'tango_oscar', 'command', 'admin', null]) {
    assert.equal(can({ role, team: 'swift' }, { programId: PROGRAM }), true, String(role))
  }
  assert.equal(photos.canPostChatPhoto(null, { programId: PROGRAM }), false, 'nobody signed in')
  assert.equal(photos.canPostChatPhoto({ id: null }, { programId: PROGRAM }), false)
  // Papa and Music Ministers rooms: those who lead, and the programme's own HOP.
  for (const room of [{ programId: PROGRAM, papaId: PAPA }, { programId: PROGRAM, team: 'music_ministers' }]) {
    for (const role of ['admin', 'captain', 'vice_captain', 'head_of_command', 'head_of_operations']) assert.equal(can({ role }, room), true, role)
    assert.equal(can({ role: 'delta_oscar', has_admin_access: true }, room), true)
    for (const role of ['delta_oscar', 'command', null]) assert.equal(can({ role, is_team_head: true }, room), false, String(role))
    assert.equal(photos.canPostChatPhoto({ id: ME, role: 'delta_oscar' }, room, true), true, 'the HOP of this programme')
  }
  assert.equal(can({ role: 'admin' }, { team: 'oscar:tango' }), false, 'not in an Oscar room')
  // Team chats exactly as before, by team name or by room.
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: false }, { team: 'swift' }), false)
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: true }, { team: 'swift' }), true)
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: true }, 'swift'), true)
  assert.equal(can({ role: 'tango_oscar', team: 'swift', is_team_head: true }, 'wisdom'), false)
})

test('a programme photo is read back only from its own well-formed path', () => {
  const path = photos.chatPhotoPath(photos.photoRoomKey({ programId: PROGRAM }), ME, MESSAGE, 'jpg')
  assert.equal(path, `program/${PROGRAM}/${ME}/${MESSAGE}.jpg`)
  assert.deepEqual(plain(photos.chatPhotoOf([{ type: 'image', path, width: 1600, height: 1200 }])), { path, width: 1600, height: 1200 })
  for (const bad of [
    `program/${ME}/${MESSAGE}.jpg`,
    `program/${PROGRAM}/${ME}/../${MESSAGE}.jpg`,
    `program/${PROGRAM}/${ME}/${MESSAGE}.gif`,
    `programme/${PROGRAM}/${ME}/${MESSAGE}.jpg`,
    `papa/${ME}/${MESSAGE}.jpg`,
    `oscar/${PROGRAM}/${ME}/${MESSAGE}.jpg`,
    `program/${PROGRAM}/${ME}/${MESSAGE}.jpg?x=1`,
  ]) assert.equal(photos.chatPhotoOf([{ type: 'image', path: bad, width: 1, height: 1 }]), null, bad)
})

// The shrinking step, with the browser's image decoding stood in for.
function shrinker(outputSize) {
  const calls = []
  class FakeFile { constructor(parts, name, options = {}) { this.name = name; this.type = options.type || ''; this.size = parts[0]?.size ?? 0 } }
  class UserFacingError extends Error {}
  const lib = load('lib/photo-upload.ts', {
    '@/lib/headshot-image': {
      canvasToBlob: async () => null,
      looksLikeImage: file => file.type.startsWith('image/'),
      photoToJpeg: async (file, maxSide, quality) => { calls.push({ maxSide, quality }); return { size: typeof outputSize === 'function' ? outputSize(maxSide) : outputSize } },
      // Asked for a WebP: this stand-in is a browser that cannot make one (Safari), so a JPEG comes back.
      photoToBlob: async (file, maxSide, quality, type) => { calls.push({ maxSide, quality, type }); return { type: 'image/jpeg', size: typeof outputSize === 'function' ? outputSize(maxSide) : outputSize } },
      PHOTO_CANNOT_OPEN_MESSAGE: 'cannot open',
    },
    '@/lib/notify': { UserFacingError },
  }, { File: FakeFile })
  const file = (type, size, name = 'IMG_0042.HEIC') => Object.assign(new FakeFile([{ size }], name, { type }), { size })
  return { lib, calls, file }
}
const KB = 1024, MB = 1024 * 1024
const chatOptions = () => {
  const source = read('hooks/useChatPhotoUrl.ts')
  const literal = /export const CHAT_PHOTO_UPLOAD = (\{[^}]+\}) as const/.exec(source)
  assert.ok(literal, 'the chat photo settings are one named constant')
  return vm.runInNewContext(`(${literal[1]})`)
}

test('a chat photo is shrunk the way messaging apps do it, and never made worse', async () => {
  const options = chatOptions()
  assert.deepEqual(plain(options), { maxSide: 1600, maxBytes: 2.5 * MB, quality: 0.82, keepBytes: 400 * KB, keepSmallerOriginal: true, format: 'webp' })
  assert.match(read('hooks/useChatPhotoUrl.ts'), /preparePhotoForUpload\(picked, CHAT_PHOTO_UPLOAD\)/)

  // A phone photo: 1600 pixels on the long edge at 82%, a WebP where the
  // browser can make one. This one cannot, so the photo is sent as a JPEG.
  const phone = shrinker(280 * KB)
  const sent = await phone.lib.preparePhotoForUpload(phone.file('image/jpeg', 6 * MB), options)
  assert.deepEqual(phone.calls, [{ maxSide: 1600, quality: 0.82, type: 'image/webp' }])
  assert.equal(sent.type, 'image/jpeg')
  assert.equal(sent.size, 280 * KB)
  assert.equal(sent.name, 'IMG_0042.jpg')

  // An iPhone HEIC is converted the same way.
  const heic = shrinker(300 * KB)
  assert.equal((await heic.lib.preparePhotoForUpload(heic.file('image/heic', 2 * MB), options)).type, 'image/jpeg')

  // A small screenshot or logo is sent untouched; a heavy PNG is shrunk.
  const small = shrinker(1)
  const png = small.file('image/png', 300 * KB, 'shot.png')
  assert.equal(await small.lib.preparePhotoForUpload(png, options), png)
  assert.equal(small.calls.length, 0)
  const heavy = shrinker(350 * KB)
  assert.equal((await heavy.lib.preparePhotoForUpload(heavy.file('image/png', 2 * MB, 'shot.png'), options)).type, 'image/jpeg')

  // A JPEG that is already smaller than the result is not encoded again.
  const already = shrinker(150 * KB)
  const forwarded = already.file('image/jpeg', 90 * KB, 'forwarded.jpg')
  assert.equal(await already.lib.preparePhotoForUpload(forwarded, options), forwarded)

  // Still too large at full size: one smaller attempt, then a plain refusal.
  const dense = shrinker(side => side === 1600 ? 3 * MB : 900 * KB)
  assert.equal((await dense.lib.preparePhotoForUpload(dense.file('image/jpeg', 12 * MB), options)).size, 900 * KB)
  assert.deepEqual(dense.calls.map(call => call.maxSide), [1600, 960])
  const hopeless = shrinker(3 * MB)
  await assert.rejects(hopeless.lib.preparePhotoForUpload(hopeless.file('image/jpeg', 12 * MB), options), /too large/)
})

test('every other upload in the app is prepared exactly as before', async () => {
  // No quality named: the converter's own setting. A PNG that fits is kept.
  const other = shrinker(1 * MB)
  await other.lib.preparePhotoForUpload(other.file('image/jpeg', 6 * MB))
  assert.deepEqual(other.calls, [{ maxSide: 1600, quality: undefined }])
  const png = other.file('image/png', 3 * MB, 'badge.png')
  assert.equal(await other.lib.preparePhotoForUpload(png), png)
  // A re-encoded JPEG is still sent even when it grew: only chat opts out of that.
  const grew = shrinker(200 * KB)
  assert.notEqual(await grew.lib.preparePhotoForUpload(grew.file('image/jpeg', 100 * KB)), undefined)
  assert.equal(grew.calls.length, 1)
  const converter = read('lib/headshot-image.ts')
  assert.match(converter, /export function canvasToBlob\(canvas: HTMLCanvasElement, type = "image\/jpeg", quality = 0\.92\)/)
  assert.match(converter, /export async function photoToJpeg\(file: File, maxSide = 1024, quality\?: number\)/)
})

test('the chat screen offers photos by room and sends them to that room\'s folder', () => {
  const system = read('components/chat/ChatSystem.tsx')
  assert.match(system, /const photoRoom = photoRoomKey\(\{ team, programId, papaId \}\)/)
  assert.match(system, /const canPhoto = canPostChatPhoto\(chat\.me, \{ team, programId, papaId \}, maySendDocuments\)/)
  assert.match(system, /await uploadChatPhoto\(photoRoom, chat\.me\.id, message\.id, message\.staged\)/)
  assert.match(system, /\^\(\?:program\|papa\|music\)\\\/\/\.test\(photoRoom/)
  // Until the database rules are applied a programme upload is refused, and the app says so plainly.
  assert.match(system, /Photos in programme chats are not switched on yet\. Your photo and caption are still here\./)
  // Editing a message never offers a photo, as before.
  assert.match(system, /\{canPhoto && !editingMessage && <>/)
})

test('the message box: one rounded field with the photo button inside and a round send button', () => {
  const system = read('components/chat/ChatSystem.tsx')
  const from = system.indexOf('<div className="relative flex items-end gap-2">')
  const box = system.slice(from, system.indexOf('<SeenByDialog', from))
  assert.ok(from > 0)
  const field = box.indexOf('rounded-3xl bg-muted/70')
  const photoButton = box.indexOf("aria-label={photo ? 'Choose a different photo' : 'Send a photo'}")
  const textarea = box.indexOf('<textarea ref={textareaRef}')
  const fieldEnd = box.indexOf('</div>', textarea)
  const send = box.indexOf("aria-label={editingMessage ? 'Save edited message' : 'Send message'}")
  const mentions = box.indexOf('id="chat-mention-list"')
  assert.ok(field > 0 && photoButton > field && textarea > photoButton && fieldEnd > textarea && send > fieldEnd && mentions > send)
  // Touch targets stay 44 px; the text stays 16 px on phones so iPhones do not zoom.
  assert.match(box.slice(photoButton, textarea), /h-11 w-11 shrink-0 rounded-full/)
  assert.match(box.slice(send, mentions), /h-11 w-11 shrink-0 rounded-full/)
  assert.match(box.slice(textarea, fieldEnd), /min-h-11[^"']*text-base[^"']*sm:text-sm/)
  // Same limits and keys; sending needs text, a photo or checked documents.
  assert.match(box, /maxLength=\{4000\} rows=\{1\}/)
  assert.match(box, /if \(event\.key === 'Enter' && !event\.shiftKey && !coarse\) \{ event\.preventDefault\(\); void send\(\) \}/)
  assert.match(box, /disabled=\{!chat\.allowed \|\| \(!draft\.trim\(\) && !\(\(photo \|\| uploads\.ready\.length > 0\) && !editingMessage\)\) \|\| \(uploads\.busy && !editingMessage\) \|\| \(sending && Boolean\(editingMessage\)\) \|\| stagingPhoto \|\| Boolean\(failedMessage\) \|\| chat\.connection === 'offline'\}/)
  assert.match(box, /\(photo \|\| uploads\.items\.length > 0\) && !editingMessage \? 'Add a caption…'/)
  // Focus is shown by the rounded field's own ring. The app-wide square
  // outline is switched off on the text area inside it (a plain outline-none
  // loses to that rule), and there is no hover tooltip over the box.
  assert.match(box.slice(textarea, fieldEnd), /outline-none focus-visible:outline-none/)
  assert.match(box.slice(field, photoButton), /focus-within:ring-2 focus-within:ring-primary\/35/)
  assert.doesNotMatch(box.slice(textarea, fieldEnd), /title=/)
  // The standing "mention someone" tip is for keyboards; phones get the space back.
  // No standing hints under the box: mentions are explained in the chat help.
  assert.doesNotMatch(box, /Enter to send|Mention someone with/)
  assert.match(read('components/chat/ChatWorkspace.tsx'), /<strong>Mentions:<\/strong> type @/)
})

test('the migration changes rules only: no table, column or bucket change', () => {
  const sql = read('supabase/migrations/20261220170000_program_chat_photos.sql').replace(/--.*$/gm, '')
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/)
  assert.doesNotMatch(sql, /ALTER TABLE|ADD COLUMN|CREATE TABLE|CREATE INDEX|\bUPDATE\b|DELETE FROM|INSERT INTO|CREATE TRIGGER|DROP TRIGGER/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.can_post_program_chat_photo\(uuid\) FROM PUBLIC, anon;/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.guard_chat_message_photo\(\) FROM PUBLIC, anon, authenticated;/)
  assert.equal((sql.match(/CREATE POLICY/g) || []).length, 3)
  assert.equal((sql.match(/DROP POLICY IF EXISTS chat_photos_(select|insert|delete) ON storage\.objects;/g) || []).length, 3)
})
