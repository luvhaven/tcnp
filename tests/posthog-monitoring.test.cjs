const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, extra = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: mod.exports, module: mod, process, RegExp, URL, JSON, Object, Map, Date, String, ...extra })
  return mod.exports
}

const shared = load('lib/monitoring/posthog-shared.ts')
const { redactUrl } = load('lib/monitoring/sentry-shared.ts')

test('PostHog stays off without a key and only sends to an https host', () => {
  assert.equal(shared.resolvePostHogKey(undefined), undefined)
  assert.equal(shared.resolvePostHogKey('   '), undefined)
  assert.equal(shared.resolvePostHogKey(' phc_abc '), 'phc_abc')
  assert.equal(shared.resolvePostHogHost(undefined), 'https://eu.i.posthog.com')
  assert.equal(shared.resolvePostHogHost('http://eu.i.posthog.com'), 'https://eu.i.posthog.com')
  assert.equal(shared.resolvePostHogHost('not a url'), 'https://eu.i.posthog.com')
  assert.equal(shared.resolvePostHogHost('https://us.i.posthog.com/some/path'), 'https://us.i.posthog.com')
})

test('the context the app passes to Sentry becomes flat PostHog properties', () => {
  const props = shared.captureContextToProperties({
    tags: { area: 'dashboard', code: 'PGRST' }, extra: { programId: 'p1', area: 'clash' }, level: 'warning',
  })
  assert.equal(JSON.stringify(props), JSON.stringify({ area: 'dashboard', code: 'PGRST', programId: 'p1', extra_area: 'clash', level: 'warning' }))
  assert.equal(JSON.stringify(shared.captureContextToProperties(undefined)), '{}')
  assert.equal(JSON.stringify(shared.captureContextToProperties('warning')), '{}')
})

test('errors get a stable label, whatever was thrown', () => {
  assert.equal(shared.errorMessage(new TypeError('x is undefined')), 'TypeError: x is undefined')
  assert.equal(shared.errorMessage({ message: 'JWT expired', code: 'PGRST301' }), 'JWT expired')
  assert.equal(shared.errorMessage('plain'), 'plain')
  assert.equal(shared.errorMessage({ code: 1 }), '{"code":1}')
})

test('a crash loop cannot use up the free allowance', () => {
  let now = 0
  const allow = shared.createErrorBudget({ total: 8, perMessage: 3, windowMs: 60_000, now: () => now })
  assert.deepEqual([1, 2, 3, 4].map(() => allow('same')), [true, true, true, false])
  now = 61_000
  assert.equal(allow('same'), true, 'the same error is allowed again a minute later')
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map(m => allow(m)), [true, true, true, true, false])
  assert.equal(allow('f'), false, 'nothing more once the total is used')
})

test('sign-in tokens are removed from the page addresses PostHog adds', () => {
  const props = {
    $current_url: 'https://tcnp.vercel.app/login#access_token=secret&type=recovery',
    $referrer: 'https://tcnp.vercel.app/auth/callback?code=abc',
    other: 'https://x/?code=keep',
  }
  shared.scrubUrlProperties(props, redactUrl)
  assert.equal(props.$current_url, 'https://tcnp.vercel.app/login#access_token=[REDACTED]&type=recovery')
  assert.equal(props.$referrer, 'https://tcnp.vercel.app/auth/callback?code=[REDACTED]')
  assert.equal(props.other, 'https://x/?code=keep')
})

const browser = fs.readFileSync('lib/monitoring/posthog-browser.ts', 'utf8')

test('the browser setup collects errors only and loads nothing else', () => {
  for (const setting of [
    'autocapture: false', 'capture_pageview: false', 'capture_pageleave: false', 'capture_heatmaps: false',
    'capture_performance: false', 'disable_session_recording: true', 'disable_surveys: true',
    'disable_external_dependency_loading: true', 'advanced_disable_flags: true', "persistence: 'memory'",
    "person_profiles: 'never'", 'capture_exceptions: false',
  ]) assert.ok(browser.includes(setting), `missing ${setting}`)
  // The library is only ever loaded lazily, never in the first-screen bundle.
  assert.doesNotMatch(browser.replace(/^import type .*$/m, ''), /^import .*posthog-js/m)
  assert.match(browser, /import\('posthog-js\/dist\/module\.slim\.no-external'\)/)
  assert.match(browser, /import\('posthog-js\/dist\/extension-bundles'\)/)
  // Starting up only listens; PostHog downloads on the first error.
  const start = browser.slice(browser.indexOf('export function startPostHog'))
  assert.doesNotMatch(start, /load\(\)/)
  assert.match(browser, /loading \?\?= load\(\)/)
})

test('the security rules let the browser reach PostHog', () => {
  const config = fs.readFileSync('next.config.js', 'utf8')
  assert.match(config, /connect-src[^`]*\$\{postHogOrigin\}/)
  assert.match(config, /'https:\/\/eu\.i\.posthog\.com'/)
})

test('every handled error goes to both trackers', () => {
  const offenders = []
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full); continue }
      if (!/\.(ts|tsx)$/.test(entry.name) || /lib[\\/]monitoring[\\/]report-/.test(full)) continue
      if (fs.readFileSync(full, 'utf8').includes('Sentry.captureException(')) offenders.push(full)
    }
  }
  for (const dir of ['app', 'components', 'hooks', 'lib']) walk(dir)
  assert.deepEqual(offenders, [], 'use reportError / reportServerError instead of Sentry.captureException')
})
