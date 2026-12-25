const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const uuid = n => '30000000-0000-4000-8000-' + String(n).padStart(12, '0')
const owner = uuid(1)      // the Super Admin
const command = uuid(2)    // a Command officer who must never see the test
const officer = uuid(3)    // the officer who becomes the test Duty Officer
const bystander = uuid(4)  // an ordinary officer
const RECORD_TABLES = ['programs', 'papas', 'cheetahs', 'tango_drivers', 'theatres', 'nests', 'eagle_squares', 'journeys', 'mission_requests']

test('platform controls: app-wide notifications and the Super Admin test sandbox', { skip: !PGlite && 'PostgreSQL runtime unavailable' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TYPE user_role AS ENUM ('super_admin', 'command', 'delta_oscar');
    CREATE TABLE public.users (
      id uuid PRIMARY KEY, full_name text, role user_role, oscar text, photo_url text,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', has_admin_access boolean DEFAULT false
    );
    INSERT INTO public.users (id, full_name, role) VALUES
      ('${owner}', 'Owner', 'super_admin'), ('${command}', 'Command', 'command'),
      ('${officer}', 'Test DO', 'delta_oscar'), ('${bystander}', 'Bystander', 'delta_oscar');
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('super_admin', 'command')) $$;
    CREATE FUNCTION public.is_unit_member(unit text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.tango_licence_state(expires date, at date) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'valid' $$;

    CREATE TABLE public.theatres (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
    CREATE TABLE public.nests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
    CREATE TABLE public.eagle_squares (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
    CREATE TABLE public.programs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, theatre_id uuid REFERENCES public.theatres(id));
    CREATE TABLE public.papas (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, title text, profile_photo_url text,
      program_id uuid REFERENCES public.programs(id), is_deleted boolean);
    CREATE TABLE public.tango_drivers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, phone text, alt_phone text,
      partner_id uuid, engagement_type text, status text, notes text, updated_at timestamptz);
    CREATE TABLE public.tango_driver_licences (driver_id uuid REFERENCES public.tango_drivers(id), licence_class text, expires_on date, verified_at timestamptz);
    CREATE TABLE public.cheetahs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), call_sign text, program_id uuid REFERENCES public.programs(id),
      default_driver_id uuid REFERENCES public.tango_drivers(id));
    CREATE TABLE public.journeys (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid REFERENCES public.programs(id),
      papa_id uuid REFERENCES public.papas(id), assigned_cheetah_id uuid REFERENCES public.cheetahs(id), status text DEFAULT 'planned', origin text, destination text);
    CREATE TABLE public.mission_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid REFERENCES public.programs(id), title text, audience text);
    CREATE TABLE public.mission_request_recipients (request_id uuid REFERENCES public.mission_requests(id) ON DELETE CASCADE, user_id uuid);
    CREATE TABLE public.mission_responses (request_id uuid REFERENCES public.mission_requests(id) ON DELETE CASCADE, user_id uuid, response text);
    CREATE TABLE public.journey_duty_officers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid REFERENCES public.journeys(id), user_id uuid, is_lead boolean DEFAULT true, status text DEFAULT 'pending');
    CREATE TABLE public.journey_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid REFERENCES public.journeys(id), event_type text);
    CREATE TABLE public.incidents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid REFERENCES public.journeys(id), program_id uuid REFERENCES public.programs(id), type text);
    CREATE TABLE public.title_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid REFERENCES public.programs(id), user_id uuid);
    CREATE TABLE public.chat_messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid, papa_id uuid, team text, sender_id uuid, content text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, action text, target_type text, target_id uuid,
      changes jsonb, description text, metadata jsonb, created_at timestamptz);
    CREATE TABLE public.notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, title text, message text, type text,
      journey_id uuid, metadata jsonb, is_read boolean DEFAULT false, created_at timestamptz DEFAULT now());
    CREATE TABLE public.notification_push_outbox (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), notification_id uuid REFERENCES public.notifications(id) ON DELETE CASCADE,
      delivered_at timestamptz, failed_at timestamptz, locked_until timestamptz, lease_id uuid, last_error text);

    -- The assignment alert, as on live: AFTER INSERT on journey_duty_officers.
    CREATE FUNCTION public.notify_do_assignment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, journey_id, metadata)
      VALUES (NEW.user_id, 'New Journey Assignment', 'assigned', 'assignment', NEW.journey_id, '{"kind":"do_assignment"}');
      RETURN NEW;
    END $$;
    CREATE TRIGGER trg_notify_do_assignment AFTER INSERT ON public.journey_duty_officers FOR EACH ROW EXECUTE FUNCTION public.notify_do_assignment();
  `)

  // Every table is readable and writable by signed-in officers, as a stand-in
  // for the app's own permissive policies; the migration adds only guards.
  const guarded = [...RECORD_TABLES, 'mission_request_recipients', 'mission_responses', 'journey_duty_officers', 'journey_events',
    'incidents', 'title_assignments', 'tango_driver_licences', 'chat_messages']
  for (const table of guarded) {
    await db.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY open_${table} ON public.${table} FOR ALL TO authenticated USING (true) WITH CHECK (true);
      GRANT ALL ON public.${table} TO authenticated, service_role;`)
  }
  await db.exec(`GRANT ALL ON public.users, public.notifications, public.audit_logs, public.notification_push_outbox TO service_role;
    GRANT SELECT ON public.users TO authenticated;`)
  for (const table of ['programs', 'journeys', 'journey_duty_officers']) {
    await db.exec(`CREATE FUNCTION public.audit_log_trigger_placeholder_${table}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;`)
  }

  const migration = fs.readFileSync('supabase/migrations/20261213120000_platform_controls_and_test_mode.sql', 'utf8')
  await db.exec(migration)
  // Applying it twice must be harmless.
  await db.exec(migration)
  // The follow-up that gives the switch functions their WHERE clauses: every
  // assertion below runs against the functions as they are deployed.
  const whereClauses = fs.readFileSync('supabase/migrations/20261214100000_platform_controls_where_clauses.sql', 'utf8')
  await db.exec(whereClauses)
  await db.exec(whereClauses)
  await db.exec(`
    GRANT SELECT ON public.papas_basic TO authenticated;
    CREATE TRIGGER audit_programs AFTER INSERT OR UPDATE OR DELETE ON public.programs FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();
    CREATE TRIGGER audit_journeys AFTER INSERT OR UPDATE OR DELETE ON public.journeys FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();
    CREATE TRIGGER audit_jdo AFTER INSERT OR UPDATE OR DELETE ON public.journey_duty_officers FOR EACH ROW EXECUTE FUNCTION public.audit_log_trigger();
  `)

  // The later file that adds the music minister mark to papas_basic. It runs after
  // the grant above, so every check below also proves the grant and the test scope survive it.
  await db.exec('ALTER TABLE public.papas ADD COLUMN is_music_minister boolean NOT NULL DEFAULT false')
  const basicMark = fs.readFileSync('supabase/migrations/20261225200000_papas_basic_music_minister.sql', 'utf8')
  await db.exec(basicMark)
  await db.exec(basicMark)

  const as = userId => db.exec(`RESET ROLE; SELECT set_config('test.user_id', '${userId}', false); SET ROLE authenticated;`)
  const backend = () => db.exec(`RESET ROLE; SELECT set_config('test.user_id', '', false); SET ROLE service_role;`)
  const rows = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await rows(sql, params))[0]
  const names = async table => (await rows(`SELECT ${table === 'papas' || table === 'tango_drivers' ? 'full_name' : table === 'cheetahs' ? 'call_sign' : table === 'journeys' ? 'origin' : table === 'mission_requests' ? 'title' : 'name'} AS n FROM public.${table} ORDER BY 1`)).map(r => r.n)
  const inbox = async userId => {
    await backend()
    return (await rows('SELECT title FROM public.notifications WHERE user_id = $1 ORDER BY created_at, title', [userId])).map(r => r.title)
  }
  const notify = (userId, title, extra = {}) => db.query(
    'INSERT INTO public.notifications (user_id, title, message, type, journey_id, metadata) VALUES ($1, $2, $2, $3, $4, $5)',
    [userId, title, 'alert', extra.journey_id ?? null, JSON.stringify(extra.metadata ?? {})],
  )
  const denied = promise => assert.rejects(promise, error => error.code === '42501')

  // Live records that exist before any test.
  await as(command)
  const liveProgram = (await one(`INSERT INTO public.programs (name) VALUES ('Live Programme') RETURNING id, is_test`))
  assert.equal(liveProgram.is_test, false)
  const livePapa = (await one(`INSERT INTO public.papas (full_name, program_id) VALUES ('Live Papa', $1) RETURNING id`, [liveProgram.id])).id
  const liveJourney = (await one(`INSERT INTO public.journeys (program_id, papa_id, origin) VALUES ($1, $2, 'Live journey') RETURNING id`, [liveProgram.id, livePapa])).id

  await t.test('only the Super Admin can read or change the controls', async () => {
    for (const user of [command, officer]) {
      await as(user)
      await denied(db.query('SELECT public.platform_controls_overview()'))
      await denied(db.query('SELECT public.set_officer_notifications(false)'))
      await denied(db.query('SELECT public.set_test_mode(true)'))
      await denied(db.query('SELECT public.add_test_participant($1)', [officer]))
      await denied(db.query('SELECT public.clear_test_data()'))
      await assert.rejects(db.query('SELECT * FROM public.platform_controls'), /permission denied/)
      await assert.rejects(db.query('SELECT * FROM public.test_participants'), /permission denied/)
    }
    await as(owner)
    const { overview } = await one('SELECT public.platform_controls_overview() AS overview')
    assert.equal(overview.officer_notifications_enabled, true)
    assert.equal(overview.test_mode, false)
    assert.deepEqual(overview.participants, [])
  })

  await t.test('app-wide notifications off: only the Super Admin is notified', async () => {
    await backend()
    await notify(officer, 'before')
    const { rows: [queued] } = await db.query(`INSERT INTO public.notification_push_outbox (notification_id)
      SELECT id FROM public.notifications WHERE title = 'before' RETURNING id`)

    await as(owner)
    await db.query('SELECT public.set_officer_notifications(false)')
    await as(officer)
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.alerts_muted, true)
    // An ordinary officer learns nothing more than "my alerts are quiet".
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.officer_notifications_enabled, true)
    await as(owner)
    const mine = (await one('SELECT public.my_platform_state() AS s')).s
    assert.equal(mine.alerts_muted, false)
    assert.equal(mine.officer_notifications_enabled, false)

    await backend()
    await notify(officer, 'while off')
    await notify(command, 'while off')
    await notify(owner, 'while off')
    assert.deepEqual(await inbox(officer), ['before'])
    assert.deepEqual(await inbox(command), [])
    assert.deepEqual(await inbox(owner), ['while off'])
    // A push that was already waiting for another officer is cancelled.
    assert.equal((await one('SELECT last_error FROM public.notification_push_outbox WHERE id = $1', [queued.id])).last_error, 'app_notifications_off')

    // An elapsed "turn back on at" time counts as on, without anyone acting.
    await db.exec(`UPDATE public.platform_controls SET officer_notifications_resume_at = now() - interval '1 minute'`)
    await notify(officer, 'after the timer')
    assert.deepEqual(await inbox(officer), ['before', 'after the timer'])
    await as(officer)
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.alerts_muted, false)

    await as(owner)
    await assert.rejects(db.query(`SELECT public.set_officer_notifications(false, now() - interval '1 hour')`), /future/)
    await db.query('SELECT public.set_officer_notifications(true)')
    await backend()
    await notify(command, 'back on')
    assert.deepEqual(await inbox(command), ['back on'])
    assert.deepEqual((await rows(`SELECT description FROM public.audit_logs WHERE target_type = 'platform_controls' ORDER BY created_at`)).map(r => r.description),
      ['App-wide notifications turned off', 'App-wide notifications turned on'])
    await db.exec('DELETE FROM public.notifications; DELETE FROM public.audit_logs')
  })

  let testProgram, testPapa, testCheetah, testDriver, testJourney, testRequest
  await t.test('test mode: what the Super Admin creates is a test record, hidden from everyone else', async () => {
    await as(owner)
    await db.query('SELECT public.set_test_mode(true)')
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.test_mode, true)
    // The sandbox starts empty: live records are out of view while testing.
    for (const table of ['programs', 'papas', 'journeys']) assert.deepEqual(await names(table), [])

    const theatre = await one(`INSERT INTO public.theatres (name) VALUES ('Test Theatre') RETURNING id, is_test`)
    assert.equal(theatre.is_test, true)
    await db.exec(`INSERT INTO public.nests (name) VALUES ('Test Nest'); INSERT INTO public.eagle_squares (name) VALUES ('Test Eagle Square');`)
    testProgram = (await one(`INSERT INTO public.programs (name, theatre_id) VALUES ('Test Programme', $1) RETURNING id`, [theatre.id])).id
    testPapa = (await one(`INSERT INTO public.papas (full_name, program_id) VALUES ('Test Papa', $1) RETURNING id`, [testProgram])).id
    testDriver = (await one(`INSERT INTO public.tango_drivers (full_name) VALUES ('Test Driver') RETURNING id`)).id
    await db.query(`INSERT INTO public.tango_driver_licences (driver_id, licence_class) VALUES ($1, 'C')`, [testDriver])
    testCheetah = (await one(`INSERT INTO public.cheetahs (call_sign, program_id, default_driver_id) VALUES ('Test Cheetah', $1, $2) RETURNING id`, [testProgram, testDriver])).id
    testJourney = (await one(`INSERT INTO public.journeys (program_id, papa_id, assigned_cheetah_id, origin) VALUES ($1, $2, $3, 'Test journey') RETURNING id, is_test`, [testProgram, testPapa, testCheetah]))
    assert.equal(testJourney.is_test, true)
    testJourney = testJourney.id
    assert.deepEqual((await rows('SELECT full_name FROM public.tango_driver_roster()')).map(r => r.full_name), ['Test Driver'])
    assert.deepEqual((await rows('SELECT full_name FROM public.papas_basic')).map(r => r.full_name), ['Test Papa'])
    const { overview } = await one('SELECT public.platform_controls_overview() AS overview')
    assert.deepEqual(overview.test_records, { programmes: 1, papas: 1, cheetahs: 1, drivers: 1, venues: 3, journeys: 1, requests: 0 })

    for (const user of [command, officer, bystander]) {
      await as(user)
      assert.deepEqual(await names('programs'), ['Live Programme'])
      assert.deepEqual(await names('papas'), ['Live Papa'])
      assert.deepEqual(await names('journeys'), ['Live journey'])
      for (const table of ['cheetahs', 'tango_drivers', 'theatres', 'nests', 'eagle_squares']) assert.deepEqual(await names(table), [])
      assert.deepEqual(await rows('SELECT full_name, is_music_minister FROM public.papas_basic'), [{ full_name: 'Live Papa', is_music_minister: false }])
      assert.deepEqual(await rows('SELECT * FROM public.tango_driver_licences'), [])
      // Knowing the id is not enough to read, change, delete or attach to it.
      assert.equal((await db.query(`UPDATE public.journeys SET origin = 'seen' WHERE id = $1`, [testJourney])).affectedRows, 0)
      assert.equal((await db.query('DELETE FROM public.journeys WHERE id = $1', [testJourney])).affectedRows, 0)
      await assert.rejects(db.query(`INSERT INTO public.journey_events (journey_id, event_type) VALUES ($1, 'x')`, [testJourney]), /row-level security/)
      // Nobody can make a hidden record of their own, or hide a live one.
      assert.equal((await one(`INSERT INTO public.nests (name, is_test) VALUES ('Sneaky', true) RETURNING is_test`)).is_test, false)
      await db.exec(`DELETE FROM public.nests WHERE name = 'Sneaky'`)
      await db.query('UPDATE public.journeys SET is_test = true WHERE id = $1', [liveJourney])
      assert.deepEqual(await names('journeys'), ['Live journey'])
    }
    await as(command)
    assert.deepEqual((await rows('SELECT full_name FROM public.tango_driver_roster()')), [])
    // The audit log Command reads holds nothing about the test.
    await backend()
    assert.deepEqual(await rows(`SELECT target_type FROM public.audit_logs WHERE changes::text LIKE '%Test%'`), [])
    assert.equal((await rows(`SELECT 1 FROM public.audit_logs WHERE target_type = 'programs'`)).length, 0)
  })

  await t.test('assigning the Duty Officer brings them into the test and alerts only them', async () => {
    await as(owner)
    await db.query('INSERT INTO public.journey_duty_officers (journey_id, user_id) VALUES ($1, $2)', [testJourney, officer])
    const { overview } = await one('SELECT public.platform_controls_overview() AS overview')
    assert.deepEqual(overview.participants.map(p => p.full_name), ['Test DO'])
    assert.deepEqual(await inbox(officer), ['New Journey Assignment'])

    // The officer sees the test journey beside their live work.
    await as(officer)
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.test_participant, true)
    assert.deepEqual(await names('journeys'), ['Live journey', 'Test journey'])
    assert.deepEqual(await names('papas'), ['Live Papa', 'Test Papa'])
    assert.equal((await rows('SELECT 1 FROM public.journey_duty_officers')).length, 1)
    await db.query(`UPDATE public.journeys SET status = 'first_course' WHERE id = $1`, [testJourney])
    await db.query(`INSERT INTO public.journey_events (journey_id, event_type) VALUES ($1, 'First Course')`, [testJourney])
    await db.query(`INSERT INTO public.incidents (journey_id, program_id, type) VALUES ($1, $2, 'broken_arrow')`, [testJourney, testProgram])

    for (const user of [command, bystander]) {
      await as(user)
      for (const table of ['journey_duty_officers', 'journey_events', 'incidents']) {
        assert.equal((await rows(`SELECT 1 FROM public.${table}`)).length, 0, `${table} leaked`)
      }
    }

    // The journey-update fan-out (service role) addresses all of leadership;
    // only the people in the test receive it.
    await backend()
    for (const user of [owner, command, officer, bystander]) await notify(user, 'Broken Arrow', { journey_id: testJourney })
    for (const user of [command, bystander]) await notify(user, 'by metadata', { metadata: { journey_id: testJourney } })
    await notify(command, 'programme', { metadata: { program_id: testProgram } })
    await notify(officer, 'chat invite', { metadata: { kind: 'chat_room_join', url: `/chat?programId=${testProgram}` } })
    await notify(command, 'silent group', { metadata: { program_ids: [testProgram] } })
    await notify(command, 'silent mixed', { metadata: { program_ids: [testProgram, liveProgram.id] } })
    assert.deepEqual(await inbox(owner), ['Broken Arrow'])
    assert.deepEqual(await inbox(officer), ['New Journey Assignment', 'Broken Arrow'])
    assert.deepEqual(await inbox(command), ['silent mixed'])
    assert.deepEqual(await inbox(bystander), [])
    assert.equal((await rows(`SELECT 1 FROM public.audit_logs`)).length, 0)
  })

  await t.test('a test availability request and its answer stay inside the test', async () => {
    await backend()
    testRequest = (await one(`INSERT INTO public.mission_requests (program_id, title, audience, is_test) VALUES ($1, 'Test request', 'all', true) RETURNING id, is_test`, [testProgram]))
    assert.equal(testRequest.is_test, true)
    testRequest = testRequest.id
    await db.query('INSERT INTO public.mission_request_recipients VALUES ($1, $2)', [testRequest, officer])
    for (const user of [officer, command]) await notify(user, 'Availability', { metadata: { kind: 'mission_request', request_id: testRequest } })
    assert.deepEqual((await inbox(command)).includes('Availability'), false)
    assert.equal((await inbox(officer)).includes('Availability'), true)
    await as(officer)
    assert.deepEqual(await names('mission_requests'), ['Test request'])
    await db.query(`INSERT INTO public.mission_responses VALUES ($1, $2, 'yes')`, [testRequest, officer])
    await as(command)
    assert.deepEqual(await names('mission_requests'), [])
    assert.deepEqual(await rows('SELECT * FROM public.mission_responses'), [])
    assert.deepEqual(await rows('SELECT * FROM public.mission_request_recipients'), [])
    await as(owner)
    assert.equal((await rows('SELECT * FROM public.mission_responses')).length, 1)
  })

  await t.test('alerts the Super Admin sets off in test mode, and with notifications off, stay inside the test', async () => {
    await db.exec(`RESET ROLE; CREATE FUNCTION public.announce() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
      INSERT INTO public.notifications (user_id, title, message, type) SELECT id, 'Announcement', 'x', 'info' FROM public.users $$`)
    await as(owner)
    await db.query('SELECT public.announce()')
    assert.equal((await inbox(command)).includes('Announcement'), false)
    assert.equal((await inbox(bystander)).includes('Announcement'), false)
    assert.equal((await inbox(officer)).includes('Announcement'), true)

    await as(owner)
    await db.query('SELECT public.set_officer_notifications(false)')
    await backend()
    await notify(officer, 'test while muted', { journey_id: testJourney })
    await notify(officer, 'live while muted', { journey_id: liveJourney })
    const received = await inbox(officer)
    assert.equal(received.includes('test while muted'), true)
    assert.equal(received.includes('live while muted'), false)
    await as(owner)
    await db.query('SELECT public.set_officer_notifications(true)')
  })

  await t.test('test programmes have no chat', async () => {
    await as(owner)
    await denied(db.query(`INSERT INTO public.chat_messages (program_id, sender_id, content) VALUES ($1, $2, 'hello')`, [testProgram, owner]))
    await denied(db.query(`INSERT INTO public.chat_messages (program_id, papa_id, sender_id, content) VALUES ($1, $2, $3, 'hello')`, [liveProgram.id, testPapa, owner]))
    await as(command)
    await db.query(`INSERT INTO public.chat_messages (program_id, sender_id, content) VALUES ($1, $2, 'hello')`, [liveProgram.id, command])
    await db.query(`INSERT INTO public.chat_messages (team, sender_id, content) VALUES ('swift', $1, 'hello')`, [command])
  })

  await t.test('leaving test mode returns the Super Admin to live records; live work is still audited', async () => {
    await as(owner)
    await db.query('SELECT public.set_test_mode(false)')
    assert.deepEqual(await names('journeys'), ['Live journey'])
    const made = await one(`INSERT INTO public.programs (name) VALUES ('Second live programme') RETURNING is_test`)
    assert.equal(made.is_test, false)
    await backend()
    assert.equal((await rows(`SELECT 1 FROM public.audit_logs WHERE target_type = 'programs' AND action = 'insert'`)).length, 1)
    // The officer keeps the test journey until the test is cleared.
    await as(officer)
    assert.deepEqual(await names('journeys'), ['Live journey', 'Test journey'])
  })

  await t.test('clearing the test removes every test record and nothing else', async () => {
    await as(owner)
    const { result } = await one('SELECT public.clear_test_data() AS result')
    assert.deepEqual(result.removed, { journeys: 1, requests: 1, papas: 1, cheetahs: 1, drivers: 1, venues: 3, programmes: 1 })
    assert.deepEqual(result.controls.participants, [])
    await backend()
    for (const table of RECORD_TABLES) assert.equal((await rows(`SELECT 1 FROM public.${table} WHERE is_test`)).length, 0, table)
    assert.deepEqual(await names('programs'), ['Live Programme', 'Second live programme'])
    assert.deepEqual(await names('journeys'), ['Live journey'])
    assert.deepEqual(await names('papas'), ['Live Papa'])
    for (const table of ['journey_duty_officers', 'journey_events', 'incidents', 'mission_responses', 'tango_driver_licences']) {
      assert.equal((await rows(`SELECT 1 FROM public.${table}`)).length, 0, table)
    }
    // Test alerts leave the officer's inbox with the test.
    assert.deepEqual(await inbox(officer), ['Announcement'])
    await as(officer)
    assert.equal((await one('SELECT public.my_platform_state() AS s')).s.test_participant, false)
    assert.deepEqual(await names('journeys'), ['Live journey'])
  })
})
