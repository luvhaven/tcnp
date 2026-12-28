// Training, Compliance, Welfare and Serial opened in a real React tree, by a
// unit lead and by an ordinary officer, with the odd rows the live app has.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

test('the unit pages open', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const { window } = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const { document } = window
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  window.HTMLElement.prototype.scrollIntoView = () => {}
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = window.IntersectionObserver = Observer
  const previous = new Map()
  const names = ['document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'SVGElement', 'Node', 'NodeFilter', 'DocumentFragment', 'MutationObserver', 'Event', 'CustomEvent', 'KeyboardEvent', 'localStorage', 'sessionStorage', 'ResizeObserver', 'IntersectionObserver']
  const globals = { window, IS_REACT_ACT_ENVIRONMENT: true, ...Object.fromEntries(names.map(name => [name, window[name]])), ...Object.fromEntries(['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].map(name => [name, window[name].bind(window)])) }
  for (const [name, value] of Object.entries(globals)) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const React = require('react'), { act } = React, h = React.createElement
  const { createRoot } = require('react-dom/client')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')

  const day = offset => new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)
  const at = hours => new Date(Date.now() + hours * 3_600_000).toISOString()
  const db = { tables: {}, writes: [], fail: null, onWrite: null, onUpload: null, removed: [] }
  const query = (rows, table) => {
    const chain = {}
    for (const step of ['select', 'eq', 'neq', 'in', 'is', 'not', 'or', 'gte', 'gt', 'lte', 'lt', 'order', 'limit', 'range', 'match', 'abortSignal']) chain[step] = () => chain
    const answer = () => rows()
    chain.single = chain.maybeSingle = async () => { const { data, error } = answer(); return { data: data?.[0] ?? null, error } }
    for (const kind of ['insert', 'update', 'delete', 'upsert']) chain[kind] = row => { db.writes.push([kind, row]); return query(() => db.onWrite?.(table) ?? { data: [{ id: 'saved' }], error: null }) }
    chain.then = (resolve, reject) => Promise.resolve().then(answer).then(resolve, reject)
    return chain
  }
  const client = {
    from: table => query(() => db.fail === table ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } } : { data: db.tables[table] ?? [], error: null, count: (db.tables[table] ?? []).length }, table),
    rpc: name => query(() => ({ data: db.tables[name] ?? [], error: null })),
    storage: { from: () => ({ upload: async () => db.onUpload(), remove: async paths => { db.removed.push(...paths); return { data: [], error: null } }, createSignedUrls: async paths => ({ data: paths.map(p => ({ path: p, signedUrl: `https://files.example/${p}`, error: null })), error: null }), getPublicUrl: p => ({ data: { publicUrl: `https://files.example/${p}` } }) }) },
  }
  let access, tab = null
  const lead = { isPlatformAdmin: false, isCommand: false, isMember: true, isLead: true, canCoordinate: true, canManage: true, isLoading: false, loadFailed: false }
  const officer = { ...lead, isMember: false, isLead: false, canCoordinate: false, canManage: false }
  const programmes = [{ id: 'p', name: 'Convention', status: 'active', start_date: day(-1), end_date: day(1) }]
  const user = { id: 'me', full_name: 'Ada Obi', role: 'delta_oscar', oscar: null }
  const anything = new Proxy({}, { get: (_, key) => key === '__esModule' ? true : () => null })
  const stubs = {
    '@/lib/supabase/client': { createClient: () => client },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user, isLoading: false, isPending: false, isError: false }) },
    '@/hooks/useUnitAccess': { useUnitAccess: () => access, useCanWorkUnitProgramme: () => ({ canWork: access.canCoordinate, isLoading: false, loadFailed: false }) },
    '@/hooks/useProgrammeStanding': new Proxy({}, { get: () => () => ({ data: null, standing: null, isLoading: false, canWork: true }) }),
    '@/lib/use-programmes': { useProgrammes: () => ({ data: programmes, programmes, isError: false, isPending: false, isLoading: false, isSuccess: true, refetch() {} }) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => false },
    '@/components/den/DenMenus': anything, '@/components/officers/OfficerProfileDialog': anything,
    '@/components/units/UnitTasks': anything, '@/components/units/UnitProgrammeTeam': anything,
    '@/lib/photo-upload': { LIGHT_PHOTO: {}, PHOTO_CACHE_SECONDS: '1', photoExtension: () => 'jpg', preparePhotoForUpload: async file => file },
    '@/lib/monitoring/report-error': { reportError() {} }, '@sentry/nextjs': {},
    'next/navigation': { useSearchParams: () => new URLSearchParams(tab ? { tab } : {}), useRouter: () => ({ push() {}, replace() {} }), usePathname: () => '/' },
    'next/link': { __esModule: true, default: ({ children, href, ...rest }) => h('a', { href: String(href), ...rest }, children) },
    sonner: { toast: Object.assign(() => {}, { success() {}, error() {}, warning() {}, info() {} }) },
  }
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInNewContext(source, {
      ...globals, module: mod, exports: mod.exports, console, process, setTimeout, clearTimeout, setInterval, clearInterval, Date, Error, Intl, URL, URLSearchParams, crypto, fetch: async () => { throw new Error('no network in tests') },
      require(name) {
        if (stubs[name]) return stubs[name]
        const base = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.join(path.dirname(file), name) : null
        if (!base) return require(name)
        return load([`${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find(fs.existsSync))
      },
    }, { filename: file })
    return mod.exports
  }

  let root
  const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 5)) })
  const unmount = async () => { if (root) await act(async () => root.unmount()); root = null }
  const open = async (page, as, tabName = null) => {
    await unmount()
    access = as; tab = tabName; db.writes.length = 0
    root = createRoot(document.getElementById('root'))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } })
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient }, h(load(`app/(dashboard)/${page}/page.tsx`).default))))
    await settle()
    return document.body.textContent
  }
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.getAttribute('aria-label') === text)
  const tabNamed = text => [...document.querySelectorAll('[role="tab"]')].find(b => b.textContent.includes(text))
  const choose = async element => {
    assert.ok(element, 'the control is on the page')
    await act(async () => {
      element.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
      element.click()
    })
    await settle()
  }
  t.after(async () => {
    await unmount()
    window.close()
    for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
  })

  const person = { id: 'me', full_name: 'Ada Obi', oscar: null, photo_url: null, is_active: true }
  db.tables = {
    users: [person], units: [{ id: 'u', name: 'Training', slug: 'training' }],
    unit_memberships: [{ id: 'm', user_id: 'me', role_in_unit: 'lead', unit_id: 'u', status: 'active', users: person, units: { slug: 'training', name: 'Training' } }],
    training_schedules: [
      { id: 's1', topic: 'Radio etiquette', description: null, location: null, session_date: day(-3), start_time: '09:00:00', end_time: null, speakers: null, visibility: 'all_officers', target_unit_id: null, session_type: 'general', broadcast_sent_at: at(-80), created_at: at(-90) },
      { id: 's2', topic: 'Motorcade drill', description: 'Bring a radio', location: 'Theatre', session_date: day(20), start_time: null, end_time: null, speakers: ['Col. Bello'], visibility: 'all_officers', target_unit_id: null, session_type: 'general', broadcast_sent_at: null, created_at: at(-90) },
    ],
    training_courses: [{ id: 'c', title: 'Protocol basics', description: null, target_unit_id: null, visibility: 'all_officers', status: 'published', estimated_minutes: null, created_by: 'me', created_at: at(-99) }],
    training_lessons: [{ id: 'l', course_id: 'c', title: 'Greeting a Papa', description: null, youtube_video_id: null, sort_order: 1, duration_minutes: null, is_required: true }],
    training_course_assignments: [{ id: 'a', course_id: 'c', user_id: 'me', due_at: at(48), status: 'assigned', assigned_by: null }],
    compliance_posts: [
      { id: 'o1', post_type: 'outfit_of_day', title: 'Navy suit', description: null, event_date: day(0), image_paths: [], program_id: null, created_at: at(-2), created_by: 'me' },
      { id: 'o2', post_type: 'outfit_of_day', title: 'Navy dress', description: null, event_date: day(0), image_paths: ['x/dress.jpg'], program_id: null, created_at: at(-1), created_by: 'me' },
    ],
    unit_projects: [{ id: 'i', unit_id: 'u', title: 'Shoe drive', description: null, status: 'in_progress', project_type: 'something_new', metadata: null, created_at: at(-9), due_date: null, owner_id: null }],
    prayer_campaigns: [{ id: 'pc', title: 'Convention watch', kind: 'twenty_four_hour', timezone: 'Africa/Lagos', description: null, starts_at: at(-10), ends_at: at(40), status: 'published', program_id: null, training_schedule_id: null, created_by: 'me' }],
    prayer_slots: [{ id: 'ps', campaign_id: 'pc', start_at: at(5), end_at: at(6), label: 'Hour 5', subject_user_id: null, team_name: null, notes: null, status: 'scheduled' }],
    prayer_slot_members: [{ id: 'pm', slot_id: 'ps', user_id: 'me', status: 'assigned', prayer_slots: { id: 'ps', start_at: at(5), end_at: at(6), label: 'Hour 5', team_name: null, notes: null, status: 'scheduled', campaign_id: 'pc', prayer_campaigns: { id: 'pc', title: 'Convention watch', timezone: 'Africa/Lagos', status: 'published' } } }],
    media_assets: Array.from({ length: 30 }, (_, i) => ({ id: `f${i}`, program_id: null, papa_id: null, uploaded_by: 'me', title: `Arrival ${i}`, caption: null, category: 'arrival', media_type: i % 2 ? 'video' : 'image', storage_path: `untagged/${i}.${i % 2 ? 'mp4' : 'heic'}`, status: 'raw', instagram_url: null, created_at: at(-i) })),
  }

  await t.test('Training: sessions without speakers do not break it, and my own work is on top', async () => {
    const text = await open('training', officer)
    assert.match(text, /For you/)
    assert.match(text, /Protocol basics/)
    assert.match(text, /Motorcade drill/)
  })
  await t.test('Training lead: Attendance opens on the session already held', async () => {
    await open('training', lead)
    await choose(tabNamed('Attendance'))
    const picker = document.querySelector('[role="tabpanel"]:not([hidden])') ?? document.body
    assert.match(picker.textContent, /Radio etiquette/)
    assert.equal(db.writes.length, 0, 'looking marks nobody')
  })
  await t.test('Training lead: a mark shows at once, and goes back for that officer alone when it is refused', async () => {
    db.tables.users = [person, { ...person, id: 'bola', full_name: 'Bola Ade' }]
    db.tables.training_attendance = [{ training_schedule_id: 's1', user_id: 'bola', status: 'late' }]
    await open('training', lead)
    await choose(tabNamed('Attendance'))
    const pressed = name => [...document.querySelectorAll(`[aria-label="Attendance for ${name}"] button[aria-pressed="true"]`)].map(b => b.textContent)
    assert.deepEqual([pressed('Ada Obi'), pressed('Bola Ade')], [[], ['Late']])
    let refuse
    db.onWrite = () => new Promise(resolve => { refuse = () => resolve({ data: null, error: { code: '42501', message: 'denied' } }) })
    await choose([...document.querySelectorAll('[aria-label="Attendance for Ada Obi"] button')].find(b => b.textContent === 'Present'))
    assert.deepEqual([pressed('Ada Obi'), pressed('Bola Ade')], [['Present'], ['Late']], 'before the save has answered')
    await act(async () => refuse())
    await settle()
    assert.deepEqual([pressed('Ada Obi'), pressed('Bola Ade')], [[], ['Late']])
    db.onWrite = null
    db.tables.users = [person]
  })
  await t.test('Compliance: a post cannot be closed half way through its save, and keeps its photos', async () => {
    await open('compliance', lead)
    await choose(button('New post'))
    const dialog = document.querySelector('[role="dialog"]')
    const fill = async (input, set) => act(async () => { set(input); input.dispatchEvent(new window.Event(input.type === 'file' ? 'change' : 'input', { bubbles: true })) })
    await fill(dialog.querySelector('input[required]'), input => Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'Black suit'))
    await fill(dialog.querySelector('input[type="file"]'), input => Object.defineProperty(input, 'files', { value: [new window.File(['x'], 'suit.jpg', { type: 'image/jpeg' })] }))
    let uploaded
    db.onUpload = () => new Promise(resolve => { uploaded = () => resolve({ data: {}, error: null }) })
    await act(async () => { dialog.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
    await settle()
    assert.ok(uploaded, 'the photo is on its way')
    await act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    assert.ok(document.querySelector('[role="dialog"]'), 'still open while it saves')
    await act(async () => uploaded())
    await settle()
    assert.equal(db.writes.length, 1)
    assert.equal(db.writes[0][1].image_paths.length, 1)
    assert.deepEqual(db.removed, [], 'its photo is not taken away')
    assert.equal(document.querySelector('[role="dialog"]'), null)
  })
  await t.test('Compliance: both of today\'s outfits, and an unknown kind of initiative still opens', async () => {
    const text = await open('compliance', lead)
    assert.match(text, /Navy suit/)
    assert.match(text, /Navy dress/)
    assert.match(await open('compliance', lead, 'initiatives'), /Shoe drive/)
  })
  await t.test('Welfare: the next prayer watch is shown to the officer on it', async () => {
    const text = await open('welfare', lead)
    if (!/Your next prayer watch/.test(text)) await choose(tabNamed('Operations') ?? tabNamed('Prayer') ?? tabNamed('Care'))
    assert.match(document.body.textContent, /Your next prayer watch/)
    assert.match(document.body.textContent, /Convention watch/)
  })
  await t.test('Serial: 24 files first, the rest on request, and a file this phone cannot show says so', async () => {
    const text = await open('serial', lead)
    assert.match(text, /Showing 24 of 30/)
    assert.equal(document.querySelectorAll('video[preload="none"]').length, 12)
    await act(async () => { document.querySelector('img').dispatchEvent(new window.Event('error')) })
    assert.match(document.body.textContent, /cannot be previewed here/)
    await choose(button('Show more'))
    assert.match(document.body.textContent, /Showing 30 of 30/)
    assert.ok(button('Open original: Arrival 0'))
  })
  await t.test('a failed read is an error with a way to retry, never an empty list', async () => {
    for (const [page, table] of [['training', 'training_schedules'], ['compliance', 'compliance_posts'], ['serial', 'media_assets']]) {
      db.fail = table
      await open(page, lead)
      assert.ok(button('Try again') ?? button('Retry'), `${page} offers a retry`)
    }
    db.fail = null
  })
})
