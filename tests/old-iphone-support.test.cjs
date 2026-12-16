const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// The app supports Safari from iOS 15 (package.json browserslist). The build
// does not rewrite regular expressions, so syntax those phones cannot parse
// reaches them as written and stops the whole page script from loading.
function sources(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) sources(full, out)
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

test('no regular expression uses a lookbehind, which iPhones before iOS 16.4 cannot parse', () => {
  const offenders = ['app', 'components', 'hooks', 'lib', 'worker']
    .flatMap(dir => sources(dir))
    .filter(file => /\(\?<[=!]/.test(fs.readFileSync(file, 'utf8')))
  assert.deepEqual(offenders, [])
})

test('the start page is never stored on the phone, and an old stored copy is removed', () => {
  assert.match(fs.readFileSync('next.config.js', 'utf8'), /^\s*cacheStartUrl: false,$/m)
  assert.match(fs.readFileSync('worker/index.js', 'utf8'), /caches\.delete\('start-url'\)/)
})
