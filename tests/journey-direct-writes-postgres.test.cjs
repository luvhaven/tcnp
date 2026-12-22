const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `63000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const read = file => fs.readFileSync(`supabase/migrations/${file}.sql`, 'utf8').replace(/\r\n/g, '\n')
const FIX = '20261222160000_guard_direct_journey_writes'

// What the app's functions are built from, in the order it was deployed.
const BEFORE = [
  '20261026110000_do_continuous_papa_duty', '20261121100000_self_arrival_duty_completion',
  '20261121120000_silent_duty_officer_alerts', '20261206120000_journey_report_receipts',
  '20261206130000_journey_report_undo', '20261206140000_recorded_sitreps',
  '20261206150000_emergency_acknowledgement', '20261206160000_ops_monitor_snapshot',
  '20261213140000_do_out_of_station_travel', '20261213150000_command_can_close_do_duty',
]
const LEADERS = ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_command', 'head_of_operations', 'command', 'hod', 'hop']
const LIST = LEADERS.map(role => `'${role}'`).join(',')

/** Officers: 1 accepted DO, 2 pending DO, 3 leadership or admin grant, 4 on no journey, 5 declined DO. */
async function world() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
    CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES(n,s,c) RETURNING jobid $$;
    CREATE FUNCTION cron.unschedule(j bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid=j RETURNING true $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, email text, oscar text, role text, has_admin_access boolean DEFAULT false,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', location_sharing_enabled boolean DEFAULT true);
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active') $$;
    CREATE FUNCTION current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT CASE WHEN has_admin_access OR role IN ('super_admin','admin','dev_admin','captain','vice_captain') THEN 80 WHEN role IN (${LIST}) THEN 60 ELSE 0 END
      FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active' $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce(public.current_user_platform_rank(),0) >= 80 $$;
    CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT public.is_platform_admin() $$;
    CREATE FUNCTION is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NULL $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND role = ANY(roles)) $$;
    CREATE TYPE journey_status AS ENUM('planned','scheduled','planning','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE papas(id uuid PRIMARY KEY, full_name text, title text, flight_number text, flight_departure_time timestamptz, flight_arrival_time timestamptz, is_deleted boolean DEFAULT false);
    CREATE VIEW papas_basic AS SELECT id, full_name, title FROM papas;
    CREATE TABLE cheetahs(id uuid PRIMARY KEY, call_sign text, registration_number text);
    CREATE TABLE journeys(id uuid PRIMARY KEY, program_id uuid, papa_id uuid, assigned_cheetah_id uuid, assigned_duty_officer_id uuid, assigned_do_id uuid, assigned_theatre_id uuid,
      status journey_status, current_status text, origin text, destination text, journey_type text, notes text, is_test boolean DEFAULT false, is_deleted boolean NOT NULL DEFAULT false, eta timestamptz, etd timestamptz,
      archived_at timestamptz, archived_by uuid, completed_at timestamptz, completed_by uuid, created_at timestamptz DEFAULT clock_timestamp(), updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, event_type call_sign NOT NULL, triggered_by uuid, created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, type text, severity text, description text, status text, reported_by uuid, created_by uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE programs(id uuid PRIMARY KEY, status text, start_date date, end_date date);
    CREATE TABLE title_assignments(program_id uuid, user_id uuid, is_active boolean);
    CREATE TABLE user_locations(user_id uuid, updated_at timestamptz);
    CREATE TABLE notifications(id bigserial PRIMARY KEY, user_id uuid, title text, message text, type text, channel text, metadata jsonb, journey_id uuid, is_read boolean, created_at timestamptz DEFAULT now());
    CREATE FUNCTION archive_journey(p_journey_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.journeys SET archived_at=now(), archived_by=auth.uid() WHERE id=p_journey_id $$;
    INSERT INTO users(id, full_name, role) VALUES ('${id(1)}','Accepted','delta_oscar'),('${id(2)}','Pending','delta_oscar'),('${id(3)}','Leader','command'),('${id(4)}','Outsider','delta_oscar'),('${id(5)}','Declined','delta_oscar');
    INSERT INTO papas(id, full_name, title) VALUES ('${id(90)}','Grace Adeyemi','Pastor');`)
  for (const file of BEFORE) await db.exec(read(file))
  await db.exec(`
    CREATE FUNCTION is_assigned_do_for_journey(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.journey_duty_officers WHERE journey_id=target AND user_id=auth.uid() AND status IN ('pending','acknowledged')) $$;
    ALTER TABLE journeys ENABLE ROW LEVEL SECURITY;
    CREATE POLICY read_all ON journeys FOR SELECT TO authenticated USING (is_active_member());
    CREATE POLICY journeys_update_role_scoped ON journeys FOR UPDATE TO authenticated
      USING (is_admin() OR has_any_role(ARRAY[${LIST}]) OR is_assigned_do_for_journey(id)) WITH CHECK (is_admin() OR has_any_role(ARRAY[${LIST}]) OR is_assigned_do_for_journey(id));
    GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
    GRANT SELECT, UPDATE ON journeys TO authenticated, service_role;`)
  return db
}

