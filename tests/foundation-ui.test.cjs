const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('the shared parts, in a real React tree', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><button id="trigger">Open</button><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const { window } = dom, { document } = window
  let touch = false
  window.matchMedia = query => ({ matches: query.includes('coarse') && touch, addEventListener() {}, removeEventListener() {} })
  window.HTMLElement.prototype.scrollIntoView = () => {}
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'NodeFilter', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Event', 'CustomEvent', 'KeyboardEvent', 'ResizeObserver', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    const value = { window, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } }[name] ?? window[name]
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: typeof value === 'function' && ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? value.bind(window) : value })
  }
  Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement } })

  const React = require('react'), { act } = React, h = React.createElement
  const { createRoot } = require('react-dom/client')
  const reported = [], cache = new Map()
  let identity = { data: undefined, isError: false, refetch() { identity.asked = true } }
  const db = { channels: [], reads: 0 }
  const chain = { select: () => chain, eq: () => chain, order: () => chain, or: () => chain, limit: async () => { db.reads += 1; return { data: [], error: null } }, then: resolve => { db.reads += 1; resolve({ count: 3, error: null }) } }
  const router = { push() {} }
  const channel = { on: () => channel, subscribe: () => channel }
  const client = { from: () => chain, channel: name => { db.channels.push(name); return channel }, removeChannel() {} }
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInNewContext(source, {
      module: mod, exports: mod.exports, window, document, navigator: window.navigator, console, process, performance: window.performance, setTimeout, clearTimeout, Date, URLSearchParams, Event: window.Event,
      requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
      require(name) {
        if (name === '@/lib/monitoring/report-error') return { reportError: error => reported.push(error.message) }
        if (name === '@sentry/nextjs') return {}
        if (name === '@/lib/supabase/client') return { createClient: () => client }
        if (name === '@/hooks/useCurrentUser') return { useCurrentUser: () => identity }
        if (name === '@/lib/notification-presentation') return { presentNotification() {} }
        if (name === '@/lib/notification-route') return { myOpsWorkFilter: () => '', resolveNotificationRoute: () => null }
        if (name === 'next/navigation') return { useRouter: () => router }
        if (name.startsWith('@/')) { const file = name.slice(2); return load(fs.existsSync(`${file}.tsx`) ? `${file}.tsx` : `${file}.ts`) }
        return require(name)
      },
    }, { filename: file })
    cache.set(file, mod.exports)
    return mod.exports
  }

  let root
  const mount = async element => {
    if (root) await act(async () => root.unmount())
    document.getElementById('trigger').focus()
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(element))
  }
  const press = async (key, options = {}) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })) })
  const click = async element => act(async () => element.click())
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.getAttribute('aria-label') === text)
  const type = async (input, value) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  t.after(async () => {
    await act(async () => root?.unmount())
    window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  const { Dialog, DialogContent, DialogTitle, DialogClose, DialogFooter } = load('components/ui/dialog.tsx')
  const html = document.documentElement

  await t.test('on a phone the dialog itself takes the focus, so it is announced', async () => {
    touch = true
    await mount(h(Dialog, { open: true, onOpenChange() {} }, h(DialogContent, null, h(DialogTitle, null, 'Add Papa'), h('input', { id: 'name' }))))
    assert.equal(document.activeElement.getAttribute('role'), 'dialog')
    assert.equal(document.getElementById(document.activeElement.getAttribute('aria-labelledby')).textContent, 'Add Papa')
    assert.ok(html.hasAttribute('data-dialog-open'))
    touch = false
  })

  await t.test('with the keyboard up, a long form can be scrolled clear of it and nothing else moves', async () => {
    const view = Object.assign(new window.EventTarget(), { height: 800, scale: 1 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
    const keyboard = (height, scale = 1) => { view.height = height; view.scale = scale; view.dispatchEvent(new window.Event('resize')) }
    const open = async content => {
      await mount(h(Dialog, { open: true, onOpenChange() {} }, h(DialogContent, null, h(DialogTitle, null, 'Add Papa'), h('input'))))
      const panel = document.querySelector('[role="dialog"]')
      Object.defineProperty(panel, 'clientHeight', { value: 760 })
      // As a browser counts it: the room added below is part of what scrolls.
      Object.defineProperty(panel, 'scrollHeight', { get: () => Math.max(760, content + (parseFloat(panel.style.getPropertyValue('--kb')) || 0)) })
      return () => panel.style.getPropertyValue('--kb') || '0px'
    }
    let room = await open(1200)
    assert.equal(room(), '0px')
    keyboard(460); assert.equal(room(), '340px')
    keyboard(420); assert.equal(room(), '380px', 'a taller keyboard')
    keyboard(720); assert.equal(room(), '0px', 'a browser toolbar is not a keyboard')
    keyboard(460); keyboard(400, 2); assert.equal(room(), '0px', 'nor is pinch-zoom')
    keyboard(460); keyboard(800); assert.equal(room(), '0px', 'put away')
    room = await open(500)
    keyboard(460); assert.equal(room(), '0px', 'a short form is left where it is')
    window.ReactNativeWebView = { postMessage() {} }
    room = await open(1200)
    keyboard(460); assert.equal(room(), '0px', 'the phone app makes room itself')
    delete window.ReactNativeWebView
    delete window.visualViewport
  })

  await t.test('Escape used by an open list inside the dialog does not also close the dialog', async () => {
    const answers = []
    await mount(h(Dialog, { open: true, onOpenChange: open => answers.push(open) }, h(DialogContent, null, h(DialogTitle, null, 'T'), h('input'))))
    const list = event => { if (event.key === 'Escape') event.preventDefault() }
    document.addEventListener('keydown', list, true) // Radix listens in the capture phase.
    await press('Escape')
    document.removeEventListener('keydown', list, true)
    assert.deepEqual(answers, [])
    await press('Escape')
    assert.deepEqual(answers, [false])
  })

  await t.test('unsaved work: every way out asks first, and only an explicit choice loses it', async () => {
    const answers = []
    const form = dirty => h(Dialog, { open: true, dirty, onOpenChange: open => answers.push(open) },
      h(DialogContent, null, h(DialogTitle, null, 'Edit'), h('input'), h(DialogFooter, null, h(DialogClose, null, 'Cancel'))))
    await mount(form(true))
    for (const leave of [() => press('Escape'), () => click(button('Cancel')), () => click(button('Close')), () => click(document.querySelector('.dialog-overlay-in'))]) {
      await leave()
      assert.equal(document.querySelectorAll('[role="alertdialog"]').length, 1)
      assert.deepEqual(answers, [], 'nothing closed yet')
      await press('Escape')
      assert.equal(document.querySelectorAll('[role="alertdialog"]').length, 0, 'Escape on the question keeps editing')
    }
    await click(button('Cancel'))
    await click(button('Leave without saving'))
    assert.deepEqual(answers, [false])
    await act(async () => root.render(form(false)))
    await click(button('Cancel'))
    assert.deepEqual(answers, [false, false], 'with nothing to lose it closes at once')
  })

  await t.test('two dialogs removed together leave the page able to scroll', async () => {
    const nested = h(Dialog, { open: true }, h(DialogContent, null, h(DialogTitle, null, 'Outer'), h(Dialog, { open: true }, h(DialogContent, null, h(DialogTitle, null, 'Inner')))))
    await mount(nested)
    assert.equal(document.body.style.overflow, 'hidden')
    await act(async () => root.render(null))
    assert.equal(document.body.style.overflow, '')
    assert.equal(html.hasAttribute('data-dialog-open'), false)
  })

  await t.test('a confirmation answers the moment it is pressed', async () => {
    const { ConfirmProvider, useConfirm } = load('components/providers/ConfirmProvider.tsx')
    const answers = []
    let confirm
    const Grab = () => { confirm = useConfirm(); return null }
    await mount(h(ConfirmProvider, null, h(Grab)))
    await act(async () => { void confirm({ title: 'Raise Broken Arrow?', message: 'Everyone is alerted.', variant: 'destructive', confirmText: 'Raise it' }).then(value => answers.push(value)) })
    await click(button('Raise it'))
    assert.deepEqual(answers, [true])
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.doesNotMatch(document.body.textContent, /Deleting/)
    // A second question asked over the first settles the first as "no".
    await act(async () => { void confirm({ message: 'One' }).then(value => answers.push(['one', value])) })
    await act(async () => { void confirm({ message: 'Two', requireInput: 'DELETE' }).then(value => answers.push(['two', value])) })
    assert.deepEqual(answers[1], ['one', false])
    assert.equal(button('Confirm').disabled, true)
    await type(document.querySelector('[role="dialog"] input'), 'DELETE')
    await click(button('Confirm'))
    assert.deepEqual(answers[2], ['two', true])
  })

  await t.test('a helper that crashes leaves nothing behind; the page keeps its card', async () => {
    const { ErrorBoundary } = load('components/ErrorBoundary.tsx')
    const Broken = () => { throw new Error('helper broke') }
    const quiet = console.error
    console.error = () => {}
    const swallow = event => event.preventDefault()
    window.addEventListener('error', swallow)
    try {
      await mount(h('main', null, h(ErrorBoundary, { fallback: null }, h(Broken)), 'page'))
      assert.equal(document.getElementById('root').textContent, 'page')
      await mount(h(ErrorBoundary, null, h(Broken)))
      assert.match(document.getElementById('root').textContent, /Something went wrong/)
      assert.ok(reported.includes('helper broke'))
    } finally { console.error = quiet; window.removeEventListener('error', swallow) }
  })

  await t.test('a figure is real from the first paint and settles on its new value', async () => {
    const { CountUp } = load('components/ui/count-up.tsx')
    assert.match(require('react-dom/server').renderToString(h(CountUp, { value: 1234 })), />1,234</)
    await mount(h(CountUp, { value: 12 }))
    const figure = document.querySelector('.stat-figure')
    assert.equal(figure.textContent, '12')
    await act(async () => root.render(h(CountUp, { value: 40 })))
    await new Promise(resolve => setTimeout(resolve, 700))
    assert.equal(figure.textContent, '40')
  })

  await t.test('date pickers follow the form, read a date as that day, and never send a broken time', async () => {
    const { parsePickerDate, atTime } = load('lib/picker-date.ts')
    const day = parsePickerDate('2026-03-09')
    assert.deepEqual([day.getFullYear(), day.getMonth(), day.getDate(), day.getHours()], [2026, 2, 9, 0])
    assert.equal(parsePickerDate('not a date'), undefined)
    assert.equal(atTime(day, ''), null)
    assert.equal(atTime(day, '25:00'), null)
    assert.equal(atTime(day, '14:30').getHours(), 14)
    assert.equal(day.getHours(), 0, 'the picked day is copied, not changed')

    const { DatePicker } = load('components/ui/date-picker.tsx')
    await mount(h(DatePicker, { id: 'due', value: '2026-03-09', onChange() {} }))
    assert.match(document.getElementById('due').textContent, /09\/03\/2026/)
    await act(async () => root.render(h(DatePicker, { id: 'due', value: '', onChange() {} })))
    assert.match(document.getElementById('due').textContent, /Pick a date/, 'cleared with the form')

    const { DateTimePicker } = load('components/ui/date-time-picker.tsx')
    const sent = []
    const start = new Date(2026, 2, 9, 9, 15).toISOString()
    const Form = () => { const [value, setValue] = React.useState(start); return h(DateTimePicker, { id: 'eta', value, onChange: next => { sent.push(next); setValue(next) } }) }
    await mount(h(Form))
    await click(document.getElementById('eta'))
    const time = document.querySelector('input[type="time"]')
    assert.equal(document.querySelector(`label[for="${time.id}"]`).textContent, 'Time')
    await type(time, '')
    assert.deepEqual(sent, [], 'a blank time is not sent')
    await type(time, '16:45')
    assert.equal(new Date(sent[0]).getHours(), 16)
    assert.match(document.getElementById('eta').textContent, /09\/03\/2026 16:45/)
  })

  await t.test('a field ties its label, note and error to the control', async () => {
    const { Field } = load('components/ui/field.tsx')
    const field = props => h(Field, { label: 'Phone', required: true, hint: 'Include the country code', ...props }, control => h('input', control))
    await mount(field({}))
    const input = document.querySelector('input')
    assert.equal(document.querySelector(`label[for="${input.id}"]`).textContent, 'Phone (required)')
    assert.equal(document.getElementById(input.getAttribute('aria-describedby')).textContent, 'Include the country code')
    assert.equal(input.hasAttribute('aria-invalid'), false)
    await act(async () => root.render(field({ error: 'Enter a phone number' })))
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    assert.equal(document.querySelector('[role="alert"]').textContent, 'Enter a phone number')
  })

  await t.test('a list says loading, offline, failed or empty, and keeps what it already had', async () => {
    const { ListState } = load('components/ui/list-state.tsx')
    let retried = 0
    const show = async (query, isEmpty = false) => {
      await mount(h(ListState, { query: { data: undefined, isError: false, fetchStatus: 'idle', refetch: () => { retried += 1 }, ...query }, isEmpty, empty: 'Nothing here' }, 'Rows'))
      return document.getElementById('root').textContent
    }
    assert.equal(await show({ fetchStatus: 'fetching' }, true), 'Loading')
    assert.match(await show({ fetchStatus: 'paused' }, true), /^You are offline/)
    assert.match(await show({ isError: true }, true), /^We couldn't load this/)
    await click(button('Try again'))
    assert.equal(retried, 1)
    assert.equal(await show({ data: [] }, true), 'Nothing here')
    assert.equal(await show({ data: [1] }), 'Rows')
    assert.match(await show({ data: [1], isError: true }), /could not be refreshed.*Rows$/)
    assert.match(await show({ data: [1], fetchStatus: 'paused' }), /You are offline\. This may be out of date\.Rows$/)
  })

  await t.test('the bell and the work badge start when the identity arrives, however late', async () => {
    const { useNotifications } = load('hooks/useNotifications.ts')
    const { useUnreadAssignments } = load('hooks/useUnreadAssignments.ts')
    let bell, badge
    const Probe = () => { bell = useNotifications(); badge = useUnreadAssignments(); return null }
    await mount(h(Probe))
    assert.deepEqual([bell.loading, bell.error, db.reads], [true, false, 0])
    identity = { ...identity, isError: true }
    await act(async () => root.render(h(Probe)))
    assert.deepEqual([bell.loading, bell.error], [false, true], 'not knowing who this is reads as "could not load"')
    bell.reload()
    identity = { data: { id: 'officer' }, isError: false, refetch() {} }
    await act(async () => root.render(h(Probe)))
    assert.deepEqual([bell.loading, bell.error, badge.count], [false, false, 3])
    assert.equal(db.channels.length, 2)
    assert.ok(db.channels.every(name => name.includes('officer')))
  })
})

test('nothing in the frame asks "who is signed in?" for itself', () => {
  for (const file of ['app/(dashboard)/layout.tsx', 'hooks/useNotifications.ts', 'hooks/useUnreadAssignments.ts']) {
    const source = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /auth\.getUser\(/, file)
    assert.match(source, /useCurrentUser\(\)/, file)
  }
})

test('unsent reports and the offline strip are shown on every device; one broken helper cannot take the page', () => {
  const layout = fs.readFileSync('app/(dashboard)/layout.tsx', 'utf8').replace(/\r\n/g, '\n')
  assert.match(layout, /\{canMountExtras && \(\s*<ErrorBoundary name="SyncStatusBadge" fallback=\{null\}>/)
  assert.match(layout, /\{canMountExtras && <ErrorBoundary name="OnlineStatusBanner" fallback=\{null\}>/)
  assert.match(layout, /<ErrorBoundary name="Header" fallback=\{headerFallback\}>/)
  for (const helper of ['PresenceHeartbeat', 'SentryUserContext', 'BrokenArrowAlert', 'LocationSharingSync', 'DevicePushBridge']) {
    assert.ok(layout.includes(`<ErrorBoundary name="${helper}" fallback={null}>`), helper)
  }
  // The strip is above the header in the page, not fixed over it, and lists what the outbox really saves.
  const strip = fs.readFileSync('components/ui/online-status-banner.tsx', 'utf8')
  assert.doesNotMatch(strip, /className="[^"]*\bfixed\b/)
  assert.match(strip, /Call signs, check-ins and incident reports are saved on this phone/)
  assert.doesNotMatch(fs.readFileSync('components/ui/sync-status-badge.tsx', 'utf8'), /setInterval/)
})

test('session replay is not part of what every page downloads first', () => {
  const start = fs.readFileSync('instrumentation-client.ts', 'utf8')
  const init = start.slice(start.indexOf('Sentry.init('), start.indexOf('const addReplay'))
  assert.doesNotMatch(init, /replayIntegration/)
  assert.match(start, /import\('@\/lib\/monitoring\/sentry-replay'\)/)
  for (const mask of ['maskAllText: true', 'maskAllInputs: true', 'blockAllMedia: true']) assert.ok(start.includes(mask), mask)
  for (const file of ['components/providers/ConfirmProvider.tsx', 'components/providers/CelebrateProvider.tsx', 'components/providers/SafeProviders.tsx', 'components/ui/count-up.tsx']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /framer-motion/, file)
  }
})
