const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL returns the whole Operations Monitor picture in one bounded call', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.active')='true' $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') = ANY(roles) $$;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, oscar text);
    CREATE TABLE papas(id uuid PRIMARY KEY, full_name text, title text, flight_number text, flight_departure_time timestamptz, flight_arrival_time timestamptz, is_deleted boolean DEFAULT false);
    CREATE TABLE papa_names(id uuid PRIMARY KEY, full_name text, title text);
    CREATE VIEW papas_basic AS SELECT id, full_name, title FROM papa_names;
    CREATE TABLE cheetahs(id uuid PRIMARY KEY, call_sign text, registration_number text);
    CREATE TABLE journeys(id uuid PRIMARY KEY,program_id uuid,papa_id uuid,assigned_cheetah_id uuid,assigned_duty_officer_id uuid,status journey_status,is_deleted boolean NOT NULL DEFAULT false,eta timestamptz,etd timestamptz,do_return_destination text,created_at timestamptz DEFAULT clock_timestamp(),updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,is_lead boolean,status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,event_type call_sign NOT NULL,triggered_by uuid,created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,type text,severity text,description text,status text,reported_by uuid,created_by uuid,created_at timestamptz DEFAULT now());
    CREATE FUNCTION can_confirm_do_duty(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT is_active_member() AND EXISTS (SELECT 1 FROM journey_duty_officers o WHERE o.journey_id=target AND o.user_id=auth.uid() AND coalesce(o.status,'acknowledged')='acknowledged') $$;
    SELECT set_config('test.user','${id(1)}',false),set_config('test.active','true',false),set_config('test.role','delta_oscar',false);
    INSERT INTO users VALUES('${id(1)}','Ada Officer','Delta'),('${id(2)}','Bayo Officer','Delta'),('${id(3)}','Chidi Command',NULL);
    INSERT INTO papas(id,full_name,title,flight_number) VALUES('${id(20)}','Grace Adeyemi','Pastor','BA075');
    INSERT INTO papa_names VALUES('${id(20)}','Grace Adeyemi','Pastor'),('${id(21)}','Samuel Okoro','Bishop');
    INSERT INTO cheetahs VALUES('${id(30)}','Cheetah 4','ABC-123');
  `)
  for (const file of ['20261206120000_journey_report_receipts', '20261206140000_recorded_sitreps', '20261206150000_emergency_acknowledgement', '20261206160000_ops_monitor_snapshot']) {
    await db.exec(fs.readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await db.exec(fs.readFileSync('supabase/migrations/20261206160000_ops_monitor_snapshot.sql', 'utf8'))
  const tick = () => new Promise(resolve => setTimeout(resolve, 15))
  const snapshot = async (limit = '') => (await db.query(`SELECT ops_monitor_snapshot(${limit}) AS s`)).rows[0].s

  await t.test('an empty monitor is an empty list with the server time, not an error', async () => {
    const empty = await snapshot()
    assert.deepEqual(empty.journeys, [])
    assert.equal(empty.truncated, false)
    assert.ok(Date.parse(empty.at))
  })

  await db.exec(`INSERT INTO journeys(id,papa_id,assigned_cheetah_id,assigned_duty_officer_id,status) VALUES('${id(10)}','${id(20)}','${id(30)}','${id(1)}','planned')`); await tick()
  await db.exec(`INSERT INTO journeys(id,papa_id,status) VALUES('${id(11)}','${id(21)}','planned')`); await tick()
  await db.exec(`INSERT INTO journeys(id,status) VALUES('${id(12)}','completed'),('${id(13)}','cancelled'); INSERT INTO journeys(id,status,is_deleted) VALUES('${id(14)}','cocktail',true);
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(2)}',false,'pending'),('${id(10)}','${id(1)}',true,'acknowledged');`)

  await t.test('only active journeys, newest first, each with Papa, Cheetah and duty team (lead first)', async () => {
    const { journeys } = await snapshot()
    assert.deepEqual(journeys.map(j => j.id), [id(11), id(10)])
    const ten = journeys[1]
    assert.equal(ten.papas.full_name, 'Grace Adeyemi')
    assert.equal(ten.papas.flight_number, 'BA075')
    assert.equal(ten.cheetahs.call_sign, 'Cheetah 4')
    assert.equal(ten.assigned_do.full_name, 'Ada Officer')
    assert.deepEqual(ten.duty_officers.map(d => [d.users.full_name, d.is_lead, d.status]), [['Ada Officer', true, 'acknowledged'], ['Bayo Officer', false, 'pending']])
    assert.equal(ten.last_report, null)
    assert.equal(ten.broadcast, null)
    assert.equal(ten.emergency, null)
  })

  await t.test('a Papa whose full record is closed to the viewer still has a name and title', async () => {
    const eleven = (await snapshot()).journeys[0]
    assert.equal(eleven.papas.full_name, 'Samuel Okoro')
    assert.equal(eleven.papas.title, 'Bishop')
    assert.equal(eleven.papas.flight_number, null)
    assert.deepEqual(eleven.duty_officers, [])
    assert.equal(eleven.cheetahs, null)
  })

  await t.test('last report, traffic broadcast and emergency acknowledgement ride along', async () => {
    await db.query(`SELECT report_journey_call_sign('${id(100)}','${id(10)}','first_course')`); await tick()
    await db.query(`SELECT report_journey_call_sign('${id(101)}','${id(10)}','red_cocktail','Bridge closed')`); await tick()
    await db.query(`SELECT record_journey_sitrep('${id(102)}','${id(10)}')`); await tick()
    let ten = (await snapshot()).journeys[1]
    assert.equal(ten.status, 'first_course')
    assert.equal(ten.last_report.label, 'All normal')
    assert.equal(ten.last_report.by, 'Ada Officer')
    assert.equal(ten.broadcast.code, 'Red Cocktail')
    assert.equal(ten.broadcast.note, 'Bridge closed')

    await db.query(`SELECT report_journey_call_sign('${id(103)}','${id(10)}','broken_arrow')`)
    ten = (await snapshot()).journeys[1]
    assert.equal(ten.status, 'broken_arrow')
    assert.ok(ten.emergency.incident_id)
    assert.equal(ten.emergency.acknowledged_at, null)
    await db.exec(`SELECT set_config('test.user','${id(3)}',false), set_config('test.role','command',false)`)
    await db.query(`SELECT acknowledge_journey_emergency('${id(10)}')`)
    ten = (await snapshot()).journeys[1]
    assert.equal(ten.emergency.acknowledged_by, 'Chidi Command')
    assert.ok(ten.emergency.acknowledged_at)
  })

  await t.test('the list is capped and says when it has been cut', async () => {
    const one = await snapshot('1')
    assert.equal(one.journeys.length, 1)
    assert.equal(one.truncated, true)
    assert.equal((await snapshot('2')).truncated, false)
    assert.equal((await snapshot('100000')).journeys.length, 2)
    assert.equal((await snapshot('0')).journeys.length, 1)
  })

  await t.test('it runs with the caller\'s own access', async () => {
    const security = (await db.query(`SELECT prosecdef FROM pg_proc WHERE proname='ops_monitor_snapshot'`)).rows[0]
    assert.equal(security.prosecdef, false)
  })
})