test('PostgreSQL: a duty officer changes a journey only the way the app does', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  const reset = () => db.exec(`DELETE FROM journeys WHERE true; DELETE FROM journey_duty_officers WHERE true;
    INSERT INTO journeys(id, papa_id, status, current_status, origin, destination, assigned_theatre_id, assigned_duty_officer_id, assigned_do_id, status_updated_at, journey_type) VALUES
      ('${id(10)}','${id(90)}','planned','planned','Nest','Theatre','${id(91)}','${id(1)}','${id(1)}','2026-01-01','airport_to_nest_to_theatre'),
      ('${id(11)}',null,'dessert','dessert','Nest','Theatre','${id(91)}','${id(1)}','${id(1)}','2026-01-01','airport_to_nest_to_theatre'),
      ('${id(12)}','${id(90)}','cancelled','cancelled','Nest','Theatre','${id(91)}','${id(1)}','${id(1)}','2026-01-01','airport_to_nest_to_theatre');
    INSERT INTO journey_duty_officers SELECT j.id, o.id, o.lead, o.status FROM journeys j, (VALUES ('${id(1)}'::uuid,true,'acknowledged'),('${id(2)}'::uuid,false,'pending'),('${id(5)}'::uuid,false,'rejected')) o(id,lead,status);`)
  /** One statement as this officer, through the API's role, as a phone sends it. */
  const as = async (n, sql, role = 'authenticated') => {
    await db.exec(`SELECT set_config('test.user','${n ? id(n) : ''}',false); SET ROLE ${role}`)
    try { return await db.query(sql) } finally { await db.exec('RESET ROLE') }
  }
  const set = (n, changes, j = 10, role) => as(n, `UPDATE journeys SET ${changes} WHERE id='${id(j)}' RETURNING id`, role).then(r => r.rows.length)
  const row = async (j = 10) => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(j)])).rows[0]
  const refused = async (n, changes, j = 10) => {
    const before = await row(j)
    await assert.rejects(set(n, changes, j), error => error.code === '42501', `officer ${n}: ${changes}`)
    assert.deepEqual(await row(j), before, `${changes}: nothing changed`)
  }

  await t.test('before: a DO who has not accepted could take the lead, and anyone could archive', async () => {
    await reset()
    assert.equal(await set(2, `assigned_duty_officer_id='${id(2)}', assigned_do_id='${id(2)}'`), 1)
    assert.equal((await row()).assigned_duty_officer_id, id(2))
    await as(4, `SELECT archive_journey('${id(10)}')`)
    assert.ok((await row()).archived_at)
  })

  await db.exec(read(FIX))
  await db.exec(read(FIX)) // applying twice is harmless
  await reset()

  await t.test('every column except the times and status is closed to a DO', async () => {
    const columns = (await db.query(`SELECT attname AS name, format_type(atttypid, null) AS type FROM pg_attribute WHERE attrelid='journeys'::regclass AND attnum>0 AND NOT attisdropped`)).rows
      .filter(({ name }) => !['id', 'eta', 'etd', 'updated_at', 'status', 'current_status', 'status_updated_at'].includes(name))
    assert.ok(columns.length > 15)
    const other = { uuid: `'${id(77)}'`, text: `'changed'`, 'timestamp with time zone': `'2020-01-01'` }
    for (const { name, type } of columns) {
      const value = type === 'boolean' ? `NOT ${name}` : other[type]
      assert.ok(value, `a test value for ${name} (${type})`)
      for (const officer of [1, 2]) await refused(officer, `${name}=${value}`)
    }
    await refused(1, `eta=now(), notes='hidden among allowed changes'`)
  })

  await t.test('call signs, reopening and status times cannot be written directly', async () => {
    for (const status of ['cocktail', 'broken_arrow', 'completed']) await refused(1, `status='${status}'`)
    await refused(1, `status=NULL`)
    await refused(1, `current_status='chapman'`)
    await refused(1, `status_updated_at='2030-01-01'`)
    await refused(1, `status='planned'`, 12)
    await refused(2, `status='cancelled'`)
    await refused(2, `status='completed'`, 11)
  })

  await t.test('officers who declined or are not on the journey reach nothing', async () => {
    assert.equal(await set(4, `eta=now()`), 0)
    assert.equal(await set(5, `eta=now()`), 0)
  })

  await t.test('a DO keeps what the app offers: times, cancelling, completing without a Papa', async () => {
    for (const officer of [1, 2]) assert.equal(await set(officer, `eta='2026-12-25 10:00Z', etd='2026-12-25 09:00Z'`), 1)
    assert.equal(new Date((await row()).eta).toISOString(), '2026-12-25T10:00:00.000Z')
    assert.equal(await set(1, `status='cancelled', current_status='cancelled', status_updated_at='2030-01-01', updated_at=now()`), 1)
    const cancelled = await row()
    assert.deepEqual([cancelled.status, cancelled.current_status], ['cancelled', 'cancelled'])
    assert.ok(Math.abs(new Date(cancelled.status_updated_at) - Date.now()) < 60_000, 'the server sets the time')
    assert.equal(await set(1, `status='completed', current_status='completed'`, 11), 1)
    assert.equal((await row(11)).status, 'completed')
  })

  await t.test('the call sign, undo, return, travel and completion functions still work for the DO', async () => {
    await reset()
    const call = sql => as(1, `SELECT ${sql}`)
    await call(`report_journey_call_sign('${id(100)}','${id(10)}','cocktail')`)
    assert.equal((await row()).status, 'cocktail')
    await call(`undo_journey_report('${id(100)}')`)
    assert.equal((await row()).status, 'planned')
    await call(`report_journey_call_sign('${id(101)}','${id(10)}','chapman')`)
    await call(`start_do_return('${id(10)}','nest')`)
    assert.equal((await row()).do_return_destination, 'nest')
    await call(`complete_do_journey('${id(10)}','nest_settled')`)
    assert.equal((await row()).status, 'completed')
    await reset()
    await call(`report_journey_call_sign('${id(102)}','${id(10)}','chapman')`)
    await call(`start_do_return('${id(10)}','eagle_square')`)
    await call(`record_do_travel('${id(10)}','start','Abuja')`)
    assert.equal((await row()).do_travel_city, 'Abuja')
    await call(`record_do_travel('${id(10)}','arrive')`)
    assert.ok((await row()).do_travel_arrived_at)
    await call(`complete_do_journey('${id(10)}','nest_settled')`)
    assert.equal((await row()).status, 'completed')
  })

  await t.test('leadership, the admin grant and the backend keep every change', async () => {
    const edit = `assigned_duty_officer_id='${id(2)}', assigned_do_id='${id(2)}', notes='edited', destination='Eagle Square'`
    for (const role of LEADERS) {
      await reset()
      await db.exec(`UPDATE users SET role='${role}', has_admin_access=false WHERE id='${id(3)}'`)
      assert.equal(await set(3, edit), 1, role)
      assert.equal(await set(3, `status='planned'`, 12), 1, role)
    }
    await reset()
    await db.exec(`UPDATE users SET role='viewer', has_admin_access=true WHERE id='${id(3)}'`)
    assert.equal(await set(3, edit), 1)
    // Leadership who are also on the journey are still leadership.
    await db.exec(`UPDATE users SET has_admin_access=true WHERE id='${id(1)}'`)
    assert.equal(await set(1, edit), 1)
    await db.exec(`UPDATE users SET has_admin_access=false WHERE id='${id(1)}'`)
    assert.equal(await set(null, `assigned_duty_officer_id=NULL`, 10, 'service_role'), 1)
  })

  await t.test('the leftover functions can no longer be called by signed-in officers', async () => {
    for (const officer of [1, 3, 4]) await assert.rejects(as(officer, `SELECT archive_journey('${id(10)}')`), error => error.code === '42501')
  })
})

test('nothing in the app calls the functions this closes', () => {
  const files = ['app', 'components', 'hooks', 'lib'].flatMap(dir => fs.readdirSync(dir, { recursive: true }).map(file => path.join(dir, file))).filter(file => /\.(ts|tsx)$/.test(file))
  assert.ok(files.length > 100)
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /rpc\(\s*['"](archive_journey|complete_journey|update_journey_status)['"]/, file)
})
