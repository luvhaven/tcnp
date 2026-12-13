-- Super Admin platform controls (2026-12-13).
--
--  A. App-wide notifications: one switch that stops every notification (inbox
--     row and phone push) for everyone except the Super Admin.
--  B. Test mode: while it is on, every Programme, Papa, Cheetah, driver,
--     venue, journey and availability request the Super Admin creates is a
--     test record. Test records are visible to the Super Admin (in test mode)
--     and to the officers added to the test, and to nobody else. Alerts about
--     them reach the same people only.
--
-- How it holds:
--   * is_test on the nine record tables, with a RESTRICTIVE policy on each, so
--     no existing policy has to change and no screen has to filter.
--   * Rows that hang off those records (duty officers, events, incidents,
--     titles, responses...) get a RESTRICTIVE policy keyed on the parent.
--   * One BEFORE INSERT trigger on notifications decides delivery. Every
--     sender (30-odd SQL functions and API routes) goes through that insert,
--     and the push queue is filled by an AFTER INSERT trigger, so a row that
--     is not inserted is never pushed either.
--
-- Idempotent. Takes short ACCESS EXCLUSIVE locks on the record tables (add
-- column, create policy), so run it in a quiet window; lock_timeout makes it
-- give up rather than queue behind live traffic.

BEGIN;
SET LOCAL lock_timeout = '5s';


-- ─── 1. Storage ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.platform_controls (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  officer_notifications_enabled boolean NOT NULL DEFAULT true,
  -- When set and in the past, notifications count as on again.
  officer_notifications_resume_at timestamptz,
  officer_notifications_changed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  officer_notifications_changed_at timestamptz,
  test_mode boolean NOT NULL DEFAULT false,
  test_mode_changed_at timestamptz
);
INSERT INTO public.platform_controls DEFAULT VALUES ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.test_participants (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now()
);

-- Read and written only through the functions below.
ALTER TABLE public.platform_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_participants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_controls, public.test_participants FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.platform_controls, public.test_participants TO service_role;


-- ─── 2. Who sees what ───────────────────────────────────────────────────────

-- 'test'  the Super Admin with test mode on: test records only
-- 'both'  an officer added to the test: live records and test records
-- 'live'  everyone else, and the backend: live records only
CREATE OR REPLACE FUNCTION public.test_scope()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RETURN 'live';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_controls c WHERE c.test_mode)
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.role::text = 'super_admin') THEN
    RETURN 'test';
  END IF;
  IF EXISTS (SELECT 1 FROM public.test_participants p WHERE p.user_id = uid) THEN
    RETURN 'both';
  END IF;
  RETURN 'live';
END;
$$;

-- The test records of one kind that the caller must not see. Policies call it
-- once per query (as an InitPlan), not once per row, and it is almost always
-- an empty array read from a tiny partial index.
CREATE OR REPLACE FUNCTION public.hidden_test_ids(kind text)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ids uuid[];
BEGIN
  IF public.test_scope() <> 'live' THEN
    RETURN '{}'::uuid[];
  END IF;
  CASE kind
    WHEN 'journeys' THEN SELECT array_agg(id) INTO ids FROM public.journeys WHERE is_test;
    WHEN 'programs' THEN SELECT array_agg(id) INTO ids FROM public.programs WHERE is_test;
    WHEN 'papas' THEN SELECT array_agg(id) INTO ids FROM public.papas WHERE is_test;
    WHEN 'cheetahs' THEN SELECT array_agg(id) INTO ids FROM public.cheetahs WHERE is_test;
    WHEN 'tango_drivers' THEN SELECT array_agg(id) INTO ids FROM public.tango_drivers WHERE is_test;
    WHEN 'mission_requests' THEN SELECT array_agg(id) INTO ids FROM public.mission_requests WHERE is_test;
    ELSE ids := NULL;
  END CASE;
  RETURN coalesce(ids, '{}'::uuid[]);
END;
$$;

