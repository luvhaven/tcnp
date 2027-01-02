// Alerts for ordinary chat messages: who gets one, what it says, how it is
// quieted. The SQL half runs the real migration in PostgreSQL.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const plain = value => JSON.parse(JSON.stringify(value))

function loader(imports) {
  const cache = {}
  const load = source => {
    if (cache[source]) return cache[source]
    const mod = { exports: {} }; cache[source] = mod.exports
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(source, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true } }).outputText, {
      module: mod, exports: mod.exports, console, URL, URLSearchParams, Buffer, Promise, Set, setTimeout,
      require: name => name in imports ? imports[name] : name.startsWith('@/') ? load(`${name.slice(2)}.ts`) : require(name),
    })
    return mod.exports
  }
  return load
}

const [SENDER, MEMBER, DUTY, LEAD, ADMIN, REMOVED, MENTIONED] = [1, 2, 3, 4, 5, 6, 7].map(uuid)
const [PROGRAM, PAPA, MESSAGE] = [20, 21, 30].map(uuid)
const KEY = { publicKey: 'public', privateKey: 'private', subject: 'https://tcnp.example' }

function room({ devices = [], rpcError = null, sendError = null, dead = [] } = {}) {
  let probes = 0, reads = 0, keyReads = 0
  const pushed = [], asked = [], deleted = []
  const db = {
    rpc: async (name, args) => {
      if (name === 'get_device_push_config') { keyReads++; return { data: KEY, error: null } }
      if (args.target_room === '*') { probes++; return { data: [], error: rpcError } }
      asked.push(plain(args))
      return { data: devices, error: sendError }
    },
    from: table => {
      reads++
      const answer = { data: table === 'chat_room_memberships' ? [MEMBER, SENDER, REMOVED].map(user_id => ({ user_id })) : table === 'users' ? [{ id: ADMIN }] : [], error: null }
      const chain = { select: () => chain, eq: () => chain, is: () => chain, or: () => chain, delete: () => ({ in: (_, ids) => ({ lt: async (column, before) => { assert.equal(column, 'updated_at'); assert.ok(Date.now() - Date.parse(before) >= 2 * 60_000 - 1000, 'a phone just connected is kept'); deleted.push(...ids); return { error: null } } }) }), then: (ok, no) => Promise.resolve(answer).then(ok, no) }
      return chain
    },
  }
  const load = loader({
    'web-push': { __esModule: true, default: { sendNotification: async (to, body, options) => {
      const code = dead.find(([endpoint]) => endpoint === to.endpoint)?.[1]
      if (code) throw Object.assign(new Error('no'), { statusCode: code })
      pushed.push({ to, options, ...JSON.parse(body) })
    } } },
    '@/lib/chat-oscar-rooms': { getOscarLeadIds: async () => new Set([LEAD, REMOVED]), getOscarMemberLevels: async () => ({ levels: new Map([[MEMBER, 'member'], [LEAD, 'head']]), error: null }) },
    '@/lib/chat-auto-membership': { getPapaDutyOfficerIds: async () => new Set([DUTY]), getAvailableProgramDutyOfficerIds: async () => new Set([DUTY]), getChatRemovals: async () => ({ supported: true, rows: [{ user_id: REMOVED }] }) },
    '@/lib/chat-program-membership': { getProgramChatAssignments: async () => ({ data: [{ user_id: MENTIONED }], error: null }) },
    '@/lib/chat-music-room': { getMusicRoomMembers: async () => ({ memberIds: new Set([DUTY]), removedIds: new Set([REMOVED]) }) },
    '@/lib/utils': { PLATFORM_ACCESS_FILTER: 'x', isPlatformAdministrator: () => false, OFFICER_TEAMS: [{ value: 'team_a' }] },
  })
  const { alertRoom } = load('lib/chat-room-alerts.ts')
  const say = (where, already = [], claim = async () => true) => alertRoom(db, { id: MESSAGE, sender_id: SENDER, program_id: PROGRAM, papa_id: null, team: null, ...where }, 'Ada Obi', already, claim)
  return { say, pushed, asked, deleted, probes: () => probes, reads: () => reads, keyReads: () => keyReads }
}
const device = (n, user) => ({ id: `d${n}`, user_id: user, endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: 'p', auth_key: 'a' })

test('a message goes to the room’s own people, never to its sender, the removed or those alerted by name', async () => {
  const r = room()
  await r.say({}, [MENTIONED])
  assert.deepEqual(r.asked[0], { target_room: `program:${PROGRAM}`, members: [MEMBER, DUTY], others: [LEAD, ADMIN] })
  await r.say({ papa_id: PAPA })
  assert.deepEqual(r.asked[1], { target_room: `papa:${PAPA}`, members: [MEMBER, DUTY], others: [LEAD, ADMIN] })
  await r.say({ program_id: null, team: 'oscar:alpha' })
  assert.deepEqual(r.asked[2], { target_room: 'oscar:alpha', members: [MEMBER, LEAD], others: [REMOVED, ADMIN] })
  await r.say({ team: 'music_ministers' })
  assert.deepEqual(r.asked[3], { target_room: `music:${PROGRAM}`, members: [DUTY], others: [LEAD, ADMIN] })
  assert.equal(await r.say({ program_id: null }), 0, 'a message in no room alerts nobody')
  assert.equal(r.asked.length, 4)
})

