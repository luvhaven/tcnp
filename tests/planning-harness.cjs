// Shared by the planning-*.test.cjs files: loads the app's own source, and
// renders a real screen with the database and the outside world stood in for.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
const plain = value => JSON.parse(JSON.stringify(value))

function loader(imports = {}, globals = {}) {
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText, {
      module: mod, exports: mod.exports, console: { ...console, warn() {}, error() {} }, URL, URLSearchParams, Blob, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, ...globals,
      require: name => name in imports ? imports[name] : name.startsWith('@/') ? load([`${name.slice(2)}.ts`, `${name.slice(2)}.tsx`].find(fs.existsSync)) : require(name),
    })
    cache.set(file, mod.exports)
    return mod.exports
  }
  return load
}

/**
 * A Supabase stand-in. `answer(call)` returns { data, error } (or a promise of
 * it) for each request; call = { table, action, row, columns, filters }.
 */
function database(answer) {
  const calls = []
  const from = table => {
    const call = { table, action: 'select', row: undefined, columns: '', filters: [] }
    calls.push(call)
    const run = async () => ({ data: [], error: null, count: 0, ...(await answer(call)) })
    const chain = new Proxy({}, { get: (_, name) => {
      if (name === 'then') return (resolve, reject) => run().then(resolve, reject)
      if (name === 'single' || name === 'maybeSingle') return async () => { const result = await run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } }
      return (...args) => {
        if (['insert', 'update', 'delete', 'upsert'].includes(name)) { call.action = name; if (name !== 'delete') call.row = plain(Array.isArray(args[0]) ? args[0][0] : args[0]) }
        else if (name === 'select') call.columns = args[0] ?? ''
        else if (['eq', 'in', 'not', 'neq'].includes(name)) call.filters.push([name, ...args])
        else if (name === 'range') call.range = args
        return chain
      }
    } })
    return chain
  }
  const channel = { on: () => channel, subscribe: () => channel }
  return {
    calls, writes: () => calls.filter(call => call.action !== 'select'),
    client: { from, rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'me' } }, error: null }) }, channel: () => channel, removeChannel() {} },
  }
}

/** `build(h, load)` returns the element; `imports(h, nothing)` replaces modules. */
async function mount(t, build, imports = () => ({}), globals = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/', pretendToBeVisual: true })
  const scrolled = [] // jsdom does not scroll
  dom.window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id) }
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : name === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[name] })
  }
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), query = require('@tanstack/react-query'), h = React.createElement
  const pass = ({ children }) => h(React.Fragment, null, children), DialogState = React.createContext(null)
  const passAll = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : pass })
  const nothing = new Proxy({}, { get: (_, name) => name === '__esModule' ? true : () => null })
  const tag = name => ({ children, pending, variant, size, asChild, onSelect, ...rest }) => h(name, { ...rest, ...(onSelect ? { type: 'button', onClick: onSelect } : {}), disabled: rest.disabled || pending || undefined }, children)
  const said = []
  const say = kind => message => { said.push([kind, String(message)]) }
  const dialogs = [] // whether each open dialog would ask before closing
  const Dialog = ({ open, onOpenChange, dirty = false, children }) => {
    if (!open) return null
    dialogs.push(dirty)
    return h(DialogState.Provider, { value: () => onOpenChange(false) }, h('div', { role: 'dialog', 'data-dirty': String(dirty) }, children))
  }
  const load = loader({
    'lucide-react': nothing, 'framer-motion': { motion: { div: pass }, AnimatePresence: pass },
    sonner: { toast: { success: say('success'), error: say('error'), warning: say('warning'), info: say('info'), loading: () => 1, dismiss() {} } },
    '@/lib/notify': { notifyError: (error, fallback) => { said.push(['error', error?.userFacing ? error.message : fallback]) }, databaseRefusal: () => null, UserFacingError: class extends Error { userFacing = true } },
    '@/components/ui/card': passAll, '@/components/ui/badge': { Badge: pass }, '@/components/ui/tabs': passAll, '@/components/ui/select': passAll, '@/components/ui/skeleton': nothing,
    '@/components/ui/stat-card': { StatGrid: pass, StatCard: ({ label, value, onClick }) => h(onClick ? 'button' : 'p', { onClick }, `${label}: ${value}`) },
    '@/components/ui/dropdown-menu': { ...Object.fromEntries(['DropdownMenu', 'DropdownMenuContent', 'DropdownMenuTrigger'].map(name => [name, pass])), DropdownMenuSeparator: () => null, DropdownMenuItem: tag('button') },
    '@/components/ui/button': { Button: tag('button') }, '@/components/ui/input': { Input: tag('input') }, '@/components/ui/textarea': { Textarea: tag('textarea') }, '@/components/ui/label': { Label: tag('label') },
    '@/components/ui/page-header': { PageHeader: ({ actions }) => h('header', null, actions) }, '@/components/ui/empty-state': nothing, '@/components/ui/call-sign-chip': nothing, '@/components/ui/date-time-picker': nothing,
    '@/components/ui/error-state': { ErrorState: ({ title, onRetry }) => h('div', { role: 'alert' }, title, h('button', { type: 'button', onClick: onRetry }, 'Retry')) },
    '@/components/ui/dialog': { ...Object.fromEntries(['DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription', 'DialogFooter'].map(name => [name, pass])), Dialog, DialogClose: ({ children }) => h('button', { type: 'button', onClick: React.useContext(DialogState) }, children) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} },
    ...imports(h, nothing),
  }, { document: dom.window.document, window: dom.window, navigator: dom.window.navigator, ...globals })
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const doc = dom.window.document, root = createRoot(doc.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount()); client.clear(); dom.window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 3)) })
  const show = async element => { await act(async () => root.render(h(query.QueryClientProvider, { client }, element))); await settle() }
  await show(build(h, load))
  const name = node => node.getAttribute('aria-label') ?? node.textContent.trim()
  const buttons = label => [...doc.querySelectorAll('button')].filter(node => name(node) === label)
  const set = async (field, value) => {
    const node = typeof field === 'string' ? doc.getElementById(field) ?? doc.querySelector(`[aria-label="${field}"]`) ?? byLabel(field) : field
    assert.ok(node, `field "${field}"`)
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window[{ SELECT: 'HTMLSelectElement', TEXTAREA: 'HTMLTextAreaElement', INPUT: 'HTMLInputElement' }[node.tagName]].prototype, 'value').set.call(node, value)
      node.dispatchEvent(new dom.window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
  }
  /** The field its visible label belongs to; fails when the label is tied to nothing. */
  const byLabel = text => { const label = [...doc.querySelectorAll('label')].find(node => node.textContent.trim().startsWith(text)); return label && doc.getElementById(label.getAttribute('for')) }
  return {
    h, load, doc, act, settle, show, said, scrolled, buttons, set, byLabel, client, text: () => doc.body.textContent,
    dirty: () => [...doc.querySelectorAll('[role=dialog]')].map(node => node.dataset.dirty === 'true'),
    click: async (label, index = 0) => { const node = buttons(label)[index]; assert.ok(node, `button "${label}"`); await act(async () => node.click()); await settle() },
    submit: async () => { await act(async () => doc.querySelector('[role=dialog] form, form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))); await settle() },
  }
}

module.exports = { JSDOM, plain, loader, database, mount }
