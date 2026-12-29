const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

// Chat photos are kept light three ways: saved as WebP where the browser can,
// resized in steps so they stay sharp, and shown in the thread as a small copy.

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, mocks = {}, globals = {}) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports, require: id => { if (id in mocks) return mocks[id]; throw new Error(`Unexpected import ${id}`) }, Object, Array, Number, Math, String, RegExp, Boolean, Set, Map, Date, Promise, ...globals })
  return loaded.exports
}
class UserFacingError extends Error {}
const KB = 1024

// A stand-in browser: canvases record what is drawn on them, and `encodes`
// says which types this browser can save (Safari cannot save WebP: it hands
// back a PNG instead).
function browser({ webp = true, sizes = {} } = {}) {
  const canvases = []
  const document = {
    createElement: () => {
      const canvas = { width: 0, height: 0, fills: [], draws: [] }
      const ctx = {
        fillStyle: null,
        fillRect: (...args) => canvas.fills.push({ style: ctx.fillStyle, args }),
        drawImage: (source, ...args) => canvas.draws.push({ source, args, smoothing: ctx.imageSmoothingQuality }),
      }
      canvas.getContext = () => ctx
      canvas.toBlob = (done, type, quality) => {
        const made = type === 'image/webp' && !webp ? 'image/png' : type
        done({ type: made, quality, size: sizes[made] ?? 100 * KB })
      }
      canvases.push(canvas)
      return canvas
    },
  }
  const lib = load('lib/headshot-image.ts', { '@/lib/notify': { UserFacingError } }, { document })
  return { lib, canvases, document }
}

test('a large photo is halved in steps, never enlarged, and painted white only once', () => {
  const big = browser()
  const photo = { name: 'camera' }
  const out = big.lib.drawScaled(photo, 4000, 3000, 1600, '#ffffff')
  // 4000 wide is more than twice 1600: one halving, then the last step.
  assert.deepEqual(big.canvases.map(canvas => [canvas.width, canvas.height]), [[0, 1500], [1600, 1200]])
  assert.equal(out, big.canvases[1])
  assert.deepEqual(big.canvases[0].draws[0].args, [0, 0, 2000, 1500])
  assert.equal(big.canvases[0].draws[0].source, photo)
  assert.equal(big.canvases[1].draws[0].source, big.canvases[0], 'the last step draws from the halved copy')
  assert.equal(big.canvases[0].draws[0].smoothing, 'high')
  // White goes under the photo itself; the halved copy is already solid.
  assert.deepEqual(big.canvases[0].fills, [{ style: '#ffffff', args: [0, 0, 2000, 1500] }])
  assert.deepEqual(big.canvases[1].fills, [])
  // The halved copy's memory is handed back as soon as it has been used.
  assert.equal(big.canvases[0].width, 0)

  // A 12-megapixel photo down to the thread size: three steps.
  const thumb = browser()
  thumb.lib.drawScaled(photo, 4000, 3000, 640)
  assert.deepEqual(thumb.canvases.map(canvas => canvas.draws[0].args.slice(2)), [[2000, 1500], [1000, 750], [640, 480]])

  // Less than twice the size wanted: one step. Already small: left at its own size.
  const near = browser()
  near.lib.drawScaled(photo, 3000, 1500, 1600)
  assert.deepEqual(near.canvases.map(canvas => [canvas.width, canvas.height]), [[1600, 800]])
  const small = browser()
  small.lib.drawScaled(photo, 800, 600, 1600)
  assert.deepEqual(small.canvases.map(canvas => [canvas.width, canvas.height]), [[800, 600]])
})

