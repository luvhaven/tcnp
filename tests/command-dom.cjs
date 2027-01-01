// Mounts a Command screen for the command-*.test.cjs files: the real component
// and its real parts, with the database, the router and the signed-in officer replaced.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

/** Loads one TypeScript module on its own; `mocks` answer its imports. */
function loadModule(file, { mocks = {}, globals = {}, cache = new Map() } = {}) {
  if (cache.has(file)) return cache.get(file)
  const mod = { exports: {} }
  cache.set(file, mod.exports)
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const resolve = base => ['.ts', '.tsx', ''].map(end => base + end).find(name => fs.existsSync(name) && fs.statSync(name).isFile())
  // Same realm as the test, so instanceof and deepEqual behave.
  const names = Object.keys(globals)
  vm.runInThisContext(`(function (module, exports, require, ${names.join(', ')}) {${source}\n})`, { filename: file })(mod, mod.exports, name => {
    if (name in mocks) return mocks[name]
    if (name.endsWith('.css')) return {}
    const local = name.startsWith('@/') ? resolve(name.slice(2)) : name.startsWith('.') ? resolve(path.join(path.dirname(file), name)) : null
    return local ? loadModule(local.replace(/\\/g, '/'), { mocks, globals, cache }) : require(name)
  }, ...Object.values(globals))
  cache.set(file, mod.exports)
  return mod.exports
}

/** A Supabase stand-in: `answer(query)` gets every call made on a request. */
function fakeDatabase(answer) {
  const queries = []
  const request = (table) => {
    const query = { table, calls: [] }
    const chain = new Proxy({}, {
      get(_, name) {
        if (name === 'then') return (ok, fail) => Promise.resolve().then(() => { queries.push(query); return answer(query) }).then(ok, fail)
        return (...args) => { query.calls.push([name, ...args]); return chain }
      },
    })
    return chain
  }
  const channel = { on: () => channel, subscribe: () => channel }
  return { queries, client: { from: request, rpc: (name, args) => { const chain = request(`rpc:${name}`); void chain.args; return Object.assign(chain, { args }) }, channel: () => channel, removeChannel: async () => {}, auth: { getUser: async () => ({ data: { user: null } }) } } }
}
const called = (query, name) => query.calls.find(call => call[0] === name)

async function screen(t, { user, answer, mocks = {}, width = 390, address = '/' }) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: `https://tcnp.example${address}`, pretendToBeVisual: true })
  const { window } = dom
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ width, height: 600, top: 0, left: 0, right: width, bottom: 600, x: 0, y: 0 })
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement } })
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'NodeFilter', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Event', 'CustomEvent', 'KeyboardEvent', 'PointerEvent', 'DocumentFragment', 'ResizeObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const before = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  for (const name of names) {
    let value = { window, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } }[name] ?? window[name]
    if (['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name)) value = value.bind(window)
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }

  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { gcTime: Infinity } } }) // no clean-up timer to hold the run open
  const db = fakeDatabase(answer)
  const toasts = []
  const toast = Object.assign((title, more) => toasts.push(['plain', title, more]), Object.fromEntries(['success', 'error', 'info', 'warning'].map(kind => [kind, (title, more) => toasts.push([kind, title, more])])))
  const all = {
    '@/lib/supabase/client': { createClient: () => db.client },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user, isLoading: false, isError: false }) },
    '@/hooks/useDashboardDeletions': { useReloadOnDeletion() {} },
    '@/lib/monitoring/report-error': { reportError() {} },
    '@sentry/nextjs': {},
    'sonner': { toast },
    'next/navigation': { useRouter: () => ({ replace() {}, push() {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(window.location.search) },
    'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
    ...mocks,
  }
  const load = file => loadModule(file, { mocks: all, cache: load.cache })
  load.cache = new Map()
  const root = createRoot(window.document.getElementById('root'))
  const settle = () => act(async () => { for (let turn = 0; turn < 6; turn += 1) await new Promise(resolve => setTimeout(resolve, 0)) })
  t.after(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    dom.window.close()
    for (const [name, descriptor] of before) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })
  const body = window.document.body
  return {
    db, toasts, window, load, act, settle, React,
    text: () => body.textContent,
    // Compare with has(), not assert.equal(node, undefined): printing a DOM node takes the process down.
    button: name => [...body.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent).trim() === name),
    has(name) { return Boolean(this.button(name)) },
    async click(node) { await act(async () => node.click()); await settle() },
    async type(node, value) {
      const proto = node.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement
      await act(async () => { Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(node, value); node.dispatchEvent(new window.Event('input', { bubbles: true })) })
    },
    async show(file, props = {}) {
      const { default: Component } = load(file)
      const { ConfirmProvider } = load('components/providers/ConfirmProvider.tsx')
      await act(async () => root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(ConfirmProvider, null, React.createElement(Component, props)))))
      await settle()
    },
  }
}

module.exports = { loadModule, screen, called, skip: JSDOM ? false : 'Install the isolated form DOM runtime; CI installs it automatically.' }
