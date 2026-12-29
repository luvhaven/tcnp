const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript'), postcss = require('postcss')
const scalableText = require('../scripts/postcss/scalable-text.cjs')

function load(globals) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/text-size.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: mod, exports: mod.exports, Event, ...globals })
  return mod.exports
}
/** A page with only what the preference touches. */
function page(saved, blocked = false) {
  const events = new EventTarget(), vars = {}, flags = {}
  const store = { value: saved, getItem() { if (blocked) throw Error('blocked'); return this.value }, setItem(_, value) { if (blocked) throw Error('blocked'); this.value = value } }
  return { vars, flags, store, events, globals: { localStorage: store, window: events, document: { documentElement: { style: { setProperty: (name, value) => { vars[name] = value } }, toggleAttribute: (name, on) => { flags[name] = on } } } } }
}

test('the first-paint script and the app agree on every saved value', () => {
  for (const saved of [null, '90', '100', '110', '120', '130', '140', '95', '1000', '', 'large']) {
    const at = page(saved), size = load(at.globals)
    vm.runInNewContext(size.TEXT_SIZE_BOOTSTRAP_SCRIPT, at.globals)
    assert.equal(at.vars['--text-size'], `${size.readTextSize()}%`, String(saved))
    assert.equal(at.flags['data-large-text'], size.readTextSize() > 100, String(saved))
    const first = { ...at.flags }
    size.applyTextSize(size.readTextSize())
    assert.deepEqual(at.flags, first)
  }
})

test('a change in another tab is applied on pages that have no control', () => {
  const at = page('100'), size = load(at.globals)
  vm.runInNewContext(size.TEXT_SIZE_BOOTSTRAP_SCRIPT, at.globals)
  const change = key => { const event = new Event('storage'); event.key = key; at.events.dispatchEvent(event) }
  at.store.value = '130'
  change('some-other-key')
  assert.equal(at.vars['--text-size'], '100%')
  change('tcnp-text-size')
  assert.equal(at.vars['--text-size'], '130%')
  at.store.value = null
  change(null)
  assert.equal(at.vars['--text-size'], '100%')
})

test('a device that blocks storage still gets the size until the page closes', () => {
  const at = page(null, true), size = load(at.globals)
  vm.runInNewContext(size.TEXT_SIZE_BOOTSTRAP_SCRIPT, at.globals)
  assert.equal(size.readTextSize(), 100)
  size.setTextSize(120)
  assert.equal(at.vars['--text-size'], '120%')
  assert.equal(size.readTextSize(), 120)
})

test('steps stop at both ends', () => {
  const size = load(page(null).globals)
  assert.equal(size.stepTextSize(100, 1), 110)
  assert.equal(size.stepTextSize(90, -1), 90)
  assert.equal(size.stepTextSize(130, 1), 130)
})

test('font sizes in our CSS follow the text size, and small print never shrinks', async () => {
  const run = async (css, from) => (await postcss([scalableText()]).process(css, { from })).css
  assert.equal(await run('a{font-size:15px}', 'app/globals.css'), 'a{font-size:0.9375rem}')
  assert.equal(await run('a{font-size:11px}', 'app/globals.css'), 'a{font-size:max(11px, 0.6875rem)}')
  assert.equal(await run('a{font-size:0.6875rem}', 'app/globals.css'), 'a{font-size:max(11px, 0.6875rem)}')
  for (const kept of ['0.875rem', 'max(16px, 1rem) !important', 'var(--text-size, 100%)', '1em', 'inherit']) assert.equal(await run(`a{font-size:${kept}}`, 'app/globals.css'), `a{font-size:${kept}}`)
  assert.equal(await run('a{font-size:22px}', 'C:/x/node_modules/leaflet/dist/leaflet.css'), 'a{font-size:22px}')
  assert.match(fs.readFileSync('postcss.config.mjs', 'utf8'), /scripts\/postcss\/scalable-text\.cjs/)
  assert.match(fs.readFileSync('app/globals.css', 'utf8'), /html \{[^}]*font-size: var\(--text-size, 100%\)/)
})
