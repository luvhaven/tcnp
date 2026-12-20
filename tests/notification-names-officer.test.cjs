const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript')

function compile(file) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require })
  return mod.exports
}

const { describeNotificationForDevice: describe, notificationOfficerIds: about } = compile('lib/notification-route.ts')
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333'
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected))
const notice = (type, metadata) => ({ type, metadata, journey_id: null })
const ada = { names: ['Ada Obi'], total: 1 }

test('a notification knows which officer it is about, and never anyone else', () => {
  same(about(notice('alert', { kind: 'location_offline', officer_id: A })), { ids: [A], total: 1 })
  same(about(notice('alert', { kind: 'location_silent', officer_id: A })), { ids: [A], total: 1 })
  // A grouped alert names the first two and counts the rest.
  same(about(notice('alert', { kind: 'location_silent', officer_ids: [A, B, C, A] })), { ids: [A, B], total: 3 })
  same(about(notice('call_sign', { kind: 'journey_return', sent_by: A })), { ids: [A], total: 1 })
  same(about(notice('broken_arrow', { kind: 'journey_broken_arrow', sent_by: A })), { ids: [A], total: 1 })
  same(about(notice('chat', { kind: 'mention', sender_id: A })), { ids: [A], total: 1 })
  same(about(notice('alert', { kind: 'password_reset_request', target_user_id: A })), { ids: [A], total: 1 })
  same(about(notice('birthday_reminder', { kind: 'birthday_0700', target_user_id: A })), { ids: [A], total: 1 })
  // Your own paused location is about you; other senders are not looked up.
  same(about(notice('alert', { kind: 'location_paused', officer_id: A })), { ids: [], total: 0 })
  same(about(notice('info', { kind: 'food_ready', sent_by: A })), { ids: [], total: 0 })
  // Anything that is not an id is ignored, so nothing odd reaches the lookup.
  same(about(notice('alert', { kind: 'location_offline', officer_id: "x'; --" })), { ids: [], total: 0 })
  same(about(notice('info', null)), { ids: [], total: 0 })
})

test('the device says whose location is offline and which duty officer reported', () => {
  let text = describe(notice('alert', { kind: 'location_offline' }), ada)
  assert.equal(text.title, 'Location offline: Ada Obi')
  assert.match(text.body, /^Ada Obi's location stopped updating/)
  text = describe(notice('call_sign', { kind: 'journey_return' }), ada)
  assert.match(text.body, /^Ada Obi is escorting a Papa back\./)
  assert.match(describe(notice('call_sign', { kind: 'journey_completed' }), ada).body, /^Ada Obi has closed/)
  assert.match(describe(notice('call_sign', { kind: 'journey_accepted' }), ada).body, /^Ada Obi has accepted/)
  assert.match(describe(notice('call_sign', { kind: 'journey_declined' }), ada).body, /^Ada Obi has declined/)
  assert.match(describe(notice('call_sign', { kind: 'journey_travel' }), ada).body, /^Ada Obi has reported travel/)
  assert.match(describe(notice('call_sign', { kind: 'journey_position' }), ada).body, /^Ada Obi has reported where they are/)
  assert.match(describe(notice('call_sign', { kind: 'journey_call_sign' }), ada).body, /^Ada Obi has reported a new journey status/)
  assert.match(describe(notice('broken_arrow', { kind: 'journey_broken_arrow' }), ada).body, /^Ada Obi has signalled distress/)
  assert.equal(describe(notice('chat', { kind: 'mention' }), ada).title, 'Ada Obi mentioned you in chat')
  assert.match(describe(notice('alert', { kind: 'password_reset_request' }), ada).body, /^Ada Obi has asked to reset their password/)
  assert.equal(describe(notice('birthday_reminder', { kind: 'birthday_0700' }), ada).title, 'Birthday today: Ada Obi')
  assert.match(describe(notice('alert', { kind: 'location_silent' }), { names: ['Ada Obi', 'Ben Eze'], total: 2 }).body, /^Ada Obi and Ben Eze stopped sharing location/)
  assert.match(describe(notice('alert', { kind: 'location_silent' }), { names: ['Ada Obi', 'Ben Eze'], total: 5 }).body, /^Ada Obi, Ben Eze and 3 others stopped/)
  assert.match(describe(notice('alert', { kind: 'location_silent' }), { names: ['Ada Obi', null], total: 2 }).body, /^Ada Obi and 1 other stopped/)
})

test('with no name to hand the wording is what it was, and a name never breaks the limits', () => {
  for (const none of [undefined, null, { names: [] }, { names: [null, '  '], total: 2 }]) {
    assert.equal(describe(notice('alert', { kind: 'location_offline' }), none).title, 'Officer location offline')
    assert.match(describe(notice('call_sign', { kind: 'journey_return' }), none).body, /^A duty officer is escorting a Papa back/)
    assert.equal(describe(notice('chat', { kind: 'mention' }), none).title, 'You were mentioned in chat')
  }
  const long = { names: ['  Oluwaseun   Adebayo-Williams '.repeat(4), 'B'.repeat(90)], total: 40 }
  for (const kind of ['location_offline', 'location_silent', 'journey_return', 'journey_travel', 'journey_completed', 'journey_declined', 'mention', 'password_reset_request', 'birthday_0700']) {
    const text = describe(notice('alert', { kind }), long)
    assert.ok(text.title.length <= 80 && text.body.length <= 200, `${kind}: ${text.title.length}/${text.body.length}`)
    assert.equal(/\s{2,}/.test(text.title + text.body), false, kind)
  }
  // A kind that is about nobody ignores a name it is handed.
  assert.equal(JSON.stringify(describe(notice('info', { kind: 'food_ready' }), ada)).includes('Ada'), false)
})

test('a Papa is still never named on a device', () => {
  const text = JSON.stringify(describe({ type: 'call_sign', title: 'Back to the Nest: Pastor Sensitive', message: 'Ada Obi is escorting Pastor Sensitive back to the Nest.', journey_id: 'j', metadata: { kind: 'journey_return', sent_by: A } }, ada))
  assert.equal(text.includes('Sensitive'), false)
  assert.equal(text.includes('Ada Obi'), true)
})

test('the sender looks the officer up once per run and still sends when the lookup fails', () => {
  const route = fs.readFileSync('app/api/notifications/dispatch/route.ts', 'utf8')
  assert.match(route, /const nameOf = new Map<string, Promise<string \| null>>\(\)/)
  assert.match(route, /from\('users'\)\.select\('full_name'\)\.eq\('id', id\)\.maybeSingle\(\)/)
  assert.match(route, /, \(\) => null\)/)
  assert.match(route, /const about = notificationOfficerIds\(notice as any\)/)
  assert.match(route, /describeNotificationForDevice\(notice as any, \{ names, total: about\.total \}\)/)
})
