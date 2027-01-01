const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const compile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const minutesAgo = n => new Date(Date.now() - n * 60_000).toISOString()

test('the rules for sounding the alarm on opening the app', async () => {
  const mod = { exports: {} }
  vm.runInNewContext(compile('lib/broken-arrow-alarm.ts'), { module: mod, exports: mod.exports, setTimeout, clearTimeout, Date, Number, Map, JSON, Promise })
  const { alarmOnOpening, withinTime } = mod.exports
  const open = { openedAt: minutesAgo(5), acknowledgedAt: null }
  assert.equal(alarmOnOpening(open, minutesAgo(5)), true)
  assert.equal(alarmOnOpening(undefined, minutesAgo(5)), true, 'when the server cannot say, it sounds')
  assert.equal(alarmOnOpening({ ...open, acknowledgedAt: minutesAgo(1) }, minutesAgo(5)), false)
  assert.equal(alarmOnOpening(null, minutesAgo(5)), false, 'resolved')
  assert.equal(alarmOnOpening(open, minutesAgo(13 * 60)), false, 'left open long ago')
  assert.equal(await withinTime(new Promise(() => {}), 10, 'late'), 'late')
  assert.equal(await withinTime(Promise.reject(new Error('x')), 1000, 'failed'), 'failed')
  assert.equal(await withinTime(Promise.resolve('yes'), 1000, 'late'), 'yes')
})