test('the alert names the sender and the kind of chat, one per room, and opens the message', async () => {
  const r = room({ devices: [device(1, MEMBER), device(2, DUTY), { ...device(3, DUTY), endpoint: 'https://evil.example/x' }] })
  assert.equal(await r.say({ papa_id: PAPA }), 2)
  const { to, options, ...words } = r.pushed[0]
  assert.deepEqual(words, { title: 'Ada Obi', body: 'Sent a message in a Papa chat. Tap to read it.', tag: `room-papa:${PAPA}`, room: true, url: `/chat?highlight=${MESSAGE}&programId=${PROGRAM}&papaId=${PAPA}`, targetUserId: MEMBER })
  assert.equal(options.urgency, 'high')
  assert.match(options.topic, /^[A-Za-z0-9_-]{32}$/, 'a phone without a connection keeps the newest per chat')
  assert.equal(r.pushed[1].targetUserId, DUTY)
})

test('phones that are gone are removed, others stay, and a database without the update alerts as before', async () => {
  const r = room({ devices: [device(1, MEMBER), device(2, DUTY), device(3, DUTY)], dead: [[device(1).endpoint, 410], [device(2).endpoint, 500]] })
  assert.equal(await r.say({}), 1)
  assert.deepEqual(r.deleted, ['d1'])
  const before = room({ rpcError: { code: 'PGRST202' } })
  assert.equal(await before.say({}), 0); assert.equal(await before.say({}), 0)
  assert.deepEqual([before.reads(), before.probes()], [0, 1], 'one question, and nothing read for each message')
  const unsure = room({ rpcError: { code: '57014' } })
  await assert.rejects(unsure.say({})); await assert.rejects(unsure.say({})); assert.equal(unsure.probes(), 2, 'no answer is not a no')
  await assert.rejects(room({ sendError: { code: '57014' } }).say({}))
})

test('a burst of messages reads the room once, and a message already sent out is not sent again', async () => {
  const r = room({ devices: [device(1, MEMBER)] })
  await r.say({}); const reads = r.reads()
  await r.say({}, [MEMBER]); assert.equal(r.reads(), reads)
  await r.say({}); assert.deepEqual(r.asked.map(ask => ask.members.includes(MEMBER)), [true, false, true], 'one message’s exceptions stay its own')
  assert.equal(r.keyReads(), 1, 'the push keys are read once')
  assert.equal(await r.say({}, [], async () => false), 0); assert.equal(r.pushed.length, 3); assert.equal(r.asked.length, 3)
})

test('a choice for one chat comes before the general one, which comes before belonging', () => {
  const { roomAlerts } = loader({ react: {}, '@tanstack/react-query': {}, '@/lib/supabase/client': {} })('hooks/useChatAlertChoices.ts')
  const at = (rooms, belongs) => roomAlerts({ supported: true, rooms }, 'team:a', belongs)
  assert.deepEqual([at({}, true), at({}, false), at({ '*': false }, true), at({ '*': false, 'team:a': true }, false), at({ 'team:a': false }, true)], [true, false, false, true, false])
})

