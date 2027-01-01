const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function loadTs(file) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, Math })
  return mod.exports
}

const VIEWPORT = 288

test('a tall photo starts on its top edge, a wide or square one starts centred', () => {
  const { initialPan, maxPan } = loadTs('lib/headshot-framing.ts')
  // A standing photo, 900 x 1600, fitted by its width: 512 screen pixels tall.
  const tall = { w: 900, h: 1600 }
  const scale = VIEWPORT / 900
  const start = initialPan(tall, scale, VIEWPORT)
  assert.equal(start.x, 0)
  assert.equal(start.y, maxPan(tall, scale, VIEWPORT).y)
  // The photo's top edge sits on the window's top edge.
  const top = VIEWPORT / 2 - (tall.h * scale) / 2 + start.y
  assert.ok(Math.abs(top) < 1e-9, `top edge at ${top}`)

  assert.deepEqual({ ...initialPan({ w: 1600, h: 900 }, VIEWPORT / 900, VIEWPORT) }, { x: 0, y: 0 })
  assert.deepEqual({ ...initialPan({ w: 800, h: 800 }, VIEWPORT / 800, VIEWPORT) }, { x: 0, y: 0 })
})

test('the photo can never be dragged far enough to leave a gap in the frame', () => {
  const { clampPan } = loadTs('lib/headshot-framing.ts')
  const photo = { w: 900, h: 1600 }
  const scale = VIEWPORT / 900
  assert.deepEqual({ ...clampPan({ x: 500, y: 9999 }, photo, scale, VIEWPORT) }, { x: 0, y: 112 })
  assert.deepEqual({ ...clampPan({ x: -500, y: -9999 }, photo, scale, VIEWPORT) }, { x: -0, y: -112 })
  // Zoomed to twice the size there is room to move sideways too.
  assert.deepEqual({ ...clampPan({ x: 500, y: 0 }, photo, scale * 2, VIEWPORT) }, { x: 144, y: 0 })
})