test('a photo is saved as WebP where the browser can, and as a JPEG where it cannot', async () => {
  const chrome = browser({ webp: true })
  const canvas = chrome.document.createElement('canvas')
  assert.equal((await chrome.lib.encodeCanvas(canvas, 0.82, 'image/webp')).type, 'image/webp')
  // Safari answers with a PNG, several times larger: it is thrown away for a JPEG.
  const safari = browser({ webp: false })
  const made = await safari.lib.encodeCanvas(safari.document.createElement('canvas'), 0.82, 'image/webp')
  assert.equal(made.type, 'image/jpeg')
  assert.equal(made.quality, 0.82)
  // Nothing asked for: a JPEG, as every other upload in the app gets.
  assert.equal((await chrome.lib.encodeCanvas(canvas, 0.9)).type, 'image/jpeg')
  assert.equal((await chrome.lib.encodeCanvas(canvas)).quality, 0.92)
})

test('the prepared chat photo is named and typed for what the browser made', async () => {
  class FakeFile { constructor(parts, name, options = {}) { this.name = name; this.type = options.type || ''; this.size = parts[0]?.size ?? 0 } }
  const prepare = made => load('lib/photo-upload.ts', {
    '@/lib/headshot-image': {
      canvasToBlob: async () => null, drawScaled: () => null, encodeCanvas: async () => null,
      looksLikeImage: () => true, PHOTO_CANNOT_OPEN_MESSAGE: 'cannot open',
      photoToJpeg: async () => ({ type: 'image/jpeg', size: 300 * KB }),
      photoToBlob: async () => ({ type: made, size: 200 * KB }),
    },
    '@/lib/notify': { UserFacingError },
  }, { File: FakeFile }).preparePhotoForUpload
  const camera = { name: 'IMG_0042.HEIC', type: 'image/heic', size: 6000 * KB }

  const webp = await prepare('image/webp')(camera, { format: 'webp' })
  assert.deepEqual([webp.type, webp.name, webp.size], ['image/webp', 'IMG_0042.webp', 200 * KB])
  const jpeg = await prepare('image/jpeg')(camera, { format: 'webp' })
  assert.deepEqual([jpeg.type, jpeg.name], ['image/jpeg', 'IMG_0042.jpg'])
  // No format named (Papa, room and VIP photos): always a JPEG.
  const other = await prepare('image/webp')(camera)
  assert.deepEqual([other.type, other.name, other.size], ['image/jpeg', 'IMG_0042.jpg', 300 * KB])
})

test('the small copy sits beside the photo, in a place the storage rules already allow', () => {
  const utils = load('lib/utils.ts', { clsx: { clsx: () => '' }, 'tailwind-merge': { extendTailwindMerge: () => value => value } })
  const photos = load('lib/chat-photos.ts', { '@/lib/utils': utils })
  const me = '11111111-1111-4111-8111-111111111111', message = '22222222-2222-4222-8222-222222222222', program = '33333333-3333-4333-8333-333333333333'
  assert.equal(photos.chatPhotoThumbPath(`swift/${me}/${message}.webp`), `swift/${me}/${message}.thumb`)
  assert.equal(photos.chatPhotoThumbPath(`program/${program}/${me}/${message}.jpg`), `program/${program}/${me}/${message}.thumb`)
  // The message still names only the photo: four keys, which is all the database accepts.
  assert.match(read('hooks/useChatConversation.ts'), /attachments: \[\{ type: 'image', path: draft\.photo\.path, width: draft\.photo\.width, height: draft\.photo\.height \}\]/)
  // The storage rules look at the folders only, so no database change is needed.
  const rules = read('supabase/migrations/20261220170000_program_chat_photos.sql')
  assert.match(rules, /split_part\(name, '\/', 2\) = auth\.uid\(\)::text\s+AND public\.can_post_chat_photo\(split_part\(name, '\/', 1\)\)/)
})

