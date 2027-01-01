// The account screens: sign-in, request access, password reset, own profile,
// change password, the officer picker and the photo cropper.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}
const NEEDS_DOM = { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }

const read = file => fs.readFileSync(file, 'utf8')
const plain = value => JSON.parse(JSON.stringify(value))

/** Loads repo modules the way the bundler would, with the stubs given first. */
function makeLoader(stubs = {}, globals = {}) {
  const cache = new Map()
  return function load(file) {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    const source = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInNewContext(source, {
      module: mod, exports: mod.exports, console, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, ...globals,
      require(name) {
        if (name in stubs) return stubs[name]
        if (name.startsWith('./')) name = '@/' + path.posix.join(path.posix.dirname(file), name)
        if (name.startsWith('@/')) {
          const base = name.slice(2)
          return load(['.ts', '.tsx'].map(ext => base + ext).find(candidate => fs.existsSync(candidate)))
        }
        return require(name)
      },
    })
    cache.set(file, mod.exports)
    return mod.exports
  }
}

class UserFacingError extends Error { constructor(message) { super(message); this.userFacing = true } }
const notify = {
  UserFacingError,
  notifyError: (error, fallback) => error?.userFacing ? error.message : fallback,
  friendlyErrorMessage: (error, fallback) => error?.userFacing ? error.message : fallback,
}

// ─── Rules ──────────────────────────────────────────────────────────────────

test('one password rule for sign-up, reset and change password', () => {
  const { passwordProblem } = makeLoader()('app/api/auth/password-rule.ts')
  assert.match(passwordProblem('1234567'), /at least 8/)
  assert.match(passwordProblem(undefined), /at least 8/)
  assert.match(passwordProblem('x'.repeat(73)), /at most 72/)
  assert.equal(passwordProblem('12345678'), null)
  for (const file of ['app/api/auth/signup/route.ts', 'app/api/auth/change-password/route.ts', 'app/api/auth/reset-password/confirm/route.ts', 'app/(auth)/login/page.tsx', 'app/(dashboard)/change-password/page.tsx']) {
    assert.match(read(file), /@\/app\/api\/auth\/password-rule/, file)
    assert.doesNotMatch(read(file), /\.length < [68]\b|\.min\([68]\b/, file)
  }
})

test('a birthday is stored only when both halves are chosen', () => {
  const { birthdayFrom, birthdayParts } = makeLoader()('lib/profile-completion.ts')
  assert.equal(birthdayFrom('03', ''), null, 'March alone used to be saved as 1 March')
  assert.equal(birthdayFrom('', '14'), null)
  assert.equal(birthdayFrom('02', '31'), '2000-02-29')
  assert.equal(birthdayFrom('03', '14'), '2000-03-14')
  assert.deepEqual(plain(birthdayParts('2000-03-14')), { month: '03', day: '14' })
  assert.deepEqual(plain(birthdayParts('3-4')), { month: '03', day: '04' })
  assert.deepEqual(plain(birthdayParts(null)), { month: '', day: '' })
})

test('the officer is asked only for what they can fill in themselves', () => {
  const { computeProfileCompletion } = makeLoader()('lib/profile-completion.ts')
  const result = computeProfileCompletion({ role: 'viewer', full_name: 'Ada', phone: '080', photo_url: 'p.jpg' })
  assert.equal(result.officerDone, true)
  assert.equal(result.isComplete, false, 'the record itself still lacks a unit and a team')
  assert.deepEqual(plain(result.waitingFor.map(spec => spec.key)), ['oscar', 'team'])
  assert.equal(result.toFill.some(spec => spec.key === 'oscar' || spec.key === 'team'), false)
  const blank = computeProfileCompletion({ role: 'viewer' })
  assert.equal(blank.officerDone, false)
  assert.deepEqual(plain(blank.toFill.slice(0, 3).map(spec => spec.key)), ['photo_url', 'full_name', 'phone'])
})

// ─── Routes ─────────────────────────────────────────────────────────────────

const nextServer = { NextResponse: { json: (body, init) => ({ status: init?.status ?? 200, body }) } }

function signupRoute(limits = {}) {
  const counted = []
  let created = 0
  const load = makeLoader({
    'next/server': nextServer,
    '@/lib/supabase/server': { createClient: async () => ({}) },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      auth: { admin: { createUser: async () => { created += 1; return { data: { user: { id: 'new' } }, error: null } } } },
      from: () => ({ insert: () => Promise.resolve({ data: null, error: null }) }),
    }) },
    '@/lib/security/rate-limit': {
      checkRateLimit: async (_request, name, limit) => { counted.push([name, limit]); return { success: !limits.address } },
      rateLimit: (key, limit) => { counted.push([key, limit]); return { success: !limits.email } },
    },
  })
  const route = load('app/api/auth/signup/route.ts')
  const good = { email: 'Ada@Example.com', password: 'longenough', full_name: 'Ada' }
  return { post: body => route.POST({ json: async () => ({ ...good, ...body }) }), counted, created: () => created }
}

