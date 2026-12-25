const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MIGRATION = 'supabase/migrations/20261213140000_do_out_of_station_travel.sql'

// The migrations this one restates functions from, in order, so the test
// proves the travel migration on top of what is really deployed.
const BEFORE = [
  '20261026110000_do_continuous_papa_duty',
  '20261121100000_self_arrival_duty_completion',
  '20261121120000_silent_duty_officer_alerts',
  '20261206120000_journey_report_receipts',
  '20261206140000_recorded_sitreps',
  '20261206150000_emergency_acknowledgement',
  '20261206160000_ops_monitor_snapshot',
]

// Yesterday at 12:00 Lagos, so alerts written "now" are later than the test's locations.
const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
const T = new Date(Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth(), yesterday.getUTCDate(), 11, 0)).toISOString()
const day = yesterday.toISOString().slice(0, 10)

/**
 * Officers: 1 the duty officer, 2 an officer not on any journey, 3 Command, 4 a second DO (pending).
 * Journeys (all with Papa 90, officer 1 acknowledged):
 *  10 at the Theatre            11 Nest to Eagle Square, under way     12 escorting back to the Nest
 *  13 planned                   14 at the Theatre, used for the flight-out ending
 *  15 in Broken Arrow on the way to Eagle Square                      16 self-arrival at the Theatre
 */