function load(rpc) {
  const calls = []
  const supabase = { rpc: (name, params) => { calls.push({ name, params }); const result = Promise.resolve().then(() => rpc()); return { abortSignal: () => result, then: (a, b) => result.then(a, b) } } }
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync('lib/ops-monitor.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, require: () => ({ createClient: () => supabase }),
    AbortController, setTimeout, clearTimeout, Promise, Date, Object, Error, String, Boolean, Math, Array,
  })
  return { lib: mod.exports, calls }
}

test('the monitor asks once; a missing function falls back, a failure is thrown so the last picture stays', async () => {
  const ok = load(() => ({ data: { at: '2026-12-06T13:00:00Z', truncated: false, journeys: [{ id: 'j1' }] }, error: null }))
  const snapshot = await ok.lib.fetchOpsSnapshot()
  assert.equal(ok.calls.length, 1)
  assert.equal(ok.calls[0].name, 'ops_monitor_snapshot')
  assert.equal(snapshot.journeys.length, 1)

  const missing = load(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))
  assert.equal(await missing.lib.fetchOpsSnapshot(), null)

  const failed = load(() => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }))
  await assert.rejects(failed.lib.fetchOpsSnapshot())
  const malformed = load(() => ({ data: {}, error: null }))
  await assert.rejects(malformed.lib.fetchOpsSnapshot(), /came back empty/)
})

test('"confirmed" ages on a local clock and turns stale after two missed refreshes', () => {
  const { lib } = load(() => ({}))
  const now = 10_000_000
  assert.deepEqual({ ...lib.snapshotAge(now - 20_000, now) }, { label: 'under a minute ago', stale: false })
  assert.equal(lib.snapshotAge(now - 120_000, now).stale, false)
  const stale = lib.snapshotAge(now - 200_000, now)
  assert.equal(stale.stale, true)
  assert.equal(stale.label, '3 min ago')
  assert.equal(lib.snapshotAge(null, now).stale, true)
})

test('a failed refresh keeps the picture on screen and dates it', () => {
  const monitor = fs.readFileSync('components/operations/JourneyStatusTable.tsx', 'utf8')
  assert.match(monitor, /const snapshot = await fetchOpsSnapshot\(\)/)
  assert.match(monitor, /Could not refresh\. Showing what was confirmed/)
  assert.match(monitor, /setConfirmedAt\(Date\.now\(\)\)/)
  // The catch block marks the load failed without clearing the journeys.
  const failure = monitor.slice(monitor.indexOf("console.error('Error loading journeys:'"), monitor.indexOf("console.error('Error loading journeys:'") + 400)
  assert.match(failure, /setLoadFailed\(true\)/)
  assert.doesNotMatch(failure, /setJourneys\(/)
  assert.match(monitor, /acknowledgeEmergency\(journey\.id\)/)
})
