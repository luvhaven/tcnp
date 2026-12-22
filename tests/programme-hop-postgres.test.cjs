const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `64000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const read = file => fs.readFileSync(`supabase/migrations/${file}.sql`, 'utf8').replace(/\r\n/g, '\n')
const HOP = 1, DO = 2, ADMIN = 3, HEAD_OF_COMMAND = 4, OTHER = 5, INACTIVE = 6
const OWN = 50, FOREIGN = 51, TITLE = 70, DELTA_TITLE = 71, PAPA = 90, PAPA2 = 91

// The app's own functions, in the order they were deployed.
const BEFORE = [
  '20261026110000_do_continuous_papa_duty', '20261121100000_self_arrival_duty_completion',
  '20261121120000_silent_duty_officer_alerts', '20261206120000_journey_report_receipts',
  '20261206130000_journey_report_undo', '20261206140000_recorded_sitreps',
  '20261206150000_emergency_acknowledgement', '20261206160000_ops_monitor_snapshot',
  '20261213140000_do_out_of_station_travel', '20261213150000_command_can_close_do_duty',
  '20261220120000_vanguard_and_arrived', '20261222120000_offline_reports_and_emergency_alerts',
  '20261222140000_duty_team_needs_a_role', '20261222160000_guard_direct_journey_writes',
]
const LEADERS = `'super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop'`
const TABLES = ['programs', 'journeys', 'journey_papas', 'journey_events', 'program_days', 'program_sessions', 'session_speakers', 'mission_requests', 'mission_responses']

async function world() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
    CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES(n,s,c) RETURNING jobid $$;
    CREATE FUNCTION cron.unschedule(j bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid=j RETURNING true $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE TYPE notification_channel AS ENUM('email','sms','push','whatsapp');
    CREATE TYPE incident_severity AS ENUM('low','medium','high','critical');
    CREATE TYPE journey_status AS ENUM('planned','scheduled','planning','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, email text, oscar text, role text, has_admin_access boolean DEFAULT false,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', location_sharing_enabled boolean DEFAULT true);
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active') $$;
    CREATE FUNCTION current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT CASE WHEN has_admin_access OR role IN ('super_admin','admin','dev_admin','captain','vice_captain') THEN 80 WHEN role IN (${LEADERS}) THEN 60 ELSE 0 END
      FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active' $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce(public.current_user_platform_rank(),0) >= 80 $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND role = ANY(roles)) $$;
    CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT public.is_platform_admin() OR public.has_any_role(ARRAY['head_of_command','head_of_operations','command']) $$;
    CREATE FUNCTION is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NULL $$;
    CREATE TABLE papas(id uuid PRIMARY KEY, full_name text, title text, flight_number text, flight_departure_time timestamptz, flight_arrival_time timestamptz, is_deleted boolean DEFAULT false);
    CREATE VIEW papas_basic AS SELECT id, full_name, title FROM papas;
    CREATE TABLE cheetahs(id uuid PRIMARY KEY, call_sign text, registration_number text);
    CREATE TABLE programs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, description text, theatre_id uuid, status text, start_date date, end_date date, budget numeric, is_test boolean DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz);
    CREATE TABLE journeys(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid, papa_id uuid, assigned_cheetah_id uuid, assigned_duty_officer_id uuid, assigned_do_id uuid, assigned_theatre_id uuid, assigned_nest_id uuid, assigned_eagle_square_id uuid,
      status journey_status, current_status text, origin text, destination text, journey_type text, notes text, is_test boolean DEFAULT false, is_deleted boolean NOT NULL DEFAULT false, eta timestamptz, etd timestamptz,
      archived_at timestamptz, archived_by uuid, completed_at timestamptz, completed_by uuid, created_at timestamptz DEFAULT clock_timestamp(), updated_at timestamptz);
    CREATE TABLE journey_papas(journey_id uuid REFERENCES journeys(id) ON DELETE CASCADE, papa_id uuid, is_primary boolean DEFAULT false, PRIMARY KEY(journey_id, papa_id));
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text, acknowledged_at timestamptz);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, event_type call_sign NOT NULL, triggered_by uuid, created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid, type text, severity incident_severity, description text, status text, reported_by uuid, created_by uuid, created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE official_titles(id uuid PRIMARY KEY, code text UNIQUE, name text);
    CREATE TABLE title_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, title_id uuid, program_id uuid, assigned_by uuid, is_active boolean, assigned_at timestamptz DEFAULT now(), UNIQUE(user_id, title_id, program_id));
    CREATE VIEW current_title_assignments AS SELECT * FROM title_assignments WHERE is_active;
    CREATE TABLE units(id uuid PRIMARY KEY, slug text, is_active boolean DEFAULT true);
    CREATE TABLE unit_memberships(unit_id uuid, user_id uuid, access_level text, status text DEFAULT 'active');
    CREATE TABLE user_locations(user_id uuid, updated_at timestamptz);
    CREATE TABLE notifications(id bigserial PRIMARY KEY, user_id uuid, title text, message text, type text, channel notification_channel, metadata jsonb, journey_id uuid, is_read boolean, created_at timestamptz DEFAULT now());
    CREATE TABLE program_days(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid);
    CREATE TABLE program_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), day_id uuid);
    CREATE TABLE session_speakers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid);
    CREATE TABLE mission_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid);
    CREATE TABLE mission_responses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid, user_id uuid);
    CREATE FUNCTION archive_journey(p_journey_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.journeys SET archived_at=now() WHERE id=p_journey_id $$;
    INSERT INTO users(id, full_name, role, is_active) VALUES ('${id(HOP)}','Hope','viewer',true),('${id(DO)}','Dayo','delta_oscar',true),('${id(ADMIN)}','Admin','admin',true),
      ('${id(HEAD_OF_COMMAND)}','Hoc','head_of_command',true),('${id(OTHER)}','Other','viewer',true),('${id(INACTIVE)}','Gone','viewer',false);
    INSERT INTO papas(id, full_name, title) VALUES ('${id(PAPA)}','Grace Adeyemi','Pastor'),('${id(PAPA2)}','John Bello','Bishop');
    INSERT INTO official_titles VALUES ('${id(TITLE)}','HEAD_OF_OPERATIONS','Head of Operations'),('${id(DELTA_TITLE)}','DELTA_OSCAR','Delta Oscar');`)
  for (const file of BEFORE) await db.exec(read(file))
  // The access rules in force today, as 20261019120000 and later left them.
  await db.exec(`
    CREATE FUNCTION is_assigned_do_for_journey(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.journey_duty_officers WHERE journey_id=target AND user_id=auth.uid() AND status IN ('pending','acknowledged')) $$;
    ${TABLES.map(table => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; CREATE POLICY lead_${table} ON ${table} FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO authenticated, service_role;`).join('\n')}
    ${['programs', 'journeys', 'journey_papas', 'program_days', 'program_sessions', 'session_speakers'].map(table => `CREATE POLICY read_${table} ON ${table} FOR SELECT TO authenticated USING (is_active_member());`).join('\n')}
    CREATE POLICY journeys_update_role_scoped ON journeys FOR UPDATE TO authenticated USING (is_assigned_do_for_journey(id)) WITH CHECK (is_assigned_do_for_journey(id));
    GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
    GRANT SELECT ON users, journey_duty_officers TO authenticated;`)
  await db.exec(read('20261222180000_programme_hop'))
  await db.exec(read('20261222180000_programme_hop')) // applying twice is harmless
  return db
}

test('PostgreSQL: the HOP runs their own programme and nothing else', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  /** One statement through the API's role as this officer; the rows it touched. */
  const as = async (n, sql) => {
    await db.exec(`SELECT set_config('test.user','${n ? id(n) : ''}',false); SET ROLE authenticated`)
    try { return (await db.query(sql)).rows } finally { await db.exec('RESET ROLE') }
  }
  const denied = async (n, sql) => {
    let rows
    try { rows = await as(n, sql) } catch (error) { assert.equal(error.code, '42501', `${sql}: ${error.message}`); return }
    assert.equal(rows.length, 0, `should be refused: ${sql}`)
  }
  const one = async sql => (await db.query(sql)).rows[0]
  const setProgramme = (n, changes, p = OWN) => `UPDATE programs SET ${changes} WHERE id='${id(p)}' RETURNING id`
  const appoint = (who, p = OWN, by = ADMIN) => as(by, setProgramme(by, `hop_user_id=${who ? `'${id(who)}'` : 'NULL'}`, p))
  const reset = async ({ hop = HOP, status = 'active' } = {}) => {
    await db.exec(`SELECT set_config('test.user','',false);
      ${[...TABLES, 'journey_duty_officers', 'title_assignments', 'notifications', 'incidents'].map(table => `DELETE FROM ${table} WHERE true;`).join('')}
      INSERT INTO programs(id, name, status, start_date, budget) VALUES ('${id(OWN)}','Retreat','${status}','2026-12-28',100),('${id(FOREIGN)}','Crusade','active','2026-12-28',100);
      INSERT INTO journeys(id, program_id, papa_id, status, current_status, origin, destination, assigned_theatre_id, assigned_duty_officer_id, assigned_do_id, journey_type)
        SELECT j.id, j.programme, '${id(PAPA)}', 'planned', 'planned', 'Nest', 'Theatre', '${id(80)}', '${id(DO)}', '${id(DO)}', 'airport_to_nest_to_theatre'
        FROM (VALUES ('${id(10)}'::uuid,'${id(OWN)}'::uuid),('${id(11)}'::uuid,'${id(FOREIGN)}'::uuid),('${id(12)}'::uuid,NULL::uuid)) j(id, programme);
      INSERT INTO journey_duty_officers SELECT id, '${id(DO)}', true, 'acknowledged' FROM journeys;
      INSERT INTO program_days(id, program_id) VALUES ('${id(20)}','${id(OWN)}'),('${id(21)}','${id(FOREIGN)}');
      INSERT INTO program_sessions(id, day_id) VALUES ('${id(22)}','${id(20)}'),('${id(23)}','${id(21)}');
      INSERT INTO mission_requests(id, program_id) VALUES ('${id(24)}','${id(OWN)}'),('${id(25)}','${id(FOREIGN)}');
      INSERT INTO mission_responses(request_id, user_id) VALUES ('${id(24)}','${id(OTHER)}'),('${id(25)}','${id(OTHER)}');`)
    if (hop) { await appoint(hop); await db.exec('DELETE FROM notifications WHERE true') }
  }
  const newJourney = p => `INSERT INTO journeys(program_id, papa_id, status, origin, destination) VALUES (${p ? `'${id(p)}'` : 'NULL'},'${id(PAPA)}','planned','Nest','Theatre') RETURNING id`
  const roster = async () => (await db.query(`SELECT user_id, title_id FROM title_assignments WHERE program_id='${id(OWN)}' AND is_active ORDER BY user_id`)).rows.map(row => [row.user_id, row.title_id])

  await t.test('only platform administrators choose the HOP, and only an active officer', async () => {
    await reset({ hop: null })
    for (const n of [HOP, OTHER, DO, HEAD_OF_COMMAND]) await denied(n, setProgramme(n, `hop_user_id='${id(n)}'`))
    await denied(HEAD_OF_COMMAND, `INSERT INTO programs(name, status, hop_user_id) VALUES ('New','planning','${id(HOP)}') RETURNING id`)
    assert.equal((await as(HEAD_OF_COMMAND, `INSERT INTO programs(name, status) VALUES ('New','planning') RETURNING id`)).length, 1, 'Command still creates programmes')
    await assert.rejects(appoint(INACTIVE), /Choose an active officer as HOP/)
    assert.equal((await as(ADMIN, `INSERT INTO programs(name, status, hop_user_id) VALUES ('Chosen on create','planning','${id(HOP)}') RETURNING id`)).length, 1)
    assert.equal((await appoint(HOP)).length, 1)
  })

  await t.test('the HOP joins the officer list and is told; a replaced HOP leaves it', async () => {
    await reset({ hop: null })
    await appoint(HOP)
    assert.deepEqual(await roster(), [[id(HOP), id(TITLE)]])
    const notices = (await db.query('SELECT user_id, title, channel FROM notifications')).rows
    assert.deepEqual(notices, [{ user_id: id(HOP), title: 'You are the HOP for Retreat', channel: 'push' }])
    await appoint(OTHER)
    assert.deepEqual(await roster(), [[id(OTHER), id(TITLE)]])
    await appoint(HOP)
    assert.deepEqual(await roster(), [[id(HOP), id(TITLE)]], 'chosen again')
    await appoint(null)
    assert.deepEqual(await roster(), [])
    // An officer already on the programme keeps the title they have there.
    await db.exec(`INSERT INTO title_assignments(user_id, title_id, program_id, is_active) VALUES ('${id(HOP)}','${id(DELTA_TITLE)}','${id(OWN)}',true)`)
    await appoint(HOP); assert.deepEqual(await roster(), [[id(HOP), id(DELTA_TITLE)]])
    await appoint(OTHER); assert.deepEqual(await roster(), [[id(HOP), id(DELTA_TITLE)], [id(OTHER), id(TITLE)]])
  })

  await t.test('edits their programme, but cannot hand it on, delete it, archive it or touch other columns', async () => {
    await reset()
    assert.equal((await as(HOP, setProgramme(HOP, `name='Retreat 2026', description='x', end_date='2026-12-30', theatre_id='${id(80)}', status='planning'`))).length, 1)
    for (const change of [`hop_user_id='${id(OTHER)}'`, 'hop_user_id=NULL', `status='archived'`, `status='cancelled'`, 'status=NULL', 'budget=1', 'is_test=true']) await denied(HOP, setProgramme(HOP, change))
    await denied(HOP, `DELETE FROM programs WHERE id='${id(OWN)}' RETURNING id`)
    await denied(HOP, setProgramme(HOP, `name='Mine now'`, FOREIGN))
    await denied(HOP, `INSERT INTO programs(name, status) VALUES ('Another','planning') RETURNING id`)
    await denied(OTHER, setProgramme(OTHER, `name='No'`))
  })

  await t.test('plans, edits and deletes journeys on their programme only', async () => {
    await reset()
    const [{ id: created }] = await as(HOP, newJourney(OWN))
    assert.ok(created)
    for (const p of [FOREIGN, null]) await denied(HOP, newJourney(p))
    const edit = j => `UPDATE journeys SET notes='edited', papa_id='${id(PAPA2)}', destination='Eagle Square' WHERE id='${id(j)}' RETURNING id`
    assert.equal((await as(HOP, edit(10))).length, 1)
    for (const j of [11, 12]) await denied(HOP, edit(j))
    for (const p of [`'${id(FOREIGN)}'`, 'NULL']) await denied(HOP, `UPDATE journeys SET program_id=${p} WHERE id='${id(10)}' RETURNING id`)
    await denied(HOP, `UPDATE journeys SET program_id='${id(OWN)}' WHERE id='${id(11)}' RETURNING id`)
    const papa = j => `INSERT INTO journey_papas VALUES ('${id(j)}','${id(PAPA2)}',false) RETURNING journey_id`
    assert.equal((await as(HOP, papa(10))).length, 1); await denied(HOP, papa(11))
    assert.equal((await as(HOP, `DELETE FROM journey_papas WHERE journey_id='${id(10)}' RETURNING journey_id`)).length, 1)
    await denied(HOP, `DELETE FROM journeys WHERE id='${id(11)}' RETURNING id`)
    assert.equal((await as(HOP, `DELETE FROM journeys WHERE id='${created}' RETURNING id`)).length, 1)
  })

  await t.test('chooses duty teams, sends call signs, closes and reopens duties on their programme only', async () => {
    await reset()
    const team = j => `SELECT replace_journey_duty_officers('${id(j)}','[{"user_id":"${id(OTHER)}","is_lead":true}]') AS done`
    await as(HOP, team(10))
    assert.equal((await one(`SELECT assigned_do_id AS d FROM journeys WHERE id='${id(10)}'`)).d, id(OTHER))
    const sign = (j, r, s) => `SELECT report_journey_call_sign('${id(r)}','${id(j)}','${s}') AS receipt`
    const signs = n => one(`SELECT count(*)::int AS c FROM journey_events WHERE journey_id='${id(n)}'`).then(row => row.c)
    await as(HOP, sign(10, 200, 'chapman'))
    assert.equal(await signs(10), 1)
    assert.equal((await as(HOP, `SELECT id FROM journey_events WHERE journey_id='${id(10)}'`)).length, 1, 'and reads the timeline')
    await as(HOP, `SELECT start_do_return('${id(10)}','nest')`)
    await as(HOP, `SELECT complete_do_journey('${id(10)}','nest_settled')`)
    assert.equal((await one(`SELECT status FROM journeys WHERE id='${id(10)}'`)).status, 'completed')
    assert.equal((await as(HOP, `UPDATE journeys SET status='planned' WHERE id='${id(10)}' RETURNING id`)).length, 1, 'reopened')
    for (const j of [11, 12]) {
      await assert.rejects(as(HOP, team(j)), { code: '42501' })
      await assert.rejects(as(HOP, sign(j, 210 + j, 'cocktail')))
      assert.equal(await signs(j), 0)
      assert.equal((await one(`SELECT assigned_do_id AS d FROM journeys WHERE id='${id(j)}'`)).d, id(DO))
    }
  })

  await t.test('is alerted to a Broken Arrow on their programme and can acknowledge it', async () => {
    await reset()
    for (const [j, r] of [[10, 300], [11, 301]]) await as(DO, `SELECT report_journey_call_sign('${id(r)}','${id(j)}','broken_arrow')`)
    const alerts = (await db.query(`SELECT journey_id FROM notifications WHERE type='broken_arrow' AND user_id='${id(HOP)}'`)).rows
    assert.deepEqual(alerts, [{ journey_id: id(10) }])
    const acknowledge = j => as(HOP, `SELECT acknowledge_journey_emergency('${id(j)}') AS e`)
    assert.equal((await acknowledge(10))[0].e.acknowledged_by, 'Hope')
    await assert.rejects(acknowledge(11), { code: '42501' })
  })

  await t.test('plans the schedule and reads availability answers for their programme only', async () => {
    await reset()
    const day = p => `INSERT INTO program_days(program_id) VALUES ('${id(p)}') RETURNING id`
    const session = d => `INSERT INTO program_sessions(day_id) VALUES ('${id(d)}') RETURNING id`
    const speaker = s => `INSERT INTO session_speakers(session_id) VALUES ('${id(s)}') RETURNING id`
    for (const [own, foreign] of [[day(OWN), day(FOREIGN)], [session(20), session(21)], [speaker(22), speaker(23)]]) {
      assert.equal((await as(HOP, own)).length, 1, own); await denied(HOP, foreign)
    }
    for (const table of ['program_sessions', 'program_days']) await denied(HOP, `DELETE FROM ${table} WHERE id IN ('${id(21)}','${id(23)}') RETURNING id`)
    assert.deepEqual((await as(HOP, 'SELECT id FROM mission_requests')).map(row => row.id), [id(24)])
    assert.equal((await as(HOP, 'SELECT id FROM mission_responses')).length, 1)
    assert.equal((await as(OTHER, 'SELECT id FROM mission_requests')).length, 0)
  })

  await t.test('the rights end with the programme, the appointment or the account', async () => {
    const powerless = async why => {
      await denied(HOP, setProgramme(HOP, `name='${why}'`))
      await denied(HOP, newJourney(OWN))
      await denied(HOP, `UPDATE journeys SET notes='x' WHERE id='${id(10)}' RETURNING id`)
      await assert.rejects(as(HOP, `SELECT replace_journey_duty_officers('${id(10)}','[]')`), { code: '42501' })
      assert.equal((await as(HOP, 'SELECT id FROM mission_requests')).length, 0, why)
    }
    await reset()
    assert.equal((await as(HOP, setProgramme(HOP, `status='completed'`))).length, 1, 'the HOP closes the programme')
    await powerless('completed')
    await reset(); await as(ADMIN, setProgramme(ADMIN, `status='archived'`)); await powerless('archived')
    await reset(); await appoint(OTHER); await powerless('replaced')
    await reset(); await db.exec(`UPDATE users SET is_active=false WHERE id='${id(HOP)}'`)
    await powerless('deactivated')
    assert.equal((await as(ADMIN, setProgramme(ADMIN, `name='Still editable'`))).length, 1, 'a deactivated HOP does not block other edits')
    await db.exec(`UPDATE users SET is_active=true WHERE id='${id(HOP)}'`)
  })

  await t.test('duty officers, leadership and signed-out callers are as before', async () => {
    await reset()
    await denied(DO, `UPDATE journeys SET notes='x' WHERE id='${id(10)}' RETURNING id`)
    assert.equal((await as(DO, `UPDATE journeys SET eta=now() WHERE id='${id(10)}' RETURNING id`)).length, 1)
    assert.equal((await as(HEAD_OF_COMMAND, `UPDATE journeys SET notes='x', program_id='${id(FOREIGN)}' WHERE id='${id(10)}' RETURNING id`)).length, 1)
    assert.equal((await as(HEAD_OF_COMMAND, setProgramme(HEAD_OF_COMMAND, `status='archived'`))).length, 1)
    await db.exec(`SET ROLE anon`)
    try { await assert.rejects(db.query(`SELECT is_programme_head('${id(OWN)}')`), { code: '42501' }) } finally { await db.exec('RESET ROLE') }
    await db.exec(`DELETE FROM users WHERE id='${id(HOP)}'`)
    assert.equal((await one(`SELECT hop_user_id AS h FROM programs WHERE id='${id(OWN)}'`)).h, null)
  })
})
