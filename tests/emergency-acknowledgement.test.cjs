const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL records the first Command acknowledgement of a Broken Arrow', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.active')='true' $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') = ANY(roles) $$;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text);
    CREATE TABLE journeys(id uuid PRIMARY KEY,status journey_status,is_deleted boolean DEFAULT false,assigned_duty_officer_id uuid,updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,event_type call_sign NOT NULL,triggered_by uuid,created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,type text,severity text,description text,status text,reported_by uuid,created_by uuid,created_at timestamptz DEFAULT now());
    CREATE FUNCTION can_confirm_do_duty(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT is_active_member() AND EXISTS (SELECT 1 FROM journey_duty_officers o WHERE o.journey_id=target AND o.user_id=auth.uid() AND coalesce(o.status,'acknowledged')='acknowledged') $$;
    SELECT set_config('test.user','${id(1)}',false),set_config('test.active','true',false),set_config('test.role','delta_oscar',false);
    INSERT INTO users VALUES('${id(1)}','Ada Officer'),('${id(2)}','Chidi Command'),('${id(3)}','Dupe Command');
    INSERT INTO journeys(id,status) VALUES('${id(10)}','cocktail'),('${id(11)}','cocktail');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206120000_journey_report_receipts.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206150000_emergency_acknowledgement.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206150000_emergency_acknowledgement.sql', 'utf8'))

  const as = (user, role) => db.exec(`SELECT set_config('test.user','${user}',false), set_config('test.role','${role}',false)`)
  const status = async n => (await db.query(`SELECT journey_emergency_status('${id(n)}') AS r`)).rows[0].r
  const acknowledge = async n => (await db.query(`SELECT acknowledge_journey_emergency('${id(n)}') AS r`)).rows[0].r
  const reject = (sql, code, message) => assert.rejects(db.exec(sql), error => error.code === code && (!message || message.test(error.message)))

  await t.test('no emergency: nothing to report, nothing to acknowledge', async () => {
    assert.equal(await status(10), null)
    await as(id(2), 'command')
    await reject(`SELECT acknowledge_journey_emergency('${id(10)}')`, 'P0002', /no open emergency/)
    await as(id(1), 'delta_oscar')
  })

  await t.test('the duty officer sees the emergency as not yet acknowledged, and cannot acknowledge it themselves', async () => {
    await db.query(`SELECT report_journey_call_sign('${id(100)}','${id(10)}','broken_arrow')`)
    const open = await status(10)
    assert.ok(open.incident_id)
    assert.ok(open.opened_at)
    assert.equal(open.acknowledged_at, null)
    await reject(`SELECT acknowledge_journey_emergency('${id(10)}')`, '42501', /Only Command/)
  })

  await t.test('the first Command acknowledgement is recorded and wakes the duty officer\'s phone', async () => {
    await db.exec(`UPDATE journeys SET updated_at = now() - interval '1 hour' WHERE id='${id(10)}'`)
    await as(id(2), 'command')
    const first = await acknowledge(10)
    assert.equal(first.duplicate, false)
    assert.equal(first.acknowledged_by, 'Chidi Command')
    assert.ok(first.acknowledged_at)
    const journey = (await db.query(`SELECT updated_at > now() - interval '1 minute' AS touched, status FROM journeys WHERE id='${id(10)}'`)).rows[0]
    assert.equal(journey.touched, true, 'the journey row changed, which the phone listens for')
    assert.equal(journey.status, 'broken_arrow', 'acknowledging does not change the status')
  })

  await t.test('a second officer gets the first acknowledgement back; it is not overwritten', async () => {
    await as(id(3), 'captain')
    const second = await acknowledge(10)
    assert.equal(second.duplicate, true)
    assert.equal(second.acknowledged_by, 'Chidi Command')
    await as(id(1), 'delta_oscar')
    assert.equal((await status(10)).acknowledged_by, 'Chidi Command')
  })

  await t.test('once the incident is resolved it is no longer the open emergency; signed-out callers are refused', async () => {
    await db.exec(`UPDATE incidents SET status='resolved' WHERE journey_id='${id(10)}'`)
    assert.equal(await status(10), null)
    await db.exec(`SELECT set_config('test.user','',false)`)
    await reject(`SELECT journey_emergency_status('${id(10)}')`, '42501')
    await reject(`SELECT acknowledge_journey_emergency('${id(10)}')`, '42501')
  })
})

