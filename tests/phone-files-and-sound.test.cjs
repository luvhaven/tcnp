// What the phone itself gets in the way of: a blocked new tab, a file too large
// for the app, photos only an iPhone can show, a sound engine stopped by a
// call, and a keyboard over the screen.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { JSDOM, loader, database, mount, plain } = require('./planning-harness.cjs')
const skip = !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.'

/** Waits for a result, however slow the computer is. */
async function until(check, what) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) assert.fail(`still waiting: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 2))
  }
}

// ── Opening a stored file ────────────────────────────────────────────────────
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const SAFARI = {
  iPhone: [IPHONE], 'Chrome on an iPhone': [IPHONE.replace('Version/18.0', 'CriOS/140.0')], 'the installed iPhone app': [IPHONE.replace(/ Version.*/, ' Mobile/15E148')],
  iPad: [`${MAC} Version/18.0 Safari/605.1.15`, 5], 'the installed iPad app': [MAC, 5], 'Safari on a Mac': [`${MAC} Version/18.0 Safari/605.1.15`],
}
const OTHERS = {
  Android: ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36', 5],
  'Chrome on a Mac': [`${MAC} Chrome/140.0 Safari/537.36`], 'Firefox on a Mac': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'],
  'the Windows app': ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/156 Electron/45 TCNPDesktop/1.0.0 TCNPApp/1.0.0 Safari/537.36'],
  'the Mac app': [`${MAC} Chrome/156 Electron/45 TCNPDesktop/1.0.0 TCNPApp/1.0.0 Safari/537.36`],
}
const LINK = 'https://files.test/slides.pdf?token=t'

function device([userAgent, maxTouchPoints = 0], { native = false, size = 10, length = size, ok = true } = {}) {
  const log = { tabs: [], fetched: [], downloads: [], shared: [], left: [], read: 0, cancelled: 0 }
  const file = { type: 'application/pdf', size }
  const { openStoredFile } = loader({
    '@/lib/native-shell': { isNativeShell: () => native, requestNative: async (type, message) => { log.shared.push([type, message.name]) } },
  }, {
    navigator: { userAgent, maxTouchPoints },
    window: { open: (...args) => { log.tabs.push(args) }, location: { assign: url => log.left.push(url) }, setTimeout() {} },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL() {} },
    document: { createElement: () => ({ click() { log.downloads.push(this.download) }, remove() {} }), body: { append() {} } },
    FileReader: class { result = 'data:application/pdf;base64,AAAA'; readAsDataURL() { this.onload() } },
    fetch: async url => {
      log.fetched.push(url)
      return { ok, headers: { get: name => name === 'content-length' && length !== null ? String(length) : null }, body: { cancel: async () => { log.cancelled += 1 } }, blob: async () => { log.read += 1; return file } }
    },
  })('lib/save-file.ts')
  return { log, open: options => openStoredFile(LINK, 'Slides.pdf', options) }
}

test('Safari blocks a tab opened after a wait, so there the file is fetched and saved', async () => {
  for (const [name, browser] of Object.entries(SAFARI)) {
    const { log, open } = device(browser)
    await open()
    assert.deepEqual([log.tabs, log.fetched, log.downloads], [[], [LINK], ['Slides.pdf']], name)
  }
  await assert.rejects(device(SAFARI.iPhone, { ok: false }).open(), /could not be downloaded/, 'said, not silent')
})

test('every other browser, and the Windows and Mac program, open a tab as before', async () => {
  for (const [name, browser] of Object.entries(OTHERS)) {
    const { log, open } = device(browser)
    await open()
    assert.deepEqual([log.tabs, log.fetched, log.downloads], [[[LINK, '_blank', 'noopener,noreferrer']], [], []], name)
  }
})

test('a link that is already there opens inside the tap, on an iPhone too', async () => {
  const { log, open } = device(SAFARI.iPhone)
  const opening = open({ inTap: true })
  assert.equal(log.tabs.length, 1, 'before anything is waited for')
  await opening
  assert.equal(log.fetched.length, 0, 'a large video is not loaded into memory')
  assert.match(fs.readFileSync('app/(dashboard)/serial/page.tsx', 'utf8'), /openStoredFile\(url, originalFileName\(asset\), \{ inTap: true \}\)/)
})

test('the phone app shares a file it can take, and leaves a larger one to the phone’s browser', async () => {
  const small = device(OTHERS.Android, { native: true, size: 20_000_000 })
  await small.open()
  assert.deepEqual([small.log.shared, small.log.left], [[['file:save', 'Slides.pdf']], []])

  const large = device(OTHERS.Android, { native: true, size: 20_000_001 })
  await large.open({ inTap: true })
  assert.deepEqual([large.log.shared, large.log.left, large.log.read, large.log.cancelled], [[], [LINK], 0, 1], 'decided before it is downloaded')

  const unknown = device(OTHERS.Android, { native: true, size: 50_000_000, length: null })
  await unknown.open()
  assert.deepEqual([unknown.log.shared, unknown.log.left, unknown.log.read], [[], [LINK], 1])
})

test('the duty officer’s slides go through the same door, and a failure is said', { skip }, async t => {
  const asset = { id: 'a1', title: 'Sunday', storage_path: 'p/1-x.pptx', original_name: 'Sunday.pptx', file_size: 10, created_at: '2027-01-01T00:00:00Z' }
  const db = database(call => ({ data: call.table === 'presentation_assets' ? [asset] : [] }))
  db.client.storage = { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: LINK }, error: null }) }) }
  const opened = []
  let fails = false
  const page = await mount(t, (h, load) => h(load('components/operations/DOPresentationAssets.tsx').DOPresentationAssets ?? load('components/operations/DOPresentationAssets.tsx').default, { papaId: 'p', programId: 'x', papaName: 'Ade', canUpload: false }), () => ({
    '@/lib/supabase/client': { createClient: () => db.client }, '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me' } }) },
    '@/lib/save-file': { openStoredFile: async (...args) => { if (fails) throw new Error('x'); opened.push(args) } },
  }))
  const tap = async () => { await page.act(async () => [...page.doc.querySelectorAll('button')].find(node => node.textContent.includes('Sunday')).click()); await page.settle() }
  await tap()
  assert.deepEqual(opened, [[LINK, 'Sunday.pptx']])
  fails = true
  await tap()
  assert.deepEqual(page.said, [['error', 'The presentation could not be opened.']])
})

// ── Photos in a Den report ───────────────────────────────────────────────────
test('iPhone photos in a Den report are made readable for everyone, one at a time, before they are checked', { skip }, async t => {
  const report = { id: 'r1', program_id: 'x', report_type: 'field', title: 'Nest report', status: 'draft', summary: '', what_went_well: '', what_did_not_go_well: '', guest_feedback: '', recommendations: '', lessons_learned: '', created_by: 'me', submitted_at: null, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z', author: { full_name: 'Ada' } }
  const old = { id: 'm1', report_id: 'r1', storage_path: 'reports/r1/old.heic', file_name: 'IMG_1.HEIC', mime_type: 'image/heic', size_bytes: 5, caption: null, uploaded_by: 'me' }
  const db = database(call => ({ data: call.table === 'den_reports' ? [report] : call.table === 'den_report_media' ? [old] : [] }))
  const uploads = [], opened = []
  db.client.storage = { from: () => ({
    createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: `https://files.test/${path}` })) }),
    upload: async (path, file, options) => { uploads.push([path.split('.').pop(), file.type, options.contentType]); return { error: null } },
    remove: async () => ({}),
  }) }
  let working = 0, most = 0
  const converted = []
  const page = await mount(t, (h, load) => h(load('components/den/DenReports.tsx').default, { selectedProgram: 'x', programName: 'X', programs: [{ id: 'x', name: 'X' }], canCoordinate: true, canManage: true, isMember: true, currentUserId: 'me' }), () => ({
    '@/lib/supabase/client': { createClient: () => db.client }, '@/components/ui/list-state': { ListState: ({ children }) => children },
    '@/lib/den-report-pdf': {}, '@/lib/save-file': { openStoredFile: async (...args) => { opened.push(args) } },
    '@/lib/headshot-image': { looksLikeImage: file => (file.type ? file.type.startsWith('image/') : /\.(heic|jpe?g)$/i.test(file.name)) },
    '@/lib/photo-upload': { LIGHT_PHOTO: {}, preparePhotoForUpload: async file => {
      most = Math.max(most, ++working); await new Promise(resolve => setTimeout(resolve, 1)); working -= 1
      converted.push(file.name)
      return { name: file.name.replace(/\.[^.]+$/, '.jpg'), type: 'image/jpeg', size: 3 }
    } },
  }), { crypto: globalThis.crypto })
  const open = [...page.doc.querySelectorAll('button')].find(node => /Nest report/.test(node.textContent)) ?? page.buttons('Open')[0] ?? page.buttons('Edit')[0]
  assert.ok(open, page.text())
  await page.act(async () => open.click()); await page.settle()

  const picker = page.doc.querySelector('input[type="file"]')
  assert.equal(picker.accept, 'image/*,video/mp4,video/quicktime,video/webm', 'naming HEIC would make an iPhone hand over the original')
  const choose = async files => {
    Object.defineProperty(picker, 'files', { configurable: true, value: files })
    await page.act(async () => picker.dispatchEvent(new page.doc.defaultView.Event('change', { bubbles: true })))
  }
  // The second has no type, as some phones hand it over.
  await choose([{ name: 'IMG_2.HEIC', type: 'image/heic', size: 9 }, { name: 'IMG_3.HEIC', type: '', size: 9 }, { name: 'walk.mp4', type: 'video/mp4', size: 9 }])
  await until(() => page.said.length, 'the upload')
  await page.settle()
  assert.deepEqual(page.said, [['success', '3 files added']])
  assert.deepEqual(converted, ['IMG_2.HEIC', 'IMG_3.HEIC'])
  assert.equal(most, 1)
  assert.deepEqual(uploads, [['jpg', 'image/jpeg', 'image/jpeg'], ['jpg', 'image/jpeg', 'image/jpeg'], ['mp4', 'video/mp4', 'video/mp4']])
  assert.deepEqual(db.writes().map(call => [call.row.file_name, call.row.mime_type, call.row.size_bytes]), [['IMG_2.jpg', 'image/jpeg', 3], ['IMG_3.jpg', 'image/jpeg', 3], ['walk.mp4', 'video/mp4', 9]])

  await choose([{ name: 'notes.pdf', type: 'application/pdf', size: 9 }])
  await until(() => page.said.length === 2, 'the refusal')
  assert.equal(uploads.length, 3)

  // One stored before this, on a device that cannot show it.
  await page.act(async () => page.doc.querySelector('img').dispatchEvent(new page.doc.defaultView.Event('error')))
  assert.match(page.text(), /This photo cannot be shown here/)
  await page.click('Download photo')
  assert.deepEqual(plain(opened), [['https://files.test/reports/r1/old.heic', 'IMG_1.HEIC', { inTap: true }]])
})