-- Policies run these as the querying role, so every role needs EXECUTE.
REVOKE ALL ON FUNCTION public.test_scope(), public.hidden_test_ids(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.test_scope(), public.hidden_test_ids(text) TO anon, authenticated, service_role;


-- ─── 3. Record tables: is_test, the guard policy, the stamp ─────────────────

-- New rows are test rows exactly when the Super Admin made them in test mode.
-- The backend (service role) states is_test itself. Nobody can flip it later:
-- a test record never becomes live and a live record never becomes hidden.
CREATE OR REPLACE FUNCTION public.stamp_test_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.is_test := OLD.is_test;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    NEW.is_test := coalesce(NEW.is_test, false);
    RETURN NEW;
  END IF;
  NEW.is_test := public.test_scope() = 'test';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_test_row() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t text;
  guard constant text :=
    'CASE (SELECT public.test_scope()) WHEN ''both'' THEN true WHEN ''test'' THEN is_test ELSE NOT is_test END';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'programs', 'papas', 'cheetahs', 'tango_drivers', 'theatres', 'nests',
    'eagle_squares', 'journeys', 'mission_requests'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (id) WHERE is_test', t || '_is_test_idx', t);
    EXECUTE format('DROP POLICY IF EXISTS test_scope_guard ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY test_scope_guard ON public.%I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)',
      t, guard, guard);
    EXECUTE format('DROP TRIGGER IF EXISTS stamp_test_row ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER stamp_test_row BEFORE INSERT OR UPDATE OF is_test ON public.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION public.stamp_test_row()', t);
  END LOOP;
END;
$$;


-- ─── 4. Rows that hang off a record follow their parent ─────────────────────
-- Only tables and columns that exist get a guard, so this runs unchanged on a
-- database whose older tables differ from the repository's types.

DO $$
DECLARE
  t text;
  col record;
  parts text[];
  guard text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'journey_duty_officers', 'journey_events', 'journey_papas', 'journey_cheetahs',
    'journey_sitreps', 'journey_status_updates', 'journey_locations', 'journey_assignments',
    'incidents', 'do_feedback_forms', 'driver_feedback',
    'title_assignments', 'unit_programme_grants', 'program_additions',
    'mission_request_recipients', 'mission_responses',
    'tango_driver_assignments', 'tango_driver_licences',
    'papa_private_details', 'papa_accommodations', 'flight_itineraries',
    'alpha_arrival_timelines', 'vehicle_locations'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    parts := '{}';
    FOR col IN
      SELECT c.column_name::text AS name, m.kind
      FROM information_schema.columns c
      JOIN (VALUES
        ('journey_id', 'journeys'), ('program_id', 'programs'), ('papa_id', 'papas'),
        ('cheetah_id', 'cheetahs'), ('driver_id', 'tango_drivers'), ('request_id', 'mission_requests')
      ) AS m(name, kind) ON m.name = c.column_name
      WHERE c.table_schema = 'public' AND c.table_name = t AND c.udt_name = 'uuid'
      ORDER BY c.column_name
    LOOP
      parts := parts || format(
        '(%1$I IS NULL OR %1$I <> ALL ((SELECT public.hidden_test_ids(%2$L))::uuid[]))', col.name, col.kind);
    END LOOP;
    IF cardinality(parts) = 0 THEN
      CONTINUE;
    END IF;
    guard := array_to_string(parts, ' AND ');
    EXECUTE format('DROP POLICY IF EXISTS test_scope_guard ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY test_scope_guard ON public.%I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)',
      t, guard, guard);
  END LOOP;
END;
$$;


-- ─── 5. Readers that run past row-level security ────────────────────────────

-- papas_basic is an owner view (it reads past the stage-scoped papas policy by
-- design), so it has to apply the test scope itself.
CREATE OR REPLACE VIEW public.papas_basic
WITH (security_invoker = false) AS
SELECT id, full_name, title, profile_photo_url, program_id
FROM public.papas
WHERE is_deleted IS NOT TRUE
  AND CASE (SELECT public.test_scope()) WHEN 'both' THEN true WHEN 'test' THEN is_test ELSE NOT is_test END;

-- Same body as 20261116193000_tango_drivers.sql plus the test scope.
DO $$
BEGIN
  IF to_regclass('public.tango_drivers') IS NULL OR to_regclass('public.tango_driver_licences') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.tango_driver_roster()
    RETURNS TABLE (
      id uuid, full_name text, phone text, alt_phone text, partner_id uuid,
      engagement_type text, status text, notes text, licence_class text,
      licence_expires_on date, licence_state text, licence_verified boolean, updated_at timestamptz
    )
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    DECLARE
      scope text := public.test_scope();
    BEGIN
      IF NOT (public.is_admin() OR public.is_unit_member('tango')) THEN
        RAISE EXCEPTION 'Only Tango members and Command can read the driver roster' USING ERRCODE = '42501';
      END IF;
      RETURN QUERY
      SELECT
        driver.id, driver.full_name, driver.phone, driver.alt_phone, driver.partner_id,
        driver.engagement_type, driver.status, driver.notes,
        licence.licence_class, licence.expires_on,
        public.tango_licence_state(licence.expires_on, NULL),
        licence.verified_at IS NOT NULL,
        driver.updated_at
      FROM public.tango_drivers driver
      LEFT JOIN public.tango_driver_licences licence ON licence.driver_id = driver.id
      WHERE CASE scope WHEN 'both' THEN true WHEN 'test' THEN driver.is_test ELSE NOT driver.is_test END
      ORDER BY lower(driver.full_name), driver.id;
    END;
    $body$
  $fn$;
END;
$$;

-- Test records leave no trace in the audit log that Command reads. Otherwise
-- identical to 20261120130000_audit_fixes.sql.
CREATE OR REPLACE FUNCTION public.audit_log_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_action TEXT := lower(TG_OP);
  v_target UUID := COALESCE(NEW.id, OLD.id);
  v_changes JSONB;
  v_description TEXT;
  v_new JSONB := COALESCE(to_jsonb(NEW), '{}'::jsonb);
  v_old JSONB := COALESCE(to_jsonb(OLD), '{}'::jsonb);
  v_row JSONB;
  v_noise TEXT[] := CASE WHEN TG_TABLE_NAME = 'users'
    THEN ARRAY['updated_at', 'last_seen', 'is_online']
    ELSE ARRAY['updated_at'] END;
BEGIN
  IF TG_OP = 'UPDATE' AND (v_new - v_noise) = (v_old - v_noise) THEN
    RETURN NEW;
  END IF;

  v_row := CASE WHEN TG_OP = 'DELETE' THEN v_old ELSE v_new END;
  IF (v_row->>'is_test') = 'true'
     OR (TG_TABLE_NAME <> 'journeys' AND v_row->>'journey_id' IS NOT NULL AND EXISTS (
       SELECT 1 FROM journeys j WHERE j.id::text = v_row->>'journey_id' AND j.is_test))
     OR (TG_TABLE_NAME <> 'programs' AND v_row->>'program_id' IS NOT NULL AND EXISTS (
       SELECT 1 FROM programs p WHERE p.id::text = v_row->>'program_id' AND p.is_test)) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF v_actor IS NULL THEN
    v_actor := COALESCE(
      NULLIF(v_new->>'updated_by', '')::uuid,
      NULLIF(v_old->>'updated_by', '')::uuid,
      NULLIF(v_new->>'created_by', '')::uuid,
      NULLIF(v_old->>'created_by', '')::uuid,
      NULLIF(v_new->>'assigned_by', '')::uuid,
      NULLIF(v_old->>'assigned_by', '')::uuid,
      NULLIF(v_new->>'user_id', '')::uuid,
      NULLIF(v_old->>'user_id', '')::uuid
    );
  END IF;

  IF v_actor IS NOT NULL THEN
    PERFORM 1 FROM users WHERE id = v_actor;
    IF NOT FOUND THEN
      v_actor := NULL;
    END IF;
  END IF;

  v_changes := CASE TG_OP
    WHEN 'INSERT' THEN jsonb_build_object('after', v_new)
    WHEN 'UPDATE' THEN jsonb_build_object('before', v_old, 'after', v_new)
    ELSE jsonb_build_object('before', v_old)
  END;

  v_description := CONCAT(initcap(v_action), ' on ', TG_TABLE_NAME);

  PERFORM set_config('row_security', 'off', true);

  INSERT INTO audit_logs (
    user_id, action, target_type, target_id, changes, description, metadata, created_at
  ) VALUES (
    v_actor,
    v_action,
    TG_TABLE_NAME,
    v_target,
    v_changes,
    v_description,
    jsonb_build_object('trigger', TG_NAME, 'schema', TG_TABLE_SCHEMA, 'table', TG_TABLE_NAME),
    NOW()
  );

  RETURN COALESCE(NEW, OLD);
END;
$function$;


-- ─── 6. Test journeys bring their duty officer into the test ────────────────
-- BEFORE INSERT, so the officer is already in the test when the assignment
-- alert (an AFTER INSERT trigger) is written and can therefore receive it.

CREATE OR REPLACE FUNCTION public.enlist_test_duty_officer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.journeys j WHERE j.id = NEW.journey_id AND j.is_test)
     AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.role::text = 'super_admin') THEN
    INSERT INTO public.test_participants (user_id, added_by)
    VALUES (NEW.user_id, auth.uid())
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let the test feature stop a duty officer being assigned.
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enlist_test_duty_officer() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enlist_test_duty_officer ON public.journey_duty_officers;
CREATE TRIGGER enlist_test_duty_officer
  BEFORE INSERT ON public.journey_duty_officers
  FOR EACH ROW EXECUTE FUNCTION public.enlist_test_duty_officer();