// lib/journey-report.ts with the database stubbed.
function load(rpc) {
  const calls = []
  const supabase = { rpc: (name, params) => { calls.push({ name, params }); return Promise.resolve(rpc(name, params)) } }
  const stubs = {
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/offline-queue': { offlineQueue: { addToQueue: async () => 'q1' } },
    '@/lib/journey-updates': { broadcastJourneyUpdate: () => {} },
    '@/lib/constants/call-signs': { CALL_SIGN_KEY_TO_DB_ENUM: {} },
  }
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync('lib/journey-report.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, require: name => stubs[name], crypto: globalThis.crypto,
    AbortController, setTimeout, clearTimeout, Promise, Date, Object, Error, String, Boolean, Math, Set, RegExp, TypeError, console,
  })
  return { lib: mod.exports, calls }
}

test('the client reads and records the acknowledgement, and says when the database cannot yet', async () => {
  const row = { incident_id: 'i1', opened_at: '2026-12-06T13:30:00Z', acknowledged_at: '2026-12-06T13:31:00Z', acknowledged_by: 'Chidi Command', duplicate: false }
  const ok = load(() => ({ data: row, error: null }))
  const acknowledged = await ok.lib.acknowledgeEmergency('j1')
  assert.equal(ok.calls[0].name, 'acknowledge_journey_emergency')
  assert.equal(ok.calls[0].params.p_journey_id, 'j1')
  assert.equal(acknowledged.acknowledgedBy, 'Chidi Command')
  assert.equal(acknowledged.duplicate, false)

  const none = load(() => ({ data: null, error: null }))
  assert.equal(await none.lib.fetchEmergencyStatus('j1'), null)
  assert.equal(none.calls[0].name, 'journey_emergency_status')

  const refused = load(() => ({ data: null, error: { code: '42501', message: 'Only Command can acknowledge an emergency' } }))
  await assert.rejects(refused.lib.acknowledgeEmergency('j1'), e => /Only Command/.test(e.message))

  const missing = load(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))
  assert.equal(await missing.lib.fetchEmergencyStatus('j1'), undefined)
  assert.equal(await missing.lib.acknowledgeEmergency('j1'), undefined)
})

test('the alarm, the mission card and the assignment notice are wired to the record', () => {
  const alarm = fs.readFileSync('components/operations/BrokenArrowAlert.tsx', 'utf8')
  assert.match(alarm, /acknowledgeEmergency\(current\.journeyId\)/)
  assert.match(alarm, /Acknowledge for Command/)
  assert.doesNotMatch(alarm, /Acknowledge &amp; Dismiss/)
  // An update to a journey whose alarm is already showing must not restart it
  // (tests/broken-arrow-alarm.test.cjs runs the component).
  assert.ok(alarm.indexOf('showing.declaredAt === declaredAt') < alarm.indexOf('updateAlerts(current => [...current.filter('))
  // The alarm has its own mute; the officer's App sounds setting is not its to change.
  assert.doesNotMatch(alarm, /setMuted|toggleMute/)

  const card = fs.readFileSync('components/operations/CurrentMissionCard.tsx', 'utf8')
  assert.match(card, /fetchEmergencyStatus\(journey\.id\)/)
  assert.match(card, /\[isBrokenArrow, journey\.id, rowUpdatedAt\]/)
  assert.match(card, /Accept assignment/)
  assert.match(card, /handleDecline/)
  assert.doesNotMatch(card, /bg-amber-500 px-4 text-base font-semibold text-white/)

  const notice = fs.readFileSync('components/missions/MissionNotificationHandler.tsx', 'utf8')
  assert.match(notice, /startsWith\('\/my-operations'\)\) return null/)
})