test('every Papa photo is framed before it is saved, and a saved one can be framed again', () => {
  const step = fs.readFileSync('components/papas/PapaPhotoStep.tsx', 'utf8')
  assert.match(step, /<HeadshotCropDialog[\s\S]*shape="square"[\s\S]*outputSize=\{PAPA_PHOTO_SIZE\}/)
  assert.match(step, /onCropped=\{\(blob\) => void upload\(blob\)\}/)
  assert.match(step, /Adjust framing/)
  const reframe = step.split('const reframeSaved = async')[1].split('const upload = async')[0]
  assert.match(reframe, /await fetch\(photoUrl\)/)
  assert.match(reframe, /setFraming\(new File\(\[blob\]/)
})

test('photos saved before framing existed show their top, where the head is', () => {
  for (const file of [
    'app/(dashboard)/papas/PapasClient.tsx',
    'components/papas/PapaDetailsView.tsx',
    'components/papas/PapaBriefingCard.tsx',
    'components/papas/PapaPhotoStep.tsx',
  ]) {
    const source = fs.readFileSync(file, 'utf8')
    const images = source.match(/<img\b[\s\S]*?\/>/g).filter(tag => /profile_photo_url|photoUrl/.test(tag))
    assert.ok(images.length > 0, `${file} shows a Papa photo`)
    for (const tag of images) assert.match(tag, /object-cover object-top/, `${file}: ${tag}`)
  }
  const den = fs.readFileSync('components/den/DenGuests.tsx', 'utf8')
  const avatars = den.match(/<AvatarImage src=\{guest\.profile_photo_url\}[^>]*\/>/g)
  assert.equal(avatars.length, 2)
  for (const tag of avatars) assert.match(tag, /className="object-top"/)
})

test('only the top dialog answers Escape and Tab, so closing the cropper leaves the Papa open', () => {
  const dialog = fs.readFileSync('components/ui/dialog.tsx', 'utf8')
  assert.match(dialog, /const openDialogs: object\[\] = \[\]/)
  assert.match(dialog, /openDialogs\.push\(self\)/)
  const handler = dialog.split('const onKeyDown = (event: KeyboardEvent) => {')[1]
  assert.ok(handler.indexOf('openDialogs[openDialogs.length - 1] !== self') < handler.indexOf('event.key === "Escape"'))
  assert.match(dialog, /openDialogs\.splice\(at, 1\)/)
})

const path = require('node:path')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('Papa photo: pick, frame, save; then adjust the saved photo; Escape closes only the cropper', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'MutationObserver', 'Event', 'KeyboardEvent', 'MouseEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : name === 'window' ? dom.window : dom.window[name] })
  }
  // jsdom has no canvas: record what the cropper draws and hand back a JPEG.
  const drawn = []
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage(...args) { drawn.push(args.slice(1)) } })
  dom.window.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new dom.window.Blob(['framed-jpeg'], { type: 'image/jpeg' })) }

  const requests = []
  const toasts = []
  const fetchStub = async (url, init = {}) => {
    requests.push({ url, init })
    if (init.method === 'POST') return { ok: true, status: 200, json: async () => ({ profile_photo_url: 'https://files.example/papas/p1-2.jpg' }) }
    return { ok: true, status: 200, blob: async () => new dom.window.Blob(['saved'], { type: 'image/jpeg' }) }
  }

  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')
  const cache = new Map()
  const stubs = {
    '@/lib/notify': { notifyError() {}, UserFacingError: Error },
    '@/lib/utils': { cn: require('clsx').clsx },
    '@/lib/photo-upload': { PHOTO_TOO_LARGE_MESSAGE: 'too large', photoExtension: file => file.type === 'image/webp' ? 'webp' : 'jpg' },
    // jsdom cannot decode a photo, so no small copy is made here.
    '@/lib/photo-thumb-upload': { makePhotoThumb: async () => null },
    sonner: { toast: { success: m => toasts.push(m), error: m => toasts.push(m) } },
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInNewContext(source, {
      module: mod, exports: mod.exports, console, Promise, setTimeout, clearTimeout, Math, Date,
      document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
      File: dom.window.File, Blob: dom.window.Blob, FormData: dom.window.FormData, fetch: fetchStub,
      URL: { createObjectURL: () => 'blob:photo', revokeObjectURL() {} },
      require(name) {
        if (stubs[name]) return stubs[name]
        if (name.startsWith('@/components/')) return load(`${name.slice(2)}.tsx`)
        if (name.startsWith('@/lib/')) return load(`${name.slice(2)}.ts`)
        return require(name)
      },
    })
    return mod.exports
  }
  const PapaPhotoStep = load('components/papas/PapaPhotoStep.tsx').default
  const { Dialog, DialogContent } = load('components/ui/dialog.tsx')

  const uploaded = []
  let papaDialogClosed = 0
  const root = createRoot(dom.window.document.getElementById('root'))
  await act(async () => root.render(
    React.createElement(Dialog, { open: true, onOpenChange: () => { papaDialogClosed++ } },
      React.createElement(DialogContent, null,
        React.createElement(PapaPhotoStep, { papa: { id: 'p1', full_name: 'Ada Obi', profile_photo_url: null }, onUploaded: url => uploaded.push(url), onDone() {} })))))
  t.after(async () => {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  })

  const doc = dom.window.document
  const cropImage = () => doc.querySelector('img[alt="Crop preview"]')
  const button = label => [...doc.querySelectorAll('button')].find(b => b.textContent.toLowerCase().includes(label.toLowerCase()))
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
  async function openInCropper(w, h) {
    Object.defineProperty(cropImage(), 'naturalWidth', { configurable: true, value: w })
    Object.defineProperty(cropImage(), 'naturalHeight', { configurable: true, value: h })
    await act(async () => { cropImage().dispatchEvent(new dom.window.Event('load')) })
    await settle()
  }

  // Pick a full-length photo: nothing is sent yet, the cropper opens instead.
  assert.equal(button('Adjust framing'), undefined, 'nothing to adjust before a photo exists')
  const input = doc.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { configurable: true, value: [new dom.window.File(['raw'], 'IMG_0042.HEIC', { type: 'image/heic' })] })
  await act(async () => { input.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  assert.equal(requests.length, 0, 'the picked file is not uploaded as it is')
  assert.ok(cropImage(), 'the cropper opens on the picked photo')
  assert.match(doc.body.textContent, /Frame the face/)

  await openInCropper(900, 1600)
  await act(async () => button('Use photo').click())
  await settle()
  assert.deepEqual(drawn[drawn.length - 1].map(Math.round), [0, 0, 900, 900, 0, 0, 800, 800], 'the top of the photo, saved at 800 x 800')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/api/papas/p1/photo')
  const sent = requests[0].init.body.get('file')
  assert.equal(sent.type, 'image/jpeg')
  assert.equal(sent.name, 'papa-photo.jpg')
  assert.deepEqual(uploaded, ['https://files.example/papas/p1-2.jpg'])
  assert.equal(cropImage(), null, 'the cropper closes once the photo is used')

  // The saved photo can be opened again and framed differently.
  await act(async () => button('Adjust framing').click())
  await settle()
  assert.equal(requests[1].url, 'https://files.example/papas/p1-2.jpg')
  assert.ok(cropImage(), 'the saved photo opens in the cropper')

  // Escape closes the cropper and leaves the Papa's dialog open.
  await act(async () => { doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  assert.equal(cropImage(), null)
  assert.equal(papaDialogClosed, 0, 'the dialog underneath stays open')
  assert.equal(requests.length, 2, 'cancelling saves nothing')
  await act(async () => { doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  assert.equal(papaDialogClosed, 1, 'a second Escape closes the dialog underneath')
})
