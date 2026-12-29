const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/monitoring/sentry-shared.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: mod.exports, module: mod, process, RegExp })

const { redactUrl, isNextNavigationSignal, DATA_COLLECTION, SECRET_PARAMS, resolveDsn, FALLBACK_DSN,
  matchesIgnoredError, retitleSerializedException, supabaseErrorCodeTag } = mod.exports

// request-timeout.ts has no imports, so it transpiles and runs standalone too.
const timeoutMod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/supabase/request-timeout.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, {
  exports: timeoutMod.exports, module: timeoutMod, process, RegExp, Error, URL, Request,
  AbortController, DOMException, setTimeout, clearTimeout, Promise, Date, globalThis,
})

const { createSupabaseReadTimeoutFetch, isSupabaseRequestTimeout } = timeoutMod.exports
const SUPABASE_URL = 'https://swyvftqciilslyzfdoli.supabase.co'
const READ_URL = `${SUPABASE_URL}/rest/v1/programs?select=id&status=eq.active`

/** Swap globalThis.fetch for the duration of one assertion. */
async function withFetch(impl, run) {
  const original = globalThis.fetch
  globalThis.fetch = impl
  try { return await run() } finally { globalThis.fetch = original }
}

test('error reports never carry a Supabase session token', () => {
  // Supabase returns these in the URL fragment after a magic link or OAuth
  // callback, and that URL lands in Sentry breadcrumbs.
  assert.equal(
    redactUrl('https://app.tcnp.org/login#access_token=eyJhbGc.secret&expires_in=3600'),
    'https://app.tcnp.org/login#access_token=[REDACTED]&expires_in=3600',
  )
  assert.equal(
    redactUrl('/auth/callback?code=abc123&refresh_token=zzz&next=/dashboard'),
    '/auth/callback?code=[REDACTED]&refresh_token=[REDACTED]&next=/dashboard',
  )
  // Casing varies between providers.
  assert.equal(redactUrl('/x?Access_Token=abc'), '/x?Access_Token=[REDACTED]')
})

test('redaction leaves ordinary debugging context intact', () => {
  const url = '/journeys?program=123&status=active'
  assert.equal(redactUrl(url), url)
  assert.equal(redactUrl(''), '')
})

test('redaction covers every parameter the deny list names', () => {
  for (const param of SECRET_PARAMS) {
    assert.equal(redactUrl(`/x?${param}=leaked`), `/x?${param}=[REDACTED]`)
  }
})

test('App Router redirects are not reported as errors', () => {
  // proxy.ts redirects unauthenticated navigations on every single request.
  // Reporting these would bury real failures and burn the error quota.
  assert.equal(isNextNavigationSignal({ digest: 'NEXT_REDIRECT;replace;/login;307;' }), true)
  assert.equal(isNextNavigationSignal({ digest: 'NEXT_NOT_FOUND' }), true)
  assert.equal(isNextNavigationSignal(new Error('NEXT_REDIRECT')), true)
})

test('real failures are still reported', () => {
  assert.equal(isNextNavigationSignal(new Error('Cannot read properties of undefined')), false)
  assert.equal(isNextNavigationSignal({ digest: 'abc123' }), false)
  assert.equal(isNextNavigationSignal(null), false)
  assert.equal(isNextNavigationSignal(undefined), false)
  assert.equal(isNextNavigationSignal('NEXT_REDIRECT'), false)
})

test('SDK is not allowed to auto-collect officer data', () => {
  // SDK v11 replaced `sendDefaultPii` with `dataCollection` AND inverted the
  // defaults: cookies, headers and request bodies are collected unless
  // disabled. If any of these flip back on, session cookies and journey
  // payloads start leaving the device.
  assert.equal(DATA_COLLECTION.cookies, false)
  assert.equal(DATA_COLLECTION.httpHeaders, false)
  assert.equal(DATA_COLLECTION.httpBodies.length, 0)
  assert.equal(DATA_COLLECTION.userInfo, false)
  assert.equal(DATA_COLLECTION.stackFrameVariables, false)
  assert.equal(DATA_COLLECTION.databaseQueryData, false)
  // Query params are kept for debugging, with secrets denied.
  assert.equal(
    JSON.stringify(DATA_COLLECTION.urlQueryParams.deny),
    JSON.stringify(SECRET_PARAMS),
  )
})