test('a mistake on the request form is explained and never uses up the shared sign-up allowance', async () => {
  const route = signupRoute()
  for (const [body, message] of [[{ full_name: ' ' }, /full name/], [{ email: 'ada' }, /valid email/], [{ email: `${'a'.repeat(250)}@x.co` }, /valid email/], [{ password: 'short' }, /at least 8/]]) {
    const answer = await route.post(body)
    assert.equal(answer.status, 400)
    assert.match(answer.body.error, message)
  }
  assert.deepEqual(route.counted, [])
  assert.equal(route.created(), 0)

  await route.post({})
  assert.deepEqual(route.counted, [['auth-signup-email:ada@example.com', 5], ['auth-signup', 40]])

  for (const limits of [{ email: true }, { address: true }]) {
    const limited = signupRoute(limits)
    const answer = await limited.post({})
    assert.equal(answer.status, 429)
    assert.match(answer.body.error, /Wait 5 minutes/)
    assert.equal(limited.created(), 0)
  }
})

test('a refused sign-in never ends the officer\'s other devices', () => {
  const calls = read('app/api/auth/login/route.ts').match(/auth\.signOut\([^)]*\)/g)
  assert.equal(calls.length, 2)
  for (const call of calls) assert.equal(call, "auth.signOut({ scope: 'local' })")
})

test('a reset can never set the platform owner\'s password, however the request was approved', () => {
  const source = read('app/api/auth/reset-password/confirm/route.ts')
  assert.match(source, /activation_status !== 'active' \|\| isPermanentOwnerEmail\(targetUser\.email\)/)
  assert.ok(source.indexOf('isPermanentOwnerEmail(targetUser') < source.indexOf('updateUserById('))
})

// ─── Sign-in page helpers ───────────────────────────────────────────────────

const memoryStore = () => {
  const map = new Map()
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) }
}
function authClient(fetch) {
  const window = { localStorage: memoryStore(), sessionStorage: memoryStore() }
  return { ...makeLoader({ '@/lib/notify': notify }, { window, fetch })('app/(auth)/login/auth-client.ts'), window }
}

test('a requested reset survives the phone closing the app, for as long as its cookie', () => {
  const client = authClient()
  const now = Date.now()
  // The change-password screen leaves its note in sessionStorage.
  client.window.sessionStorage.setItem(client.RESET_STORAGE_KEY, JSON.stringify({ email: 'ada@example.com', timestamp: now }))
  assert.equal(client.readPendingReset(now).email, 'ada@example.com')
  client.window.sessionStorage.removeItem(client.RESET_STORAGE_KEY)
  assert.equal(client.readPendingReset(now + 60_000).email, 'ada@example.com', 'kept in localStorage')
  assert.equal(client.readPendingReset(now + 2 * 60 * 60 * 1000), null)
  client.forgetPendingReset()
  assert.equal(client.readPendingReset(now), null)
  client.window.localStorage.setItem(client.RESET_STORAGE_KEY, '{broken')
  assert.equal(client.readPendingReset(now), null)
})

test('a busy or unreachable server says nothing about a reset request', async () => {
  assert.equal(await authClient(async () => ({ ok: false, status: 500, json: async () => ({ status: 'none' }) })).readResetStatus(), null)
  assert.equal(await authClient(async () => { throw new TypeError('Load failed') }).readResetStatus(), null)
  assert.deepEqual(plain(await authClient(async () => ({ ok: true, json: async () => ({ status: 'approved' }) })).readResetStatus()), { status: 'approved' })
})

