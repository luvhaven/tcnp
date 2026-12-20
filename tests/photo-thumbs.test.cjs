const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

// Officer, Papa, driver, VIP and room photos are saved the light way chat
// photos are, and officer and Papa photos get a small copy for lists.

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, mocks = {}, globals = {}) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports, require: id => { if (id in mocks) return mocks[id]; throw new Error(`Unexpected import ${id}`) }, Object, Array, Number, Math, String, RegExp, Boolean, Set, Map, Date, Promise, ...globals })
  return loaded.exports
}
const thumbs = load('lib/photo-thumb.ts')
const KB = 1024
const plain = value => JSON.parse(JSON.stringify(value))

test('the name of a photo says whether it has a small copy', () => {
  assert.equal(thumbs.photoName('u1/headshot-5', 'webp', true), 'u1/headshot-5-t.webp')
  assert.equal(thumbs.photoName('u1/headshot-5', 'jpg', false), 'u1/headshot-5.jpg')
  assert.equal(thumbs.photoThumbName('u1/headshot-5'), 'u1/headshot-5-t.thumb')
  // A path or a public link, in any of the three types a photo is stored as.
  assert.equal(thumbs.photoThumbOf('papas/p1-9-t.jpg'), 'papas/p1-9-t.thumb')
  assert.equal(thumbs.photoThumbOf('https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5-t.webp'), 'https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5-t.thumb')
  // Photos saved before small copies existed, and anything that is not a photo name, have none.
  for (const plain of ['https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5.jpg', 'papas/p1-9.webp', 'u1/portrait-t.gif', 'u1/x-t.thumb', 'u1/x-t.jpg?v=2', '', null, undefined]) {
    assert.equal(thumbs.photoThumbOf(plain), null, String(plain))
  }
  assert.deepEqual(JSON.parse(JSON.stringify(thumbs.PHOTO_THUMB)), { maxSide: 192, quality: 0.75 })
})

test('a list image shows the small copy and falls back to the photo once', () => {
  const full = 'https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5-t.webp'
  const props = thumbs.thumbImgProps(full)
  assert.equal(props.src, full.replace('-t.webp', '-t.thumb'))
  const img = { src: props.src, getAttribute: () => img.src }
  props.onError({ currentTarget: img })
  assert.equal(img.src, full, 'the small copy failed: the photo itself is shown')
  props.onError({ currentTarget: img })
  assert.equal(img.src, full, 'the photo failing is not retried in a loop')
  // An older photo is shown as it always was, with nothing to fall back from.
  const old = thumbs.thumbImgProps('https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5.jpg')
  assert.equal(old.src, 'https://x.supabase.co/storage/v1/object/public/avatars/u1/headshot-5.jpg')
  assert.equal(old.onError, undefined)
})

// The browser side: a stand-in decoder and canvas.
function uploader({ bitmap = { width: 512, height: 512 }, thumbSize = 6 * KB, thumbFails = false } = {}) {
  const puts = []
  const lib = load('lib/photo-thumb-upload.ts', {
    '@/lib/headshot-image': {
      drawScaled: (source, width, height, maxSide, background) => ({ width: maxSide, background }),
      encodeCanvas: async (canvas, quality, type) => ({ type, quality, size: thumbSize }),
    },
    '@/lib/photo-thumb': thumbs,
    '@/lib/photo-upload': { photoExtension: file => file.type === 'image/webp' ? 'webp' : 'jpg' },
  }, {
    document: {},
    createImageBitmap: bitmap ? async () => ({ ...bitmap, close() {} }) : async () => { throw new Error('cannot decode') },
  })
  const put = async (path, file) => { puts.push({ path, type: file.type }); return { error: thumbFails && path.endsWith('.thumb') ? { message: 'refused' } : null } }
  return { lib, puts, put }
}

test('the small copy is stored first, and the photo is named for whether that worked', async () => {
  const photo = { type: 'image/webp', size: 40 * KB }
  const ok = uploader()
  assert.deepEqual(plain(await ok.lib.uploadPhotoWithThumb(ok.put, 'u1/headshot-5', photo)), { path: 'u1/headshot-5-t.webp', error: null })
  assert.deepEqual(ok.puts, [{ path: 'u1/headshot-5-t.thumb', type: 'image/webp' }, { path: 'u1/headshot-5-t.webp', type: 'image/webp' }])

  // The small copy was refused: the photo is still saved, under a plain name.
  const refused = uploader({ thumbFails: true })
  assert.deepEqual(plain(await refused.lib.uploadPhotoWithThumb(refused.put, 'u1/headshot-5', photo)), { path: 'u1/headshot-5.webp', error: null })

  // No small copy is made when the photo cannot be decoded, is already small, or the copy saves little.
  for (const none of [uploader({ bitmap: null }), uploader({ bitmap: { width: 160, height: 120 } }), uploader({ thumbSize: 35 * KB })]) {
    assert.deepEqual(plain(await none.lib.uploadPhotoWithThumb(none.put, 'u1/headshot-5', { type: 'image/jpeg', size: 40 * KB })), { path: 'u1/headshot-5.jpg', error: null })
    assert.deepEqual(none.puts.map(item => item.path), ['u1/headshot-5.jpg'])
  }

  // 192 pixels, on white, as a WebP where the browser can.
  const made = await ok.lib.makePhotoThumb(photo)
  assert.deepEqual([made.type, made.quality], ['image/webp', 0.75])
})

