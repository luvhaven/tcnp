// A check that got no answer must never be told to the officer as a refusal,
// and one officer's attempts must never use up another's. These run the real
// routes and the real limiter over a pretend Supabase.
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { NextRequest } = require('next/server')
const { loadTs } = require('./helpers/documents.cjs')

const OFFICER = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const ACTIVE = { id: OFFICER, role: 'admin', has_admin_access: true, activation_status: 'active', is_active: true, full_name: 'Ada' }
const NOT_CHECKED = 'Could not check your access. Please retry.'

// What auth-js gives back from getUser() in each case.
const UNANSWERED = [
  { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' },
  { name: 'AuthRetryableFetchError', status: 503, message: 'unavailable' },
  { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'busy' },
  { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'down' },
  { name: 'AuthUnknownError', message: 'not JSON' },
]
const SIGNED_OUT = [
  { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' },
  { name: 'AuthApiError', status: 403, code: 'bad_jwt', message: 'expired' },
]

/** `state.read(table)` answers every read; `state.hits` is the shared limit store. */
function load(file, state) {
  Object.assign(state, { hits: new Map(), rpcs: [], user: 'user' in state ? state.user : { id: OFFICER, email: 'ada@x.test' } })
  const from = table => {
    const chain = new Proxy({}, { get: (_, name) => name === 'then'
      ? (ok, fail) => Promise.resolve(state.read?.(table) ?? { data: null, error: null }).then(ok, fail)
      : () => chain })
    return chain
  }
  const rpc = async (name, args) => {
    if (name === 'rate_limit_hit') {
      const hits = (state.hits.get(args.p_key) ?? 0) + 1
      state.hits.set(args.p_key, hits)
      return { data: [{ allowed: hits <= args.p_limit, remaining: 0 }], error: null }
    }
    state.rpcs.push(name)
    return state.rpc?.(name) ?? { data: null, error: null }
  }
  const client = {
    from, rpc: (name, args) => Object.assign(rpc(name, args), { single: () => rpc(name, args) }),
    auth: {
      getUser: async () => ({ data: { user: state.authError ? null : state.user }, error: state.authError ?? null }),
      updateUser: async () => { state.changed = true; return { error: null } },
    },
  }
  return loadTs(file, {
    '@/lib/supabase/server': { createClient: async () => client },
    '@/lib/supabase/admin': { createAdminClient: () => client },
    '@/lib/monitoring/report-server-error': { reportServerError() {} },
    '@supabase/supabase-js': { createClient: () => ({ auth: {
      signInWithPassword: async () => { state.tried = (state.tried ?? 0) + 1; return state.signIn ?? { data: { user: state.user }, error: null } },
      signOut: async () => ({}),
    } }) },
  })
}

const quiet = t => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'warn', () => {}) }
const request = (body, { ip = '10.0.0.1', cookie, method = 'POST', path = '/x', origin = 'https://tcnp.example' } = {}) => new NextRequest(`https://tcnp.example${path}`, {
  method, headers: { origin, 'x-real-ip': ip, ...(cookie ? { cookie } : {}) }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
})
const told = async response => [response.status, (await response.json()).error]
const users = answer => table => table === 'users' ? answer : undefined

// ─── Who is asking ──────────────────────────────────────────────────────────

for (const [name, file, helper, signedOut, refused] of [
  ['chat', 'lib/chat-server.ts', 'getChatCaller', 'Sign in to open chat.', 'Your account does not currently have chat access.'],
  ['documents', 'lib/documents/store.ts', 'getDocumentCaller', 'Sign in to use documents', 'Your account cannot use documents'],
]) {
  test(`${name}: a check with no answer is a 503, a true refusal keeps its 401 or 403`, async () => {
    const ask = async state => {
      const caller = await load(file, state)[helper]()
      return 'error' in caller ? told(caller.error) : [200]
    }
    for (const authError of UNANSWERED) assert.deepEqual(await ask({ authError }), [503, NOT_CHECKED], JSON.stringify(authError))
    for (const error of [{ code: '57014', message: 'statement timeout' }, { message: 'TypeError: fetch failed' }, { code: 'PGRST301', message: 'JWT' }]) {
      assert.deepEqual(await ask({ read: users({ data: null, error }) }), [503, NOT_CHECKED], JSON.stringify(error))
    }
    for (const authError of SIGNED_OUT) assert.deepEqual(await ask({ authError }), [401, signedOut], JSON.stringify(authError))
    assert.deepEqual(await ask({ user: null }), [401, signedOut])
    for (const row of [null, { ...ACTIVE, is_active: false }, { ...ACTIVE, activation_status: 'pending' }]) {
      assert.deepEqual(await ask({ read: users({ data: row, error: null }) }), [403, refused])
    }
    assert.deepEqual(await ask({ read: users({ data: ACTIVE, error: null }) }), [200])
  })
}

