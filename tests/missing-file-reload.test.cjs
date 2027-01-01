// An app left open across an update asks for files that are gone. It reloads
// itself once, and never in a loop or over something the officer has open.
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModule, screen, skip } = require('./command-dom.cjs')

const lib = loadModule('lib/missing-file.ts')
const chunk = Object.assign(new Error('Loading chunk 4821 failed.\n(error: https://tcnp.example/_next/static/chunks/4821.js)'), { name: 'ChunkLoadError' })

test('a file that could not be downloaded is told apart from any other crash', () => {
  for (const error of [
    chunk,
    Object.assign(new Error('Loading CSS chunk 12 failed.'), { code: 'CSS_CHUNK_LOAD_FAILED' }),
    new Error('Loading chunk app/(dashboard)/journeys/page failed.'),
    new TypeError('Failed to fetch dynamically imported module: https://tcnp.example/a.js'),
    new TypeError('error loading dynamically imported module: https://tcnp.example/a.js'),
    new TypeError('Importing a module script failed.'),
  ]) assert.equal(lib.isMissingFileError(error), true, error.message)
  for (const error of [new TypeError('Failed to fetch'), new Error("Cannot read properties of undefined (reading 'id')"), null, undefined, 'Loading chunk', 7, {}]) {
    assert.equal(lib.isMissingFileError(error), false, String(error))
  }
})

const pageWith = ({ onLine = true, dialog = null, storage = new Map() } = {}) => ({
  navigator: { onLine }, document: { querySelector: () => dialog },
  sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value) } },
})

test('it reloads itself once, then leaves it to the person for five minutes', () => {
  const page = pageWith(), start = Date.parse('2026-12-31T09:00:00Z')
  assert.equal(lib.mayReloadItself(page, start), true)
  assert.equal(lib.noteReload(page, start), true)
  assert.equal(lib.mayReloadItself(page, start + 4 * 60_000), false)
  assert.equal(lib.mayReloadItself(page, start + 6 * 60_000), true, 'a later update is handled too')
})

test('it never reloads with no connection, over an open dialog, or when it could not stop a loop', () => {
  assert.equal(lib.mayReloadItself(pageWith({ onLine: false })), false)
  assert.equal(lib.mayReloadItself(pageWith({ dialog: {} })), false)
  const blocked = { ...pageWith(), sessionStorage: { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } } }
  assert.equal(lib.mayReloadItself(blocked), false)
  assert.equal(lib.noteReload(blocked), false)
})

async function openError(t, error, { before = () => {} } = {}) {
  const reloads = [], retries = []
  const page = await screen(t, { user: { id: 'me' }, answer: () => ({ data: [], error: null }), mocks: { '@/lib/missing-file': { ...lib, reloadPage: () => { reloads.push(1) } } } })
  const quiet = console.error
  console.error = () => {}
  t.after(() => { console.error = quiet })
  before(page.window)
  await page.show('app/(dashboard)/error.tsx', { error, retry: () => { retries.push(1) } })
  /** Waits for the result, not for a number of milliseconds. */
  const until = async done => { for (let i = 0; i < 400 && !done(); i++) await page.act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) }) }
  return { page, reloads, retries, until }
}

test('a page whose file is gone says so and reloads by itself', { skip }, async t => {
  const { page, reloads, until } = await openError(t, chunk)
  assert.match(page.text(), /Loading the latest TCNP/)
  assert.match(page.text(), /Reports saved on this phone are kept/)
  await until(() => reloads.length > 0)
  assert.equal(reloads.length, 1)
  assert.equal(lib.mayReloadItself(page.window), false, 'the reload is remembered')
})

test('if the reload did not help, the button reloads at once instead of asking for the same file', { skip }, async t => {
  const { page, reloads, retries } = await openError(t, chunk, { before: window => lib.noteReload(window) })
  assert.match(page.text(), /This page needs a reload/)
  await page.click(page.button('Reload page'))
  assert.deepEqual([reloads.length, retries.length], [1, 0])
})

test('any other crash is unchanged: try again first, and nothing reloads by itself', { skip }, async t => {
  const { page, reloads, retries } = await openError(t, new Error('boom'))
  assert.match(page.text(), /This page did not load/)
  await page.click(page.button('Try again'))
  assert.deepEqual([reloads.length, retries.length], [0, 1])
  // A try that failed turns the same button into a reload.
  assert.ok(page.has('Reload page'))
})