test('every photo upload is saved the light way', () => {
  const upload = read('lib/photo-upload.ts')
  const literal = /export const LIGHT_PHOTO = (\{[^}]+\}) as const/.exec(upload)
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal[1]})`))), { quality: 0.82, format: 'webp', keepBytes: 400 * KB, keepSmallerOriginal: true })

  // VIP and room photos: the shared shrinker, with the light settings.
  assert.match(read('components/theatre/VIPManagementPanel.tsx'), /preparePhotoForUpload\(file, \{ maxSide: 1600, maxBytes: 5 \* 1024 \* 1024, \.\.\.LIGHT_PHOTO \}\)/)
  assert.match(read('components/nests/RoomOperations.tsx'), /preparePhotoForUpload\(itemPhoto, \{ maxSide: 1600, maxBytes: UPLOAD_RULES\.roomPhoto\.maxBytes, \.\.\.LIGHT_PHOTO \}\)/)
  // Officer and driver photos: named and typed for what the browser made, never a fixed ".jpg".
  const officers = read('app/(dashboard)/officers/OfficersClient.tsx')
  assert.match(officers, /photoToBlob\(file, 1024, LIGHT_PHOTO\.quality, 'image\/webp'\)/)
  assert.match(officers, /uploadPhotoWithThumb\(put, crypto\.randomUUID\(\), photo\)/)
  const driver = read('components/tango/DriverProfileDialog.tsx')
  assert.match(driver, /photoToBlob\(file, 800, LIGHT_PHOTO\.quality, "image\/webp"\)/)
  assert.match(driver, /\$\{crypto\.randomUUID\(\)\}\.\$\{photoExtension\(photo\)\}/)
  assert.match(driver, /contentType: photo\.type/)
  // Headshots and Papa photos: the cropper saves at 82%, WebP where it can.
  const cropper = read('components/profile/HeadshotCropDialog.tsx')
  assert.match(cropper, /encodeCanvas\(saved, 0\.82, "image\/webp"\)/)
  assert.doesNotMatch(cropper, /canvasToBlob\(canvas, "image\/jpeg", 0\.92\)/)
  assert.match(read('app/(dashboard)/profile/page.tsx'), /uploadPhotoWithThumb\(put, `\$\{currentUser\.id\}\/headshot-\$\{Date\.now\(\)\}`, blob\)/)
})

test('the cropper halves a large framed area in steps and always saves the size asked for', () => {
  const cropper = read('components/profile/HeadshotCropDialog.tsx')
  const side = (framed, output) => output * 2 ** Math.min(3, Math.max(0, Math.floor(Math.log2(framed / output))))
  assert.match(cropper, /const firstSide = outputSize \* 2 \*\* Math\.min\(3, Math\.max\(0, Math\.floor\(Math\.log2\(framedSide \/ outputSize\)\)\)\)/)
  assert.equal(side(900, 800), 800, 'close to the saved size: drawn once')
  assert.equal(side(400, 512), 512, 'a small framed area is drawn once')
  assert.equal(side(3000, 512), 2048, 'a 3000 px face: drawn at 2048, then halved twice')
  assert.equal(side(12000, 512), 4096, 'never more than eight times the saved size')
  assert.match(cropper, /const saved = firstSide === outputSize \? canvas : drawScaled\(canvas, firstSide, firstSide, outputSize\)/)
})

test('lists show small copies; large portraits and the Papa route keep them in step', () => {
  const avatar = read('components/ui/avatar.tsx')
  assert.match(avatar, /const thumb = typeof src === "string" && src && !full \? thumbImgProps\(src\) : null/)
  assert.match(avatar, /src=\{thumb \? thumb\.src : src\}/)
  // The two large portraits ask for the photo itself.
  assert.match(read('app/(dashboard)/profile/page.tsx'), /<AvatarImage src=\{photoUrl\} full /)
  assert.match(read('components/officers/OfficerProfileDialog.tsx'), /<AvatarImage src=\{mergedOfficer\.photo_url\} full /)
  assert.match(read('app/(dashboard)/papas/PapasClient.tsx'), /<img \{\.\.\.thumbImgProps\(papa\.profile_photo_url\)\} alt=""/)

  // The Papa photo passes through a function: the small copy travels with it.
  assert.match(read('components/papas/PapaPhotoStep.tsx'), /if \(thumb\) body\.append\('thumb', new File\(\[thumb\], 'papa-photo\.thumb', \{ type: thumb\.type \}\)\)/)
  const route = read('app/api/papas/[id]/photo/route.ts')
  assert.match(route, /thumb instanceof File && thumb\.size > 0 && thumb\.size <= 200 \* 1024 && \/\^image\\\/\(jpeg\|webp\)\$\/\.test\(thumb\.type\)/)
  assert.ok(route.indexOf('.upload(photoThumbName(base), thumb') < route.indexOf('const path = photoName(base, ext, hasThumb)'), 'the small copy is stored before the photo is named')
  // Replacing or removing a Papa photo removes its small copy too.
  assert.equal(route.match(/\.remove\(withThumb\(/g).length, 3)
  assert.doesNotMatch(route, /\.remove\(\[/)
})
