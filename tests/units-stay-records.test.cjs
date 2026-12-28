// Den guest and vendor windows: what is typed for one record must never reach another (audit area units-stay, finding 1).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

function load(file, imports = {}) {
  const mod = { exports: {} }
  new Function('exports', 'module', 'require', ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2021 },
  }).outputText)(mod.exports, mod, name => imports[name] ?? require(name))
  return mod.exports
}

async function setup(t) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/den', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MutationObserver', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } }) // no clean-up timers to hold the run open
  const root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    client.clear()
    dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  // Plain stand-ins: every ui part is a box that keeps only what a browser understands.
  const box = tag => ({ children, pending, ...props }) => React.createElement(tag, Object.fromEntries(Object.entries(props)
    .filter(([name]) => /^(id|type|value|onChange|onClick|onSubmit|disabled|className|aria-.*)$/.test(name))), children)
  // Kept once made: a new component on every read would remount the form and hide the defect.
  const parts = tags => new Proxy(tags, { get: (made, name) => name === '__esModule' ? true : (made[name] ??= box('div')) })
  const inserts = []
  const from = table => {
    const query = { select: () => query, eq: () => query, order: () => query, single: () => query,
      insert: rows => { inserts.push({ table, row: rows[0] }); return query },
      then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject) }
    return query
  }
  let dirty
  const imports = {
    sonner: { toast: Object.assign(() => {}, { success: () => {}, error: () => {} }) },
    'lucide-react': parts({}),
    '@/components/ui/avatar': parts({}), '@/components/ui/badge': parts({ Badge: box('span') }), '@/components/ui/card': parts({}),
    '@/components/ui/button': parts({ Button: box('button') }), '@/components/ui/label': parts({ Label: box('label') }),
    '@/components/ui/input': parts({ Input: box('input') }), '@/components/ui/textarea': parts({ Textarea: box('textarea') }),
    '@/components/ui/select': parts({}), '@/components/ui/skeleton': parts({}), '@/components/ui/empty-state': parts({}),
    '@/components/ui/error-state': parts({}),
    '@/components/ui/dialog': parts({
      Dialog: ({ open, dirty: unsaved, onOpenChange, children }) => {
        dirty = unsaved
        return open ? React.createElement('section', null, children, React.createElement('button', { id: 'close', onClick: () => onOpenChange(false) }, 'Close')) : null
      },
    }),
    '@/components/ui/list-state': { ListState: ({ isEmpty, empty, children }) => isEmpty ? empty : children },
    '@/components/route/PageParts': parts({
      Row: ({ title, detail, onOpen }) => React.createElement('li', null, React.createElement('button', { type: 'button', onClick: onOpen }, title, detail)),
    }),
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/components/den/ChooseProgramme': { __esModule: true, default: box('div') },
    '@/components/den/DenTeam': { initialsOf: () => 'XX' },
    '@/lib/den-plan': load('lib/den-plan.ts'), '@/lib/den-inventory': load('lib/den-inventory.ts'),
    '@/lib/notify': { notifyError: error => { throw error }, UserFacingError: Error },
    '@/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/lib/supabase/client': { createClient: () => ({ from, rpc: async name => ({ error: null, data: name === 'den_guest_profiles' ? [
      { id: 'ada', full_name: 'Ada', note_count: 0 }, { id: 'bola', full_name: 'Bola', note_count: 0 }] : [] }) }) },
  }
  return {
    React, inserts, imports, isDirty: () => dirty,
    render: async element => {
      await act(async () => root.render(React.createElement(QueryClientProvider, { client }, element)))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    },
    click: async node => {
      await act(async () => node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    },
    type: (node, value) => act(async () => {
      const prototype = node.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement : dom.window.HTMLInputElement
      Object.getOwnPropertyDescriptor(prototype.prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }),
  }
}

test('a note typed for one guest is not waiting on the next, and saves to the right one', { skip: !JSDOM }, async t => {
  const page = await setup(t)
  const DenGuests = load('components/den/DenGuests.tsx', page.imports).default
  await page.render(page.React.createElement(DenGuests, { selectedProgram: 'p1', programName: 'IGC', currentUserId: 'me', canManage: false }))
  const guest = name => [...document.querySelectorAll('li button')].find(node => node.textContent.includes(name))
  const box = () => document.getElementById('den-note-text')

  await page.click(guest('Ada'))
  await page.type(box(), 'Allergic to nuts')
  assert.equal(page.isDirty(), true, 'closing now must ask first')
  await page.click(document.getElementById('close'))
  await page.click(guest('Bola'))
  assert.equal(box().value, '', "Ada's allergy is still in Bola's box")
  assert.equal(page.isDirty(), false)

  await page.type(box(), 'Prefers tea')
  await page.click([...document.querySelectorAll('button')].find(node => node.textContent === 'Save note'))
  assert.deepEqual(page.inserts.map(({ table, row }) => [table, row.papa_id, row.note]), [['den_guest_notes', 'bola', 'Prefers tea']])
})

test('a price typed for one vendor is not waiting on the next', { skip: !JSDOM }, async t => {
  const page = await setup(t)
  const VendorDetails = load('components/den/VendorDetails.tsx', page.imports).default
  const show = vendor => page.render(page.React.createElement(VendorDetails, {
    vendor, summary: null, canEdit: true, canRate: true, currentUserId: 'me', programs: [], selectedProgram: 'all', onClose: () => {},
  }))
  const item = () => document.querySelector('input[aria-label="Item"]')
  await show({ id: 'v1', name: 'First Caterer' })
  await page.type(item(), 'Jollof rice')
  assert.equal(page.isDirty(), true)
  await show(null)
  await show({ id: 'v2', name: 'Second Caterer' })
  assert.equal(item().value, '')
  assert.equal(page.isDirty(), false)
})