// ── Sound ────────────────────────────────────────────────────────────────────
/** An iPhone: the engine starts only inside a gesture, and a call stops it. */
function phoneSound({ muted = false } = {}) {
  const on = {}, state = { gesture: false, call: false, tones: [], engines: [], tick: null }
  class Engine {
    state = 'suspended'; currentTime = 0; destination = {}
    constructor() { state.engines.push(this) }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} } }
    createOscillator() { const osc = { frequency: {}, connect() {}, disconnect() {}, start: () => { state.tones.push(osc.frequency.value) }, stop() {} }; return osc }
    async suspend() { this.set('suspended') }
    resume() {
      if (state.call) return Promise.reject(new Error('interrupted'))
      if (this.started || state.gesture) { this.started = true; return Promise.resolve().then(() => this.set('running')) }
      return new Promise(() => {})
    }
    set(next) { this.state = next; this.onstatechange?.() }
  }
  const session = { type: 'auto' }
  const listen = target => (type, run) => { (on[`${target}:${type}`] ??= []).push(run) }
  const document = { visibilityState: 'visible', addEventListener: listen('document') }
  const { audioManager } = loader({ '@/lib/haptics': { haptic() {} } }, {
    window: { AudioContext: Engine, addEventListener: listen('window') }, document, navigator: { audioSession: session },
    localStorage: { getItem: () => String(muted), setItem() {} }, setInterval: run => { state.tick = run; return 1 }, clearInterval: () => { state.tick = null },
  })('lib/audio/AudioManager.ts')
  const fire = name => (on[name] ?? []).forEach(run => run({}))
  return {
    audioManager, state, session, document,
    tap() { state.gesture = true; fire('window:pointerup'); fire('window:touchend'); state.gesture = false },
    back() { fire('document:visibilitychange') },
    engine: () => state.engines[0],
  }
}
const turns = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