test('the thread shows the small copy and fetches the full photo only when it is opened', () => {
  const hook = read('hooks/useChatPhotoUrl.ts')
  const literal = /export const CHAT_PHOTO_THUMB = (\{[^}]+\}) as const/.exec(hook)
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal[1]})`))), { maxSide: 640, quality: 0.72, worthIt: 0.7 })
  // Made from the prepared photo, uploaded beside it, and never able to stop the send.
  assert.match(hook, /drawScaled\(opened\.source, opened\.width, opened\.height, CHAT_PHOTO_THUMB\.maxSide, '#ffffff'\)/)
  assert.match(hook, /if \(!blob \|\| blob\.size > file\.size \* CHAT_PHOTO_THUMB\.worthIt\) return null/)
  assert.match(hook, /staged\.thumb \? put\(thumbPath, staged\.thumb\)\.catch\(\(\) => null\) : null/)
  // Small copies are signed apart from photos, and one that does not exist is not asked for again.
  assert.match(hook, /Promise\.all\(\[sign\(paths\.filter\(path => !isThumb\(path\)\)\), sign\(paths\.filter\(isThumb\)\)\]\)/)
  assert.match(hook, /else if \(isThumb\(path\) && thumbs\.answered\) missing\.set\(path, Date\.now\(\)\)/)
  // No small copy (an older photo): the thread shows the photo itself.
  assert.match(hook, /return \{ thread: thumb === undefined \? undefined : thumb \?\? full, full, renew \}/)

  const bubble = read('components/chat/ChatPhoto.tsx')
  assert.match(bubble, /const \{ thread, full, renew \} = useChatPhotoUrls\(photo\.path\)/)
  // A small copy that fails to load falls back to the photo before anything is called broken.
  assert.match(bubble, /const url = thread === undefined \? undefined : usable\(thread\) \?\? usable\(full\)/)
  assert.match(bubble, /<img src=\{url\}[^>]*loading="lazy" decoding="async"/)
  assert.match(bubble, /<img src=\{full \|\| url \|\| undefined\}/)
})

test('a chat left open for over an hour still opens its photos', () => {
  // A link lasts an hour and is treated as old after 50 minutes.
  const hook = read('hooks/useChatPhotoUrl.ts')
  assert.match(hook, /const LINK_SECONDS = 60 \* 60\nconst REUSE_MS = 50 \* 60_000/)
  // Asking again goes through the same store: a link still good is handed back, an old one is signed anew.
  assert.match(hook, /export function useChatPhotoUrl\(path: string \| null \| undefined, turn = 0\)/)
  assert.match(hook, /\}, \[path, turn\]\)/)
  assert.match(hook, /if \(known && Date\.now\(\) - known\.at < REUSE_MS\) return Promise\.resolve\(known\.url\)/)
  assert.match(hook, /const renew = useCallback\(\(\) => setTurn\(count => count \+ 1\), \[\]\)/)

  const bubble = read('components/chat/ChatPhoto.tsx')
  // Opening the photo asks for links first, so the full photo is never fetched with one that ran out.
  assert.match(bubble, /onClick=\{event => \{ event\.stopPropagation\(\); renew\(\); setOpen\(true\) \}\}/)
  // A link that fails is remembered and new ones are asked for.
  assert.match(bubble, /onError=\{\(\) => \{ setBroken\(list => \(list\.includes\(url\) \? list : \[\.\.\.list, url\]\)\); renew\(\) \}\}/)

  // The choice the bubble makes, with every failed link remembered (not only the last one).
  const pick = (thread, full, broken) => {
    const usable = link => (link && !broken.includes(link) ? link : null)
    return thread === undefined ? undefined : usable(thread) ?? usable(full)
  }
  assert.equal(pick(undefined, undefined, []), undefined, 'still loading')
  assert.equal(pick('small-1', 'full-1', []), 'small-1')
  assert.equal(pick('small-1', 'full-1', ['small-1']), 'full-1', 'the small copy failed: the photo itself')
  // Both ran out: nothing is tried twice, so there is no loop of failing requests...
  assert.equal(pick('small-1', 'full-1', ['small-1', 'full-1']), null)
  // ...and the new links that arrive are used.
  assert.equal(pick('small-2', 'full-2', ['small-1', 'full-1']), 'small-2')
  // An older photo has no small copy: the thread link is the photo.
  assert.equal(pick('full-1', 'full-1', ['full-1']), null)
})