-- ─── 7. No chat rooms for test programmes ───────────────────────────────────
-- Administrators may read every programme room, so a message in a test
-- programme's room would surface on their screens. Test records have no chat.

CREATE OR REPLACE FUNCTION public.block_test_room_chat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.program_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.programs p WHERE p.id = NEW.program_id AND p.is_test))
     OR (NEW.papa_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.papas p WHERE p.id = NEW.papa_id AND p.is_test)) THEN
    RAISE EXCEPTION 'Chat is not available for test programmes' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.block_test_room_chat() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS block_test_room_chat ON public.chat_messages;
CREATE TRIGGER block_test_room_chat
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.block_test_room_chat();


-- ─── 8. The notification gate ───────────────────────────────────────────────
-- Returns NULL to drop the row: no inbox entry, no badge, no push.
--
--   * An alert about a test record (or one the Super Admin raises while in
--     test mode) reaches the Super Admin and the officers in the test, even
--     when app-wide notifications are off, so a test still runs end to end.
--   * With app-wide notifications off, every other alert reaches the Super
--     Admin only. Dropped alerts are not delivered later.
--
-- It only reads, and it fails open: a fault here must never stop the journey
-- or assignment that raised the alert.

CREATE OR REPLACE FUNCTION public.gate_notification_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  controls public.platform_controls%ROWTYPE;
  meta jsonb := coalesce(NEW.metadata, '{}'::jsonb);
  uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  ref text;
  about_test boolean := false;