test('the siren comes back after a phone call, and sounds at once instead of all its bursts together', async () => {
  const phone = phoneSound()
  phone.tap(); await turns()
  assert.equal(phone.engine().state, 'running')
  phone.state.call = true
  phone.engine().set('interrupted')
  phone.audioManager.startAlarm()
  for (let i = 0; i < 5; i++) phone.state.tick()
  await turns()
  assert.equal(phone.state.tones.length, 0, 'nothing is piled up on a stopped clock')
  phone.state.call = false
  phone.tap(); await turns()
  assert.equal(phone.state.tones.length, 4, 'one burst')
  phone.state.tick()
  assert.equal(phone.state.tones.length, 8)
  phone.audioManager.stopAlarm()
})

test('the engine is asked again at every touch and on coming back, not only once', async () => {
  const phone = phoneSound()
  phone.back() // no touch yet: refused
  await turns()
  assert.equal(phone.engine().state, 'suspended')
  phone.tap(); await turns()
  for (const [stopped, wake] of [['interrupted', 'tap'], ['suspended', 'tap'], ['interrupted', 'back']]) {
    phone.engine().set(stopped)
    phone[wake](); await turns()
    assert.equal(phone.engine().state, 'running', `${stopped}, ${wake}`)
  }
  assert.equal(phone.state.engines.length, 1)
})

