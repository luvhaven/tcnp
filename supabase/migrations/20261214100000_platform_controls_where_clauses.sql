-- The Super Admin switches failed from the app: "UPDATE requires a WHERE clause".
--
-- Supabase loads the safeupdate guard for every request that arrives through
-- the API, and it refuses an UPDATE or DELETE that has no WHERE clause, even
-- inside a SECURITY DEFINER function. Three statements in 20261213120000 had
-- none, because each means "the one row" or "every row":
--   set_officer_notifications  UPDATE platform_controls ...
--   set_test_mode              UPDATE platform_controls ...
--   clear_test_data            DELETE FROM test_participants
-- They passed in the SQL editor and in tests, where the guard is not loaded,
-- and failed for the Super Admin in Settings. So the App-wide notifications
-- switch, the Test mode switch and "Delete all test data" did nothing.
--
-- The three functions are restated from 20261213120000 with a WHERE clause on
-- those statements and no other change. Grants are unchanged (same signatures).
BEGIN;
SET LOCAL lock_timeout = '5s';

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
    officer_notifications_changed_at = now()
  WHERE singleton;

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
  SET test_mode = coalesce(enabled, false), test_mode_changed_at = now()
  WHERE singleton;
  RETURN public.platform_controls_overview();
END;
$$;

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

  DELETE FROM public.test_participants WHERE true;

  RETURN jsonb_build_object('removed', removed, 'controls', public.platform_controls_overview());
END;
$$;

COMMIT;