const params = { params: Promise.resolve({ id: OFFICER }) }
const ROUTES = [
  ['app/api/officers/list/route.ts', 'GET'], ['app/api/officers/online/route.ts', 'GET'], ['app/api/officers/online/[id]/phone/route.ts', 'GET'],
  ['app/api/officers/by-program/route.ts', 'GET'], ['app/api/officers/participation/route.ts', 'GET'],
  ['app/api/officers/[id]/details/route.ts', 'GET'], ['app/api/officers/[id]/assignment/route.ts', 'PATCH'],
  ['app/api/officers/toggle-activation/route.ts', 'POST'], ['app/api/flights/route.ts', 'GET'], ['app/api/flights/watch/route.ts', 'GET'],
  ['app/api/admin/password-resets/route.ts', 'GET'], ['app/api/admin/password-resets/approve/route.ts', 'POST'],
  ['app/api/admin/password-resets/reject/route.ts', 'POST'], ['app/api/papas/[id]/role-update/route.ts', 'PATCH', 404],
  ['app/api/missions/request-availability/route.ts', 'POST'],
]
for (const [file, method, missing = 403] of ROUTES) {
  test(`${file.slice(8, -9)} says it could not check, and still refuses on a true answer`, async t => {
    quiet(t)
    const ask = async state => (await told(await load(file, state)[method](request({}, { method, path: '/x?program_id=p1' }), params)))
    assert.deepEqual(await ask({ authError: UNANSWERED[0] }), [503, NOT_CHECKED])
    assert.deepEqual(await ask({ read: users({ data: null, error: { code: '57014', message: 'timeout' } }) }), [503, NOT_CHECKED])
    assert.equal((await ask({ authError: SIGNED_OUT[0] }))[0], 401)
    assert.equal((await ask({ read: users({ data: null, error: null }) }))[0], missing)
    assert.equal((await ask({ read: users({ data: { ...ACTIVE, is_active: false }, error: null }) }))[0], 403)
  })
}

// ─── Change password ────────────────────────────────────────────────────────

const change = { current_password: 'the-old-one', new_password: 'a-new-longer-one' }
const changeRoute = state => load('app/api/auth/change-password/route.ts', Object.assign(state, { read: state.read ?? users({ data: ACTIVE, error: null }) }))