test('with App sounds off a touch does not start the engine again, except for an emergency', async () => {
  const phone = phoneSound({ muted: true })
  phone.tap(); await turns()
  assert.equal(phone.engine().state, 'running', 'the first touch readies it, or a later siren could not start')
  phone.audioManager.setMuted(true); await turns()
  phone.tap(); phone.back(); await turns()
  assert.equal(phone.engine().state, 'suspended')
  phone.audioManager.startAlarm(); await turns()
  assert.equal(phone.engine().state, 'running')
  assert.equal(phone.state.tones.length, 4)
  phone.audioManager.stopAlarm()
})

test('only the siren is heard with the side switch on silent', async () => {
  const phone = phoneSound()
  phone.tap(); await turns()
  phone.audioManager.playChime('chat')
  assert.equal(phone.session.type, 'auto')
  phone.audioManager.startAlarm()
  assert.equal(phone.session.type, 'playback')
  phone.audioManager.stopAlarm()
  assert.equal(phone.session.type, 'auto')
  // Everywhere else there is no such thing, and the alarm does not mind.
  Object.defineProperty(phone.session, 'type', { get: () => 'auto', set() { throw new Error('not allowed') } })
  phone.audioManager.startAlarm(); phone.audioManager.stopAlarm()
})

test('chimes that came while the engine was stopped do not all sound at the next touch', async () => {
  const phone = phoneSound()
  phone.tap(); await turns()
  phone.state.call = true
  phone.engine().set('interrupted')
  for (let i = 0; i < 10; i++) phone.audioManager.playChime('chat')
  await turns()
  phone.state.call = false
  phone.tap(); await turns()
  assert.equal(phone.state.tones.length, 0)
  phone.engine().set('suspended')
  phone.audioManager.playChime('chat'); await turns()
  assert.equal(phone.state.tones.length, 2, 'one the engine starts for is played')
})

