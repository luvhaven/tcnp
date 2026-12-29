const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function run(file, imports, globals) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout, AbortController, URLSearchParams, Promise,
    require: name => { if (!(name in imports)) throw new Error(`unexpected import ${name}`); return imports[name] }, ...globals,
  })
  return mod.exports
}

function device({ answer = async () => ({ error: null }), cookie = '', request = async () => new Response('{}', { status: 200 }), path = '/journeys', unsent = 0 } = {}) {
  const log = { signOut: [], expired: [], went: [], forgot: 0, requests: [], errors: [], stored: new Map() }
  const document = { get cookie() { return cookie }, set cookie(value) { log.expired.push(value) } }
  const window = { location: { pathname: path, replace: url => log.went.push(url) } }
  const client = { auth: {
    signOut: async options => { log.signOut.push(options); return answer() },
    getSession: async () => ({ data: { session: { user: { email: 'officer@example.com' } } } }),
  }, from: () => { const chain = { update: () => chain, eq: () => chain, abortSignal: async () => ({}) }; return chain } }
  const none = async () => undefined
  const signOut = run('lib/sign-out.ts', {
    '@/lib/supabase/client': { createClient: () => client },
    '@/lib/remembered-user': { forgetRememberedUser: () => { log.forgot += 1 } },
    '@/components/theatre/DenChecklist': { clearRoutineDrafts() {} },
    '@/lib/device-push': { disconnectDevicePush: none },
    '@/lib/companion-tracker': { disconnectCompanionOnSignOut: none },
    '@/lib/native-shell': { stopNativeTracking: none },
    '@/lib/sync-service': { syncService: { getPendingCount: async () => unsent, hasPendingEmergency: async () => false, syncAll: none } },
  }, { document, window })
  class UserFacingError extends Error {}
  const handoff = run('lib/password-reset-handoff.ts', {
    '@/lib/supabase/client': { createClient: () => client },
    '@/lib/sign-out': signOut,
    '@/lib/notify': { UserFacingError, notifyError: error => log.errors.push(error.message) },
  }, { window, sessionStorage: { setItem: (key, value) => log.stored.set(key, JSON.parse(value)), getItem: () => null, removeItem() {} }, fetch: async (...args) => { log.requests.push(args); return request() } })
  return { ...signOut, ...handoff, log }
}

test('logging out ends this device\'s session only: the phone in the pocket stays signed in', async () => {
  const phone = device()
  await phone.signOutOfTcnp('officer')
  assert.deepEqual(phone.log.signOut.map(options => ({ ...options })), [{ scope: 'local' }])
  assert.deepEqual(phone.log.went, [], 'AuthProvider takes the officer to the sign-in page')
  // Nothing else in the browser app ends every session.
  for (const file of ['lib/sign-out.ts', 'lib/password-reset-handoff.ts', 'components/providers/AuthProvider.tsx']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /auth\.signOut\(\)/, file)
  }
})

test('when the server cannot be reached the session is still removed from the device', async () => {
  const cookie = 'theme=dark; sb-abcdef-auth-token.0=one; sb-abcdef-auth-token.1=two; sb-abcdef-auth-token-code-verifier=x'
  for (const answer of [async () => ({ error: { name: 'AuthRetryableFetchError' } }), async () => { throw new TypeError('Failed to fetch') }]) {
    const phone = device({ cookie, answer })
    await phone.signOutOfTcnp('officer')
    assert.deepEqual(phone.log.expired, ['sb-abcdef-auth-token.0=; path=/; max-age=0', 'sb-abcdef-auth-token.1=; path=/; max-age=0'])
    assert.equal(phone.log.forgot, 1)
    assert.deepEqual(phone.log.went, ['/login'], 'a full page load, which drops everything in memory')
  }
})

test('the sign-in page is told why, and only when the officer did not ask to leave', async () => {
  const phone = device()
  assert.equal(phone.signInPathAfterSignOut('/journeys?id=1'), '/login?next=%2Fjourneys%3Fid%3D1&reason=expired')
  for (const path of ['/', '/login', '/login?next=%2Fchat', '/signup', '/install']) assert.equal(phone.signInPathAfterSignOut(path), '/login', path)
  await phone.endSessionOnThisDevice()
  assert.equal(phone.signInPathAfterSignOut('/journeys'), '/login')
  await phone.endSessionOnThisDevice('inactive')
  assert.equal(phone.signInPathAfterSignOut('/journeys'), '/login?reason=inactive')
  assert.match(phone.signInPathAfterSignOut('/journeys'), /reason=expired/, 'the reason is used once')
})

test('forgot password: asks first, sends the request while signed in, and stays signed in if it cannot be sent', async () => {
  const declined = device()
  assert.equal(await declined.startForgotPasswordFlow(async () => false), false)
  assert.equal(declined.log.signOut.length + declined.log.requests.length, 0)

  const unsent = device({ request: async () => new Response(JSON.stringify({ error: 'Too many reset requests.' }), { status: 429 }) })
  assert.equal(await unsent.startForgotPasswordFlow(async () => true), false)
  assert.deepEqual(unsent.log.errors, ['Too many reset requests.'])
  assert.equal(unsent.log.signOut.length, 0, 'never left outside with nothing to approve')

  const sent = device()
  assert.equal(await sent.startForgotPasswordFlow(async () => true), true)
  assert.equal(sent.log.requests[0][0], '/api/auth/reset-password/request')
  assert.equal(sent.log.stored.get('tcnp_reset_session').email, 'officer@example.com')
  assert.deepEqual(sent.log.signOut.map(options => ({ ...options })), [{ scope: 'local' }])
  assert.deepEqual(sent.log.went, ['/login'])
  assert.match(fs.readFileSync('app/(auth)/login/auth-client.ts', 'utf8'), /RESET_STORAGE_KEY = "tcnp_reset_session"/, 'the key the sign-in page reads')

  // Reports still on the phone are named before the officer is signed out.
  const asked = []
  for (const unsent of [0, 1, 3]) await device({ unsent }).startForgotPasswordFlow(async options => { asked.push(options.message); return false })
  assert.doesNotMatch(asked[0], /still on this phone/)
  assert.match(asked[1], /1 report is still on this phone/)
  assert.match(asked[2], /3 reports are still on this phone/)

  // Callers that do not pass a confirm yet keep the pre-filled form.
  const plain = device()
  await plain.startForgotPasswordFlow()
  assert.equal(plain.log.requests.length, 0)
  assert.equal(plain.log.stored.get('tcnp_reset_prefill').email, 'officer@example.com')
})
