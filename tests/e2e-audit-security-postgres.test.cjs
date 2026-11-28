const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const MIGRATION = 'supabase/migrations/20261128100000_e2e_audit_security_fixes.sql'
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWNER = U(1), ADMIN = U(2), HOC = U(3), COMMAND = U(4), DO = U(5), VIEWER = U(6), OTHER = U(7), SECOND = U(8), JOURNEY = U(50), OTHER_JOURNEY = U(51)

test('audit migration: directory hiding, user-row writes, live locations and the journey timeline', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  // The slice of the live schema these four fixes touch, with the helpers as
  // they behave on live (rank 80 = platform admin; is_admin() adds Command).
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT coalesce(current_setting('test.user_id', true), '') = '' $$;
    CREATE TYPE public.user_role AS ENUM ('super_admin','admin','captain','head_of_command','command','delta_oscar','tango_oscar','viewer');
    CREATE TABLE public.users (
      id uuid PRIMARY KEY, role public.user_role NOT NULL, full_name text, oscar text, phone text,
      is_active boolean NOT NULL DEFAULT true, activation_status text NOT NULL DEFAULT 'active',
      has_admin_access boolean NOT NULL DEFAULT false, is_directory_hidden boolean NOT NULL DEFAULT false,
      location_sharing_enabled boolean NOT NULL DEFAULT true
    );
    CREATE FUNCTION public.me_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT role::text FROM public.users WHERE id = auth.uid() AND is_active AND activation_status = 'active' $$;
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT public.me_role() IS NOT NULL $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role() IN ('super_admin','admin','captain'), false) $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role() IN ('super_admin','admin','captain','head_of_command','command'), false) $$;
    CREATE FUNCTION public.has_any_role(roles public.user_role[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role()::public.user_role = ANY(roles), false) $$;
    CREATE FUNCTION public.can_coordinate_unit(unit_slug text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.can_work_unit_programme(unit_slug text, target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.journeys (id uuid PRIMARY KEY, program_id uuid, assigned_do_id uuid);
    CREATE TABLE public.journey_duty_officers (journey_id uuid, user_id uuid, status text DEFAULT 'acknowledged');
    CREATE FUNCTION public.is_assigned_do_for_journey(target_journey_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS (SELECT 1 FROM public.journeys WHERE id = target_journey_id AND assigned_do_id = auth.uid())
         OR EXISTS (SELECT 1 FROM public.journey_duty_officers WHERE journey_id = target_journey_id AND user_id = auth.uid() AND status IN ('pending','acknowledged')) $$;
    CREATE TABLE public.journey_events (id serial PRIMARY KEY, journey_id uuid NOT NULL, event_type text, triggered_by uuid);
    CREATE TABLE public.user_locations (
      id serial PRIMARY KEY, user_id uuid NOT NULL, latitude numeric, longitude numeric, accuracy numeric, speed numeric,
      heading numeric, battery_level integer, is_active boolean DEFAULT true, updated_at timestamptz DEFAULT now()
    );
    ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.user_locations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.journey_events ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    GRANT SELECT, UPDATE ON public.users TO authenticated;
    GRANT SELECT ON public.user_locations, public.journeys TO authenticated;
    GRANT SELECT, INSERT ON public.journey_events TO authenticated;
    GRANT USAGE ON SEQUENCE public.journey_events_id_seq TO authenticated;
    CREATE POLICY users_select ON public.users FOR SELECT TO authenticated USING (true);
    CREATE POLICY journeys_select ON public.journeys FOR SELECT TO authenticated USING (true);
    CREATE POLICY users_update_self ON public.users FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
    CREATE POLICY "Admins can update any user" ON public.users FOR UPDATE
      USING (public.has_any_role(ARRAY['super_admin','admin','captain','head_of_command']::public.user_role[]));
    CREATE POLICY "Users can view all user locations" ON public.user_locations FOR SELECT TO authenticated USING (public.is_active_member());
    -- Live today: platform admins and Head of Command read everything, everyone else their own events.
    CREATE POLICY journey_events_select_existing ON public.journey_events FOR SELECT TO authenticated
      USING (public.has_any_role(ARRAY['super_admin','admin','captain','head_of_command']::public.user_role[]) OR triggered_by = auth.uid());
    INSERT INTO public.users (id, role, full_name) VALUES
      ('${OWNER}','super_admin','Owner'), ('${ADMIN}','admin','Admin'), ('${HOC}','head_of_command','HOC'),
      ('${COMMAND}','command','Command'), ('${DO}','tango_oscar','Duty Officer'), ('${VIEWER}','viewer','Viewer'), ('${OTHER}','tango_oscar','Other'), ('${SECOND}','delta_oscar','Second DO');
    INSERT INTO public.journeys (id, assigned_do_id) VALUES ('${JOURNEY}','${DO}'), ('${OTHER_JOURNEY}','${OTHER}');
    INSERT INTO public.journey_duty_officers (journey_id, user_id) VALUES ('${JOURNEY}','${DO}'), ('${JOURNEY}','${SECOND}');
    INSERT INTO public.user_locations (user_id, latitude, longitude) VALUES ('${DO}', 6.5, 3.3), ('${VIEWER}', 6.6, 3.4);
  `)
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))

  const as = async (id, sql, params = []) => {
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.user_id', '${id}', false);`)
    try { return await db.query(sql, params) } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user_id', '', false);`) }
  }
  const refused = async (id, sql) => { try { const r = await as(id, sql); return (r.affectedRows ?? 0) === 0 } catch { return true } }
  const hidden = async id => (await db.query('SELECT is_directory_hidden AS h FROM public.users WHERE id = $1', [id])).rows[0].h

  // 1. Nobody hides their own profile except the owner; the backend still can.
  assert.equal(await refused(VIEWER, `UPDATE public.users SET is_directory_hidden = true WHERE id = '${VIEWER}'`), true)
  assert.equal(await refused(ADMIN, `UPDATE public.users SET is_directory_hidden = true WHERE id = '${ADMIN}'`), true)
  assert.equal(await refused(ADMIN, `UPDATE public.users SET is_directory_hidden = true WHERE id = '${VIEWER}'`), true)
  assert.equal(await hidden(VIEWER), false)
  assert.equal(await refused(VIEWER, `UPDATE public.users SET phone = '0800' WHERE id = '${VIEWER}'`), false, 'own profile edits still work')
  assert.equal(await refused(OWNER, `UPDATE public.users SET is_directory_hidden = true WHERE id = '${OWNER}'`), false)
  assert.equal(await hidden(OWNER), true)
  assert.equal(await refused(OWNER, `UPDATE public.users SET is_directory_hidden = false WHERE id = '${OWNER}'`), true, 'owner removal is one-way')
  await db.exec(`UPDATE public.users SET is_directory_hidden = true WHERE id = '${OTHER}'`)
  assert.equal(await hidden(OTHER), true, 'service role is unaffected')
  await db.exec(`UPDATE public.users SET is_directory_hidden = false WHERE id = '${OTHER}'`)

  // 2. Head of Command no longer writes other officers' rows; platform admins do.
  assert.equal(await refused(HOC, `UPDATE public.users SET is_active = false WHERE id = '${VIEWER}'`), true)
  assert.equal(await refused(HOC, `UPDATE public.users SET role = 'command' WHERE id = '${VIEWER}'`), true)
  assert.equal(await refused(HOC, `UPDATE public.users SET phone = '0800' WHERE id = '${HOC}'`), false, 'their own row still works')
  assert.equal(await refused(ADMIN, `UPDATE public.users SET phone = '0801' WHERE id = '${VIEWER}'`), false)

  // 3. Live locations: leadership sees everyone, an officer only themselves.
  const rows = async id => (await as(id, 'SELECT user_id FROM public.user_locations ORDER BY user_id')).rows.map(r => r.user_id)
  const rpc = async id => (await as(id, 'SELECT user_id FROM public.get_active_user_locations() ORDER BY user_id')).rows.map(r => r.user_id)
  for (const leader of [ADMIN, HOC, COMMAND]) {
    assert.deepEqual(await rows(leader), [DO, VIEWER])
    assert.deepEqual(await rpc(leader), [DO, VIEWER])
  }
  assert.deepEqual(await rows(VIEWER), [VIEWER])
  assert.deepEqual(await rpc(VIEWER), [VIEWER])
  assert.deepEqual(await rows(OTHER), [])
  assert.deepEqual(await rpc(OTHER), [])

  // 4. Journey timeline: leadership and every assigned duty officer read all
  //    of a journey's events; before, an officer read only the ones they sent.
  await db.exec(`INSERT INTO public.journey_events (journey_id, event_type, triggered_by) VALUES
    ('${JOURNEY}','First Course','${DO}'), ('${JOURNEY}','Cocktail','${SECOND}'), ('${JOURNEY}','Chapman','${COMMAND}'), ('${OTHER_JOURNEY}','Cocktail','${OTHER}')`)
  const events = async id => (await as(id, `SELECT event_type FROM public.journey_events WHERE journey_id = '${JOURNEY}' ORDER BY id`)).rows.map(r => r.event_type)
  for (const reader of [ADMIN, HOC, COMMAND, DO, SECOND]) assert.deepEqual(await events(reader), ['First Course', 'Cocktail', 'Chapman'])
  assert.deepEqual(await events(VIEWER), [])
  assert.deepEqual(await events(OTHER), [], 'a duty officer on another journey reads nothing here')
})