test('the environment DSN always wins over the committed fallback', () => {
  // The fallback exists only for deployments where nobody can set env vars.
  // If it ever shadowed the env var, staging errors would land in the wrong
  // project and nobody would notice.
  assert.equal(resolveDsn('https://env@o1.ingest.de.sentry.io/1'), 'https://env@o1.ingest.de.sentry.io/1')
})

test('no DSN anywhere leaves the SDK inert', () => {
  assert.equal(FALLBACK_DSN, '', 'commit the DSN deliberately, not by accident')
  assert.equal(resolveDsn(undefined), undefined)
  assert.equal(resolveDsn(''), undefined)
  // A var set to whitespace in a dashboard must not count as configured.
  assert.equal(resolveDsn('   '), undefined)
})

test('a read that outlives its deadline is reported as a timeout, not an anonymous abort', async () => {
  // Before this, the 15s deadline called controller.abort() with no reason, so
  // a slow Supabase surfaced in Sentry as "AbortError: signal is aborted
  // without reason" — naming neither the deadline nor the request.
  const boundedFetch = createSupabaseReadTimeoutFetch(SUPABASE_URL, 10)
  await withFetch(
    (_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason
        ?? new DOMException('signal is aborted without reason', 'AbortError')))
    }),
    async () => {
      const error = await boundedFetch(READ_URL).then(() => null, (e) => e)
      assert.ok(isSupabaseRequestTimeout(error), `expected a timeout, got: ${error}`)
      assert.match(error.message, /did not respond within 10ms/)
    },
  )
})

test('a caller cancelling is still an abort, not a timeout', async () => {
  // Navigating away mid-load must stay distinguishable from Supabase being
  // slow, otherwise the ignore list would silence real timeouts.
  const boundedFetch = createSupabaseReadTimeoutFetch(SUPABASE_URL, 10_000)
  const controller = new AbortController()
  await withFetch(
    (_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason
        ?? new DOMException('signal is aborted without reason', 'AbortError')))
    }),
    async () => {
      const pending = boundedFetch(READ_URL, { signal: controller.signal })
      controller.abort(new DOMException('user navigated away', 'AbortError'))
      const error = await pending.then(() => null, (e) => e)
      assert.equal(isSupabaseRequestTimeout(error), false)
      // The caller's reason survives rather than being flattened away.
      assert.equal(error.message, 'user navigated away')
    },
  )
})

test('a timeout survives PostgREST flattening it into a plain object', () => {
  // TCNP-2. PostgREST catches the fetch rejection and answers with its own
  // { message, details, hint, code } object, so the SupabaseRequestTimeoutError
  // class never reaches the caller — only its text does, inside `message`,
  // with an empty `code`. An instanceof-only check therefore returned false
  // for every `.from(...).select()` timeout: useCurrentUser cached a null
  // officer, and app/api/auth/login answered 503 "could not verify" instead of
  // 504 "took too long".
  assert.equal(isSupabaseRequestTimeout({
    code: '',
    details: 'o@https://tcnp.vercel.app/_next/static/chunks/1317.js:1:2726',
    hint: '',
    message: 'SupabaseRequestTimeoutError: TCNP_SUPABASE_REQUEST_TIMEOUT: Supabase did not respond within 15000ms.',
  }), true)
  // The real Error still matches, from either wrapper.
  assert.equal(isSupabaseRequestTimeout(
    new Error('TCNP_SUPABASE_REQUEST_TIMEOUT: Supabase did not respond within 15000ms.')), true)
})

test('a timeout survives auth-js rewrapping it as a retryable fetch error', () => {
  // TCNP-J, the same deadline one stage earlier. auth-js catches whatever its
  // fetch rejected with and rethrows `new AuthRetryableFetchError(
  // _getErrorMessage(e), 0)`, so the class is gone but the text survives.
  // Without this, useCurrentUser filed it under profile_stage auth_user and
  // answered null — signing out an admin whose next request succeeded 6s later.
  class CustomAuthError extends Error {
    constructor(message, name, status) { super(message); this.name = name; this.status = status }
  }
  class AuthRetryableFetchError extends CustomAuthError {
    constructor(message, status) { super(message, 'AuthRetryableFetchError', status) }
  }
  assert.equal(isSupabaseRequestTimeout(new AuthRetryableFetchError(
    'TCNP_SUPABASE_REQUEST_TIMEOUT: Supabase did not respond within 15000ms.', 0)), true)
  // A genuine auth-js network failure is not one of ours and must keep reporting.
  assert.equal(isSupabaseRequestTimeout(new AuthRetryableFetchError('Failed to fetch', 0)), false)
})

