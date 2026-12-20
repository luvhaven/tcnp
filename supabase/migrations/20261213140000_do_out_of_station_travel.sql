-- A duty officer who travels with a Papa to another city stays on the same duty.
--
-- Some Papas speak in other cities (Abuja, Kaduna) and fly out through Eagle
-- Square with their duty officer. Until now the only thing a DO could record at
-- Eagle Square was the end of the duty (flight departed or landed), so a DO who
-- boarded with the Papa had to close a duty that was still running, or leave it
-- open with the SITREP clock and the silent-officer check chasing a phone in
-- flight mode.
--
-- This adds one recorded stage to the existing journey. Nothing about the
-- journey's status values, call signs or the escort step changes.
--
--   record_do_travel(journey, 'start', city)   at Eagle Square: travelling with Papa
--   record_do_travel(journey, 'arrive')        landed: duty continues in that city
--   record_do_travel(journey, 'cancel')        did not travel after all (before arrival only)
--
-- The stage is three columns on journeys (do_travel_city, do_travel_started_at,
-- do_travel_arrived_at). They are written only by record_do_travel: the duty
-- guard refuses any other write to them.
--
-- While travelling (started, not arrived) the silent-officer check leaves the
-- journey's officers alone, for six hours at most. After arrival the duty runs
-- as usual, and it ends where the Papa's stay ends: settled at his
-- accommodation, or boarded for his flight after the event. Those are the two
-- final checkpoints a travelled duty accepts.
--
-- guard_do_duty_completion, complete_do_journey, notify_silent_duty_officers
-- and ops_monitor_snapshot are restated from their latest definitions
-- (20261121100000, 20261121120000, 20261206160000) with only the additions
-- described above. The schedule of the silent-officer check is not touched.
-- Idempotent.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS do_travel_city text;
ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS do_travel_started_at timestamptz;
ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS do_travel_arrived_at timestamptz;
ALTER TABLE public.journeys DROP CONSTRAINT IF EXISTS journeys_do_travel_check;
ALTER TABLE public.journeys ADD CONSTRAINT journeys_do_travel_check CHECK (
  (do_travel_started_at IS NULL AND do_travel_city IS NULL AND do_travel_arrived_at IS NULL)
  OR (do_travel_started_at IS NOT NULL AND char_length(btrim(do_travel_city)) BETWEEN 2 AND 60)
);
COMMENT ON COLUMN public.journeys.do_travel_city IS 'City the duty officer is travelling to with the Papa (out-of-station duty). Written only by record_do_travel.';

