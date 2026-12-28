// Awards & Feedback in a real React tree: what an officer already sent must
// survive a correction, and a tied award can be settled.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('feedback and awards', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const { window } = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const { document } = window
  const previous = new Map()
  for (const [name, value] of Object.entries({ window, document, navigator: window.navigator, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const React = require('react'), { act } = React, h = React.createElement
  const { createRoot } = require('react-dom/client')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')

  // A small stand-in for the database: canned rows per table, and a log of writes.
  const db = { tables: {}, rpc: {}, writes: [], asked: [] }
  const from = table => {
    const call = { table, kind: 'select' }
    const chain = {}
    for (const step of ['eq', 'neq', 'not', 'in', 'order', 'limit']) chain[step] = () => chain
    chain.select = () => chain
    for (const kind of ['insert', 'update', 'delete', 'upsert']) chain[kind] = row => { db.writes.push({ table, kind, row }); call.kind = kind; return chain }
    chain.then = (resolve, reject) => Promise.resolve(call.kind === 'select' ? db.tables[table]?.() ?? { data: [], error: null } : { data: [{ id: 'saved' }], error: null }).then(resolve, reject)
    return chain
  }
  const client = { from, rpc: async (name, args) => db.rpc[name]?.(args) ?? { data: null, error: null } }
  const programmes = [{ id: 'future', name: 'Next year', status: 'planned', start_date: '2999-01-01', end_date: '2999-01-02' }, { id: 'held', name: 'Convention', status: 'completed', start_date: '2020-01-01', end_date: '2020-01-02' }]
  const stubs = {
    '@/lib/supabase/client': { createClient: () => client },
    '@/lib/use-programmes': { useProgrammes: () => ({ data: programmes, programmes, isError: false }) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { db.asked.push(options); return true } },
    '@/components/tango/DriverProfileDialog': { Stars: () => null },
    '@/lib/monitoring/report-error': { reportError() {} },
    '@sentry/nextjs': {},
    sonner: { toast: { success() {}, error() {} } },
  }
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInNewContext(source, {
      module: mod, exports: mod.exports, window, document, navigator: window.navigator, console, process, setTimeout, clearTimeout, Date, Error, Intl, URLSearchParams, fetch: async () => ({ ok: true, json: async () => db.activity }),
      require(name) {
        if (stubs[name]) return stubs[name]
        if (name.startsWith('@/')) { const base = name.slice(2); return load(fs.existsSync(`${base}.tsx`) ? `${base}.tsx` : `${base}.ts`) }
        return require(name)
      },
    }, { filename: file })
    return mod.exports
  }

  let root
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 5)) })
  const mount = async element => {
    if (root) await act(async () => root.unmount())
    db.writes.length = 0; db.asked.length = 0
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } })
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient }, element)))
    await settle()
  }
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.getAttribute('aria-label') === text)
  const click = async element => { await act(async () => element.click()); await settle() }
  t.after(async () => {
    await act(async () => root?.unmount())
    window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  await t.test('correcting a star keeps the comment and ratings already sent', async () => {
    db.tables.vendors = () => ({ data: [{ id: 'v', name: 'Mama Put', cuisine_note: null }], error: null })
    db.tables.vendor_feedback = () => ({ data: [{ id: 'f', vendor_id: 'v', program_id: 'held', reviewer_id: 'me', rating: 3, food_quality: 4, timeliness: 2, comment: 'Rice was late', created_at: '2026-01-01' }], error: null })
    db.rpc.vendor_rating_summary = () => ({ data: [], error: null })
    await mount(h(load('components/recognition/VendorFeedback.tsx').default, { userId: 'me' }))
    await click(button('Give feedback on Mama Put'))
    assert.equal(document.querySelector('select').value, 'held', 'the last programme held, not the future one')
    assert.equal(document.querySelector('textarea').value, 'Rice was late')
    const overall = document.querySelector('[aria-label="Rate Mama Put"]')
    await click(overall.querySelectorAll('[role="radio"]')[4])
    await click(button('Update my feedback'))
    assert.equal(db.writes.length, 1)
    const { kind, row } = db.writes[0]
    assert.deepEqual([kind, row.rating, row.food_quality, row.timeliness, row.comment, row.program_id], ['update', 5, 4, 2, 'Rice was late', 'held'])
  })

  await t.test('stars: one Tab stop, and the arrow keys move the choice', async () => {
    const StarInput = load('components/recognition/StarInput.tsx').default
    const chosen = []
    await mount(h(StarInput, { value: 3, onChange: n => chosen.push(n), label: 'Overall' }))
    const stars = [...document.querySelectorAll('[role="radio"]')]
    assert.deepEqual(stars.map(star => star.tabIndex), [-1, -1, 0, -1, -1])
    await act(async () => { stars[2].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })) })
    assert.deepEqual(chosen, [4])
    assert.equal(document.activeElement, stars[3])
  })

  const AwardsPanel = load('components/recognition/AwardsPanel.tsx').default
  const closed = { id: 'c', name: 'Officer of the Year', description: null, status: 'closed', winner_user_id: null, year: 2026, created_at: '2026-01-01' }
  const awards = votes => {
    db.tables.award_categories = () => ({ data: [closed], error: null })
    db.tables.award_nominees = () => ({ data: [{ id: 'n1', category_id: 'c', user_id: 'u1', reason: null }, { id: 'n2', category_id: 'c', user_id: 'u2', reason: null }], error: null })
    db.tables.users = () => ({ data: [{ id: 'u1', full_name: 'Ada Obi', oscar: null, photo_url: null }, { id: 'u2', full_name: 'Bola Ade', oscar: null, photo_url: null }], error: null })
    db.rpc.award_results = votes
    db.rpc.award_turnout = () => ({ data: 4, error: null })
  }
  const props = { userId: 'admin', isAdmin: true, canManage: true, year: 2026 }

  await t.test('a tie is settled by choosing one of the tied nominees, after a confirmation', async () => {
    awards(() => ({ data: [{ nominee_user_id: 'u1', votes: 2 }, { nominee_user_id: 'u2', votes: 2 }], error: null }))
    await mount(h(AwardsPanel, props))
    const tie = document.querySelector('[aria-label="Settle the tie for Officer of the Year"]')
    assert.ok(tie, document.body.textContent)
    await click([...tie.querySelectorAll('button')].find(b => b.textContent.includes('Bola Ade')))
    assert.match(db.asked[0].message, /tie on 2 votes/)
    assert.equal(db.writes.at(-1).row.winner_user_id, 'u2')
  })

  await t.test('votes that did not load offer a retry, not a ballot of zeros', async () => {
    awards(() => ({ data: null, error: { code: '57014', message: 'canceling statement' } }))
    await mount(h(AwardsPanel, props))
    assert.match(document.body.textContent, /Could not load the nominees and votes/)
    assert.ok(button('Try again') ?? button('Retry'))
    assert.doesNotMatch(document.body.textContent, /0 voted|Declare/)
  })

  await t.test('activity on a phone: a named card for each officer, whose Nominate is for that officer', async () => {
    db.tables.award_categories = () => ({ data: [{ ...closed, status: 'nominating' }], error: null })
    const counts = Object.fromEntries(load('lib/officer-activity.ts').ACTIVITY_METRICS.map((metric, index) => [metric.key, index + 7]))
    db.activity = { generatedAt: '2026-12-27', unavailable: [], officers: [['u1', 'Ada Obi', 40], ['u2', 'Bola Ade', 30]].map(([id, full_name, score]) => ({ id, full_name, score, oscar: null, team: 'A', counts })) }
    await mount(h(load('components/recognition/ActivityBoard.tsx').default, { year: 2026, canNominate: true }))
    const cards = [...document.querySelectorAll('ol[aria-label="Officers by activity in 2026"] > li')]
    assert.equal(cards.length, 2)
    assert.match(cards[1].textContent, /^2Bola Ade.*Score 30/)
    assert.equal(cards[1].querySelectorAll('dd').length, Object.keys(counts).length, 'every count can be opened')
    await click(cards[1].querySelector('button[aria-label="Nominate Bola Ade"]'))
    await click([...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Nominate'))
    assert.deepEqual([db.writes[0].table, db.writes[0].row.user_id, db.writes[0].row.category_id], ['award_nominees', 'u2', 'c'])
  })

  await t.test('only missing tables read as not switched on', async () => {
    db.tables.award_categories = () => ({ data: null, error: { code: '42P01', message: 'relation does not exist' } })
    await mount(h(AwardsPanel, props))
    assert.match(document.body.textContent, /not switched on yet/)
    db.tables.award_categories = () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } })
    await mount(h(AwardsPanel, props))
    assert.doesNotMatch(document.body.textContent, /not switched on yet/)
    assert.match(document.body.textContent, /Could not load the awards/)
  })
})