test('an answered failure is never mistaken for a timeout', () => {
  // Widening the check must not start calling permission denials timeouts:
  // those would stop being reported and start telling the user to retry.
  assert.equal(isSupabaseRequestTimeout({ code: '42501', message: 'permission denied for table users' }), false)
  assert.equal(isSupabaseRequestTimeout({ message: 'TypeError: Load failed' }), false)
  assert.equal(isSupabaseRequestTimeout(null), false)
  assert.equal(isSupabaseRequestTimeout(undefined), false)
  assert.equal(isSupabaseRequestTimeout({}), false)
  assert.equal(isSupabaseRequestTimeout({ message: 42 }), false)
})

test('a slow profile read never becomes a cached signed-out officer', () => {
  // useCurrentUser returning null is a SUCCESS React Query caches for the
  // hook's 5-minute staleTime, so answering null for a read that never
  // answered signed the officer out of every screen reading the hook until
  // the cache expired. Both deadline checks must sit above their `return
  // null`, and above the Sentry call that would file it as an answered error.
  const hook = fs.readFileSync('hooks/useCurrentUser.ts', 'utf8')

  const authThrow = hook.indexOf('if (isSupabaseRequestTimeout(authError)) throw authError')
  const missingSession = hook.indexOf('if (isMissingSessionError(authError)) return null')
  assert.ok(authThrow >= 0 && authThrow < missingSession)

  const profileThrow = hook.indexOf('if (isSupabaseRequestTimeout(error)) throw error')
  const capture = hook.indexOf('reportError(error', profileThrow)
  const ownerFallback = hook.indexOf('const isPermanentOwner', profileThrow)
  assert.ok(profileThrow > authThrow)
  assert.ok(profileThrow < ownerFallback && profileThrow < capture)

  // Reporting stays with QueryProvider's cache so the throw is filed once,
  // not once per attempt and not twice alongside an inline capture.
  assert.match(hook, /meta: \{\s*sentry: \{/)
})

test('a clearance screen never accuses an officer it could not check', () => {
  // An unanswered profile read leaves `data` undefined, which every gate
  // reads as "no role" — so a slow network rendered "Access Restricted … your
  // current role (Unassigned)" at officers who had clearance all along.
  for (const page of ['app/(dashboard)/tracking/live/page.tsx', 'app/(dashboard)/command/page.tsx']) {
    const source = fs.readFileSync(page, 'utf8')
    // `&& !currentUser` keeps the page up when only a refresh failed.
    const errorBranch = source.search(/if \(clearanceUnknown(?: && !currentUser)?\) \{/)
    const denial = source.indexOf('if (!hasAccess) {')
    assert.ok(errorBranch >= 0, `${page} does not separate a failed read from a denial`)
    assert.ok(errorBranch < denial, `${page} denies access before checking whether it could read the profile`)
  }

  // Chat says "Sign in" for a missing session; that must not be the answer
  // when the session exists and the profile read failed.
  const chat = fs.readFileSync('app/(dashboard)/chat/page.tsx', 'utf8')
  const unavailable = chat.indexOf('userUnavailable ?')
  const signIn = chat.indexOf("'Sign in to load your conversations.'")
  assert.ok(unavailable >= 0 && unavailable < signIn)
})

test('only identity and PostgREST reads are bounded', async () => {
  const boundedFetch = createSupabaseReadTimeoutFetch(SUPABASE_URL, 10)
  await withFetch(
    () => new Promise((resolve) => { setTimeout(() => resolve('slow-but-allowed'), 40) }),
    async () => {
      // A write must not inherit the read deadline.
      assert.equal(await boundedFetch(READ_URL, { method: 'POST' }), 'slow-but-allowed')
      // Neither must a non-Supabase origin.
      assert.equal(await boundedFetch('https://tcnp.vercel.app/api/health'), 'slow-but-allowed')
    },
  )
})

test('a plain Supabase rejection is titled by what actually failed', () => {
  // Supabase returns { code, details, hint, message }, so every failure —
  // timeout, permission denial, bad query — collapsed into a single issue
  // called "Object captured as exception with keys: ...".
  const event = {
    exception: { values: [{ value: 'Object captured as exception with keys: code, details, hint, message' }] },
    extra: { __serialized__: { code: '', details: 'AbortError: ...', hint: '', message: 'permission denied for table programs' } },
  }
  retitleSerializedException(event)
  assert.equal(event.exception.values[0].value, 'permission denied for table programs')
})

test('retitling leaves real Errors and empty payloads alone', () => {
  const real = { exception: { values: [{ value: 'TypeError: x is not a function' }] }, extra: {} }
  retitleSerializedException(real)
  assert.equal(real.exception.values[0].value, 'TypeError: x is not a function')

  const blank = {
    exception: { values: [{ value: 'Object captured as exception with keys: code' }] },
    extra: { __serialized__: { message: '   ' } },
  }
  retitleSerializedException(blank)
  assert.equal(blank.exception.values[0].value, 'Object captured as exception with keys: code')

  assert.doesNotThrow(() => retitleSerializedException({}))
})

test('noise the ignore list names is matched once the real message is visible', () => {
  // The whole point of retitling: ignoreErrors tests the exception value, so
  // against the old generic title these patterns could never match.
  assert.equal(matchesIgnoredError('AbortError: signal is aborted without reason'), true)
  assert.equal(matchesIgnoredError('ResizeObserver loop limit exceeded'), true)
  assert.equal(matchesIgnoredError('NEXT_REDIRECT;replace;/login;307;'), true)
  // A genuine timeout must survive the filter — it is the signal, not the noise.
  assert.equal(
    matchesIgnoredError('TCNP_SUPABASE_REQUEST_TIMEOUT: Supabase did not respond within 15000ms.'),
    false,
  )
})

test('an empty Supabase error code does not silently destroy the tag', () => {
  // PostgREST sends code: '' for transport failures, and Sentry rejects empty
  // tag values — the event arrives tagged <invalid> with a "expected a
  // non-empty value" processing error, losing the code exactly when a
  // transport failure is what you are trying to identify. `??` does not catch
  // this because '' is not nullish.
  assert.equal(supabaseErrorCodeTag(''), 'unknown')
  assert.equal(supabaseErrorCodeTag('   '), 'unknown')
  assert.equal(supabaseErrorCodeTag(undefined), 'unknown')
  assert.equal(supabaseErrorCodeTag(null), 'unknown')
  // A real code must survive untouched, including numeric ones.
  assert.equal(supabaseErrorCodeTag('42501'), '42501')
  assert.equal(supabaseErrorCodeTag('PGRST116'), 'PGRST116')
  assert.equal(supabaseErrorCodeTag(500), '500')
})

test('a logged-out visitor does not reach the issue feed', () => {
  // Supabase reports "no session" through the same channel as real failures,
  // so without this every logged-out page view filed a High priority issue.
  assert.equal(matchesIgnoredError('Auth session missing!'), true)
  // Anything that is actually broken still gets through.
  assert.equal(matchesIgnoredError('Invalid login credentials'), false)
  assert.equal(matchesIgnoredError('JWT expired'), false)
  assert.equal(matchesIgnoredError('Failed to fetch (supabase.co)'), false)
})

test('a signed-out visitor on the dashboard is routed, not reported', () => {
  // useCurrentUser answers null for a missing session as well as for a failed
  // profile read. The dashboard loader threw "Session unavailable" for both,
  // so every sign-out and every expired token filed a High priority issue
  // against a page the officer had already left.
  const page = fs.readFileSync('app/(dashboard)/dashboard/page.tsx', 'utf8')
  assert.doesNotMatch(page, /Session unavailable/)

  const noUser = page.indexOf('if (!currentUser?.id) {')
  const sessionCheck = page.indexOf('supabase.auth.getSession()', noUser)
  const redirect = page.indexOf('router.replace("/login")', noUser)
  const capture = page.indexOf('reportError(err', noUser)
  assert.ok(noUser >= 0 && sessionCheck > noUser)
  // The redirect decides the no-session case before anything reaches Sentry.
  assert.ok(redirect > sessionCheck && redirect < capture)
  // A session that exists but has no profile still shows the retryable error
  // state — useCurrentUser has already reported why.
  assert.match(page.slice(redirect, capture), /setLoadError\(true\)/)
  // Everything that actually breaks mid-load still reports.
  assert.ok(capture > redirect)
  assert.match(page.slice(capture), /dashboard_stage: stage/)
})