BEGIN
  SELECT * INTO controls FROM public.platform_controls LIMIT 1;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW.journey_id IS NOT NULL THEN
    about_test := EXISTS (SELECT 1 FROM public.journeys j WHERE j.id = NEW.journey_id AND j.is_test);
  END IF;
  IF NOT about_test THEN
    ref := meta->>'journey_id';
    IF ref ~ uuid_re THEN
      about_test := EXISTS (SELECT 1 FROM public.journeys j WHERE j.id = ref::uuid AND j.is_test);
    END IF;
  END IF;
  IF NOT about_test THEN
    ref := coalesce(meta->>'program_id', substring(meta->>'url' FROM 'programId=([0-9a-fA-F-]{36})'));
    IF ref ~ uuid_re THEN
      about_test := EXISTS (SELECT 1 FROM public.programs p WHERE p.id = ref::uuid AND p.is_test);
    END IF;
  END IF;
  IF NOT about_test THEN
    ref := meta->>'request_id';
    IF ref ~ uuid_re THEN
      about_test := EXISTS (SELECT 1 FROM public.mission_requests r WHERE r.id = ref::uuid AND r.is_test);
    END IF;
  END IF;
  IF NOT about_test THEN
    ref := meta->>'papa_id';
    IF ref ~ uuid_re THEN
      about_test := EXISTS (SELECT 1 FROM public.papas p WHERE p.id = ref::uuid AND p.is_test);
    END IF;
  END IF;
  -- The combined "officers on today's programme went silent" alert.
  IF NOT about_test AND jsonb_typeof(meta->'program_ids') = 'array' AND jsonb_array_length(meta->'program_ids') > 0 THEN
    about_test := NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(meta->'program_ids') AS listed(id)
      WHERE NOT EXISTS (SELECT 1 FROM public.programs p WHERE p.id::text = listed.id AND p.is_test));
  END IF;
  -- Whatever the Super Admin sets off while in test mode stays inside the test.
  IF NOT about_test AND controls.test_mode AND public.test_scope() = 'test' THEN
    about_test := true;
  END IF;

  IF about_test THEN
    -- Test programmes have no chat room to be invited to.
    IF meta->>'kind' = 'chat_room_join' THEN
      RETURN NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM public.test_participants p WHERE p.user_id = NEW.user_id)
       OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.role::text = 'super_admin') THEN
      RETURN NEW;
    END IF;
    RETURN NULL;
  END IF;

  IF controls.officer_notifications_enabled
     OR (controls.officer_notifications_resume_at IS NOT NULL AND controls.officer_notifications_resume_at <= now()) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.role::text = 'super_admin') THEN
    RETURN NEW;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.gate_notification_delivery() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS notifications_gate_delivery ON public.notifications;