CREATE OR REPLACE FUNCTION public.guard_do_duty_completion()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE theatre_bound boolean; completing boolean; self_arrival boolean; travelled boolean;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.papa_id IS NOT NULL AND (NEW.status::text='completed' OR NEW.do_return_destination IS NOT NULL OR NEW.do_completion_reason IS NOT NULL) THEN
      RAISE EXCEPTION 'Create an active Papa duty, then record its escort and final checkpoint' USING ERRCODE='23514';
    END IF;
    IF NEW.do_travel_city IS NOT NULL OR NEW.do_travel_started_at IS NOT NULL OR NEW.do_travel_arrived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Travel with Papa is recorded on an active duty, with the travel report' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  -- Travel with Papa is written only by record_do_travel, which checks who and when.
  IF (NEW.do_travel_city IS DISTINCT FROM OLD.do_travel_city OR NEW.do_travel_started_at IS DISTINCT FROM OLD.do_travel_started_at
      OR NEW.do_travel_arrived_at IS DISTINCT FROM OLD.do_travel_arrived_at)
    AND coalesce(current_setting('tcnp.do_travel', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Travel with Papa is recorded with the travel report' USING ERRCODE='42501';
  END IF;
  IF OLD.papa_id IS DISTINCT FROM NEW.papa_id AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Only an administrator can change the Papa assigned to a duty' USING ERRCODE='42501';
  END IF;
  IF OLD.status::text='completed' AND NEW.status::text='completed' AND OLD.papa_id IS DISTINCT FROM NEW.papa_id THEN
    RAISE EXCEPTION 'Reopen the duty before changing its Papa' USING ERRCODE='23514';
  END IF;
  IF OLD.papa_id IS NOT NULL AND OLD.status::text='completed' AND NEW.status::text<>'completed' THEN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only an administrator can reopen a completed duty' USING ERRCODE='42501'; END IF;
    NEW.do_return_destination:=NULL; NEW.do_completion_reason:=NULL; NEW.completed_at:=NULL; NEW.completed_by:=NULL;
    RETURN NEW;
  END IF;
  completing := NEW.status::text='completed' AND (OLD.status::text<>'completed' OR OLD.papa_id IS DISTINCT FROM NEW.papa_id);
  IF NEW.papa_id IS NOT NULL AND NOT completing AND (NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.completed_by IS DISTINCT FROM OLD.completed_by) THEN
    RAISE EXCEPTION 'Completion attribution is recorded with the final checkpoint' USING ERRCODE='42501';
  END IF;
  IF NEW.do_return_destination IS DISTINCT FROM OLD.do_return_destination
    OR NEW.do_completion_reason IS DISTINCT FROM OLD.do_completion_reason OR (completing AND NEW.papa_id IS NOT NULL) THEN
    IF NOT public.can_confirm_do_duty(OLD.id) THEN RAISE EXCEPTION 'Only the assigned DO or an administrator can confirm this duty' USING ERRCODE='42501'; END IF;
    IF OLD.status::text IN ('completed','cancelled') THEN RAISE EXCEPTION 'This duty is already closed' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.do_return_destination IS DISTINCT FROM OLD.do_return_destination AND NOT completing THEN
    IF OLD.status::text NOT IN ('chapman','dessert') AND OLD.do_return_destination IS NULL THEN
      RAISE EXCEPTION 'Record theatre arrival before starting the return escort' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NOT completing AND NEW.do_completion_reason IS DISTINCT FROM OLD.do_completion_reason THEN
    RAISE EXCEPTION 'A final checkpoint is recorded only when duty is completed' USING ERRCODE='23514';
  END IF;
  IF completing AND NEW.papa_id IS NOT NULL THEN
    IF NEW.do_completion_reason IS NULL THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest or the flight has taken off or landed' USING ERRCODE='23514'; END IF;
    theatre_bound := coalesce(OLD.destination,'') ~* '(theatre|theater|venue|church)' OR OLD.assigned_theatre_id IS NOT NULL;
    IF coalesce(OLD.destination,'') ~* '(nest|hotel|eagle|airport)' THEN theatre_bound:=false; END IF;
    self_arrival := coalesce((to_jsonb(OLD)->>'journey_type'='self_arrival' OR coalesce(to_jsonb(OLD)->>'origin','') ~* 'self[- ]?driven'), false);
    -- A DO who travelled with Papa to another city finishes there: Papa settled
    -- at his accommodation, or boarded for his flight after the event.
    travelled := OLD.do_travel_started_at IS NOT NULL;
    IF travelled THEN
      IF NEW.do_completion_reason NOT IN ('nest_settled','flight_departed') THEN RAISE EXCEPTION 'Confirm Papa is settled at his accommodation or has boarded his flight' USING ERRCODE='23514'; END IF;
      NEW.do_return_destination:=OLD.do_return_destination;
      NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
      RETURN NEW;
    END IF;
    IF NEW.do_completion_reason='papa_departed' AND (NOT self_arrival OR OLD.do_return_destination IS NOT NULL) THEN RAISE EXCEPTION 'Only a self-arrival Papa can leave in his own transport' USING ERRCODE='23514'; END IF;
    IF self_arrival THEN theatre_bound:=false; END IF;
    IF theatre_bound AND OLD.do_return_destination IS NULL THEN RAISE EXCEPTION 'Duty continues at the theatre; record the return escort first' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(nest|hotel)' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Nest settlement' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(eagle|airport)' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_landed') THEN RAISE EXCEPTION 'Confirm flight departure or landing' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='nest' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='eagle_square' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa flight departure or landing' USING ERRCODE='23514'; END IF;
    NEW.do_return_destination:=CASE WHEN NEW.do_completion_reason='nest_settled' THEN 'nest' WHEN NEW.do_completion_reason='papa_departed' THEN NULL ELSE 'eagle_square' END;
    NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_do_journey(target_journey_id uuid, completion_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE journey public.journeys%ROWTYPE; theatre_bound boolean; self_arrival boolean; travelled boolean;
BEGIN
  IF NOT public.can_confirm_do_duty(target_journey_id) THEN RAISE EXCEPTION 'Only the assigned DO or an administrator can complete this duty' USING ERRCODE='42501'; END IF;
  SELECT * INTO journey FROM public.journeys WHERE id=target_journey_id FOR UPDATE;
  IF NOT FOUND OR journey.status::text IN ('completed','cancelled') THEN RAISE EXCEPTION 'This duty is already closed or unavailable' USING ERRCODE='23514'; END IF;
  IF journey.papa_id IS NOT NULL THEN
    IF completion_reason IS NULL OR completion_reason NOT IN ('nest_settled','flight_departed','flight_landed','papa_departed') THEN RAISE EXCEPTION 'Choose a verified final checkpoint' USING ERRCODE='22023'; END IF;
    travelled := journey.do_travel_started_at IS NOT NULL;
    IF travelled AND completion_reason NOT IN ('nest_settled','flight_departed') THEN RAISE EXCEPTION 'Confirm Papa is settled at his accommodation or has boarded his flight' USING ERRCODE='23514'; END IF;
    IF NOT travelled THEN
    theatre_bound:=coalesce(journey.destination,'') ~* '(theatre|theater|venue|church)' OR journey.assigned_theatre_id IS NOT NULL;
    IF coalesce(journey.destination,'') ~* '(nest|hotel|eagle|airport)' THEN theatre_bound:=false; END IF;
    self_arrival := coalesce((to_jsonb(journey)->>'journey_type'='self_arrival' OR coalesce(to_jsonb(journey)->>'origin','') ~* 'self[- ]?driven'), false);
    IF completion_reason='papa_departed' AND (NOT self_arrival OR journey.do_return_destination IS NOT NULL) THEN RAISE EXCEPTION 'Only a self-arrival Papa can leave in his own transport' USING ERRCODE='23514'; END IF;
    IF self_arrival THEN theatre_bound:=false; END IF;
    IF theatre_bound AND journey.do_return_destination IS NULL THEN RAISE EXCEPTION 'Remain with Papa at the theatre and record the return escort first' USING ERRCODE='23514'; END IF;
    IF journey.do_return_destination='nest' AND completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest' USING ERRCODE='23514'; END IF;
    IF journey.do_return_destination='eagle_square' AND completion_reason NOT IN ('flight_departed','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa flight departure or landing' USING ERRCODE='23514'; END IF;
    END IF;
  ELSE completion_reason:=NULL;
  END IF;
  UPDATE public.journeys SET status='completed',do_completion_reason=completion_reason,
    do_return_destination=CASE WHEN do_travel_started_at IS NOT NULL THEN do_return_destination WHEN completion_reason='nest_settled' THEN 'nest' WHEN completion_reason IN ('flight_departed','flight_landed') THEN 'eagle_square' ELSE do_return_destination END,
    completed_at=now(),completed_by=auth.uid(),status_updated_at=now(),updated_at=now() WHERE id=target_journey_id RETURNING * INTO journey;
  RETURN to_jsonb(journey);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_do_travel(target_journey_id uuid, travel_action text, travel_city text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE journey public.journeys%ROWTYPE; city text; note text; previous_status text;
BEGIN
  IF NOT public.can_confirm_do_duty(target_journey_id) THEN RAISE EXCEPTION 'Only the assigned DO or an administrator can record travel with Papa' USING ERRCODE='42501'; END IF;
  IF travel_action IS NULL OR travel_action NOT IN ('start','arrive','cancel') THEN RAISE EXCEPTION 'Choose start, arrive or cancel' USING ERRCODE='22023'; END IF;
  SELECT * INTO journey FROM public.journeys WHERE id=target_journey_id FOR UPDATE;
  IF NOT FOUND OR journey.papa_id IS NULL OR journey.status::text IN ('completed','cancelled') THEN RAISE EXCEPTION 'This duty is unavailable' USING ERRCODE='23514'; END IF;
  previous_status := journey.status::text;
  city := journey.do_travel_city;

  IF travel_action='start' THEN
    city := regexp_replace(btrim(coalesce(travel_city,'')), '\s+', ' ', 'g');
    IF char_length(city) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'Name the city you are travelling to' USING ERRCODE='22023'; END IF;
    IF journey.do_travel_started_at IS NOT NULL THEN
      -- A repeated tap or a retry of the same report changes nothing.
      IF journey.do_travel_arrived_at IS NULL AND lower(journey.do_travel_city)=lower(city) THEN RETURN to_jsonb(journey); END IF;
      RAISE EXCEPTION 'Travel with Papa is already recorded for this duty' USING ERRCODE='23514';
    END IF;
    IF journey.status::text IN ('planned','scheduled','planning') THEN RAISE EXCEPTION 'Start the journey before recording travel with Papa' USING ERRCODE='23514'; END IF;
    -- Out-of-station travel leaves through Eagle Square: the return escort
    -- there, or a journey whose destination is Eagle Square.
    IF NOT coalesce(journey.do_return_destination='eagle_square'
      OR (journey.do_return_destination IS NULL AND coalesce(journey.destination,'') ~* '(eagle|airport)'), false) THEN
      RAISE EXCEPTION 'Record the escort to Eagle Square before travelling with Papa' USING ERRCODE='23514';
    END IF;
    PERFORM set_config('tcnp.do_travel','on',true);
    UPDATE public.journeys SET do_travel_city=city,do_travel_started_at=now(),do_travel_arrived_at=NULL,
      status_updated_at=now(),updated_at=now() WHERE id=target_journey_id RETURNING * INTO journey;
    note := 'DO is travelling with Papa to '||city||'; duty continues';
  ELSIF travel_action='arrive' THEN
    IF journey.do_travel_started_at IS NULL THEN RAISE EXCEPTION 'Record that you are travelling with Papa first' USING ERRCODE='23514'; END IF;
    IF journey.do_travel_arrived_at IS NOT NULL THEN RETURN to_jsonb(journey); END IF;
    PERFORM set_config('tcnp.do_travel','on',true);
    -- On the ground the Papa is in transit again. An emergency is never cleared by this.
    UPDATE public.journeys SET do_travel_arrived_at=now(),
      status=CASE WHEN status::text='broken_arrow' THEN status ELSE 'cocktail'::public.journey_status END,
      status_updated_at=now(),updated_at=now() WHERE id=target_journey_id RETURNING * INTO journey;
    note := 'Arrived in '||city||' with Papa; duty continues there';
  ELSE
    IF journey.do_travel_started_at IS NULL THEN RETURN to_jsonb(journey); END IF;
    IF journey.do_travel_arrived_at IS NOT NULL THEN RAISE EXCEPTION 'You have already arrived; this travel can no longer be cancelled' USING ERRCODE='23514'; END IF;
    PERFORM set_config('tcnp.do_travel','on',true);
    UPDATE public.journeys SET do_travel_city=NULL,do_travel_started_at=NULL,do_travel_arrived_at=NULL,
      status_updated_at=now(),updated_at=now() WHERE id=target_journey_id RETURNING * INTO journey;
    note := 'Travel with Papa to '||city||' cancelled; duty continues here';
  END IF;
  PERFORM set_config('tcnp.do_travel','off',true);

  -- Cocktail is "Papa in transit", the same sign the escort to Eagle Square records.
  INSERT INTO public.journey_events(journey_id,event_type,description,triggered_by,triggered_at,metadata) VALUES (
    journey.id,'Cocktail'::public.call_sign,note,auth.uid(),now(),
    jsonb_build_object('kind','do_travel','action',travel_action,'city',city,'previous_status',previous_status,'status_changed',previous_status IS DISTINCT FROM journey.status::text));
  RETURN to_jsonb(journey);
END;
$$;

REVOKE ALL ON FUNCTION public.record_do_travel(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_do_travel(uuid,text,text) TO authenticated,service_role;
COMMENT ON FUNCTION public.record_do_travel(uuid,text,text) IS 'A DO travelling with a Papa to another city stays on the same duty: start at Eagle Square, arrive in the city, or cancel before arrival.';

CREATE OR REPLACE FUNCTION public.notify_silent_duty_officers(check_time timestamptz DEFAULT now())
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  officer record;
  officer_label text;
  last_seen text;
  silent_minutes integer;
  lagos_now timestamp := check_time AT TIME ZONE 'Africa/Lagos';
  programme_hours boolean := extract(hour FROM check_time AT TIME ZONE 'Africa/Lagos') BETWEEN 6 AND 21;
  group_lines text[] := '{}';
  group_ids jsonb := '[]'::jsonb;
  group_programs jsonb := '[]'::jsonb;
  group_message text;
  sent integer := 0;
  n integer;
BEGIN
  -- Overlapping runs (a slow run meeting the next tick) must not double-alert.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('notify_silent_duty_officers', 0)) THEN
    RETURN 0;
  END IF;

  FOR officer IN
    WITH started AS (
      SELECT j.id, j.assigned_duty_officer_id
      FROM public.journeys j
      WHERE j.status::text NOT IN ('planned', 'scheduled', 'planning', 'completed', 'cancelled')
    ),
    -- Officers on the way to another city with a Papa. In the air or out of
    -- coverage is expected, so they are not chased until they report arrival
    -- (or for six hours at most, in case arrival is never reported).
    travelling AS (
      SELECT d.user_id
      FROM public.journeys j
      JOIN public.journey_duty_officers d ON d.journey_id = j.id
      WHERE j.do_travel_started_at IS NOT NULL AND j.do_travel_arrived_at IS NULL
        AND j.do_travel_started_at > check_time - interval '6 hours'
        AND j.status::text NOT IN ('completed', 'cancelled')
        AND coalesce(d.status, 'acknowledged') IN ('pending', 'acknowledged')
      UNION
      SELECT j.assigned_duty_officer_id
      FROM public.journeys j
      WHERE j.do_travel_started_at IS NOT NULL AND j.do_travel_arrived_at IS NULL
        AND j.do_travel_started_at > check_time - interval '6 hours'
        AND j.status::text NOT IN ('completed', 'cancelled')
        AND j.assigned_duty_officer_id IS NOT NULL
    ),
    on_duty AS (
      -- A Duty Officer row decides when there is one (same rule as My Operations).
      SELECT d.user_id, s.id AS journey_id
      FROM started s
      JOIN public.journey_duty_officers d ON d.journey_id = s.id
      WHERE coalesce(d.status, 'acknowledged') IN ('pending', 'acknowledged')
      UNION
      SELECT s.assigned_duty_officer_id, s.id
      FROM started s
      WHERE s.assigned_duty_officer_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.journey_duty_officers d
          WHERE d.journey_id = s.id AND d.user_id = s.assigned_duty_officer_id
        )
    ),
    running_programmes AS (
      SELECT p.id
      FROM public.programs p
      WHERE lower(btrim(coalesce(p.status, ''))) = 'active'
        AND lagos_now::date BETWEEN p.start_date::date AND coalesce(p.end_date::date, p.start_date::date)
    ),
    on_programme AS (
      SELECT a.user_id, a.program_id
      FROM public.title_assignments a
      JOIN running_programmes rp ON rp.id = a.program_id
      WHERE a.is_active = true AND programme_hours
    ),
    candidates AS (
      SELECT user_id, 1 AS priority, journey_id, NULL::uuid AS program_id FROM on_duty
      UNION ALL
      SELECT user_id, 2, NULL::uuid, program_id FROM on_programme
    ),
    -- Duty wins over programme, so a DO is never also counted in the group alert.
    chosen AS (
      SELECT DISTINCT ON (user_id) user_id, priority, journey_id, program_id
      FROM candidates
      WHERE user_id NOT IN (SELECT t.user_id FROM travelling t WHERE t.user_id IS NOT NULL)
      ORDER BY user_id, priority, journey_id, program_id
    ),
    last_fix AS (
      SELECT ul.user_id, max(ul.updated_at) AS at
      FROM public.user_locations ul
      WHERE ul.user_id IN (SELECT user_id FROM chosen)
      GROUP BY ul.user_id
    )
    SELECT u.id, u.full_name, u.email, u.oscar, f.at AS last_at, c.priority, c.journey_id, c.program_id
    FROM chosen c
    JOIN public.users u ON u.id = c.user_id
    JOIN last_fix f ON f.user_id = u.id
    WHERE u.location_sharing_enabled = true
      AND u.is_active = true
      AND u.activation_status = 'active'
      AND f.at < check_time - interval '10 minutes'
      AND f.at > check_time - interval '12 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = u.id
          AND n.metadata->>'kind' = 'location_paused'
          AND n.created_at > f.at
      )
    ORDER BY c.priority, f.at
  LOOP
    officer_label := coalesce(nullif(btrim(officer.full_name), ''), officer.email, 'An officer')
      || CASE WHEN nullif(btrim(coalesce(officer.oscar, '')), '') IS NOT NULL THEN ' (' || btrim(officer.oscar) || ')' ELSE '' END;
    last_seen := to_char(officer.last_at AT TIME ZONE 'Africa/Lagos', 'HH24:MI');
    silent_minutes := floor(extract(epoch FROM check_time - officer.last_at) / 60)::integer;

    IF officer.priority = 1 THEN
      INSERT INTO public.notifications (user_id, title, message, type, channel, metadata, journey_id, is_read)
      SELECT u.id, 'Officer location silent',
        officer_label || ' is on duty but their location has not updated for ' || silent_minutes
          || ' minutes (last seen ' || last_seen || '). TCNP may be closed or their phone locked. Check on them from Live Tracking.',
        'alert', 'push',
        jsonb_build_object('kind', 'location_silent', 'officer_id', officer.id, 'journey_id', officer.journey_id, 'last_seen_at', officer.last_at),
        officer.journey_id, false
      FROM public.users u
      WHERE u.id <> officer.id
        AND u.is_active = true
        AND u.activation_status = 'active'
        AND (u.has_admin_access OR u.role::text IN (
          'super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain',
          'head_of_operations', 'head_of_command', 'command'
        ));
      GET DIAGNOSTICS n = ROW_COUNT;
      sent := sent + n;
    ELSE
      group_lines := group_lines || (officer_label || ' (last seen ' || last_seen || ')');
      group_ids := group_ids || to_jsonb(officer.id::text);
      IF NOT group_programs ? officer.program_id::text THEN
        group_programs := group_programs || to_jsonb(officer.program_id::text);
      END IF;
    END IF;

    -- A push reaches the officer even with TCNP closed; opening it resumes sharing.
    INSERT INTO public.notifications (user_id, title, message, type, channel, metadata, journey_id, is_read)
    VALUES (officer.id, 'Your location is paused',
      CASE WHEN officer.priority = 1 THEN 'You are on duty' ELSE 'You are on today''s programme' END
        || ' but TCNP has not shared your location since ' || last_seen
        || '. Open TCNP and keep it on screen so Command can see you.',
      'alert', 'push',
      jsonb_build_object('kind', 'location_paused', 'officer_id', officer.id, 'journey_id', officer.journey_id,
        'program_id', officer.program_id, 'last_seen_at', officer.last_at),
      officer.journey_id, false);
    sent := sent + 1;
  END LOOP;

  -- One combined alert for programme officers, so a busy day stays readable.
  IF cardinality(group_lines) > 0 THEN
    group_message := CASE
      WHEN cardinality(group_lines) = 1 THEN group_lines[1] || ' is on today''s programme but their location has stopped updating.'
      ELSE cardinality(group_lines) || ' officers on today''s programme have stopped sharing location: '
        || array_to_string(group_lines[1:10], ', ')
        || CASE WHEN cardinality(group_lines) > 10 THEN ' and ' || (cardinality(group_lines) - 10) || ' more' ELSE '' END || '.'
    END || ' TCNP may be closed or their phones locked. Check Live Tracking.';

    INSERT INTO public.notifications (user_id, title, message, type, channel, metadata, is_read)
    SELECT u.id,
      CASE WHEN cardinality(group_lines) = 1 THEN 'Officer location silent' ELSE 'Officers'' locations silent' END,
      group_message, 'alert', 'push',
      jsonb_build_object('kind', 'location_silent', 'officer_ids', group_ids, 'program_ids', group_programs),
      false
    FROM public.users u
    WHERE u.is_active = true
      AND u.activation_status = 'active'
      AND (u.has_admin_access OR u.role::text IN (
        'super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain',
        'head_of_operations', 'head_of_command', 'command'
      ));
    GET DIAGNOSTICS n = ROW_COUNT;
    sent := sent + n;
  END IF;

  RETURN sent;
END;
$$;

CREATE OR REPLACE FUNCTION public.ops_monitor_snapshot(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH active AS (
    SELECT j.*
    FROM public.journeys j
    WHERE j.status::text NOT IN ('completed', 'cancelled')
      AND j.is_deleted IS NOT TRUE
    ORDER BY j.created_at DESC
    LIMIT least(greatest(coalesce(p_limit, 200), 1), 200) + 1
  ),
  shown AS (
    SELECT * FROM active ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 200), 1), 200)
  ),
  health AS (
    SELECT h.* FROM public.journey_report_health(ARRAY(SELECT id FROM shown)) h
  )
  SELECT jsonb_build_object(
    'at', now(),
    'truncated', (SELECT count(*) FROM active) > (SELECT count(*) FROM shown),
    'journeys', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', j.id,
        'program_id', j.program_id,
        'papa_id', j.papa_id,
        'assigned_cheetah_id', j.assigned_cheetah_id,
        'assigned_duty_officer_id', j.assigned_duty_officer_id,
        'status', j.status::text,
        'current_call_sign', to_jsonb(j) ->> 'current_call_sign',
        'eta', j.eta,
        'etd', j.etd,
        'status_updated_at', j.status_updated_at,
        'do_return_destination', to_jsonb(j) ->> 'do_return_destination',
        'do_travel_city', to_jsonb(j) ->> 'do_travel_city',
        'do_travel_started_at', to_jsonb(j) ->> 'do_travel_started_at',
        'do_travel_arrived_at', to_jsonb(j) ->> 'do_travel_arrived_at',
        'created_at', j.created_at,
        'papas', CASE WHEN pb.id IS NULL AND p.id IS NULL THEN NULL ELSE jsonb_build_object(
          'full_name', coalesce(p.full_name, pb.full_name),
          'title', coalesce(p.title, pb.title),
          'flight_number', to_jsonb(p) ->> 'flight_number',
          'flight_departure_time', to_jsonb(p) ->> 'flight_departure_time',
          'flight_arrival_time', to_jsonb(p) ->> 'flight_arrival_time'
        ) END,
        'cheetahs', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object(
          'call_sign', c.call_sign, 'registration_number', c.registration_number) END,
        'assigned_do', CASE WHEN lead.id IS NULL THEN NULL ELSE jsonb_build_object(
          'full_name', lead.full_name, 'oscar', to_jsonb(lead) ->> 'oscar') END,
        'duty_officers', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'user_id', o.user_id, 'is_lead', coalesce(o.is_lead, false), 'status', o.status,
            'users', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('full_name', u.full_name, 'oscar', to_jsonb(u) ->> 'oscar') END
          ) ORDER BY coalesce(o.is_lead, false) DESC, u.full_name)
          FROM public.journey_duty_officers o LEFT JOIN public.users u ON u.id = o.user_id
          WHERE o.journey_id = j.id
        ), '[]'::jsonb),
        'last_report', CASE WHEN h.last_report_at IS NULL THEN NULL ELSE jsonb_build_object(
          'at', h.last_report_at, 'label', h.last_report_label, 'by', h.last_report_by) END,
        'broadcast', CASE WHEN h.broadcast_at IS NULL THEN NULL ELSE jsonb_build_object(
          'code', h.broadcast_code, 'note', h.broadcast_note, 'at', h.broadcast_at) END,
        'emergency', (
          SELECT jsonb_build_object(
            'incident_id', i.id, 'opened_at', i.created_at,
            'acknowledged_at', i.acknowledged_at, 'acknowledged_by', au.full_name)
          FROM public.incidents i LEFT JOIN public.users au ON au.id = i.acknowledged_by
          WHERE i.journey_id = j.id AND i.type = 'BROKEN ARROW'
            AND i.status::text NOT IN ('resolved', 'closed')
          ORDER BY i.created_at DESC LIMIT 1
        )
      ) ORDER BY j.created_at DESC)
      FROM shown j
      LEFT JOIN public.papas p ON p.id = j.papa_id
      LEFT JOIN public.papas_basic pb ON pb.id = j.papa_id
      LEFT JOIN public.cheetahs c ON c.id = j.assigned_cheetah_id
      LEFT JOIN public.users lead ON lead.id = j.assigned_duty_officer_id
      LEFT JOIN health h ON h.journey_id = j.id
    ), '[]'::jsonb)
  );
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