test('a refusal is shown in the server\'s words, and a lost connection is left to be translated', async () => {
  const wait = { timeoutMs: 1000, tooLong: 'Too long' }
  const refused = authClient(async () => ({ ok: false, status: 401, json: async () => ({ error: 'Invalid email or password.' }) }))
  await assert.rejects(refused.postAuth('/x', {}, wait), error => error.userFacing && error.message === 'Invalid email or password.')
  const offline = authClient(async () => { throw new TypeError('Load failed') })
  await assert.rejects(offline.postAuth('/x', {}, wait), error => !error.userFacing && error.message === 'Load failed')
  const silent = authClient((_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))))
  await assert.rejects(silent.postAuth('/x', {}, { timeoutMs: 5, tooLong: 'Too long' }), error => error.userFacing && error.message === 'Too long')
})

test('the request form names each field to correct, in order', () => {
  const { signupProblems } = authClient()
  assert.deepEqual(Object.keys(signupProblems({ fullName: ' ', email: '', password: '' })), ['fullName', 'email', 'password'])
  assert.deepEqual(plain(signupProblems({ fullName: 'Ada', email: 'ada@example.com', password: 'longenough' })), {})
})

test('/signup and the home page lead to the request form', () => {
  let went = null
  makeLoader({ 'next/navigation': { redirect: to => { went = to } } })('app/(auth)/signup/page.tsx').default()
  assert.equal(went, '/login?mode=signup')
  const landing = read('components/landing/LandingPage.tsx')
  assert.match(landing, /href="\/login\?mode=signup"[^>]*>Request access</)
  // The Android file does not alert while closed: the hero leads to the card that says so.
  assert.match(landing, /from === 'hero' && target === 'android' && link\) \{ document\.getElementById\('download'\)\?\.scrollIntoView\(\); return \}/)
})

test('turning everyone\'s alerts off ends by itself unless chosen otherwise, and says when', () => {
  const controls = read('components/platform/PlatformControls.tsx')
  assert.match(controls, /useState<ResumeOption>\('60'\)/)
  assert.match(controls, /They turn back on by themselves on \$\{formatLagosDateTime\(backOn\)\}/)
})

// ─── Screens ────────────────────────────────────────────────────────────────