test('the Broken Arrow alarm on a screen', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'MouseEvent', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : name === 'window' ? dom.window : dom.window[name] })
  }
  t.after(() => {
    for (const [name, descriptor] of previous) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]
    dom.window.close()
  })
  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')

  // One phone: its own modules (as after a restart) but, when asked, the same storage.
  async function phone({ journeys = [], emergencies = {}, slowNames = false, muted = async () => false, sentBy = null, senderAfter = 0, online = true, keepStorage = false, user = { id: 'command-1', role: 'command' } } = {}) {
    if (!keepStorage) dom.window.localStorage.clear()
    const server = { journeys, emergencies, online, queries: 0, statusCalls: 0, acknowledged: [] }
    const sound = { playing: false, starts: 0 }
    const audioManager = { subscribe: () => () => {}, getMuted: () => false, setMuted() {}, toggleMute: () => false, vibrateEmergency() {}, startAlarm() { sound.playing = true; sound.starts++ }, stopAlarm() { sound.playing = false } }
    const names = { papas: { full_name: 'Test Papa' }, cheetahs: { call_sign: 'Cheetah 1' }, users: { full_name: 'Ada Officer' } }
    const live = {}
    const supabase = {
      channel: () => { const channel = { on: (_, __, handler) => { live.update = handler; return channel }, subscribe: handler => { live.status = handler; return channel } }; return channel },
      removeChannel() {},
      from(table) {
        const answer = async () => {
          if (table === 'journeys') { server.queries++; return server.online ? { data: server.journeys, error: null } : { data: null, error: { message: 'TypeError: Failed to fetch' } } }
          if (table === 'journey_events') {
            if (senderAfter) await settle(senderAfter)
            return { data: sentBy && { triggered_by: sentBy, created_at: minutesAgo(1) }, error: null }
          }
          if (slowNames) return new Promise(() => {})
          return { data: table === 'journey_duty_officers' ? [{ is_lead: true, status: 'acknowledged', users: { full_name: 'Ada Officer', phone: '0803 000 0000' } }] : names[table], error: null }
        }
        const query = { then: (a, b) => answer().then(a, b) }
        for (const name of ['select', 'eq', 'or', 'order', 'limit', 'maybeSingle']) query[name] = () => query
        return query
      },
    }
    const cache = new Map()
    const load = file => {
      if (cache.has(file)) return cache.get(file)
      const mod = { exports: {} }
      cache.set(file, mod.exports)
      vm.runInNewContext(compile(file), {
        module: mod, exports: mod.exports, document, window: dom.window, localStorage: dom.window.localStorage, console, setTimeout, clearTimeout, Date, Promise, Map, Set, Math, JSON, Number,
        require(name) {
          if (name === '@/lib/supabase/client') return { createClient: () => supabase }
          if (name === '@/lib/call-name') return load('lib/call-name.ts')
          if (name === '@/lib/text-size') return load('lib/text-size.ts')
          if (name === '@/lib/broken-arrow-alarm') return load('lib/broken-arrow-alarm.ts')
          if (name === '@/lib/utils') return { cn: require('clsx').clsx, isAdmin: role => role === 'command' }
          if (name === '@/lib/audio/AudioManager') return { audioManager }
          if (name === '@/hooks/useCurrentUser') return { useCurrentUser: () => ({ data: user }) }
          if (name === '@/lib/platform-controls') return { alertsMutedForMe: muted }
          if (name === '@/lib/journey-report') return {
            receiptTime: () => '14:32',
            fetchEmergencyStatus: async id => { server.statusCalls++; return id in server.emergencies ? server.emergencies[id] : null },
            acknowledgeEmergency: async id => { server.acknowledged.push(id); return { ...server.emergencies[id], acknowledgedAt: minutesAgo(0) } },
          }
          // The band itself is the real one.
          const route = name.startsWith('./') ? `components/route/${name.slice(2)}` : /^@\/(components\/route|lib\/route|lib\/constants)\//.test(name) ? name.slice(2) : null
          if (route) return load(fs.existsSync(`${route}.tsx`) ? `${route}.tsx` : `${route}.ts`)
          if (name === 'next/link') return { __esModule: true, default: ({ prefetch: _prefetch, ...props }) => React.createElement('a', props) }
          if (name === 'sonner') return { toast: { success() {}, info() {}, warning() {}, error() {} } }
          return require(name)
        },
      })
      return mod.exports
    }
    const { BrokenArrowAlert } = load('components/operations/BrokenArrowAlert.tsx')
    document.getElementById('root').replaceChildren()
    const container = document.getElementById('root').appendChild(document.createElement('div'))
    const root = createRoot(container)
    const self = {
      server, sound,
      text: () => container.textContent, find: selector => container.querySelector(selector),
      connect: () => act(async () => { live.status('SUBSCRIBED'); await settle(20) }),
      update: (journey, wait = 20) => act(async () => { live.update({ new: journey }); await settle(wait) }),
      press: label => act(async () => { [...container.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent).includes(label)).click(); await settle(20) }),
      close: () => act(async () => root.unmount()),
    }
    await act(async () => { root.render(React.createElement(BrokenArrowAlert)); await settle(5) })
    return self
  }
  const journey = (id, status = 'broken_arrow', declared = minutesAgo(1), extra = {}) => ({ id, status, status_updated_at: declared, papa_id: 'p', assigned_cheetah_id: 'c', ...extra })
  const incident = (incidentId, extra = {}) => ({ incidentId, openedAt: minutesAgo(1), acknowledgedAt: null, acknowledgedBy: null, ...extra })

  await t.test('opening the app during an emergency sounds the alarm', async () => {
    const p = await phone({ journeys: [journey('a')], emergencies: { a: incident('i1') } })
    await p.connect()
    assert.equal(p.sound.playing, true)
    assert.match(p.text(), /Broken Arrow.*Test Papa.*Ada Officer.*Cheetah 1.*Command: not yet/)
    await p.close()
    assert.equal(p.sound.playing, false)
  })

  await t.test('opening the app stays quiet when Command has it, it is resolved, it is old, or alerts are off', async () => {
    for (const options of [
      { journeys: [journey('a')], emergencies: { a: incident('i1', { acknowledgedAt: minutesAgo(0) }) } },
      { journeys: [journey('a')], emergencies: { a: null } },
      { journeys: [journey('a', 'broken_arrow', minutesAgo(24 * 60))], emergencies: { a: incident('i1') } },
      { journeys: [journey('a')], emergencies: { a: incident('i1') }, muted: async () => true },
      { journeys: [] },
    ]) {
      const p = await phone(options)
      await p.connect()
      assert.equal(p.sound.starts, 0)
      assert.equal(p.text(), '')
      await p.close()
    }
  })

  await t.test('a live emergency sounds at once, even when the names never arrive', async () => {
    const p = await phone({ slowNames: true, emergencies: { a: incident('i1') } })
    await p.update(journey('a'))
    assert.equal(p.sound.playing, true)
    assert.match(p.text(), /Broken Arrow.*Papa.*Command: not yet/)
    assert.doesNotMatch(p.text(), /Loading|Unknown/, 'a placeholder is never read out as his name')
    await p.close()
  })

  await t.test('names and unrelated changes do not restart the sound; an acknowledgement ends it', async () => {
    const p = await phone({ emergencies: { a: incident('i1') } })
    const row = journey('a')
    await p.update(row)
    assert.match(p.text(), /Test Papa/)
    await p.update({ ...row, eta: 'later' })
    assert.equal(p.sound.starts, 1)
    p.server.emergencies.a = incident('i1', { acknowledgedAt: minutesAgo(0), acknowledgedBy: 'Chidi Command' })
    // The same moment spelled the way a query spells it.
    await p.update({ ...row, status_updated_at: row.status_updated_at.replace('Z', '000+00:00') })
    assert.equal(p.sound.playing, false)
    assert.match(p.text(), /Acknowledged by Chidi Command.*Command has this/)
    await p.close()
  })

  await t.test('a closed alarm stays closed, also after a restart; a new emergency the phone slept through sounds', async () => {
    const row = journey('a', 'broken_arrow', minutesAgo(9))
    const p = await phone({ journeys: [row], emergencies: { a: incident('i1') } })
    await p.connect()
    await p.press('Close the alarm')
    assert.equal(p.sound.playing, false)
    await p.update({ ...row, eta: 'later' })
    // Tapped again in the same emergency.
    await p.update(journey('a', 'broken_arrow', minutesAgo(8)))
    assert.equal(p.text(), '')
    await p.close()

    const again = await phone({ journeys: [journey('a', 'broken_arrow', minutesAgo(8))], emergencies: { a: incident('i1') }, keepStorage: true })
    await again.connect()
    assert.equal(again.text(), '')
    // It resumed and was declared again; this phone saw only the second one.
    again.server.emergencies.a = incident('i2')
    await again.update(journey('a', 'broken_arrow', minutesAgo(0)))
    assert.equal(again.sound.playing, true)
    await again.close()

    const colleague = await phone({ journeys: [row], emergencies: { a: incident('i1') }, keepStorage: true, user: { id: 'command-2', role: 'command' } })
    await colleague.connect()
    assert.equal(colleague.sound.playing, true, 'another officer on the same device still hears it')
    await colleague.close()
  })

  await t.test('resuming takes the alarm down, and the next Broken Arrow sounds again', async () => {
    const p = await phone({ emergencies: { a: incident('i1') } })
    await p.update(journey('a', 'broken_arrow', minutesAgo(5)))
    await p.update(journey('a', 'cocktail', minutesAgo(3)))
    assert.equal(p.sound.playing, false)
    assert.equal(p.text(), '')
    p.server.emergencies.a = incident('i2')
    await p.update(journey('a', 'broken_arrow', minutesAgo(1)))
    assert.equal(p.sound.playing, true)
    await p.close()
  })

  await t.test('an emergency that ended while its answers were on the way never sounds', async () => {
    let answer
    const p = await phone({ emergencies: { a: incident('i1') }, muted: () => new Promise(resolve => { answer = resolve }) })
    await p.update(journey('a'))
    await p.update(journey('a', 'cocktail', minutesAgo(0)))
    await act(async () => { answer(false); await settle(10) })
    assert.equal(p.sound.starts, 0)
    await p.close()
  })

  await t.test('two emergencies: both are on screen, each answered on its own', async () => {
    const p = await phone({ emergencies: { a: incident('i1'), b: incident('i2') } })
    await p.update(journey('a', 'broken_arrow', minutesAgo(2)))
    await p.update(journey('b', 'broken_arrow', minutesAgo(1)))
    const bands = () => [...document.querySelectorAll('section')]
    assert.equal(bands().length, 2)
    // The newest is first.
    await p.press('Acknowledge for Command')
    assert.deepEqual(p.server.acknowledged, ['b'])
    assert.equal(bands().length, 1)
    assert.equal(p.sound.playing, true)
    await p.press('Acknowledge for Command')
    assert.deepEqual(p.server.acknowledged, ['b', 'a'])
    assert.equal(p.sound.playing, false)
    assert.equal(p.text(), '')
    await p.close()
  })

  await t.test('from three on, those not shown are counted, and the one nobody has answered comes first', async () => {
    const p = await phone({ emergencies: { a: incident('i1'), b: incident('i2', { acknowledgedAt: minutesAgo(0), acknowledgedBy: 'Chidi' }), c: incident('i3', { acknowledgedAt: minutesAgo(0) }) } })
    await p.update(journey('a', 'broken_arrow', minutesAgo(3)))
    await p.update(journey('b', 'broken_arrow', minutesAgo(2)))
    await p.update(journey('c', 'broken_arrow', minutesAgo(1)))
    assert.equal(document.querySelectorAll('section').length, 1)
    assert.match(p.text(), /Command: not yet.*2 more in Incidents/)
    await p.press('Acknowledge for Command')
    assert.deepEqual(p.server.acknowledged, ['a'])
    await p.close()
  })

  await t.test('two quick presses acknowledge once', async () => {
    const p = await phone({ emergencies: { a: incident('i1') } })
    await p.update(journey('a'))
    await act(async () => { const button = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Acknowledge for Command')); button.click(); button.click(); await settle(20) })
    assert.deepEqual(p.server.acknowledged, ['a'])
    await p.close()
  })

  await t.test('the officer who sent it hears no siren; the rest of the team does', async () => {
    const sender = await phone({ emergencies: { a: incident('i1') }, sentBy: 'do-1', user: { id: 'do-1', role: 'delta_oscar' } })
    await sender.update(journey('a'))
    assert.equal(sender.sound.starts, 0)
    assert.equal(sender.text(), '')
    await sender.close()
    const second = await phone({ emergencies: { a: incident('i1') }, sentBy: 'do-1', user: { id: 'do-2', role: 'delta_oscar' } })
    await second.update(journey('a'))
    assert.equal(second.sound.playing, true)
    await second.close()
    // On a very slow line it sounds rather than wait, and stops when the answer comes.
    const slow = await phone({ emergencies: { a: incident('i1') }, sentBy: 'do-1', senderAfter: 1_600, user: { id: 'do-1', role: 'delta_oscar' } })
    const slowRow = journey('a')
    await slow.update(slowRow, 1_200)
    assert.equal(slow.sound.playing, true)
    await act(() => settle(800))
    assert.equal(slow.sound.playing, false)
    // The journey changes again, still on the slow line: no second siren.
    await slow.update({ ...journey('a'), status_updated_at: slowRow.status_updated_at, eta: 'later' }, 1_200)
    assert.equal(slow.sound.starts, 1)
    await slow.close()
  })

  await t.test('muting silences this emergency only; the next one sounds', async () => {
    const p = await phone({ emergencies: { a: incident('i1'), b: incident('i2') } })
    const row = journey('a')
    await p.update(row)
    await p.press('Mute alarm')
    assert.equal(p.sound.playing, false)
    assert.match(p.text(), /Sound muted/)
    await p.update({ ...row, eta: 'later' })
    assert.equal(p.sound.playing, false, 'an unrelated change does not undo the mute')
    await p.update(journey('b'))
    assert.equal(p.sound.playing, true)
    await p.close()
  })

  await t.test('it is announced, Escape does not dismiss it, the page behind keeps the keyboard, and it offers a way to act', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    const p = await phone({ emergencies: { a: incident('i1') } })
    await p.update(journey('a'))
    assert.match(p.find('[role="alert"]').textContent, /Broken Arrow\. Test Papa, Cheetah 1/)
    assert.equal(document.activeElement, field, 'it does not cover the page, so it does not take what is being typed')
    assert.ok(p.find('section').closest('.pointer-events-auto'), 'an open list on the page cannot switch its buttons off')
    const call = p.find('a[href^="tel:"]')
    assert.equal(call.getAttribute('href'), 'tel:08030000000')
    assert.equal(call.textContent, 'Call Ada')
    assert.ok(p.find('a[href="/tracking/live"]'))
    // Back in the phone app looks for this mark. The page may move behind the band.
    assert.equal(p.find('[data-radix-popper-content-wrapper]'), null)
    await act(async () => { p.find('button').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    assert.equal(p.sound.playing, true)
    assert.ok(p.find('section'))
    // The first thing the keyboard meets in it is the answer; closing comes after.
    const controls = [...document.querySelectorAll('#root a, #root button')].map(el => el.getAttribute('aria-label') || el.textContent)
    assert.deepEqual(controls, ['Acknowledge for Command', 'Call Ada', 'Close the alarm on this screen', 'Live map', 'Mute alarm'])
    field.remove()
    await p.close()
  })

  await t.test('an officer who is not Command can call and close, not acknowledge', async () => {
    const p = await phone({ emergencies: { a: incident('i1') }, user: { id: 'do-2', role: 'delta_oscar' } })
    await p.update(journey('a'))
    assert.doesNotMatch(p.text(), /Acknowledge for Command|Live map/)
    assert.match(p.text(), /Call Ada.*Close alarm/)
    await p.close()
  })

  await t.test('one check per opening, and repeated wake-ups do not multiply it', async () => {
    const p = await phone({ journeys: [] })
    await p.connect()
    await act(async () => { for (let i = 0; i < 20; i++) { document.dispatchEvent(new dom.window.Event('visibilitychange')); dom.window.dispatchEvent(new dom.window.Event('online')) } await settle(30) })
    assert.equal(p.server.queries, 1)
    await p.close()
  })
})
