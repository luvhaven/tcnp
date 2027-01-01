const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

// The button with React, the icon and the toast stubbed: what a tap does.
function mount({ online = true } = {}) {
  const state = { refreshing: false, reloads: 0, toasts: [] }
  const React = {
    useState: initial => [state.refreshing ?? initial, value => { state.refreshing = value }],
  }
  const element = (type, props) => ({ type, props })
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read('components/layout/RefreshButton.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports: mod.exports, module: mod,
    navigator: { onLine: online },
    window: { location: { reload: () => { state.reloads += 1 } } },
    require: name => {
      if (name === 'react') return React
      if (name === 'react/jsx-runtime') return { jsx: element, jsxs: element }
      if (name === 'lucide-react') return { RefreshCw: 'RefreshCw' }
      if (name === 'sonner') return { toast: { error: (title, options) => state.toasts.push({ title, ...options }) } }
      if (name === '@/lib/utils') return { cn: (...parts) => parts.filter(Boolean).join(' ') }
      throw new Error(`unexpected import ${name}`)
    },
  })
  const render = () => mod.exports.default()
  return { state, render }
}

test('a tap reloads the app once and shows that it is working', () => {
  const { state, render } = mount()
  const button = render()
  assert.equal(button.props['aria-label'], 'Refresh the app')
  assert.equal(button.props.type, 'button')
  button.props.onClick()
  assert.equal(state.reloads, 1)
  const busy = render()
  assert.equal(busy.props.disabled, true)
  assert.equal(busy.props['aria-label'], 'Refreshing the app')
  assert.match(busy.props.children[0].props.className, /animate-spin/)
  // A second tap while it reloads does nothing more.
  busy.props.onClick()
  assert.equal(state.reloads, 1)
})

test('without a connection it explains instead of replacing the app with an error page', () => {
  const { state, render } = mount({ online: false })
  render().props.onClick()
  assert.equal(state.reloads, 0)
  assert.equal(state.toasts.length, 1)
  assert.equal(state.toasts[0].title, 'You are offline')
  assert.equal(render().props.disabled, false)
})

test('it is in every hood on desktop and in the account and More menus on a phone, big enough to tap', () => {
  const header = read('components/layout/header.tsx')
  assert.match(header, /import RefreshButton from "@\/components\/layout\/RefreshButton"/)
  // Between Install and the bell.
  assert.match(header, /<InstallButton \/>\n\s+<RefreshButton \/>\n\s+<\/div>\n\s+<NotificationCenter \/>/)
  assert.match(header, /<RefreshButton row \/>/)
  assert.match(read('components/layout/sidebar.tsx'), /<RefreshButton row \/>/)
  const button = read('components/layout/RefreshButton.tsx')
  assert.match(button, /h-11 w-11/)
  assert.match(button, /min-h-11/)
  // A plain reload: no new request loops, timers or listeners.
  assert.doesNotMatch(button, /setInterval|setTimeout|useEffect|fetch\(/)
})