test('the account screens in a real page', NEEDS_DOM, async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://tcnp.example/login', pretendToBeVisual: true })
  const previous = new Map()
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'MutationObserver', 'Event', 'KeyboardEvent', 'MouseEvent', 'IS_REACT_ACT_ENVIRONMENT']) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'IS_REACT_ACT_ENVIRONMENT' ? true : name === 'window' ? dom.window : dom.window[name] })
  }
  const React = require('react')
  const { act } = React
  const { createRoot } = require('react-dom/client')
  let root = createRoot(document.getElementById('root'))
  t.after(async () => {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [name, descriptor] of previous) descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]
  })
  const h = React.createElement
  const nothing = () => null
  const box = ({ children }) => h('div', null, children)
  const globals = { document, window: dom.window, navigator: dom.window.navigator }
  const mount = async element => {
    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root'))
    await act(async () => root.render(element))
  }
  const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.includes(label))
  const click = async node => { assert.ok(node); await act(async () => { node.click(); await new Promise(resolve => setTimeout(resolve, 0)) }) }
  const type = async (id, value) => act(async () => {
    const input = document.getElementById(id)
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  const submit = async () => act(async () => {
    document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  await t.test('sign-in page: public words only, the reason for being here, and the way back to a reset', async () => {
    let answer = { ok: false, json: async () => ({}) }
    const requests = []
    const load = makeLoader({
      '@/lib/notify': notify, sonner: { toast: { success() {}, error() {} } },
      'next/navigation': { useRouter: () => ({ replace() {} }) },
      'next/image': { __esModule: true, default: nothing },
      '@/lib/supabase/client': { createClient: () => null },
      '@/lib/password-reset-handoff': { consumeResetPrefill: () => null },
      '@/lib/location-sharing': { setLocationSharingEnabled() {} },
      '@/lib/safe-destination': { safeDestination: () => '/dashboard' },
    }, { ...globals, fetch: async (url, init) => { requests.push([url, init]); return answer } })
    const LoginPage = load('app/(auth)/login/page.tsx').default

    dom.window.history.replaceState(null, '', '/login?reason=expired')
    await mount(h(LoginPage))
    assert.match(document.body.textContent, /Your session ended\. Sign in to carry on/)
    dom.window.history.replaceState(null, '', '/login?reason=inactive')
    await mount(h(LoginPage))
    assert.match(document.body.textContent, /This account is not active/)

    dom.window.history.replaceState(null, '', '/login?mode=signup')
    await mount(h(LoginPage))
    const shown = document.body.textContent
    assert.match(shown, /Airport/)
    assert.doesNotMatch(shown, /Oscar|November|\bDen\b|\bNest\b|Command/)
    assert.ok(document.querySelector('option[value="Alpha Oscar"]'), 'the stored values stay as they were')

    await submit()
    assert.equal(requests.length, 0, 'nothing is sent while a field is wrong')
    assert.equal(document.activeElement.id, 'signup-name')
    assert.match(document.getElementById('signup-name-note').textContent, /Enter your full name/)
    await type('signup-name', 'Ada'); await type('signup-email', 'ada@example.com'); await type('signup-password', 'longenough')
    answer = { ok: true, json: async () => ({ ok: true }) }
    await submit()
    assert.match(document.body.textContent, /Request received/)

    // Back after the phone closed the app. A busy answer loses nothing.
    dom.window.history.replaceState(null, '', '/login')
    const note = JSON.stringify({ email: 'ada@example.com', timestamp: Date.now() })
    dom.window.localStorage.setItem('tcnp_reset_session', note)
    answer = { ok: false, status: 503, json: async () => ({}) }
    await mount(h(LoginPage))
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
    assert.ok(button('Continue your password reset'))
    assert.ok(dom.window.localStorage.getItem('tcnp_reset_session'))
    answer = { ok: true, json: async () => ({ status: 'approved' }) }
    await mount(h(LoginPage))
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
    assert.ok(document.getElementById('new-password'), 'the approval is picked up where it was left')

    // Asking for access first does not hide the reset on the sign-in tab.
    dom.window.history.replaceState(null, '', '/login?mode=signup')
    await mount(h(LoginPage))
    await click(button('Sign in'))
    assert.ok(button('Continue your password reset'))

    // The waiting screen: a server that is busy is not called a lost connection, and nothing is given up.
    answer = { ok: false, status: 503, json: async () => ({}) }
    await click(button('Continue your password reset'))
    assert.match(document.body.textContent, /If ada@example\.com belongs to an active account/)
    assert.match(document.body.textContent, /Could not check just now, still trying/)
    assert.doesNotMatch(document.body.textContent, /No connection/)
    assert.ok(dom.window.localStorage.getItem('tcnp_reset_session'))
    // Not checked while the officer is not looking, and at once when they are back.
    const before = requests.length
    const visibility = state => act(async () => {
      Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: state })
      document.dispatchEvent(new dom.window.Event('visibilitychange'))
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    await visibility('hidden')
    assert.equal(requests.length, before)
    answer = { ok: true, json: async () => ({ status: 'rejected', rejectionReason: 'Call me first' }) }
    await visibility('visible')
    assert.equal(requests.length, before + 1)
    assert.match(document.body.textContent, /Note: Call me first/)
  })

  await t.test('change password: the server\'s reason is shown, and a wrong password goes under its field', async () => {
    const shown = []
    let answer = { ok: false, json: async () => ({ error: 'Current password is incorrect' }) }
    const Page = makeLoader({
      '@/lib/notify': { ...notify, notifyError: (error, fallback) => { const message = notify.notifyError(error, fallback); shown.push([message, !!error.userFacing]); return message } },
      sonner: { toast: { success: message => shown.push([message]), error() {} } },
      '@/lib/utils': { cn: require('clsx').clsx },
      'next/navigation': { useRouter: () => ({ back() {}, push() {} }) },
      '@/lib/password-reset-handoff': { startForgotPasswordFlow: async () => false },
      '@/components/providers/ConfirmProvider': { useConfirm: () => async () => false },
      '@/components/ui/page-header': { PageHeader: nothing },
    }, { ...globals, fetch: async () => answer })('app/(dashboard)/change-password/page.tsx').default
    await mount(h(Page))
    await type('current-password', 'mistyped'); await type('new-password', 'longenough'); await type('confirm-password', 'longenough')
    await submit()
    assert.deepEqual(shown, [['Current password is incorrect', true]], 'a refusal, so it is not filed as an app error')
    assert.equal(document.getElementById('current-password-note').textContent, 'Current password is incorrect')
    assert.equal(document.activeElement.id, 'current-password')
    assert.equal(document.getElementById('new-password').value, 'longenough', 'nothing has to be typed again')
    await type('current-password', 'right')
    assert.equal(document.getElementById('current-password-note'), null)
    answer = { ok: false, json: async () => ({ error: 'Too many attempts. Wait 5 minutes, then try again.' }) }
    await submit()
    assert.equal(shown[1][0], 'Too many attempts. Wait 5 minutes, then try again.')
    assert.equal(document.getElementById('current-password-note'), null)
  })

  await t.test('own profile: only what was typed is saved, and nothing else is put back', async () => {
    const writes = [], errors = [], asked = []
    let user = { id: 'o1', email: 'ada@example.com', role: 'viewer', full_name: 'Ada Obi', phone: '0801', oscar: null, team: null, photo_url: 'p.jpg', date_of_birth: null, city: 'Ikeja', profile_completed_at: null }
    let stay = true
    const selects = []
    let cropped
    const load = makeLoader({
      '@/lib/notify': { ...notify, notifyError: (_, message) => errors.push(message) },
      '@/lib/save-check': { mustSave: async request => (await request).data },
      sonner: { toast: { success: (...message) => asked.push(message), error() {} } },
      '@/lib/utils': { cn: require('clsx').clsx, normalizeOscarLabel: value => value },
      '@/lib/supabase/client': { createClient: () => ({ storage: { from: () => ({ getPublicUrl: path => ({ data: { publicUrl: `https://photos.example/${path}` } }) }) }, from: () => ({ update: payload => ({ eq: () => ({ select: async () => { writes.push(payload); return { data: [{ id: 'o1' }], error: null } } }) }) }) }) },
      '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries() {}, setQueryData: (_, update) => { user = update(user) } }) },
      '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user, isLoading: false }) },
      '@/hooks/useUnitAccess': { useMyUnitMemberships: () => ({ memberships: [] }) },
      '@/lib/second-oscar': { oscarLabel: slug => slug, unitSlugForOscarLabel: () => null },
      '@/components/tracking/LocationSharingControl': { LocationSharingControl: nothing },
      '@/components/tracking/BackgroundTrackerControl': { BackgroundTrackerControl: nothing },
      '@/components/notifications/DeviceNotificationControl': { DeviceNotificationControl: nothing },
      '@/components/profile/CompletionRing': { CompletionRing: nothing },
      '@/components/profile/HeadshotCropDialog': { HeadshotCropDialog: ({ onCropped }) => { cropped = onCropped; return null } },
      '@/components/providers/CelebrateProvider': { useCelebrate: () => () => {} },
      '@/components/providers/ConfirmProvider': { useConfirm: () => async () => { asked.push('leave?'); return !stay } },
      '@/lib/headshot-image': {}, '@/lib/photo-upload': {}, '@/lib/photo-thumb-upload': { uploadPhotoWithThumb: async (_put, path) => ({ path, error: null }) },
      '@/components/ui/avatar': { Avatar: box, AvatarImage: nothing, AvatarFallback: box },
      '@/components/ui/select': { Select: ({ children, onValueChange }) => { selects.push(onValueChange); return h('div', null, children) }, SelectTrigger: ({ children, ...props }) => h('button', { ...props, type: 'button' }, children), SelectValue: nothing, SelectContent: nothing, SelectItem: nothing },
      'framer-motion': { motion: { div: box } },
      'next/link': { __esModule: true, default: props => h('a', props) },
    }, globals)
    const ProfilePage = load('app/(dashboard)/profile/page.tsx').default
    const render = () => act(async () => root.render(h(ProfilePage)))
    await mount(h(ProfilePage))
    assert.match(document.body.textContent, /Required details done/)
    assert.match(document.body.textContent, /Waiting for an administrator to assign: Oscar unit, Protocol team/)
    assert.equal(button('Save profile'), undefined, 'nothing to save yet')

    // Typed, then put back: not an edit any more, so a newer record still shows.
    await type('profile-phone', '0801 ')
    await type('profile-phone', '0801')
    assert.equal(button('Save profile'), undefined)

    await type('profile-city', 'Lekki')
    assert.ok(button('Save profile'))
    user = { ...user, phone: '0809' } // corrected on another device; the fresh record arrives
    await render()
    assert.equal(document.getElementById('profile-phone').value, '0809')
    assert.equal(document.getElementById('profile-city').value, 'Lekki')

    // A tap on a link asks first.
    let followed = 0
    const link = document.querySelector('a[href="/change-password"]')
    link.addEventListener('click', event => { followed += 1; event.preventDefault() })
    await click(link)
    assert.equal(followed, 0)
    stay = false
    await click(link)
    assert.equal(followed, 1)
    assert.equal(asked.filter(entry => entry === 'leave?').length, 2)

    await submit()
    assert.equal(writes.length, 1)
    const { updated_at: _at, ...sent } = writes[0]
    assert.deepEqual(plain(sent), { city: 'Lekki', profile_completed_at: null })
    await render()
    assert.equal(button('Save profile'), undefined)

    // Half a birthday is not a birthday. The first two selects are its month and day.
    selects.length = 0
    await render()
    await act(async () => selects[0]('03', ''))
    assert.match(document.getElementById('profile-birthday-note').textContent, /Choose the day too/)
    await submit()
    assert.equal(writes.length, 1)
    // The select reports a blank on its own when its list changes; nobody chose that.
    selects.length = 0
    await render()
    await act(async () => { selects[0](''); selects[1]('') })
    assert.match(document.getElementById('profile-birthday-note').textContent, /Choose the day too/)
    selects.length = 0
    await render()
    await act(async () => selects[1]('14'))
    await submit()
    assert.equal(writes[1].date_of_birth, '2000-03-14')

    await type('profile-full-name', ' ')
    await submit()
    assert.equal(writes.length, 2, 'a blank name is never sent')
    assert.match(document.getElementById('profile-full-name-error').textContent, /Enter your full name/)
    assert.equal(document.activeElement.id, 'profile-full-name')

    // A new photo keeps what is typed, and never takes away the date the profile was completed.
    user = { ...user, profile_completed_at: '2026-01-01T00:00:00Z' }
    await render()
    await act(async () => cropped({}))
    assert.equal(writes.length, 3)
    assert.match(writes[2].photo_url, /^https:\/\/photos\.example\/o1\/headshot-/)
    assert.equal('profile_completed_at' in writes[2], false)
    assert.equal(document.getElementById('profile-full-name').value, ' ')
    assert.deepEqual(errors, [])
  })

  await t.test('officer picker: a tick never moves the rows, the cap is stated, a failure can be retried', async () => {
    const officers = Array.from({ length: 35 }, (_, index) => ({ id: `o${index}`, full_name: `Officer ${index}`, status: 'active' }))
    let query = { data: officers, isPending: false, isError: false, fetchStatus: 'idle' }
    let retried = 0
    const { OfficerPicker } = makeLoader({
      '@tanstack/react-query': { useQuery: () => ({ ...query, refetch: () => { retried += 1 } }) },
      '@/lib/utils': { cn: require('clsx').clsx },
      '@/lib/officer-directory': { officerRoleLabel: role => role },
    }, globals)('components/platform/OfficerPicker.tsx')
    function Host({ start, showAll }) {
      const [selected, setSelected] = React.useState(start)
      return h(OfficerPicker, { label: 'Pick', showAll, selected, onToggle: officer => setSelected(now => now.includes(officer.id) ? now.filter(id => id !== officer.id) : [...now, officer.id]) })
    }
    const rows = () => [...document.querySelectorAll('[role="checkbox"]')].map(row => row.querySelector('span span').textContent)
    await mount(h(Host, { start: ['o7'] }))
    assert.equal(rows()[0], 'Officer 7', 'already ticked when it opened')
    const before = rows()
    await click(document.querySelectorAll('[role="checkbox"]')[5])
    assert.deepEqual(rows(), before)
    assert.match(document.body.textContent, /Showing 30 of 35/)
    await type(document.querySelector('input').id, 'Officer 34')
    await click(document.querySelector('[role="checkbox"]'))
    await type(document.querySelector('input').id, '')
    assert.equal(rows().at(-1), 'Officer 34', 'someone found by a search stays in view once ticked')

    query = { data: undefined, isPending: false, isError: true, fetchStatus: 'idle' }
    await mount(h(Host, { start: [], showAll: true }))
    assert.doesNotMatch(document.body.textContent, /0 officers/, 'a failed load is not an empty list')
    await click(button('Try again'))
    assert.equal(retried, 1)
    query = { data: undefined, isPending: true, isError: false, fetchStatus: 'paused' }
    await mount(h(Host, { start: [] }))
    assert.match(document.body.textContent, /You are offline/)
  })

  await t.test('photo cropper: two fingers zoom, a second finger never makes the photo jump', async () => {
    const { HeadshotCropDialog } = makeLoader({
      '@/lib/notify': notify, '@/lib/utils': { cn: require('clsx').clsx },
      '@/components/ui/dialog': { Dialog: box, DialogContent: box, DialogDescription: box, DialogHeader: box, DialogTitle: box },
    }, { ...globals, URL: { createObjectURL: () => 'blob:1', revokeObjectURL() {} } })('components/profile/HeadshotCropDialog.tsx')
    await mount(h(HeadshotCropDialog, { file: new dom.window.File(['x'], 'a.jpg', { type: 'image/jpeg' }), open: true, onClose() {}, onCropped() {} }))
    const img = document.querySelector('img[alt="Crop preview"]')
    Object.defineProperty(img, 'naturalWidth', { value: 288 })
    Object.defineProperty(img, 'naturalHeight', { value: 576 })
    await act(async () => { img.dispatchEvent(new dom.window.Event('load')) })
    const frame = img.parentElement
    const view = () => {
      const [, x, y, scale] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(img.style.transform)
      return [Number(x), Number(y), Number(scale)]
    }
    const pointer = (kind, id, x, y) => act(async () => {
      const event = new dom.window.MouseEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y })
      Object.defineProperty(event, 'pointerId', { value: id })
      frame.dispatchEvent(event)
    })
    assert.deepEqual(view(), [0, 144, 1], 'starts at the top of a tall photo')
    await pointer('pointerdown', 1, 144, 144)
    await pointer('pointermove', 1, 144, 124)
    assert.deepEqual(view(), [0, 124, 1], 'one finger moves it')
    // A phone hands the touch from the photo to the frame; that is not the finger lifting.
    await act(async () => {
      const event = new dom.window.MouseEvent('lostpointercapture', { bubbles: true })
      Object.defineProperty(event, 'pointerId', { value: 1 })
      img.dispatchEvent(event)
    })
    await pointer('pointermove', 1, 144, 114)
    assert.deepEqual(view(), [0, 114, 1])
    await pointer('pointermove', 1, 144, 124)
    await pointer('pointerdown', 2, 144, 164)
    assert.deepEqual(view(), [0, 124, 1], 'the second finger landing changes nothing')
    await pointer('pointermove', 2, 144, 204)
    assert.equal(view()[2], 2, 'twice as far apart is twice as large')
    await pointer('pointercancel', 2, 144, 204)
    const kept = view()
    await pointer('pointermove', 1, 144, 124)
    assert.deepEqual(view(), kept, 'carrying on with one finger starts from here')
    await pointer('pointerup', 1, 144, 124)
    await pointer('pointermove', 1, 10, 10)
    assert.deepEqual(view(), kept)
    await act(async () => { frame.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    assert.equal(view()[0], kept[0] + 12)
  })
})
