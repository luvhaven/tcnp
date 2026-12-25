const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const plain = value => JSON.parse(JSON.stringify(value))

/** Loads a source file and everything it imports from the app, with `imports` standing in for the rest. */
function loader(imports = {}, globals = {}) {
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: mod, exports: mod.exports, console, URL, ...globals,
      require: name => name in imports ? imports[name] : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : require(name),
    })
    cache.set(file, mod.exports)
    return mod.exports
  }
  return load
}
const music = loader()('lib/music-ministers.ts')

test('the mark is asked for, and the page still works on a database without it', async () => {
  assert.equal(music.papaColumns(true), `${music.papaColumns(false)}, is_music_minister`)
  assert.doesNotMatch(music.papaColumns(true), /passport/)
  const run = answers => { const asked = []; return [asked, hasMark => { asked.push(hasMark); return Promise.resolve(answers[asked.length - 1]) }] }

  const [once, ready] = run([{ data: ['a'], error: null }])
  assert.deepEqual((await music.withMusicMinisterMark(ready)).data, ['a']); assert.deepEqual(once, [true])

  for (const error of [{ code: '42703', message: 'column papas.is_music_minister does not exist' }, { code: 'PGRST204', message: "Could not find the 'is_music_minister' column of 'papas' in the schema cache" }]) {
    const [twice, before] = run([{ data: null, error }, { data: ['b'], error: null }])
    assert.deepEqual((await music.withMusicMinisterMark(before)).data, ['b']); assert.deepEqual(twice, [true, false])
  }
  // Any other refusal is the answer: nothing is tried again.
  for (const error of [{ code: '42703', message: 'column papas.other does not exist' }, { code: '42501', message: 'is_music_minister: permission denied' }]) {
    const [asked, refused] = run([{ data: null, error }])
    assert.equal((await music.withMusicMinisterMark(refused)).error, error); assert.deepEqual(asked, [true])
  }
})

async function mount(t, build, imports = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), h = React.createElement
  const tag = name => ({ children, pending, variant, size, asChild, ...props }) => h(name, { ...props, disabled: props.disabled || pending }, children)
  const pass = ({ children }) => h(React.Fragment, null, children)
  const load = loader({
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') },
    '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(name => [name, pass])), Dialog: ({ open, children }) => open ? h('div', { role: 'dialog' }, children) : null },
    ...imports,
  }, { document: dom.window.document, window: dom.window })
  const root = createRoot(dom.window.document.getElementById('root'))
  const show = async element => act(async () => root.render(element))
  t.after(async () => {
    await act(async () => root.unmount()); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  await show(build(h, load))
  const doc = dom.window.document
  const find = label => [...doc.querySelectorAll('button, input, textarea, select')].find(node => (node.getAttribute('aria-label') ?? node.textContent.trim()) === label)
  return {
    doc, h, load, show, find, text: () => doc.body.textContent,
    click: async label => { assert.ok(find(label), label); await act(async () => find(label).click()) },
    set: async (node, value) => act(async () => {
      const type = { INPUT: 'HTMLInputElement', TEXTAREA: 'HTMLTextAreaElement', SELECT: 'HTMLSelectElement' }[node.tagName]
      Object.getOwnPropertyDescriptor(dom.window[type].prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    }),
    submit: async () => act(async () => doc.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))),
  }
}

test('several journeys for one Papa are told apart by where they go', { skip: !JSDOM }, async t => {
  const journey = (id, papa_id, full_name, origin, destination) => ({ id, papa_id, status: 'planned', origin, destination, papas: { full_name, title: 'Pastor' }, duty_officers: [] })
  const page = await mount(t, (h, load) => h(load('components/operations/MissionStrip.tsx').default, {
    selectedId: 'a', onSelect() {}, currentUserId: 'me',
    journeys: [journey('a', 'grace', 'Grace', 'Eagle Square', 'Nest'), journey('b', 'grace', 'Grace', 'Nest', 'Theatre'), journey('c', 'john', 'John', 'Nest', 'Eagle Square')],
  }))
  const chips = [...page.doc.querySelectorAll('[role=tab]')].map(node => node.textContent)
  assert.match(chips[0], /Grace.*Eagle Square → Nest/); assert.match(chips[1], /Grace.*Nest → Theatre/)
  assert.doesNotMatch(chips[2], /→/, 'one journey needs no route')
})

test('finishing at Eagle Square: the officer is told what each answer leads to', { skip: !JSDOM }, async t => {
  const sent = []
  const dialog = (h, load, papaName) => h(load('components/operations/DutyCompletionDialog.tsx').DutyCompletionDialog, {
    open: true, onOpenChange() {}, papaName, hasPapa: true, reasons: load('lib/duty-workflow.ts').dutyCompletionReasons({ destination: 'Eagle Square' }), onConfirm: async reason => { sent.push(reason); return false },
  })
  const page = await mount(t, (h, load) => dialog(h, load, 'Pastor Grace'))
  const choose = async index => { await require('react').act(async () => page.doc.querySelectorAll('input[type=radio]')[index].click()) }
  assert.deepEqual([...page.doc.querySelectorAll('input[type=radio]')].map(node => node.value), ['flight_departed', 'flight_onward'])
  assert.equal(page.find('Complete duty').disabled, true)
  await choose(0); assert.match(page.text(), /plane does not have to take off first.*write the post-op report/)
  await choose(1); assert.match(page.text(), /still with us, so the post-op report waits/)
  assert.equal(page.find('Complete duty').disabled, true, 'still to be confirmed in person')
  await require('react').act(async () => page.doc.querySelector('input[type=checkbox]').click())
  await page.click('Complete duty')
  assert.deepEqual(sent, ['flight_onward'])
})

test('an older database is never told his operation ended when the officer said he is still with us', () => {
  const hook = read('hooks/useJourneyStatus.ts')
  assert.match(hook, /if \(reason === 'flight_onward' && err\?\.code === '22023'\) \{[\s\S]{0,260}not switched on yet[\s\S]{0,80}return\n/)
})
