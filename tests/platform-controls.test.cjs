// Super Admin platform controls: the browser-side state, and the places that
// must consult it. The database rules are covered by
// platform-controls-postgres.test.cjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8')

/** lib/platform-controls.ts with a Supabase client whose rpc() the test controls. */
function load(rpc) {
  const mod = { exports: {} }
  let calls = 0
  vm.runInNewContext(ts.transpileModule(read('lib/platform-controls.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText, {
    exports: mod.exports,
    module: mod,
    require: name => {
      if (name !== '@/lib/supabase/client') throw new Error(`unexpected import ${name}`)
      return { createClient: () => ({ rpc: async (...args) => { calls++; return rpc(...args) } }) }
    },
    Date, Promise, console,
  })
  return { ...mod.exports, calls: () => calls }
}

test('an officer is only ever muted by a clear answer from the database', async () => {
  const muted = load(async () => ({ data: { alerts_muted: true, is_super_admin: false }, error: null }))
  assert.equal(await muted.alertsMutedForMe(), true)

  // Before the migration the function does not exist: nobody is muted.
  const missing = load(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.my_platform_state' } }))
  assert.equal(await missing.alertsMutedForMe(), false)
  assert.equal((await missing.fetchMyPlatformState()).supported, false)

  // A failed read is not "muted" either: an alarm must not be lost to a blip.
  const failing = load(async () => { throw new TypeError('Failed to fetch') })
  assert.equal(await failing.alertsMutedForMe(), false)
})

test('a burst of alerts asks the database once, and a flipped switch is re-read', async () => {
  let answer = false
  const lib = load(async () => ({ data: { alerts_muted: answer }, error: null }))
  assert.deepEqual(await Promise.all([lib.alertsMutedForMe(), lib.alertsMutedForMe(), lib.alertsMutedForMe()]), [false, false, false])
  assert.equal(await lib.alertsMutedForMe(), false)
  assert.equal(lib.calls(), 1)
  answer = true
  assert.equal(await lib.alertsMutedForMe(), false, 'still within the one-minute cache')
  lib.resetPlatformStateCache()
  assert.equal(await lib.alertsMutedForMe(), true)
  assert.equal(lib.calls(), 2)
})

test('the state the Super Admin sees, and what everyone else is told', () => {
  const { parsePlatformState, DEFAULT_PLATFORM_STATE, isMissingPlatformFunction, resumeAtFor, APP_WIDE_NOTIFICATIONS_LABEL } = load(async () => ({}))
  assert.deepEqual({ ...parsePlatformState({
    is_super_admin: true, alerts_muted: false, test_participant: false,
    officer_notifications_enabled: false, officer_notifications_resume_at: '2026-12-13T15:00:00Z', test_mode: true,
  }) }, {
    supported: true, isSuperAdmin: true, alertsMuted: false, testParticipant: false,
    officerNotificationsEnabled: false, officerNotificationsResumeAt: '2026-12-13T15:00:00Z', testMode: true,
  })
  assert.equal(parsePlatformState(null), DEFAULT_PLATFORM_STATE)
  assert.equal(DEFAULT_PLATFORM_STATE.alertsMuted, false)
  assert.equal(DEFAULT_PLATFORM_STATE.officerNotificationsEnabled, true)
  assert.equal(isMissingPlatformFunction({ code: '42883' }), true)
  assert.equal(isMissingPlatformFunction({ code: '42501', message: 'Only the Super Admin can do this' }), false)
  assert.equal(isMissingPlatformFunction(null), false)

  const now = Date.parse('2026-12-13T12:00:00Z')
  assert.equal(resumeAtFor('manual', now), null)
  assert.equal(resumeAtFor('60', now), '2026-12-13T13:00:00.000Z')
  assert.equal(resumeAtFor('720', now), '2026-12-14T00:00:00.000Z')
  // Named apart from the Super Admin's own "Device notifications".
  assert.equal(APP_WIDE_NOTIFICATIONS_LABEL, 'App-wide notifications')
})

test('alerts that never become an inbox row check the app-wide switch', () => {
  const chat = read('hooks/useChatNotifications.ts')
  assert.ok(chat.indexOf('if (await alertsMutedForMe()) return') > chat.indexOf('if (msg.sender_id === currentUserId) return'))
  assert.ok(chat.indexOf('if (await alertsMutedForMe()) return') < chat.indexOf('presentNotification('))

  const brokenArrow = read('components/operations/BrokenArrowAlert.tsx')
  const asksFirst = brokenArrow.indexOf('if (await withinTime(alertsMutedForMe(), DECIDE_WITHIN_MS, false)) return')
  assert.ok(asksFirst > 0 && asksFirst < brokenArrow.indexOf('const event: BrokenArrowEvent = {'))

  // The accept / decline prompt still shows and makes no sound of its own: the
  // inbox row chimes, and the database holds that back while alerts are off.
  const assignment = read('components/missions/MissionNotificationHandler.tsx')
  assert.doesNotMatch(assignment, /new Audio\(|new Notification\(|requestPermission|audioManager/)
})

test('a test availability request goes only to the officers the Super Admin picks', () => {
  const route = read('app/api/missions/request-availability/route.ts')
  assert.match(route, /rpc\('test_scope'\)/)
  // A test programme does not exist for a caller outside the test.
  assert.match(route, /program\.is_test === true && testScope === 'live'/)
  assert.match(route, /if \(testRequest\) \{/)
  assert.ok(route.indexOf('if (testRequest) {') < route.indexOf("rpc('send_mission_availability_request'"), 'never falls through to an audience broadcast')
  assert.match(route, /Choose the officer to ask/)
  // They join the test before the alert is written, or the database would drop it.
  const send = route.slice(route.indexOf('async function sendTestRequest'), route.indexOf('export async function POST'))
  assert.ok(send.indexOf(".from('test_participants')") < send.indexOf(".from('notifications').insert"))
  assert.match(send, /is_test: true/)

  const dialog = read('components/missions/MissionAvailability.tsx')
  assert.match(dialog, /\.\.\.\(testMode \? \{ officer_ids: testOfficers \} : \{\}\)/)
  assert.match(dialog, /testMode && testOfficers\.length === 0/)
  // "Ask officers who were missed" would address a test request to everyone.
  assert.match(dialog, /requestStillOpen && latestRequest\.is_test !== true/)
})

test('service-role readers leave test records out', () => {
  const { isChatProgramOpen } = (() => {
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(read('lib/chat-access.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText, {
      exports: mod.exports, module: mod, console,
      require: () => new Proxy(function () {}, { get: (_, key) => (key === '__esModule' ? false : () => false) }),
    })
    return mod.exports
  })()
  assert.equal(isChatProgramOpen({ status: 'active' }), true)
  assert.equal(isChatProgramOpen({ status: 'active', is_test: true }), false)

  assert.match(read('app/api/officers/participation/route.ts'), /filter\(program => !testProgrammes\.has\(program\.id\)\)/)
  assert.match(read('app/api/officers/[id]/details/route.ts'), /!testJourneys\.has\(row\.journey_id\)/)
  const food = read('app/api/welfare/food-ready/route.ts')
  assert.ok(food.indexOf('testModeAudience(supabase, db, user.id)') < food.indexOf(".from('notifications').insert"))
})

test('the Super Admin controls are on Settings and the state banner is on every page', () => {
  assert.match(read('app/(dashboard)/settings/page.tsx'), /<PlatformControls \/>/)
  assert.match(read('app/(dashboard)/layout.tsx'), /<PlatformStateBanner \/>/)
  const card = read('components/platform/PlatformControls.tsx')
  assert.match(card, /currentUser\?\.role !== 'super_admin'\) return null/)
  for (const fn of ['set_officer_notifications', 'set_test_mode', 'add_test_participant', 'remove_test_participant', 'clear_test_data']) {
    assert.ok(card.includes(`'${fn}'`), fn)
  }
  // Every list changes with the mode, so the page starts again from a clean load.
  assert.match(card, /queryClient\.clear\(\); window\.location\.reload\(\)/)
})
