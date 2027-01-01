const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const PARTS = ['Hood', 'PageHood', 'ActionSign', 'EmergencyBand', 'Receipt', 'NumberPlate', 'HoodTabs', 'SheetSurface', 'AppShell', 'shell', 'PageParts']
const read = name => fs.readFileSync(`components/route/${name}.tsx`, 'utf8')

test('the chrome uses tokens, 14 px type and nothing iOS 15 lacks', () => {
  for (const name of PARTS) {
    const source = read(name)
    assert.doesNotMatch(source, /oklch|color-mix|@container|backdrop-|:has\(|\bdvh\b|animate-/, `${name}: old iPhones and motion`)
    assert.doesNotMatch(source, /(?:bg|text|border|from|to|fill|stroke)-(?:white|black|(?:slate|gray|zinc|red|orange|amber|green|blue)-\d+)|#[0-9a-f]{6}\b/i, `${name}: colours come from tokens`)
    assert.doesNotMatch(source, /\btext-xs\b|\btext-overline\b|\btext-caption\b/, `${name}: too small`)
    for (const [, rem] of source.matchAll(/text-\[([\d.]+)rem\]/g)) assert.ok(rem * 16 >= 14, `${name}: ${rem}rem`)
    assert.doesNotMatch(source, /supabase|useQuery|\.channel\(/, `${name}: plain props only`)
  }
})

test('the chrome, in a real React tree', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const { window } = dom, { document } = window
  let reduced = false
  window.matchMedia = query => ({ matches: query.includes('reduce') && reduced, addEventListener() {}, removeEventListener() {} })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'NodeFilter', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Event', 'KeyboardEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    const value = { window, IS_REACT_ACT_ENVIRONMENT: true }[name] ?? window[name]
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? value.bind(window) : value })
  }
  const React = require('react'), { act } = React, h = React.createElement
  const { createRoot } = require('react-dom/client')

  // The clock's time and its timer, moved by hand.
  const time = { now: Date.parse('2026-12-27T17:42:00.250Z'), timers: new Map(), id: 0 }
  class FakeDate extends Date { static now() { return time.now } }
  const pass = async ms => act(async () => {
    const until = time.now + ms
    for (;;) {
      const next = [...time.timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > until) break
      time.now = next[1].at
      time.timers.delete(next[0])
      next[1].run()
    }
    time.now = until
  })

  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, {
      module: mod, exports: mod.exports, window, document, console, process, MutationObserver: window.MutationObserver, Date: FakeDate,
      setTimeout: (run, ms) => { time.timers.set(++time.id, { at: time.now + ms, run }); return time.id },
      clearTimeout: id => time.timers.delete(id),
      require(name) {
        if (name === '@/components/route/SnappedLine') return { SnappedLine: () => h('svg', { 'data-line': '', 'aria-hidden': true }), SnappedLineBetweenStops: () => null }
        if (name === 'next/link') return { __esModule: true, default: ({ href, ...props }) => h('a', { href, 'data-in-app': '', ...props }) }
        const at = name.startsWith('@/') ? name.slice(2) : null
        return at ? load(fs.existsSync(`${at}.tsx`) ? `${at}.tsx` : `${at}.ts`) : require(name)
      },
    }, { filename: file })
    cache.set(file, mod.exports)
    return mod.exports
  }
  const part = name => load(`components/route/${name}.tsx`)

  let root
  const box = document.getElementById('root')
  const mount = async element => {
    if (root) await act(async () => root.unmount())
    root = createRoot(box)
    await act(async () => root.render(element))
  }
  const click = async element => act(async () => element.click())
  const $ = selector => box.querySelector(selector)
  const words = element => element.textContent.replace(/\s+/g, ' ').trim()
  t.after(async () => {
    await act(async () => root?.unmount())
    window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  await t.test('PageHood takes the props a page gives PageHeader', async () => {
    const { PageHood } = part('PageHood')
    const Icon = () => h('i', { 'data-icon': '' })
    await mount(h(PageHood, { icon: Icon, tone: 'destructive', title: 'Incidents', badge: 'Safety', description: 'What went wrong', actions: h('button', null, 'Report'), leading: h('a', { href: '/x' }, 'Back'), id: 'top', className: 'mine' }))
    const hood = $('#top')
    for (const name of ['hood', 'dark', 'mine']) assert.ok(hood.classList.contains(name), name)
    assert.equal(box.querySelectorAll('h1').length, 1)
    assert.equal(words($('h1')), 'Incidents')
    assert.equal(words(hood), 'BackIncidentsSafetyWhat went wrongReport')
    assert.equal($('[data-icon]'), null)
    await mount(h(PageHood, { title: 'Dashboard', badge: h('span', { id: 'pill' }, 'Live') }))
    assert.equal(words($('#pill')), 'Live')
  })

  await t.test('the red hood follows the page theme, so it does not carry dark', async () => {
    const { Hood } = part('Hood')
    await mount(h(Hood, { title: 'My Ops', tone: 'emergency' }))
    assert.equal($('header').classList.contains('dark'), false)
    assert.ok($('header').classList.contains('bg-destructive'))
    // A button on red: its words are white, so its ground and its hover may not stay the page's white.
    for (const name of ['card', 'accent', 'muted']) assert.match($('header').className, new RegExp(`\\[--${name}:var\\(--destructive(-deep)?\\)\\]`), name)
    await mount(h(Hood, { title: 'My Ops' }, h('p', null, 'route')))
    assert.ok($('header').classList.contains('dark') && $('header').classList.contains('hood'))
  })

  await t.test('the orange action sends once, and keeps the focus while it sends', async () => {
    const { ActionSign } = part('ActionSign')
    let sent = 0
    const sign = props => h(ActionSign, { label: 'Chapman', situation: 'At the Theatre gate? Report', onClick: () => { sent += 1 }, ...props })
    await mount(sign())
    $('button').focus()
    await click($('button'))
    assert.equal(sent, 1)
    assert.equal(words($('button')), 'At the Theatre gate? Report Chapman')
    const given = []
    await mount(sign({ onClick: (...args) => given.push(args.length) }))
    await click($('button'))
    assert.deepEqual(given, [0], 'the click itself is not handed to the report')
    await mount(sign())
    $('button').focus()
    await act(async () => root.render(sign({ busy: true })))
    await click($('button'))
    assert.equal(sent, 1, 'a second tap while sending does nothing')
    assert.equal(document.activeElement, $('button'))
    assert.equal($('button').getAttribute('aria-busy'), 'true')
    assert.equal(words($('button')), 'Sending Chapman')
    await act(async () => root.render(sign({ disabled: true })))
    await click($('button'))
    assert.equal(sent, 1)
    assert.ok($('button').disabled)
  })

  await t.test('as a link it goes somewhere, and while it cannot it has no address', async () => {
    const { ActionSign } = part('ActionSign')
    await mount(h(ActionSign, { label: 'Assign a duty officer', href: '/journeys' }))
    assert.ok($('a[href="/journeys"][data-in-app]'))
    await mount(h(ActionSign, { label: 'Call', href: 'tel:0800' }))
    assert.equal($('a').hasAttribute('data-in-app'), false)
    await mount(h(ActionSign, { label: 'Assign', href: '/journeys', disabled: true }))
    assert.equal($('a').hasAttribute('href'), false)
    assert.equal($('a').getAttribute('aria-disabled'), 'true')
  })

  await t.test('two escorts are offered as equals, and choosing one closes the other', async () => {
    const { ActionChoices } = part('ActionSign')
    const chosen = []
    const choices = busy => h(ActionChoices, { label: 'Where are you escorting Papa?', choices: [
      { key: 'nest', label: 'Escort back to Nest', onClick: () => chosen.push('nest'), busy },
      { key: 'eagle', label: 'Escort to Eagle Square', onClick: () => chosen.push('eagle') },
    ] })
    await mount(choices(false))
    const [one, two] = box.querySelectorAll('[role="group"] button')
    assert.equal(one.className, two.className)
    await click(two)
    await act(async () => root.render(choices(true)))
    await click(one); await click(two)
    assert.deepEqual(chosen, ['eagle'])
  })

  await t.test('the receipt, row by row of the table', async () => {
    const { Receipt } = part('Receipt')
    const steps = () => [...box.querySelectorAll('ol > li')]
    const drawing = li => ['check', 'eye', 'cloud-off', 'circle-dashed'].find(name => li.querySelector(`.lucide-${name}`)) ?? 'ring'

    await mount(h(Receipt, { serverTime: '18:34' }))
    assert.deepEqual(steps().map(drawing), ['check', 'check', 'eye'])
    assert.deepEqual(steps().map(words), ['On this phone: saved', 'Server 18:34: received', 'Command: can see it'])

    await mount(h(Receipt, { serverTime: null }))
    assert.deepEqual(steps().map(drawing), ['check', 'cloud-off', 'circle-dashed'])
    assert.equal(words(steps()[1]), 'Server: waiting')

    await mount(h(Receipt, { kind: 'broken_arrow', phoneTime: '18:42', serverTime: '18:42', incidentOpened: true }))
    assert.deepEqual(steps().map(drawing), ['check', 'check', 'ring'])
    assert.equal(words(steps()[1]), 'Server18:42, incident opened')
    assert.equal(words(steps()[2]), 'Command: not yetIf you hear nothing, call Command')

    await mount(h(Receipt, { kind: 'broken_arrow', phoneTime: '18:42', serverTime: '18:42', acknowledged: { by: 'Morenike Ashgrove', time: '18:43' } }))
    assert.deepEqual(steps().map(drawing), ['check', 'check', 'check'])
    assert.equal(words(steps()[2]), 'Command 18:43Acknowledged by Morenike Ashgrove')

    // An acknowledgement passed for an ordinary call sign still never makes a tick.
    await mount(h(Receipt, { serverTime: '18:34', acknowledged: { by: 'Someone' } }))
    assert.equal(drawing(steps()[2]), 'eye')

    // Saved without a signal, Broken Arrow does not claim to have been sent.
    await mount(h(Receipt, { kind: 'broken_arrow', phoneTime: '18:42' }))
    assert.deepEqual(steps().map(drawing), ['check', 'ring', 'ring'])
    assert.match(words(steps()[1]), /Not sent yet/)
    assert.match(words(steps()[2]), /Call Command now/)

    // Acknowledged with the server's time missing: never "Not sent yet" above Command's own tick.
    for (const known of [{ acknowledged: {} }, { incidentOpened: true }]) {
      await mount(h(Receipt, { kind: 'broken_arrow', phoneTime: '', ...known }))
      assert.equal(words(steps()[0]), 'On this phoneSaved')
      assert.equal(drawing(steps()[1]), 'check')
      assert.doesNotMatch(box.textContent, /Not sent yet|waiting|Call Command now/)
    }
  })

  const incident = (journeyId, minutes, extra) => ({ journeyId, declaredAt: new Date(Date.parse('2026-12-27T17:42:00Z') - minutes * 60_000).toISOString(), papaName: `Papa ${journeyId}`, cheetahCallSign: 'Cheetah 6', ...extra })
  const call = { label: 'Call Adéṣínà', href: 'tel:1' }

  await t.test('the band reads in the order an officer needs it', async () => {
    const { EmergencyBand } = part('EmergencyBand')
    let acknowledged = 0
    await mount(h(EmergencyBand, { incident: incident('1', 4, { place: 'Rivergate Road' }), primary: { label: 'Acknowledge', onClick: () => { acknowledged += 1 } }, secondary: call }))
    const order = ['h2', '[role="timer"]', '[data-line]', 'section > div p', 'ol', 'button', 'a[href^="tel:"]'].map(selector => $(selector))
    for (let i = 1; i < order.length; i += 1) assert.ok(order[i - 1].compareDocumentPosition(order[i]) & window.Node.DOCUMENT_POSITION_FOLLOWING, `step ${i}`)
    assert.equal($('section').getAttribute('aria-labelledby'), $('h2').id)
    assert.deepEqual([...box.querySelectorAll('ol li')].map(words).length, 2, 'no record of the alerts: no such step')
    await click($('button'))
    assert.equal(acknowledged, 1)
    await mount(h(EmergencyBand, { incident: incident('1', 4), primary: { label: 'Acknowledge', busy: true, busyLabel: 'Recording', onClick: () => { acknowledged += 1 } } }))
    await click($('button'))
    assert.equal(acknowledged, 1)
    assert.equal(words($('button')), 'Recording')
  })

  await t.test('without a planned time the band says so', async () => {
    const { EmergencyBand } = part('EmergencyBand')
    await mount(h(EmergencyBand, { incident: incident('1', 4, { from: { name: 'Eagle Square' }, to: { name: 'The Nest' } }) }))
    assert.match(box.textContent, /No time planned/)
    assert.match(box.textContent, /Last reported/)
    assert.doesNotMatch(box.textContent, /\bkm\b|\bETA\b|Arriv/i)
  })

  await t.test('missing and wrong data leave gaps, never an invented word', async () => {
    const { EmergencyBand } = part('EmergencyBand')
    for (const declaredAt of [null, undefined, '', 'not a time']) {
      await mount(h(EmergencyBand, { incident: { journeyId: '1', declaredAt, papaName: null, cheetahCallSign: null, to: { name: 'The Nest' } } }))
      assert.equal($('[role="timer"]'), null)
      assert.equal(time.timers.size, 0, 'no timer for a time nobody has')
      assert.equal($('[role="alert"]').textContent, 'Broken Arrow. Papa.')
      assert.doesNotMatch(box.textContent, /null|undefined|Invalid|NaN|since it|reported\s*\d|Last report/)
    }
    // A phone clock that runs behind the server's does not show a time below zero.
    await mount(h(EmergencyBand, { incident: incident('1', -3) }))
    assert.equal($('[role="timer"]').textContent, '0:00')
    // An alert that reached nobody is not shown as sent.
    await mount(h(EmergencyBand, { incident: incident('1', 4, { alerts: { time: '18:38', count: 0 } }) }))
    assert.doesNotMatch(box.textContent, /Alerts sent/)
    await mount(h(EmergencyBand, { incident: incident('1', 4, { alerts: { time: '18:38', count: 1 } }) }))
    assert.match(words($('ol')), /Alerts sent 18:38, to 1 leader(?!s)/)
  })

  await t.test('a long name cannot push a button of the band off the screen', async () => {
    const { EmergencyBand } = part('EmergencyBand')
    await mount(h(EmergencyBand, { incident: incident('1', 4), secondary: { label: 'Call Oluwaseunfunmi Adébáyọ̀-Ọlátúndé', href: 'tel:1' } }))
    const link = $('a[href^="tel:"]')
    assert.ok(link.classList.contains('min-w-fit') && !link.classList.contains('min-w-max'))
    assert.ok(link.parentElement.classList.contains('flex-wrap'))
  })

  await t.test('the clock counts by itself, stops when the page is hidden, and is never announced', async () => {
    const { EmergencyBand } = part('EmergencyBand')
    await mount(h(EmergencyBand, { incident: incident('1', 4), primary: call }))
    const clock = () => $('[role="timer"]').textContent
    assert.equal(clock(), '4:00')
    assert.equal($('[role="timer"]').getAttribute('aria-live'), 'off')
    assert.equal($('[role="timer"]').closest('[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]'), null)
    const announced = $('[role="alert"]').textContent
    assert.equal(time.timers.size, 1)
    await pass(12_000)
    assert.equal(clock(), '4:12')
    assert.equal($('[role="alert"]').textContent, announced)

    const show = async state => act(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
      document.dispatchEvent(new window.Event('visibilitychange'))
    })
    await show('hidden')
    assert.equal(time.timers.size, 0, 'no timer behind another app')
    time.now += 60_000
    await show('visible')
    assert.equal(clock(), '5:12', 'right at once on coming back')
    await mount(h('p', null, 'gone'))
    assert.equal(time.timers.size, 0, 'no timer without a clock')
  })

  await t.test('elapsed time never runs backwards and stays readable', () => {
    const { elapsed } = part('EmergencyBand')
    assert.deepEqual([-5, 0, 38, 252, 3_852, 90_000, 200_000].map(elapsed), ['0:00', '0:00', '0:38', '4:12', '1:04:12', '25:00:00', '2 days'])
  })

  await t.test('one band for each incident, newest first; from three on, the newest and "2 more"', async () => {
    const { EmergencyBands } = part('EmergencyBand')
    const bands = list => h(EmergencyBands, { incidents: list, actionsFor: found => ({ primary: { label: `Open ${found.journeyId}`, href: `/incidents?j=${found.journeyId}` } }) })
    const shown = () => [...box.querySelectorAll('section')].map(section => section.querySelector('a').textContent)
    await mount(bands([]))
    assert.equal(box.textContent, '')
    await mount(bands([incident('old', 30), incident('new', 2)]))
    assert.deepEqual(shown(), ['Open new', 'Open old'])
    assert.doesNotMatch(box.textContent, /more/)
    await mount(bands([incident('old', 30), incident('new', 2), incident('mid', 9)]))
    assert.deepEqual(shown(), ['Open new'])
    assert.equal(words($('a[href="/incidents"]')), '2 more in Incidents')
  })

  await t.test('the frame: one bell and one alarm move from hood to hood and keep what they hold', async () => {
    const { AppShell } = part('AppShell'), { PageHood } = part('PageHood')
    window.HTMLElement.prototype.scrollTo = () => {}
    let mounts = 0
    const Bell = () => {
      const [taps, tap] = React.useState(0)
      React.useEffect(() => { mounts += 1 }, [])
      return h('button', { id: 'bell', onClick: () => tap(n => n + 1) }, `Bell ${taps}`)
    }
    const page = (pathname, children, extra) => h(AppShell, { pathname, title: 'Papas', controls: h(Bell), bands: h('p', { id: 'alarm' }, 'Broken Arrow'), notice: h('p', { id: 'notice' }, 'Test mode'), ...extra }, children)
    await mount(page('/papas', h('p', { id: 'content' }, 'Rows')))
    assert.equal($('h1'), null, 'the frame names a page that has no title of its own, without posing as its heading')
    assert.match(words($('header')), /^Papas/)
    await click($('#bell'))
    await act(async () => root.render(page('/tango', [h(PageHood, { key: 'hood', title: 'Tango', actions: h('button', { id: 'add' }, 'Add') }), h('p', { key: 'c', id: 'content' }, 'Cars')])))
    assert.equal(box.querySelectorAll('header').length, 1)
    assert.equal(words($('h1')), 'Tango')
    assert.equal(words($('header #bell')), 'Bell 1', 'same bell, same state')
    assert.equal(mounts, 1)
    assert.ok($('header #alarm') && $('header #add'), 'the alarm and the buttons are in the page\'s hood')
    assert.equal($('.page-sheet').contains($('header')), false, 'the hood leaves the page\'s own column')
    assert.equal($('.page-sheet').firstElementChild.firstElementChild.id, 'notice')
    // A phone screen that takes the whole height: no title, and the bell still exists (More opens it).
    const matchMedia = window.matchMedia
    window.matchMedia = query => ({ matches: false, addEventListener() {}, removeEventListener() {}, media: query })
    await mount(page('/chat', h('p', null, 'Messages'), { immersive: true }))
    assert.equal(words($('header')), 'Broken Arrow')
    assert.equal(mounts, 2)
    window.matchMedia = matchMedia
  })

  await t.test('an open alarm stands above a dialog and goes back under the title after it', async () => {
    const { AppShell } = part('AppShell'), { useShell } = part('shell')
    const Alarm = () => { const shell = useShell(); React.useEffect(() => { shell?.setBandOpen(true); return () => shell?.setBandOpen(false) }, [shell]); return h('p', { id: 'alarm' }, 'Broken Arrow') }
    await mount(h(AppShell, { pathname: '/x', title: 'X', controls: null, bands: h(Alarm) }, 'Page'))
    const alarm = document.getElementById('alarm')
    assert.ok($('header').contains(alarm))
    await act(async () => { document.documentElement.setAttribute('data-dialog-open', ''); await new Promise(resolve => setTimeout(resolve, 5)) })
    assert.equal(box.contains(document.getElementById('alarm')), false)
    assert.equal(document.getElementById('alarm'), alarm, 'moved, not drawn again: the sound does not restart')
    await act(async () => { document.documentElement.removeAttribute('data-dialog-open'); await new Promise(resolve => setTimeout(resolve, 5)) })
    assert.ok($('header').contains(alarm))
  })

  await t.test('nothing takes the alarm from over a dialog, pocket mode does not cover it, and Tab reaches it', async () => {
    const { AppShell } = part('AppShell'), { PageHood } = part('PageHood'), { useShell } = part('shell'), { keepTabIn } = load('components/ui/dialog.tsx')
    const Alarm = () => { const shell = useShell(); React.useEffect(() => { shell?.setBandOpen(true); return () => shell?.setBandOpen(false) }, [shell]); return h('p', { id: 'alarm' }, h('button', { id: 'answer' }, 'Acknowledge'), h('a', { id: 'call', href: 'tel:1' }, 'Call')) }
    const page = child => h(AppShell, { pathname: '/x', title: 'X', controls: null, bands: h(Alarm) }, child)
    const change = async run => act(async () => { run(); await new Promise(resolve => setTimeout(resolve, 5)) })
    const over = () => document.querySelector('[data-over-dialogs]')
    await mount(page(h('p', null, 'Loading')))

    // The page finishes loading behind an open dialog and brings its own hood.
    await change(() => document.documentElement.setAttribute('data-dialog-open', ''))
    await change(() => root.render(page(h(PageHood, { title: 'Papas' }))))
    assert.equal(words($('h1')), 'Papas')
    assert.ok(over().contains(document.getElementById('alarm')), 'the new hood may not pull it behind the dialog')

    // Last control of the dialog, the alarm's two, then the first control again; and back.
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.innerHTML = '<button id="first">Name</button><button id="last">Save</button>'
    const items = [...dialog.querySelectorAll('button')]
    const tab = (from, shiftKey) => {
      document.getElementById(from).focus()
      const event = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
      keepTabIn(event, items)
      return event.defaultPrevented ? document.activeElement.id : 'the browser\'s own next'
    }
    assert.deepEqual(['first', 'last', 'answer', 'call'].map(id => tab(id, false)), ['the browser\'s own next', 'answer', 'the browser\'s own next', 'first'])
    assert.deepEqual(['first', 'last', 'answer', 'call'].map(id => tab(id, true)), ['call', 'the browser\'s own next', 'last', 'the browser\'s own next'])
    await change(() => document.documentElement.removeAttribute('data-dialog-open'))
    assert.equal(over(), null)
    assert.equal(tab('last', false), 'first', 'without an alarm Tab goes round the dialog alone')
    dialog.remove()

    // Pocket mode fills the screen without marking <html>.
    const pocket = document.createElement('div')
    pocket.setAttribute('aria-modal', 'true')
    await change(() => document.body.appendChild(pocket))
    assert.ok(over().contains(document.getElementById('alarm')))
    const layer = Number(over().className.match(/z-\[(\d+)\]/)[1])
    assert.ok(layer > Number(fs.readFileSync('components/tracking/PocketModeScreen.tsx', 'utf8').match(/fixed inset-0 z-\[(\d+)\]/)[1]))
    await change(() => pocket.remove())
    assert.ok($('header').contains(document.getElementById('alarm')))
  })

  await t.test('page parts: a named section, rows that open, and a panel that is a sheet on a phone', async () => {
    const { Section, Rows, Row, Segmented, SidePanel, SearchField } = part('PageParts')
    const opened = []
    await mount(h(Section, { title: 'With us now', count: 0 }, h(Rows, null,
      h(Row, { title: 'Bishop Emeka Stonebridge', detail: 'Room 1204', onOpen: () => opened.push('row'), selected: true, menu: h('button', { id: 'menu', onClick: () => opened.push('menu') }, 'More') }),
      h(Row, { title: 'Dr. Ingrid Solvang', href: '/papas?id=2' }))))
    assert.equal(document.getElementById($('section').getAttribute('aria-labelledby')).textContent, 'With us now 0')
    await click($('#menu'))
    await click($('li button'))
    assert.deepEqual(opened, ['menu', 'row'], 'a row\'s own button does not open the row')
    assert.equal($('li button button'), null)
    assert.equal($('a[data-in-app]').getAttribute('href'), '/papas?id=2')
    const picked = []
    await mount(h('div', null, h(SearchField, { label: 'Search Papas' }), h(Segmented, { label: 'Show journeys', value: 'route', onChange: value => picked.push(value), options: [{ value: 'route', label: 'By route' }, { value: 'time', label: 'By time' }] })))
    assert.equal($('input').getAttribute('aria-label'), 'Search Papas')
    assert.deepEqual([...box.querySelectorAll('[aria-pressed]')].map(b => b.getAttribute('aria-pressed')), ['true', 'false'])
    await click(box.querySelectorAll('[aria-pressed]')[1])
    assert.deepEqual(picked, ['time'])

    let closed = 0
    const panel = h(SidePanel, { title: 'Apostle Kwabena Larkfield', onClose: () => { closed += 1 }, actions: h('button', null, 'Choose meals') }, 'Room 9')
    const matchMedia = window.matchMedia
    window.matchMedia = query => ({ matches: query.includes('1180'), addEventListener() {}, removeEventListener() {} })
    await mount(panel)
    assert.equal(document.getElementById($('aside').getAttribute('aria-labelledby')).textContent, 'Apostle Kwabena Larkfield')
    await click($('aside [aria-label="Close"]'))
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    await mount(panel)
    const sheet = document.querySelector('[role="dialog"]')
    assert.equal(document.getElementById(sheet.getAttribute('aria-labelledby')).textContent, 'Apostle Kwabena Larkfield')
    await click(sheet.querySelector('[aria-label="Close"]'))
    assert.equal(closed, 2)
    window.matchMedia = matchMedia
  })

  await t.test('the plate carries the call sign only, and nothing when there is none', async () => {
    const { NumberPlate } = part('NumberPlate')
    await mount(h(NumberPlate, { callSign: 'Cheetah 1', registration: 'HLS 104 TN' }))
    assert.deepEqual([...$('span').children].map(words), ['Cheetah 1', 'HLS 104 TN'])
    await mount(h(NumberPlate, { callSign: null }))
    assert.equal(box.innerHTML, '')
  })

  await t.test('tabs: arrow keys, and the chosen one slides into view without moving the page', async () => {
    const { HoodTabs } = part('HoodTabs'), { Tabs, TabsContent } = load('components/ui/tabs.tsx')
    const scrolls = []
    for (const [name, get] of Object.entries({
      offsetLeft() { return this.getAttribute('role') === 'tab' ? [...this.parentElement.children].indexOf(this) * 100 : 0 },
      offsetWidth() { return 80 }, clientWidth() { return 300 }, scrollWidth() { return 520 },
    })) Object.defineProperty(window.HTMLElement.prototype, name, { configurable: true, get })
    window.HTMLElement.prototype.scrollTo = function (options) { scrolls.push([this.getAttribute('role'), options.left, options.behavior]) }
    window.HTMLElement.prototype.scrollIntoView = () => { throw new Error('this would move the page too') }
    const tree = value => h(Tabs, { value, onValueChange: next => { chosen.push(next) } },
      h(HoodTabs, { label: 'Tango sections', items: ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ value: id, label: `Tab ${id}`, count: i === 2 ? 0 : undefined })) }),
      h(TabsContent, { value }, `Page ${value}`))
    const chosen = []
    await mount(tree('d'))
    assert.deepEqual(scrolls, [['tablist', 190, 'auto']], 'at once on opening')
    assert.equal($('[role="tablist"]').getAttribute('aria-label'), 'Tango sections')
    assert.equal(words(box.querySelectorAll('[role="tab"]')[2]), 'Tab c 0')
    await act(async () => $('[role="tab"][data-state="active"]').focus())
    await act(async () => { document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })) })
    await act(async () => new Promise(resolve => setTimeout(resolve, 5)))
    assert.equal(words(document.activeElement), 'Tab e')
    assert.deepEqual(chosen, ['e'])
    await act(async () => root.render(tree('a')))
    assert.deepEqual(scrolls.at(-1), ['tablist', 0, 'smooth'])
    reduced = true
    await act(async () => root.render(tree('e')))
    assert.deepEqual(scrolls.at(-1), ['tablist', 290, 'auto'])
    reduced = false
    // A chosen tab that appears later, when permissions have loaded, is shown too.
    const some = ids => h(Tabs, { value: 'e' }, h(HoodTabs, { label: 'x', items: ids.map(id => ({ value: id, label: id })) }))
    await mount(some(['a', 'b']))
    scrolls.length = 0
    await act(async () => root.render(some(['a', 'b', 'c', 'd', 'e'])))
    assert.deepEqual(scrolls.at(-1), ['tablist', 290, 'smooth'])
  })
})