test('a busy or silent sign-in service is never told to the officer as a wrong password', async t => {
  quiet(t)
  const wrong = { name: 'AuthApiError', status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' }
  for (const [error, status, text] of [
    [UNANSWERED[2], 429, 'Too many sign-ins right now. Please wait a minute and try again.'],
    [UNANSWERED[0], 503, 'Could not check your password. Please try again.'],
    [UNANSWERED[1], 503, 'Could not check your password. Please try again.'],
    [UNANSWERED[3], 503, 'Could not check your password. Please try again.'],
    [UNANSWERED[4], 503, 'Could not check your password. Please try again.'],
    [wrong, 400, 'Current password is incorrect'],
  ]) {
    const state = { signIn: { data: { user: null }, error } }
    assert.deepEqual(await told(await changeRoute(state).POST(request(change))), [status, text])
    assert.equal(state.changed, undefined)
  }
  // Somebody else's account answering is still a no.
  assert.deepEqual(await told(await changeRoute({ signIn: { data: { user: { id: OTHER } }, error: null } }).POST(request(change))), [400, 'Current password is incorrect'])
  assert.equal((await changeRoute({}).POST(request(change))).status, 200)
})

test('change password: an outage is not an ended session or an inactive account', async t => {
  quiet(t)
  assert.deepEqual(await told(await changeRoute({ authError: UNANSWERED[0] }).POST(request(change))), [503, NOT_CHECKED])
  assert.deepEqual(await told(await changeRoute({ read: users({ data: null, error: { message: 'down' } }) }).POST(request(change))), [503, NOT_CHECKED])
  assert.equal((await changeRoute({ authError: SIGNED_OUT[0] }).POST(request(change))).status, 401)
  assert.equal((await changeRoute({ read: users({ data: { ...ACTIVE, is_active: false }, error: null }) }).POST(request(change))).status, 403)
})

// ─── Limits: one person's attempts are their own ────────────────────────────

test('change password is limited for the officer, before the password is tried, and mistakes on the form are free', async t => {
  quiet(t)
  const state = { read: users({ data: ACTIVE, error: null }), signIn: { data: { user: null }, error: { name: 'AuthApiError', status: 400, message: 'no' } } }
  const route = load('app/api/auth/change-password/route.ts', state)
  for (let n = 0; n < 8; n += 1) assert.equal((await route.POST(request({ current_password: 'x', new_password: 'short' }))).status, 400)
  assert.equal(state.hits.size, 0)
  // Moving to another network does not start the count again.
  for (let n = 0; n < 5; n += 1) assert.equal((await route.POST(request(change, { ip: `10.0.0.${n}` }))).status, 400)
  assert.equal((await route.POST(request(change, { ip: '10.0.0.99' }))).status, 429)
  assert.equal(state.tried, 5)
  // A second officer on the same Wi-Fi still can.
  state.user = { id: OTHER, email: 'ben@x.test' }
  assert.equal((await route.POST(request(change))).status, 400)
  assert.equal(state.tried, 6)
})

test('a reset request is limited for the email, the same whether or not it has an account', async t => {
  quiet(t)
  for (const account of [null, ACTIVE]) {
    const state = { read: table => table === 'users' ? { data: account, error: null } : { data: { id: 'r1' }, error: null } }
    const route = load('app/api/auth/reset-password/request/route.ts', state)
    const ask = async (email, ip) => { const response = await route.POST(request({ email }, { ip })); return [response.status, JSON.stringify(await response.json())] }
    for (let n = 0; n < 8; n += 1) assert.equal((await ask('not an email'))[0], 400)
    assert.equal(state.hits.size, 0, 'a mistyped address costs nothing')
    const submitted = [200, JSON.stringify({ success: true, status: 'pending', message: 'If this email belongs to an active account, administrators have been asked to approve a reset. Keep this page open.' })]
    for (let n = 0; n < 5; n += 1) assert.deepEqual(await ask('Ada@X.test', `10.0.1.${n}`), submitted)
    assert.deepEqual(await ask('ada@x.test', '10.0.1.9'), [429, JSON.stringify({ error: 'Too many reset requests. Please wait a few minutes before trying again.' })])
    assert.deepEqual(await ask('ben@x.test', '10.0.1.1'), submitted, 'the next officer is not held up')
    for (const key of state.hits.keys()) assert.doesNotMatch(key, /x\.test/, 'the stored key never holds the email')
  }
})

test('many officers on one Wi-Fi can ask for a reset, up to a wide limit', async t => {
  quiet(t)
  const route = load('app/api/auth/reset-password/request/route.ts', {})
  const answers = []
  for (let n = 0; n < 41; n += 1) answers.push((await route.POST(request({ email: `officer${n}@x.test` }))).status)
  assert.deepEqual([...new Set(answers.slice(0, 40))], [200])
  assert.equal(answers[40], 429)
})

test('setting the new password is limited for that reset alone', async t => {
  quiet(t)
  const state = {}
  const route = load('app/api/auth/reset-password/confirm/route.ts', state)
  const ask = (token, newPassword = 'a-new-longer-one') => route.POST(request({ newPassword }, { cookie: token ? `tcnp_reset=${token}` : undefined }))
  const mine = 'a'.repeat(64), theirs = 'b'.repeat(64)
  for (let n = 0; n < 8; n += 1) { assert.equal((await ask(mine, 'short')).status, 400); assert.equal((await ask(null)).status, 400) }
  assert.equal(state.hits.size, 0)
  for (let n = 0; n < 6; n += 1) assert.equal((await ask(mine)).status, 403)
  assert.equal((await ask(mine)).status, 429)
  assert.equal((await ask(theirs)).status, 403)
  const stored = createHash('sha256').update(mine).digest('hex')
  for (const key of state.hits.keys()) assert.ok(!key.includes(mine) && !key.includes(stored))
})

test('a leader correcting a mission request is not held up, and neither is the next leader', async t => {
  quiet(t)
  const state = {
    read: table => table === 'users' ? { data: ACTIVE, error: null } : { data: { id: 'p1', name: 'WOFBEC' }, error: null },
    rpc: name => name === 'send_mission_availability_request' ? { data: { request_id: 'm1', recipients: 3 }, error: null } : { data: 'live', error: null },
  }
  const route = load('app/api/missions/request-availability/route.ts', state)
  const good = { program_id: 'p1', deadline: '2999-01-01T10:00:00Z' }
  for (let n = 0; n < 6; n += 1) assert.equal((await route.POST(request({ ...good, deadline: '2020-01-01' }))).status, 400)
  assert.equal(state.hits.size, 0)
  for (let n = 0; n < 3; n += 1) assert.equal((await route.POST(request(good))).status, 200)
  assert.equal((await route.POST(request(good))).status, 429)
  state.user = { id: OTHER }
  assert.equal((await route.POST(request(good))).status, 200)
})

test('location: a whole muster on one Wi-Fi can start sharing, and an outage is not a sign-out', async () => {
  for (const [file, body, each, more = []] of [
    ['app/api/location/device-token/route.ts', { deviceId: 'a94c4005-ae30-4f03-accf-095e100f31ea' }, 20, ['DELETE']],
    ['app/api/location/companion/route.ts', {}, 20, ['GET', 'DELETE']],
    ['app/api/location-sharing/route.ts', { enabled: true }, 40, ['GET']],
  ]) {
    const state = {}
    const route = load(file, state)
    for (let n = 0; n < 45; n += 1) {
      state.user = { id: `officer-${n}` }
      assert.equal((await route.POST(request(body))).status, 200, `${file} officer ${n}`)
    }
    for (let n = 1; n < each; n += 1) assert.equal((await route.POST(request(body))).status, 200)
    assert.equal((await route.POST(request(body))).status, 429, `${file} one officer over their own limit`)

    for (const method of ['POST', ...more]) {
      state.authError = UNANSWERED[0]
      assert.deepEqual(await told(await route[method](request(body, { method }))), [503, NOT_CHECKED], `${file} ${method}`)
      state.authError = SIGNED_OUT[0]
      assert.equal((await route[method](request(body, { method }))).status, 401)
    }
  }
})

// ─── Calling an officer from "Online now" ───────────────────────────────────

test('a phone number is only given for an officer who is online and listed, and nothing else with it', async t => {
  quiet(t)
  const route = 'app/api/officers/online/[id]/phone/route.ts'
  const online = { ...ACTIVE, is_online: true, last_seen: new Date().toISOString(), is_directory_hidden: false, phone: ' +234 801 234 5678 ', email: 'ada@x.test' }
  const ask = async (row, id = OTHER) => {
    const response = await load(route, { read: users({ data: row, error: null }) }).GET(request({}, { method: 'GET' }), { params: Promise.resolve({ id }) })
    return [response.status, await response.json()]
  }
  assert.deepEqual(await ask(online), [200, { phone: '+234 801 234 5678' }])
  assert.deepEqual(await ask({ ...online, phone: null }), [200, { phone: null }])
  assert.deepEqual(await ask({ ...online, phone: '  ' }), [200, { phone: null }])
  for (const gone of [{ is_online: false }, { last_seen: new Date(Date.now() - 10 * 60_000).toISOString() }, { is_directory_hidden: true }]) {
    assert.deepEqual(await ask({ ...online, ...gone }), [404, { error: 'This officer is no longer online.' }], JSON.stringify(gone))
  }
  assert.equal((await ask(online, 'not-an-id'))[0], 400)
})

test('Online now offers Message and Call on a tap, and carries no numbers in its list', () => {
  const fs = require('node:fs')
  const card = fs.readFileSync('components/dashboard/OnlineNow.tsx', 'utf8')
  assert.match(card, /aria-label=\{`Message or call \$\{name\}`\}/)
  assert.match(card, /href=\{`\/chat\?mention=\$\{officer\.id\}`\}/)
  assert.match(card, /href=\{`tel:\$\{phone\.replace\(/)
  // The number is asked for only once the officer is tapped.
  assert.match(card, /queryKey: \["online-officer-phone", officer\.id\],[\s\S]*?enabled: open,/)
  assert.doesNotMatch(fs.readFileSync('app/api/officers/online/route.ts', 'utf8'), /phone/)
})
