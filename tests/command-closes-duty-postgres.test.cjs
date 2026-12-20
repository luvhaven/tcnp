const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MIGRATION = 'supabase/migrations/20261213150000_command_can_close_do_duty.sql'
const BEFORE = [
  '20261026110000_do_continuous_papa_duty',
  '20261121100000_self_arrival_duty_completion',
  '20261121120000_silent_duty_officer_alerts',
  '20261206120000_journey_report_receipts',
  '20261206140000_recorded_sitreps',
  '20261206150000_emergency_acknowledgement',
  '20261206160000_ops_monitor_snapshot',
]

/**
 * Officers: 1 the duty officer (accepted on every journey), 2 an officer on no journey, 3 Command, 4 a second DO (pending on 10).
 * Journeys 10, 12, 14 at the Theatre; 11 Nest to Eagle Square; 16 self-arrival at the Theatre;
 * 17 Self-Driven to the Nest; 18 Self-Driven to Eagle Square.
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
    CREATE FUNCTION current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE AS $$ SELECT current_setting('test.rank')::int $$;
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
    SELECT set_config('test.user','${id(1)}',false), set_config('test.active','true',false), set_config('test.admin','false',false), set_config('test.role','delta_oscar',false), set_config('test.rank','0',false);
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
      ('${id(16)}','${id(90)}','chapman','Self-Driven','Theatre','${id(91)}','self_arrival'),
      ('${id(17)}','${id(90)}','dessert','Self-Driven','Nest',null,null),
      ('${id(18)}','${id(90)}','cocktail','Self-Driven','Eagle Square',null,null);
    INSERT INTO journey_duty_officers SELECT j.id, '${id(1)}', true, 'acknowledged' FROM journeys j;
    INSERT INTO journey_duty_officers VALUES ('${id(10)}','${id(4)}',false,'pending');`)
  return db
}

const as = (db, user, rank) => db.exec(`SELECT set_config('test.user','${id(user)}',false), set_config('test.rank','${rank}',false), set_config('test.admin','${rank >= 80}',false)`)

test('Command can record the escort and close a duty, under the same rules as the duty officer', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  const reject = (sql, code) => assert.rejects(db.exec(sql), error => error.code === code, sql)
  const row = async n => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(n)])).rows[0]

  await t.test('before the change Command is refused', async () => {
    await as(db, 3, 60)
    await reject(`SELECT start_do_return('${id(10)}','nest')`, '42501')
    await reject(`SELECT complete_do_journey('${id(11)}','flight_departed')`, '42501')
  })

  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))

  await t.test('Command records the return escort and the final checkpoint', async () => {
    await as(db, 3, 60)
    await db.exec(`SELECT start_do_return('${id(10)}','nest')`)
    assert.equal((await row(10)).do_return_destination, 'nest')
    await db.exec(`SELECT complete_do_journey('${id(10)}','nest_settled')`)
    assert.equal((await row(10)).status, 'completed')
    assert.equal((await row(10)).completed_by, id(3))
    await db.exec(`SELECT complete_do_journey('${id(11)}','flight_departed')`)
    assert.equal((await row(11)).do_completion_reason, 'flight_departed')
  })

  await t.test('the rules about when a duty may close still bind Command', async () => {
    await as(db, 3, 60)
    await reject(`SELECT complete_do_journey('${id(12)}','nest_settled')`, '23514')
    await db.exec(`SELECT start_do_return('${id(12)}','eagle_square')`)
    await reject(`SELECT complete_do_journey('${id(12)}','nest_settled')`, '23514')
    await reject(`UPDATE journeys SET status='completed' WHERE id='${id(14)}'`, '23514')
  })

  await t.test('an officer who is not on the journey, has not accepted it, or is inactive is still refused', async () => {
    await as(db, 2, 0)
    await reject(`SELECT start_do_return('${id(14)}','nest')`, '42501')
    await reject(`SELECT complete_do_journey('${id(16)}','papa_departed')`, '42501')
    await db.exec(`INSERT INTO journey_duty_officers VALUES ('${id(14)}','${id(4)}',false,'pending')`)
    await as(db, 4, 0)
    await reject(`SELECT start_do_return('${id(14)}','nest')`, '42501')
    await as(db, 3, 60)
    await db.exec(`SELECT set_config('test.active','false',false)`)
    await reject(`SELECT start_do_return('${id(14)}','nest')`, '42501')
    await db.exec(`SELECT set_config('test.active','true',false)`)
  })

  await t.test('the accepted duty officer and administrators keep their access', async () => {
    await as(db, 1, 0)
    await db.exec(`SELECT start_do_return('${id(14)}','nest')`)
    await as(db, 2, 80)
    await db.exec(`SELECT complete_do_journey('${id(14)}','nest_settled')`)
    assert.equal((await row(14)).status, 'completed')
  })

  await t.test('a Self-Driven Papa taken on to the Nest or Eagle Square closes with that checkpoint, as the screen now offers', async () => {
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/duty-workflow.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: mod, exports: mod.exports, require })
    await as(db, 1, 0)
    for (const n of [17, 18]) {
      const journey = await row(n)
      const offered = [...mod.exports.dutyCompletionReasons(journey, journey.do_return_destination)]
      assert.ok(offered.length > 0 && !offered.includes('papa_departed'), `journey ${n} offers ${offered}`)
      await reject(`SELECT complete_do_journey('${id(n)}','papa_departed')`, '23514')
      await db.exec(`SELECT complete_do_journey('${id(n)}','${offered[0]}')`)
      assert.equal((await row(n)).status, 'completed')
    }
    // Still the only ending when he leaves the Theatre by himself.
    const theatre = await row(16)
    assert.deepEqual([...mod.exports.dutyCompletionReasons(theatre, null)], ['papa_departed'])
    await db.exec(`SELECT complete_do_journey('${id(16)}','papa_departed')`)
    assert.equal((await row(16)).status, 'completed')
  })
})

test('the migration changes only who may confirm, not when a duty may close', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8')
  assert.match(sql, /coalesce\(public\.current_user_platform_rank\(\), 0\) >= 60/)
  assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1)
  assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.(guard_do_duty_completion|complete_do_journey|start_do_return)|DROP |ALTER TABLE|CREATE POLICY/)
})