// ── Keyboard ─────────────────────────────────────────────────────────────────
test('the chat: the page goes back where it was, and a phone on its side is not a keyboard', { skip }, async t => {
  const native = { on: false }, scrolls = []
  const page = await mount(t, () => null, () => ({}))
  const win = page.doc.defaultView
  const view = Object.assign(new win.EventTarget(), { height: 800, scale: 1, offsetTop: 0 })
  const size = (width, height) => { Object.defineProperty(win, 'innerWidth', { configurable: true, value: width }); Object.defineProperty(win, 'innerHeight', { configurable: true, value: height }) }
  size(390, 800)
  Object.defineProperty(win, 'visualViewport', { configurable: true, value: view })
  win.scrollTo = options => { scrolls.push(options); view.offsetTop = 0 }
  const nothing = { ChatRoomList: () => null }
  const { ChatWorkspace } = loader({ './ChatRoomList': nothing, '@/lib/native-shell': { isNativeShell: () => native.on }, '@/components/ui/button': { Button: 'button' }, '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogHeader', 'DialogTitle'].map(name => [name, () => null])), '@/lib/chat-unread-rooms': { NO_UNREAD_ROOMS: {} } },
    { window: win, document: page.doc, ResizeObserver: class { observe() {} disconnect() {} } })('components/chat/ChatWorkspace.tsx')
  await page.show(page.h(ChatWorkspace, { rooms: [{ id: 'a' }], selectedRoomId: 'a', wide: false, showConversation: true, onSelectRoom() {}, onRetry() {} }, page.h('textarea', { id: 'box' })))
  const keyboard = offset => { view.height = 450; view.offsetTop = offset; view.dispatchEvent(new win.Event('resize')) }
  const open = () => page.doc.documentElement.classList.contains('chat-keyboard-open')
  const box = page.doc.getElementById('box')

  keyboard(300)
  assert.equal(open(), true)
  assert.equal(scrolls.length, 0, 'nobody is typing here')
  box.focus()
  const frame = box.closest('[style*="--chat-available-height"]')
  frame.getBoundingClientRect = () => ({ top: -view.offsetTop })
  keyboard(300)
  assert.equal(frame.style.getPropertyValue('--chat-available-height'), '450px', 'measured again once the page is back, or the box is behind the keyboard')
  assert.deepEqual(plain(scrolls), [{ top: 0, left: 0, behavior: 'instant' }], 'at once: the page scrolls smoothly otherwise')
  keyboard(0)
  view.scale = 2; keyboard(300); view.scale = 1
  native.on = true; keyboard(300); native.on = false
  assert.equal(scrolls.length, 1, 'only when the page was moved, by a keyboard, in a browser')
  // Moved again for another field with the keyboard already up: no resize comes.
  box.blur(); view.offsetTop = 300; box.focus()
  await until(() => scrolls.length === 2, 'the page is put back after the field is chosen')

  // Turned on its side with the keyboard away.
  box.blur()
  size(844, 390); view.height = 390; view.offsetTop = 0
  view.dispatchEvent(new win.Event('resize'))
  assert.equal(open(), false, 'the tab bar stays')
  view.height = 180; view.dispatchEvent(new win.Event('resize'))
  assert.equal(open(), true, 'a keyboard is still seen')
})

test('a phone held sideways keeps 16px fields, so the page does not zoom; tablets and desktops are as before', () => {
  const css = fs.readFileSync('app/globals.css', 'utf8')
  assert.match(css, /@media \(max-width: 768px\), \(pointer: coarse\) and \(max-height: 500px\) \{\s*input,\s*select,\s*textarea \{[^}]*font-size: max\(16px, 1rem\) !important;/)
})