async function world() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
    CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES(n,s,c) RETURNING jobid $$;
    CREATE FUNCTION cron.unschedule(j bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid=j RETURNING true $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.active')='true' $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.admin')='true' $$;
    CREATE FUNCTION is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') = ANY(roles) $$;
    CREATE TYPE journey_status AS ENUM('planned','scheduled','planning','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, email text, oscar text, role text, has_admin_access boolean DEFAULT false,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', location_sharing_enabled boolean DEFAULT true);
    CREATE TABLE papas(id uuid PRIMARY KEY, full_name text, title text, flight_number text, flight_departure_time timestamptz, flight_arrival_time timestamptz, is_deleted boolean DEFAULT false);
    CREATE TABLE papa_names(id uuid PRIMARY KEY, full_name text, title text);
    CREATE VIEW papas_basic AS SELECT id, full_name, title FROM papa_names;
    CREATE TABLE cheetahs(id uuid PRIMARY KEY, call_sign text, registration_number text);
    CREATE TABLE journeys(id uuid PRIMARY KEY, program_id uuid, papa_id uuid, assigned_cheetah_id uuid, assigned_duty_officer_id uuid, assigned_theatre_id uuid,
      status journey_status, origin text, destination text, journey_type text, is_deleted boolean NOT NULL DEFAULT false, eta timestamptz, etd timestamptz,
      completed_at timestamptz, completed_by uuid, created_at timestamptz DEFAULT clock_timestamp(), updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, event_type call_sign NOT NULL, triggered_by uuid, created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, type text, severity text, description text, status text, reported_by uuid, created_by uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE programs(id uuid PRIMARY KEY, status text, start_date date, end_date date);
    CREATE TABLE title_assignments(program_id uuid, user_id uuid, is_active boolean);
    CREATE TABLE user_locations(user_id uuid, updated_at timestamptz);
    CREATE TABLE notifications(id bigserial PRIMARY KEY, user_id uuid, title text, message text, type text, channel text, metadata jsonb,
      journey_id uuid, is_read boolean, created_at timestamptz DEFAULT now());
    SELECT set_config('test.user','${id(1)}',false), set_config('test.active','true',false), set_config('test.admin','false',false), set_config('test.role','delta_oscar',false);
    INSERT INTO users(id, full_name, role) VALUES ('${id(1)}','Ada Officer','delta_oscar'), ('${id(2)}','Bayo Outsider','delta_oscar'), ('${id(3)}','Chidi Command','command'), ('${id(4)}','Dayo Second','delta_oscar');
    INSERT INTO papa_names VALUES ('${id(90)}','Grace Adeyemi','Pastor');
    INSERT INTO papas(id, full_name, title) VALUES ('${id(90)}','Grace Adeyemi','Pastor');
  `)
  for (const file of BEFORE) await db.exec(fs.readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  await db.exec(`INSERT INTO journeys(id, papa_id, status, origin, destination, assigned_theatre_id, journey_type) VALUES
      ('${id(10)}','${id(90)}','chapman','Nest','Theatre','${id(91)}','airport_to_nest_to_theatre'),
      ('${id(11)}','${id(90)}','cocktail','Nest','Eagle Square',null,null),
      ('${id(12)}','${id(90)}','chapman','Nest','Theatre','${id(91)}',null),
      ('${id(13)}','${id(90)}','planned','Nest','Eagle Square',null,null),
      ('${id(14)}','${id(90)}','chapman','Nest','Theatre','${id(91)}',null),
      ('${id(15)}','${id(90)}','broken_arrow','Nest','Eagle Square',null,null),
      ('${id(16)}','${id(90)}','chapman','Self-Driven','Theatre','${id(91)}','self_arrival');
    INSERT INTO journey_duty_officers SELECT j.id, '${id(1)}', true, 'acknowledged' FROM journeys j;
    INSERT INTO journey_duty_officers VALUES ('${id(10)}','${id(4)}',false,'pending');`)
  return db
}

test('the travel migration keeps every existing duty rule', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  const reject = (sql, code = '23514') => assert.rejects(db.exec(sql), error => error.code === code, sql)
  const row = async n => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(n)])).rows[0]

  await t.test('theatre arrival is still not completion, by RPC or by direct write', async () => {
    await reject(`SELECT complete_do_journey('${id(10)}','nest_settled')`)
    await reject(`UPDATE journeys SET status='completed',do_completion_reason='nest_settled',do_return_destination='nest' WHERE id='${id(10)}'`)
    await reject(`INSERT INTO journeys(id,papa_id,status) VALUES('${id(20)}','${id(90)}','completed')`)
  })
  await t.test('a Nest escort still ends only on settlement, an Eagle Square journey only on the flight', async () => {
    await db.exec(`SELECT start_do_return('${id(12)}','nest')`)
    await reject(`SELECT complete_do_journey('${id(12)}','flight_departed')`)
    await db.exec(`SELECT complete_do_journey('${id(12)}','nest_settled')`)
    const settled = await row(12)
    assert.equal(settled.status, 'completed'); assert.equal(settled.do_return_destination, 'nest'); assert.equal(settled.completed_by, id(1))
    await reject(`SELECT complete_do_journey('${id(11)}','nest_settled')`)
    await reject(`SELECT complete_do_journey('${id(11)}',null)`, '22023')
  })
  await t.test('a self-arrival Papa still leaves in his own transport, and only he can', async () => {
    await reject(`SELECT complete_do_journey('${id(10)}','papa_departed')`)
    await db.exec(`SELECT complete_do_journey('${id(16)}','papa_departed')`)
    assert.equal((await row(16)).do_return_destination, null)
  })
  await t.test('only an administrator reopens, and the completion fields are cleared', async () => {
    await reject(`UPDATE journeys SET status='chapman' WHERE id='${id(12)}'`, '42501')
    await db.exec(`SELECT set_config('test.admin','true',false); UPDATE journeys SET status='chapman' WHERE id='${id(12)}'; SELECT set_config('test.admin','false',false)`)
    const reopened = await row(12)
    for (const field of ['do_return_destination', 'do_completion_reason', 'completed_at', 'completed_by']) assert.equal(reopened[field], null)
  })
})

test('a DO travelling with the Papa to another city stays on the same duty', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  const reject = (sql, code = '23514') => assert.rejects(db.exec(sql), error => error.code === code, sql)
  const row = async n => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(n)])).rows[0]
  const events = async n => (await db.query(`SELECT event_type::text AS type, description, triggered_by, metadata FROM journey_events WHERE journey_id=$1 ORDER BY triggered_at, created_at`, [id(n)])).rows
  const as = (user, extra = '') => db.exec(`SELECT set_config('test.user','${id(user)}',false); ${extra}`)

  await t.test('travel leaves through Eagle Square: not from the Theatre, not on a Nest escort, not before the journey starts', async () => {
    await reject(`SELECT record_do_travel('${id(10)}','start','Abuja')`)
    await reject(`SELECT record_do_travel('${id(13)}','start','Abuja')`)
    await db.exec(`SELECT start_do_return('${id(12)}','nest')`)
    await reject(`SELECT record_do_travel('${id(12)}','start','Abuja')`)
    await reject(`SELECT record_do_travel('${id(10)}','arrive')`)
  })

  await t.test('only an acknowledged DO or an administrator reports it, with a real city and a known action', async () => {
    await db.exec(`SELECT start_do_return('${id(10)}','eagle_square')`)
    await as(2); await reject(`SELECT record_do_travel('${id(10)}','start','Abuja')`, '42501')
    await as(4); await reject(`SELECT record_do_travel('${id(10)}','start','Abuja')`, '42501')
    await as(1, `SELECT set_config('test.active','false',false)`); await reject(`SELECT record_do_travel('${id(10)}','start','Abuja')`, '42501')
    await db.exec(`SELECT set_config('test.active','true',false)`)
    await reject(`SELECT record_do_travel('${id(10)}','board','Abuja')`, '22023')
    await reject(`SELECT record_do_travel('${id(10)}','start','  ')`, '22023')
    await reject(`SELECT record_do_travel('${id(10)}','start',null)`, '22023')
    await reject(`SELECT record_do_travel('${id(10)}','start','${'x'.repeat(61)}')`, '22023')
  })

  await t.test('starting travel records the city, keeps the duty open and writes the timeline', async () => {
    const before = await row(10)
    assert.equal(before.status, 'cocktail'); assert.equal(before.do_return_destination, 'eagle_square')
    await db.exec(`SELECT record_do_travel('${id(10)}','start','  Abuja  ')`)
    const travelling = await row(10)
    assert.equal(travelling.do_travel_city, 'Abuja'); assert.ok(travelling.do_travel_started_at); assert.equal(travelling.do_travel_arrived_at, null)
    assert.equal(travelling.status, 'cocktail'); assert.equal(travelling.completed_at, null)
    assert.ok(travelling.status_updated_at >= before.status_updated_at, 'a stale offline report must yield to the travel report')
    const last = (await events(10)).at(-1)
    assert.equal(last.type, 'Cocktail'); assert.equal(last.triggered_by, id(1))
    assert.equal(last.description, 'DO is travelling with Papa to Abuja; duty continues')
    assert.deepEqual({ kind: last.metadata.kind, action: last.metadata.action, city: last.metadata.city, status_changed: last.metadata.status_changed }, { kind: 'do_travel', action: 'start', city: 'Abuja', status_changed: false })
  })

  await t.test('a repeated tap changes nothing; a second city is refused', async () => {
    const count = (await events(10)).length
    await db.exec(`SELECT record_do_travel('${id(10)}','start','abuja')`)
    assert.equal((await events(10)).length, count)
    await reject(`SELECT record_do_travel('${id(10)}','start','Kaduna')`)
  })

  await t.test('the travel columns are written only by the travel report', async () => {
    await reject(`UPDATE journeys SET do_travel_arrived_at=now() WHERE id='${id(10)}'`, '42501')
    await reject(`UPDATE journeys SET do_travel_city='Lagos' WHERE id='${id(10)}'`, '42501')
    await reject(`UPDATE journeys SET do_travel_city=null,do_travel_started_at=null WHERE id='${id(10)}'`, '42501')
    await reject(`UPDATE journeys SET do_travel_city='Abuja',do_travel_started_at=now() WHERE id='${id(11)}'`, '42501')
    await reject(`INSERT INTO journeys(id,papa_id,status,do_travel_city,do_travel_started_at) VALUES('${id(21)}','${id(90)}','cocktail','Abuja',now())`)
    // Ordinary writes to a travelling journey still work.
    await db.exec(`UPDATE journeys SET eta=now() WHERE id='${id(10)}'`)
  })

  await t.test('travel can be cancelled before arrival, and the Eagle Square rules apply again', async () => {
    await db.exec(`SELECT record_do_travel('${id(10)}','cancel')`)
    const back = await row(10)
    for (const field of ['do_travel_city', 'do_travel_started_at', 'do_travel_arrived_at']) assert.equal(back[field], null)
    assert.equal(back.do_return_destination, 'eagle_square')
    assert.equal((await events(10)).at(-1).metadata.action, 'cancel')
    await reject(`SELECT complete_do_journey('${id(10)}','nest_settled')`)
    // Cancelling again is harmless.
    await db.exec(`SELECT record_do_travel('${id(10)}','cancel')`)
  })

  await t.test('arrival puts the journey back in transit in the new city, once', async () => {
    // A different status on the way, so arrival has something to change.
    await db.exec(`SELECT record_do_travel('${id(10)}','start','Kaduna'); UPDATE journeys SET status='first_course' WHERE id='${id(10)}'`)
    await db.exec(`SELECT record_do_travel('${id(10)}','arrive')`)
    const arrived = await row(10)
    assert.equal(arrived.do_travel_city, 'Kaduna'); assert.ok(arrived.do_travel_arrived_at); assert.equal(arrived.status, 'cocktail')
    const last = (await events(10)).at(-1)
    assert.equal(last.description, 'Arrived in Kaduna with Papa; duty continues there'); assert.equal(last.metadata.action, 'arrive')
    assert.equal(last.metadata.previous_status, 'first_course'); assert.equal(last.metadata.status_changed, true)
    const count = (await events(10)).length
    await db.exec(`SELECT record_do_travel('${id(10)}','arrive')`)
    assert.equal((await events(10)).length, count)
    assert.equal((await row(10)).do_travel_arrived_at.getTime(), arrived.do_travel_arrived_at.getTime())
    await reject(`SELECT record_do_travel('${id(10)}','cancel')`)
  })

  await t.test('out of station the duty ends where the stay ends: settled, or boarded after the event', async () => {
    await reject(`SELECT complete_do_journey('${id(10)}','flight_landed')`)
    await reject(`SELECT complete_do_journey('${id(10)}','papa_departed')`)
    await reject(`UPDATE journeys SET status='completed',do_completion_reason='flight_landed' WHERE id='${id(10)}'`)
    await db.exec(`SELECT complete_do_journey('${id(10)}','nest_settled')`)
    const done = await row(10)
    assert.equal(done.status, 'completed'); assert.equal(done.do_completion_reason, 'nest_settled'); assert.equal(done.completed_by, id(1)); assert.ok(done.completed_at)
    assert.equal(done.do_return_destination, 'eagle_square', 'he was not settled at the home Nest')
    assert.equal(done.do_travel_city, 'Kaduna', 'the travel record stays on the finished duty')
    await reject(`SELECT record_do_travel('${id(10)}','arrive')`)
  })

  await t.test('the flight-out ending, and the same rules for a direct write', async () => {
    await db.exec(`SELECT start_do_return('${id(14)}','eagle_square'); SELECT record_do_travel('${id(14)}','start','Abuja'); SELECT record_do_travel('${id(14)}','arrive')`)
    await db.exec(`UPDATE journeys SET status='completed',do_completion_reason='flight_departed' WHERE id='${id(14)}'`)
    const done = await row(14)
    assert.equal(done.status, 'completed'); assert.equal(done.do_completion_reason, 'flight_departed'); assert.equal(done.completed_by, id(1))
    assert.equal(done.do_return_destination, 'eagle_square')
  })

  await t.test('a journey whose destination is Eagle Square needs no escort step first', async () => {
    await db.exec(`SELECT record_do_travel('${id(11)}','start','Abuja')`)
    const travelling = await row(11)
    assert.equal(travelling.do_travel_city, 'Abuja'); assert.equal(travelling.do_return_destination, null)
    await db.exec(`SELECT record_do_travel('${id(11)}','arrive'); SELECT complete_do_journey('${id(11)}','nest_settled')`)
    assert.equal((await row(11)).do_return_destination, null)
  })

  await t.test('arrival never clears an emergency', async () => {
    await db.exec(`SELECT record_do_travel('${id(15)}','start','Abuja'); SELECT record_do_travel('${id(15)}','arrive')`)
    assert.equal((await row(15)).status, 'broken_arrow')
  })

  await t.test('an administrator can report arrival for an officer who could not', async () => {
    await db.exec(`UPDATE journeys SET status='chapman' WHERE id='${id(13)}'`)
    await db.exec(`SELECT start_do_return('${id(13)}','eagle_square'); SELECT record_do_travel('${id(13)}','start','Abuja')`)
    await as(3); await reject(`SELECT record_do_travel('${id(13)}','arrive')`, '42501')
    await db.exec(`SELECT set_config('test.admin','true',false); SELECT record_do_travel('${id(13)}','arrive'); SELECT set_config('test.admin','false',false)`)
    assert.ok((await row(13)).do_travel_arrived_at)
    await as(1)
  })

  await t.test('only signed-in members can call it', async () => {
    const grants = (await db.query(`SELECT grantee FROM information_schema.routine_privileges WHERE routine_name='record_do_travel' AND privilege_type='EXECUTE'`)).rows.map(r => r.grantee)
    assert.ok(grants.includes('authenticated')); assert.ok(!grants.includes('anon')); assert.ok(!grants.includes('PUBLIC'))
  })
})

test('Command sees the travel, and a phone in flight mode is not chased', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  const ago = minutes => `'${T}'::timestamptz - interval '${minutes} minutes'`
  const run = async () => (await db.query('SELECT public.notify_silent_duty_officers($1::timestamptz) AS n', [T])).rows[0].n
  const chased = async () => (await db.query(`SELECT DISTINCT user_id FROM notifications WHERE metadata->>'kind'='location_paused'`)).rows.map(r => r.user_id)
  // Officer 1 is on a running programme too, and has been silent for 15 minutes.
  await db.exec(`INSERT INTO programs VALUES ('${id(70)}','active','${day}','${day}');
    INSERT INTO title_assignments VALUES ('${id(70)}','${id(1)}',true);
    INSERT INTO user_locations VALUES ('${id(1)}', ${ago(15)});
    DELETE FROM journey_duty_officers WHERE journey_id <> '${id(10)}'; DELETE FROM journeys WHERE id <> '${id(10)}';
    SELECT start_do_return('${id(10)}','eagle_square'); SELECT record_do_travel('${id(10)}','start','Abuja');`)

  await t.test('the monitor snapshot carries the travel stage', async () => {
    const { journeys } = (await db.query('SELECT ops_monitor_snapshot() AS s')).rows[0].s
    const ten = journeys.find(j => j.id === id(10))
    assert.equal(ten.do_travel_city, 'Abuja'); assert.ok(Date.parse(ten.do_travel_started_at)); assert.equal(ten.do_travel_arrived_at, null)
    assert.equal(ten.do_return_destination, 'eagle_square'); assert.equal(ten.status, 'cocktail')
    assert.equal(ten.last_report.label, 'Cocktail', 'the travel report counts as the last report')
  })

  await t.test('while travelling the officer is not alerted about, on the journey or through the programme', async () => {
    // Travel "started" a few minutes before the check time.
    await db.exec(`SELECT set_config('tcnp.do_travel','on',false); UPDATE journeys SET do_travel_started_at=${ago(20)} WHERE id='${id(10)}'; SELECT set_config('tcnp.do_travel','off',false)`)
    assert.equal(await run(), 0)
    assert.deepEqual(await chased(), [])
  })

  await t.test('travel that was never closed stops shielding the officer after six hours', async () => {
    await db.exec(`SELECT set_config('tcnp.do_travel','on',false); UPDATE journeys SET do_travel_started_at=${ago(6 * 60 + 5)} WHERE id='${id(10)}'; SELECT set_config('tcnp.do_travel','off',false)`)
    assert.ok(await run() > 0)
    assert.deepEqual(await chased(), [id(1)])
  })

  await t.test('after arrival the usual check applies again', async () => {
    await db.exec(`DELETE FROM notifications;
      SELECT set_config('tcnp.do_travel','on',false); UPDATE journeys SET do_travel_started_at=${ago(90)}, do_travel_arrived_at=${ago(30)} WHERE id='${id(10)}'; SELECT set_config('tcnp.do_travel','off',false)`)
    assert.ok(await run() > 0)
    assert.deepEqual(await chased(), [id(1)])
  })

  await t.test('the schedule of the check is left as it was', async () => {
    const jobs = (await db.query(`SELECT jobname, schedule FROM cron.job`)).rows
    assert.deepEqual(jobs, [{ jobname: 'tcnp-silent-duty-officers', schedule: '*/2 * * * *' }])
  })
})

test('the migration is additive and waits for locks only briefly', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8')
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS do_travel_city text/)
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /DROP (TABLE|COLUMN|FUNCTION|TRIGGER)|cron\.(schedule|unschedule)/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.record_do_travel\(uuid,text,text\) FROM PUBLIC,anon/)
})

const ONWARD = 'supabase/migrations/20261225120000_papa_boarded_for_another_city.sql'

test('boarding for another city is its own checkpoint, and every older rule still holds', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  await db.exec(`ALTER TABLE papas ADD COLUMN program_id uuid;
    CREATE FUNCTION is_programme_head(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`)
  const reject = (sql, code = '23514') => assert.rejects(db.exec(sql), error => error.code === code, sql)
  const row = async n => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(n)])).rows[0]
  // Before it, the database refuses the new checkpoint the way the app expects (useJourneyStatus).
  await reject(`SELECT complete_do_journey('${id(11)}','flight_onward')`, '22023')
  await db.exec(fs.readFileSync(ONWARD, 'utf8'))
  await db.exec(fs.readFileSync(ONWARD, 'utf8'))

  await t.test('from Eagle Square, by the report or by a direct write', async () => {
    await db.exec(`SELECT complete_do_journey('${id(11)}','flight_onward')`)
    const done = await row(11)
    assert.equal(done.status, 'completed'); assert.equal(done.do_completion_reason, 'flight_onward')
    assert.equal(done.do_return_destination, 'eagle_square'); assert.equal(done.completed_by, id(1)); assert.ok(done.completed_at)
    await db.exec(`SELECT start_do_return('${id(14)}','eagle_square')`)
    await db.exec(`UPDATE journeys SET status='completed',do_completion_reason='flight_onward' WHERE id='${id(14)}'`)
    assert.equal((await row(14)).do_return_destination, 'eagle_square')
  })
  await t.test('after travelling with him, on to the next city', async () => {
    await db.exec(`SELECT start_do_return('${id(10)}','eagle_square'); SELECT record_do_travel('${id(10)}','start','Abuja'); SELECT record_do_travel('${id(10)}','arrive')`)
    await reject(`SELECT complete_do_journey('${id(10)}','flight_landed')`)
    await db.exec(`SELECT complete_do_journey('${id(10)}','flight_onward')`)
    assert.equal((await row(10)).do_completion_reason, 'flight_onward')
  })
  await t.test('not from the Theatre, a Nest escort or a self-arrival, and not by an outsider', async () => {
    await reject(`SELECT complete_do_journey('${id(12)}','flight_onward')`)
    await db.exec(`SELECT start_do_return('${id(12)}','nest')`)
    await reject(`SELECT complete_do_journey('${id(12)}','flight_onward')`)
    await reject(`UPDATE journeys SET status='completed',do_completion_reason='flight_onward' WHERE id='${id(12)}'`)
    await db.exec(`SELECT complete_do_journey('${id(12)}','nest_settled')`)
    await db.exec(`SELECT set_config('test.user','${id(2)}',false)`)
    await reject(`SELECT complete_do_journey('${id(15)}','flight_onward')`, '42501')
    await db.exec(`SELECT set_config('test.user','${id(1)}',false)`)
    await db.exec(`SELECT complete_do_journey('${id(16)}','papa_departed')`)
    await reject(`UPDATE journeys SET do_completion_reason='boarded' WHERE id='${id(15)}'`)
  })
  await t.test('a landing is still accepted, for a phone that has not updated yet', async () => {
    await db.exec(`SELECT complete_do_journey('${id(15)}','flight_landed')`)
    assert.equal((await row(15)).do_completion_reason, 'flight_landed')
  })
  await t.test('one Music Ministers group per programme; other names, programmes and removed groups are free', async () => {
    const add = (n, name, programme, deleted = false) => `INSERT INTO papas(id,full_name,program_id,is_deleted) VALUES('${id(n)}','${name}','${id(programme)}',${deleted})`
    await db.exec(add(70, 'Music Ministers', 80, true))
    await db.exec(add(71, 'Music Ministers', 80))
    await reject(add(72, ' music ministers', 80), '23505')
    await db.exec(add(73, 'Music Ministers', 81))
    await db.exec(add(74, 'Grace Adeyemi', 80)); await db.exec(add(75, 'Grace Adeyemi', 80))
  })
})

test('two groups already in one programme do not stop the duty change', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  await db.exec(`ALTER TABLE papas ADD COLUMN program_id uuid;
    CREATE FUNCTION is_programme_head(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    INSERT INTO papas(id,full_name,program_id) VALUES('${id(71)}','Music Ministers','${id(80)}'),('${id(72)}','Music Ministers','${id(80)}');`)
  await db.exec(fs.readFileSync(ONWARD, 'utf8'))
  await db.exec(`SELECT complete_do_journey('${id(11)}','flight_onward')`)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_indexes WHERE indexname='papas_one_music_ministers_group'")).rows[0].n, 0)
})

test('the restated duty functions differ from the deployed ones only in the new checkpoint and its wording', () => {
  const text = file => fs.readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const body = (source, name) => { const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); return start < 0 ? null : source.slice(start, source.indexOf('\n$$;\n', start)) }
  const own = path.basename(ONWARD), earlier = fs.readdirSync('supabase/migrations').filter(file => file < own).sort()
  const plain = sql => sql.replace(/,'flight_onward'/g, '').replace(/RAISE EXCEPTION '[^']*'/g, 'RAISE EXCEPTION')
  for (const name of ['guard_do_duty_completion', 'complete_do_journey']) {
    const latest = earlier.map(file => body(text(file), name)).filter(Boolean).at(-1)
    assert.equal(plain(body(text(own), name)), plain(latest), name)
  }
})