test('the tray empties when the chat was read, and the page leaves the alert to a connected phone', () => {
  assert.match(fs.readFileSync('hooks/useNotifications.ts', 'utf8'), /document\.hasFocus\(\)\) \{\s*void closeDeviceNotifications\(\[roomAlertTag\(detail\.roomId\)\]\)/)
  assert.match(fs.readFileSync('hooks/useChatNotifications.ts', 'utf8'), /const byServer = connected && \(isMentioned \|\| answersMe === true \|\| \(choices\.supported && chosen === true\)\)/)
  const route = fs.readFileSync('app/api/chat/mention-notifications/route.ts', 'utf8')
  assert.match(route, /const alertOthers = \(\) => \{\s*if \(message\.is_private\) return/)
  assert.equal(route.match(/alertOthers\(\)/g).length, 4, 'every way out alerts the others once')
})

test('actual PostgreSQL: choices are the officer’s own, and decide which phones are asked', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed.' }, async t => {
  const db = new PGlite(); t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon, service_role;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.device_push_subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, endpoint text, p256dh text, auth_key text);
    CREATE TABLE public.platform_controls(officer_notifications_enabled boolean, officer_notifications_resume_at timestamptz);
    CREATE TABLE public.test_participants(user_id uuid);
    INSERT INTO public.users(id, role) SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, CASE n WHEN 5 THEN 'super_admin' ELSE 'tango_oscar' END FROM generate_series(1, 7) n;
    INSERT INTO public.device_push_subscriptions(user_id, endpoint) SELECT id, 'e-' || right(id::text, 1) FROM public.users;`)
  const migration = fs.readFileSync('supabase/migrations/20270112090000_chat_message_alerts.sql', 'utf8')
  await db.exec(migration); await db.exec(migration)
  const as = async (user, sql) => { await db.exec(`SELECT set_config('test.user_id','${user}',false); SET ROLE authenticated;`); try { return await db.query(sql) } finally { await db.exec('RESET ROLE') } }
  const choose = (user, where, alerts) => as(user, `INSERT INTO public.chat_alert_choices(room, alerts) VALUES ('${where}', ${alerts}) ON CONFLICT (user_id, room) DO UPDATE SET alerts = excluded.alerts`)
  const phones = async () => (await db.query(`SELECT public.chat_alert_devices('team:a', ARRAY['${MEMBER}','${DUTY}','${REMOVED}']::uuid[], ARRAY['${LEAD}','${ADMIN}']::uuid[]) AS list`)).rows[0].list.map(d => d.endpoint.slice(2)).sort().join('')

  assert.equal(await phones(), '236', 'the room’s people, not those there by position')
  await choose(MEMBER, 'team:a', false); await choose(LEAD, 'team:a', true)
  await choose(DUTY, '*', false)
  assert.equal(await phones(), '46')
  await choose(DUTY, 'team:a', true)
  assert.equal(await phones(), '346', 'one chat on, with the rest off')
  await choose(DUTY, 'team:b', false)
  assert.equal(await phones(), '346', 'another chat changes nothing here')
  await db.exec(`UPDATE public.users SET is_active = false WHERE id = '${REMOVED}'`)
  assert.equal(await phones(), '34')
  await choose(ADMIN, 'team:a', true)
  await db.exec(`INSERT INTO public.platform_controls VALUES (false, null)`)
  assert.equal(await phones(), '5', 'switched off for everyone but the Super Admin')
  await db.exec(`INSERT INTO public.test_participants VALUES ('${LEAD}')`)
  assert.equal(await phones(), '45')
  await db.exec(`UPDATE public.platform_controls SET officer_notifications_resume_at = now() - interval '1 minute'`)
  assert.equal(await phones(), '345')
  assert.equal((await db.query(`SELECT public.chat_alert_devices('team:a', NULL, NULL) AS list`)).rows[0].list.length, 0)

  assert.equal((await as(MEMBER, 'SELECT * FROM public.chat_alert_choices')).rows.length, 1, 'only one’s own')
  await assert.rejects(as(MEMBER, `INSERT INTO public.chat_alert_choices(user_id, room, alerts) VALUES ('${LEAD}', 'team:c', false)`), /row-level security/)
  await assert.rejects(as(MEMBER, `SELECT public.chat_alert_devices('team:a', NULL, NULL)`), /permission denied/)
  for (const bad of ['everything', 'papa:1', `papa:${PAPA}x`, '']) await assert.rejects(choose(MEMBER, bad, false), /check constraint/)
  await assert.rejects(choose(MEMBER, '*', true), /check constraint/)
})

test('a chat’s browser alert sounds again only after ten minutes or once read, and never counts on the icon', async () => {
  const handlers = {}, shown = [], stored = new Map(), badges = []
  let tray = [], now = 1_800_000_000_000, windows = []
  const registration = {
    showNotification: async (title, options) => { shown.push(options); tray = tray.filter(item => item.tag !== options.tag); const item = { ...options, close: () => { tray = tray.filter(other => other !== item) } }; tray.push(item) },
    getNotifications: async ({ tag }) => tray.filter(item => item.tag === tag),
  }
  const self = { location: { origin: 'https://tcnp.example' }, registration, addEventListener: (name, fn) => { handlers[name] = fn }, clients: { matchAll: async () => windows }, navigator: { setAppBadge: async count => badges.push(count) } }
  const cache = { put: async (key, response) => stored.set(key, await response.text()), match: async key => stored.has(key) ? new Response(stored.get(key)) : undefined, delete: async key => stored.delete(key) }
  class Clock extends Date { static now() { return now } }
  vm.runInNewContext(fs.readFileSync('public/notification-worker.js', 'utf8'), { self, caches: { open: async () => cache }, Response, URL, Date: Clock })
  const push = async (extra = { room: true, tag: 'room-team:a' }) => { let pending; handlers.push({ data: { json: () => ({ title: 'Ada', targetUserId: 'o', ...extra }) }, waitUntil: p => { pending = p } }); await pending; return shown.at(-1) }

  windows = [{ url: 'https://tcnp.example/dashboard', focused: true, visibilityState: 'visible', postMessage() {} }]
  const front = await push(); assert.equal(front.silent, true); assert.equal(tray.length, 0, 'nothing is left to keep the next one quiet')
  windows = []
  const first = await push(); assert.equal(first.silent, false); assert.equal(first.renotify, true)
  now += 60_000; assert.equal((await push()).renotify, undefined); assert.equal(tray.length, 1)
  now += 9 * 60_000 + 1; assert.equal((await push()).renotify, true, 'ten minutes after it was last heard')
  tray = []; now += 1000; assert.equal((await push()).renotify, true, 'read or cleared: the next one is heard')
  assert.deepEqual(badges, [])
  const other = await push({ tag: 'tcnp-x' }); assert.equal(other.renotify, undefined); assert.deepEqual(badges, [1])
})
