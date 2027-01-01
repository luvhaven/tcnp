const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const file = path.join(__dirname, '..', 'app', 'fonts', 'route.woff2')

test('the app font is one small variable woff2', () => {
  const font = fs.readFileSync(file)
  assert.equal(font.toString('latin1', 0, 4), 'wOF2')
  // Every officer downloads this on a phone, often on a weak signal.
  assert.ok(font.length < 60 * 1024, `${font.length} bytes is too large`)
})

test('the font keeps the licence of the typeface it was changed from', () => {
  const licence = fs.readFileSync(path.join(__dirname, '..', 'app', 'fonts', 'route-OFL.txt'), 'utf8')
  assert.match(licence, /SIL Open Font License, Version 1\.1/)
  assert.match(licence, /changed from Overpass/)
})