CREATE TRIGGER notifications_gate_delivery
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.gate_notification_delivery();


-- ─── 9. What each signed-in officer may know ────────────────────────────────
-- alerts_muted drives the sounds and banners that never become an inbox row
-- (chat banners, the Broken Arrow and assignment alarms). Only the Super
-- Admin learns the switch and test-mode state.

CREATE OR REPLACE FUNCTION public.my_platform_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  uid uuid := auth.uid();
  controls public.platform_controls%ROWTYPE;
  owner boolean;
  participant boolean;
  notifications_on boolean;
BEGIN
  SELECT * INTO controls FROM public.platform_controls LIMIT 1;
  owner := EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.role::text = 'super_admin');
  participant := EXISTS (SELECT 1 FROM public.test_participants p WHERE p.user_id = uid);
  notifications_on := coalesce(controls.officer_notifications_enabled, true)
    OR (controls.officer_notifications_resume_at IS NOT NULL AND controls.officer_notifications_resume_at <= now());
  RETURN jsonb_build_object(
    'is_super_admin', owner,
    'alerts_muted', NOT notifications_on AND NOT owner AND NOT participant,
    'test_participant', participant,
    'officer_notifications_enabled', CASE WHEN owner THEN notifications_on ELSE true END,
    'officer_notifications_resume_at', CASE WHEN owner AND NOT notifications_on THEN controls.officer_notifications_resume_at END,
    'test_mode', owner AND coalesce(controls.test_mode, false)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.my_platform_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_platform_state() TO authenticated, service_role;


-- ─── 10. Super Admin controls ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.require_super_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.role::text = 'super_admin'
      AND u.is_active = true AND u.activation_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only the Super Admin can do this' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.require_super_admin() TO authenticated;

-- Everything the Super Admin's settings card shows.
CREATE OR REPLACE FUNCTION public.platform_controls_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  controls public.platform_controls%ROWTYPE;
  notifications_on boolean;
BEGIN
  PERFORM public.require_super_admin();
  SELECT * INTO controls FROM public.platform_controls LIMIT 1;
  notifications_on := controls.officer_notifications_enabled
    OR (controls.officer_notifications_resume_at IS NOT NULL AND controls.officer_notifications_resume_at <= now());
  RETURN jsonb_build_object(
    'officer_notifications_enabled', notifications_on,
    'officer_notifications_resume_at', CASE WHEN notifications_on THEN NULL ELSE controls.officer_notifications_resume_at END,
    'officer_notifications_changed_at', controls.officer_notifications_changed_at,
    'test_mode', controls.test_mode,
    'participants', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', u.id, 'full_name', u.full_name, 'role', u.role::text, 'oscar', u.oscar,
        'photo_url', u.photo_url, 'added_at', p.added_at) ORDER BY p.added_at)
      FROM public.test_participants p JOIN public.users u ON u.id = p.user_id), '[]'::jsonb),
    'test_records', jsonb_build_object(
      'programmes', (SELECT count(*) FROM public.programs WHERE is_test),
      'papas', (SELECT count(*) FROM public.papas WHERE is_test),
      'cheetahs', (SELECT count(*) FROM public.cheetahs WHERE is_test),
      'drivers', (SELECT count(*) FROM public.tango_drivers WHERE is_test),
      'venues', (SELECT count(*) FROM public.theatres WHERE is_test)
        + (SELECT count(*) FROM public.nests WHERE is_test)
        + (SELECT count(*) FROM public.eagle_squares WHERE is_test),
      'journeys', (SELECT count(*) FROM public.journeys WHERE is_test),
      'requests', (SELECT count(*) FROM public.mission_requests WHERE is_test)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_officer_notifications(enabled boolean, resume_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.require_super_admin();
  IF enabled IS NULL THEN
    RAISE EXCEPTION 'Say whether notifications are on or off' USING ERRCODE = '22023';
  END IF;
  IF NOT enabled AND resume_at IS NOT NULL AND resume_at <= now() THEN
    RAISE EXCEPTION 'The time to turn notifications back on must be in the future' USING ERRCODE = '22023';
  END IF;

  UPDATE public.platform_controls SET
    officer_notifications_enabled = enabled,
    officer_notifications_resume_at = CASE WHEN enabled THEN NULL ELSE resume_at END,
    officer_notifications_changed_by = auth.uid(),
    officer_notifications_changed_at = now();

  -- Pushes already queued for other officers must not go out after the switch.
  IF NOT enabled AND to_regclass('public.notification_push_outbox') IS NOT NULL THEN
    UPDATE public.notification_push_outbox o
    SET failed_at = now(), locked_until = NULL, lease_id = NULL, last_error = 'app_notifications_off'
    FROM public.notifications n
    WHERE n.id = o.notification_id
      AND o.delivered_at IS NULL AND o.failed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = n.user_id AND u.role::text = 'super_admin')
      AND NOT EXISTS (SELECT 1 FROM public.test_participants p WHERE p.user_id = n.user_id);
  END IF;

  -- Switching every officer's alerts off or on is worth a line in the audit log.
  BEGIN
    INSERT INTO public.audit_logs (user_id, action, target_type, description, metadata, created_at)
    VALUES (auth.uid(), 'update', 'platform_controls',
      CASE WHEN enabled THEN 'App-wide notifications turned on' ELSE 'App-wide notifications turned off' END,
      jsonb_build_object('officer_notifications_enabled', enabled, 'resume_at', resume_at), now());
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN public.platform_controls_overview();
END;
$$;

CREATE OR REPLACE FUNCTION public.set_test_mode(enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.require_super_admin();
  UPDATE public.platform_controls
  SET test_mode = coalesce(enabled, false), test_mode_changed_at = now();
  RETURN public.platform_controls_overview();
END;
$$;

CREATE OR REPLACE FUNCTION public.add_test_participant(target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.require_super_admin();
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = target AND u.is_active = true AND u.activation_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Choose an active officer' USING ERRCODE = '22023';
  END IF;
  IF target = auth.uid() THEN
    RAISE EXCEPTION 'You already see every test record in test mode' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.test_participants (user_id, added_by)
  VALUES (target, auth.uid())
  ON CONFLICT (user_id) DO NOTHING;
  RETURN public.platform_controls_overview();
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_test_participant(target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.require_super_admin();
  DELETE FROM public.test_participants WHERE user_id = target;
  RETURN public.platform_controls_overview();
END;
$$;

-- Removes every test record, the rows that hang off them, the alerts they
-- raised and the list of test officers. All or nothing: if a record cannot be
-- removed the error names what still points at it and nothing is deleted.
CREATE OR REPLACE FUNCTION public.clear_test_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  journey_ids uuid[];
  program_ids uuid[];
  papa_ids uuid[];
  cheetah_ids uuid[];
  driver_ids uuid[];
  request_ids uuid[];
  removed jsonb := '{}'::jsonb;
  spec record;
  ids uuid[];
  n integer;
BEGIN
  PERFORM public.require_super_admin();

  SELECT coalesce(array_agg(id), '{}') INTO journey_ids FROM public.journeys WHERE is_test;
  SELECT coalesce(array_agg(id), '{}') INTO program_ids FROM public.programs WHERE is_test;
  SELECT coalesce(array_agg(id), '{}') INTO papa_ids FROM public.papas WHERE is_test;
  SELECT coalesce(array_agg(id), '{}') INTO cheetah_ids FROM public.cheetahs WHERE is_test;
  SELECT coalesce(array_agg(id), '{}') INTO driver_ids FROM public.tango_drivers WHERE is_test;
  SELECT coalesce(array_agg(id), '{}') INTO request_ids FROM public.mission_requests WHERE is_test;

  DELETE FROM public.notifications n
  WHERE n.journey_id = ANY (journey_ids)
     OR n.metadata->>'journey_id' = ANY (journey_ids::text[])
     OR n.metadata->>'program_id' = ANY (program_ids::text[])
     OR n.metadata->>'request_id' = ANY (request_ids::text[])
     OR n.metadata->>'papa_id' = ANY (papa_ids::text[]);

  -- Rows that hang off the records, in this fixed list only: nothing outside
  -- it is ever deleted, whatever points at a test record.
  FOR spec IN
    SELECT * FROM (VALUES
      ('journey_duty_officers', 'journey_id', 'journeys'),
      ('journey_events', 'journey_id', 'journeys'),
      ('journey_papas', 'journey_id', 'journeys'),
      ('journey_cheetahs', 'journey_id', 'journeys'),
      ('journey_sitreps', 'journey_id', 'journeys'),
      ('journey_status_updates', 'journey_id', 'journeys'),
      ('journey_locations', 'journey_id', 'journeys'),
      ('journey_assignments', 'journey_id', 'journeys'),
      ('incidents', 'journey_id', 'journeys'),
      ('do_feedback_forms', 'journey_id', 'journeys'),
      ('driver_feedback', 'journey_id', 'journeys'),
      ('incidents', 'program_id', 'programs'),
      ('title_assignments', 'program_id', 'programs'),
      ('unit_programme_grants', 'program_id', 'programs'),
      ('program_additions', 'program_id', 'programs'),
      ('chat_room_memberships', 'program_id', 'programs'),
      ('alpha_arrival_timelines', 'program_id', 'programs'),
      ('papa_accommodations', 'program_id', 'programs'),
      ('tango_driver_assignments', 'program_id', 'programs'),
      ('tango_driver_assignments', 'driver_id', 'tango_drivers'),
      ('tango_driver_assignments', 'cheetah_id', 'cheetahs'),
      ('tango_driver_licences', 'driver_id', 'tango_drivers'),
      ('papa_private_details', 'papa_id', 'papas'),
      ('papa_accommodations', 'papa_id', 'papas'),
      ('alpha_arrival_timelines', 'papa_id', 'papas'),
      ('flight_itineraries', 'papa_id', 'papas')
    ) AS s(tbl, col, kind)
  LOOP
    IF to_regclass('public.' || spec.tbl) IS NULL OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = spec.tbl
        AND c.column_name = spec.col AND c.udt_name = 'uuid'
    ) THEN
      CONTINUE;
    END IF;
    ids := CASE spec.kind
      WHEN 'journeys' THEN journey_ids WHEN 'programs' THEN program_ids WHEN 'papas' THEN papa_ids
      WHEN 'cheetahs' THEN cheetah_ids ELSE driver_ids END;
    IF cardinality(ids) > 0 THEN
      EXECUTE format('DELETE FROM public.%I WHERE %I = ANY ($1)', spec.tbl, spec.col) USING ids;
    END IF;
  END LOOP;

  DELETE FROM public.journeys WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('journeys', n);
  DELETE FROM public.mission_requests WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('requests', n);
  DELETE FROM public.papas WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('papas', n);
  DELETE FROM public.cheetahs WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('cheetahs', n);
  DELETE FROM public.tango_drivers WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('drivers', n);
  DELETE FROM public.nests WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('venues', n);
  DELETE FROM public.programs WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('programmes', n);
  DELETE FROM public.theatres WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('venues', (removed->>'venues')::integer + n);
  DELETE FROM public.eagle_squares WHERE is_test;
  GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('venues', (removed->>'venues')::integer + n);

  DELETE FROM public.test_participants;

  RETURN jsonb_build_object('removed', removed, 'controls', public.platform_controls_overview());
END;
$$;

REVOKE ALL ON FUNCTION
  public.platform_controls_overview(),
  public.set_officer_notifications(boolean, timestamptz),
  public.set_test_mode(boolean),
  public.add_test_participant(uuid),
  public.remove_test_participant(uuid),
  public.clear_test_data()
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.platform_controls_overview(),
  public.set_officer_notifications(boolean, timestamptz),
  public.set_test_mode(boolean),
  public.add_test_participant(uuid),
  public.remove_test_participant(uuid),
  public.clear_test_data()
TO authenticated;

COMMENT ON TABLE public.platform_controls IS
  'Single row of Super Admin switches: app-wide notifications and test mode. Read and written through functions only.';
COMMENT ON TABLE public.test_participants IS
  'Officers the Super Admin has added to the test. They see test records and receive their alerts.';

NOTIFY pgrst, 'reload schema';
COMMIT;
