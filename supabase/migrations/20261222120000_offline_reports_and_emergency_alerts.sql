-- Offline call signs, repeat emergencies and the Broken Arrow alert (2026-12-22).
--
-- Three faults in report_journey_call_sign:
--
--   1. Call signs saved without signal got stuck. First Course, Cocktail and
--      Chapman replayed on reconnect left the journey on First Course: the
--      first replay stamped the journey "now", so the officer's own next two
--      looked out of date. A later tap by the same officer now applies. A
--      report that another officer or Command overtook still yields.
--   2. A second Broken Arrow, after the journey had resumed, reused the first
--      incident with its old acknowledgement, so it looked already handled. It
--      now opens its own incident. The first stays as it was for Command to
--      resolve.
--   3. The alert depended on a second request from the officer's phone after
--      the report. alert_journey_emergency now writes it in the same
--      transaction, for the same people and with the same words as
--      app/api/journeys/notify/route.ts and lib/journey-updates.ts.
--
-- Apply AFTER the app version that keys the alert by incident is live;
-- otherwise the older route would send each emergency alert a second time.
--
-- No new table, column, index or trigger, and no existing row is changed.
-- report_journey_call_sign keeps its name, arguments, result and grants.
-- Safe to re-run.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Tells everyone a Broken Arrow concerns, except the officer who declared it:
-- the other duty officers, Command and the administrators, and the units at
-- the places this journey touches (heads, and members on the programme). Once
-- per incident, again only if it is re-declared more than ten minutes later.
CREATE OR REPLACE FUNCTION public.alert_journey_emergency(p_journey_id uuid, p_incident_id uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  journey jsonb;
  alert_key text := p_journey_id::text || ':broken_arrow:' || coalesce(p_incident_id::text, '');
  actor record;
  papa_name text;
  route text;
  away boolean;
  sent integer;
BEGIN
  SELECT to_jsonb(j) INTO journey FROM public.journeys j WHERE j.id = p_journey_id;
  IF journey IS NULL THEN
    RETURN 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.journey_id = p_journey_id AND n.metadata ->> 'event_key' = alert_key
      AND n.created_at >= now() - interval '10 minutes'
  ) THEN
    RETURN 0;
  END IF;

  SELECT coalesce(nullif(u.full_name, ''), 'A duty officer') AS full_name,
         coalesce(lower(u.email), '') LIKE '%@tcnp-qa.test' AS is_test
    INTO actor FROM public.users u WHERE u.id = p_actor;
  SELECT nullif(concat_ws(' ', nullif(p.title::text, ''), nullif(p.full_name, '')), '')
    INTO papa_name FROM public.papas p WHERE p.id = (journey ->> 'papa_id')::uuid;
  papa_name := coalesce(papa_name, 'the Papa');
  route := concat_ws(' ', journey ->> 'origin', journey ->> 'destination');
  -- In another city the units at home have nothing to act on.
  away := journey ->> 'do_travel_started_at' IS NOT NULL;

  WITH unit_slugs AS (
    SELECT slug, url FROM (VALUES
      ('alpha', '/alpha', route ~* 'eagle|airport' OR journey ->> 'assigned_eagle_square_id' IS NOT NULL
        OR coalesce(journey ->> 'do_return_destination', '') = 'eagle_square'),
      ('november_nest', '/nests', route ~* 'nest|hotel' OR journey ->> 'assigned_nest_id' IS NOT NULL
        OR coalesce(journey ->> 'do_return_destination', '') = 'nest'),
      ('victor', '/victor', route ~* 'theatre|theater|venue|church' OR journey ->> 'assigned_theatre_id' IS NOT NULL)
    ) AS place(slug, url, touched)
    WHERE touched AND NOT away
  ), audience AS (
    SELECT o.user_id, '/my-operations' AS url, 1 AS rank
      FROM public.journey_duty_officers o
      WHERE o.journey_id = p_journey_id AND coalesce(o.status::text, '') <> 'rejected'
    UNION ALL
    SELECT u.id, '/incidents', 2 FROM public.users u
      WHERE u.has_admin_access IS TRUE OR u.role::text IN
        ('super_admin','dev_admin','admin','captain','vice_captain','head_of_operations','head_of_command','command')
    UNION ALL
    SELECT m.user_id, s.url, 3
      FROM public.unit_memberships m
      JOIN public.units un ON un.id = m.unit_id AND un.is_active
      JOIN unit_slugs s ON s.slug = un.slug::text
      WHERE m.status::text = 'active' AND (
        m.access_level::text = 'head' OR EXISTS (
          SELECT 1 FROM public.current_title_assignments a
          WHERE a.user_id = m.user_id AND a.program_id = (journey ->> 'program_id')::uuid AND a.is_active))
  ), recipients AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.url
      FROM audience a JOIN public.users u ON u.id = a.user_id
      WHERE a.user_id IS DISTINCT FROM p_actor
        AND u.is_active IS TRUE AND u.activation_status::text = 'active'
        -- A rehearsal by a test account never reaches a real officer's phone.
        AND (NOT coalesce(actor.is_test, false) OR coalesce(lower(u.email), '') LIKE '%@tcnp-qa.test')
      ORDER BY a.user_id, a.rank, a.url
  )
  INSERT INTO public.notifications (user_id, title, message, type, channel, journey_id, metadata)
  SELECT r.user_id,
    'BROKEN ARROW: ' || papa_name,
    coalesce(actor.full_name, 'A duty officer') || ' declared Broken Arrow (distress) on ' || papa_name || '''s journey. Respond now.',
    'broken_arrow', 'push', p_journey_id,
    jsonb_build_object(
      'kind', 'journey_broken_arrow', 'event', 'broken_arrow', 'call_sign', NULL,
      'event_key', alert_key, 'url', r.url, 'program_id', journey ->> 'program_id',
      'sent_by', p_actor, 'incident_id', p_incident_id)
  FROM recipients r;
  GET DIAGNOSTICS sent = ROW_COUNT;
  RETURN sent;
END;
$$;

-- Only the report function calls it; nobody can send an emergency alert by hand.
REVOKE ALL ON FUNCTION public.alert_journey_emergency(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.alert_journey_emergency(uuid, uuid, uuid)
  IS 'Writes the inbox and phone alerts for a Broken Arrow, once per incident. Called by report_journey_call_sign only.';


CREATE OR REPLACE FUNCTION public.report_journey_call_sign(
  p_report_id uuid,
  p_journey_id uuid,
  p_call_sign text,
  p_notes text DEFAULT NULL,
  p_replayed boolean DEFAULT false,
  p_client_at timestamptz DEFAULT NULL,
  p_seen_status_at timestamptz DEFAULT NULL,
  p_source text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller uuid := auth.uid();
  label text;
  moves_status boolean;
  journey public.journeys%ROWTYPE;
  previous_status text;
  status_changed boolean := false;
  event_at timestamptz;
  event_id uuid;
  incident_id uuid;
  existing record;
  latest record;
  overtaken boolean;
  notes text := nullif(btrim(coalesce(p_notes, '')), '');
BEGIN
  IF caller IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Sign in with an active account to send a call sign' USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NULL OR p_journey_id IS NULL THEN
    RAISE EXCEPTION 'A report needs its id and journey' USING ERRCODE = '22023';
  END IF;

  label := CASE p_call_sign
    WHEN 'first_course' THEN 'First Course'
    WHEN 'cocktail' THEN 'Cocktail'
    WHEN 'chapman' THEN 'Chapman'
    WHEN 'dessert' THEN 'Dessert'
    WHEN 'broken_arrow' THEN 'Broken Arrow'
    WHEN 'blue_cocktail' THEN 'Blue Cocktail'
    WHEN 'red_cocktail' THEN 'Red Cocktail'
    WHEN 're_order' THEN 'Re-order'
    WHEN 'vanguard' THEN 'Vanguard'
    WHEN 'arrived' THEN 'Arrived'
  END;
  IF label IS NULL THEN
    RAISE EXCEPTION 'Unknown call sign' USING ERRCODE = '22023';
  END IF;
  moves_status := p_call_sign IN ('first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow');
  IF notes IS NOT NULL AND char_length(notes) > 1000 THEN
    RAISE EXCEPTION 'Keep the note under 1000 characters' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    public.can_confirm_do_duty(p_journey_id)
    OR public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop']::text[])
  ) THEN
    RAISE EXCEPTION 'Only a duty officer who has accepted this journey, or Command, can send its call signs' USING ERRCODE = '42501';
  END IF;

  -- One report at a time per journey, so the duplicate check and the status
  -- comparison below see every report committed before this one.
  SELECT * INTO journey FROM public.journeys WHERE id = p_journey_id FOR UPDATE;
  IF NOT FOUND OR coalesce((to_jsonb(journey) ->> 'is_deleted')::boolean, false) THEN
    RAISE EXCEPTION 'This journey no longer exists' USING ERRCODE = 'P0002';
  END IF;

  -- Already received: hand back the same receipt.
  SELECT e.id, e.journey_id, e.created_at, e.triggered_at, e.metadata INTO existing
    FROM public.journey_events e WHERE e.report_id = p_report_id;
  IF FOUND THEN
    IF existing.journey_id <> p_journey_id THEN
      RAISE EXCEPTION 'That report id belongs to another journey' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object(
      'report_id', p_report_id,
      'journey_id', p_journey_id,
      'call_sign', p_call_sign,
      'status', journey.status::text,
      'status_changed', coalesce((existing.metadata ->> 'status_changed')::boolean, false),
      'received_at', coalesce(existing.created_at, existing.triggered_at),
      'incident_id', existing.metadata ->> 'incident_id',
      'duplicate', true
    );
  END IF;

  IF journey.status::text IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'This journey is already closed' USING ERRCODE = '23514';
  END IF;

  -- Where the officer is standing. Checked for a live report only: one that
  -- waited in a phone's outbox is a fact about the past, so it is recorded on
  -- the timeline at its own time (a refusal would leave it in the outbox for
  -- ever). An older timeline entry never hides a newer call sign.
  IF NOT coalesce(p_replayed, false) THEN
    IF p_call_sign = 'vanguard' AND journey.status::text NOT IN ('planned', 'scheduled', 'planning') THEN
      RAISE EXCEPTION 'Vanguard is for waiting at Eagle Square before the journey starts. This journey is already under way.' USING ERRCODE = '23514';
    END IF;
    IF p_call_sign = 'arrived' AND journey.status::text NOT IN ('first_course', 'cocktail', 'chapman', 'dessert') THEN
      RAISE EXCEPTION 'Start the journey before reporting that you have arrived' USING ERRCODE = '23514';
    END IF;
  END IF;

  previous_status := journey.status::text;
  IF moves_status THEN
    -- A report replayed from the outbox yields to one sent after this phone
    -- last saw the journey. Both are server times, so phone clocks do not matter.
    overtaken := coalesce(p_replayed, false) AND p_call_sign <> 'broken_arrow'
      AND p_seen_status_at IS NOT NULL AND journey.status_updated_at IS NOT NULL
      AND journey.status_updated_at > p_seen_status_at;
    -- An officer's own earlier tap does not overtake their later one. Several
    -- call signs saved without signal arrive one after the other, and each one
    -- stamps the journey "now". Both tap times come from the officer's phone,
    -- so they are compared with each other, never with the server's clock.
    IF overtaken AND p_client_at IS NOT NULL THEN
      SELECT e.event_type::text AS event_type, e.triggered_by, e.created_at,
             coalesce((e.metadata ->> 'client_at')::timestamptz, e.triggered_at) AS tapped_at
        INTO latest
        FROM public.journey_events e
        WHERE e.journey_id = p_journey_id
          AND coalesce((e.metadata ->> 'status_changed')::boolean, false)
          AND NOT coalesce(e.metadata, '{}'::jsonb) ? 'undone_at'
        ORDER BY e.created_at DESC LIMIT 1;
      IF FOUND AND latest.triggered_by = caller
        AND latest.tapped_at <= p_client_at
        -- That report is still what the journey shows: nobody has moved it since.
        AND lower(replace(latest.event_type, ' ', '_')) = journey.status::text
        AND journey.status_updated_at <= latest.created_at + interval '1 second'
      THEN
        overtaken := false;
      END IF;
    END IF;
    status_changed := NOT overtaken;
    IF status_changed THEN
      UPDATE public.journeys
        SET status = p_call_sign::public.journey_status, status_updated_at = now(), updated_at = now()
        WHERE id = p_journey_id
        RETURNING * INTO journey;
    END IF;
  END IF;

  IF p_call_sign = 'broken_arrow' THEN
    -- A repeat while the journey is still in Broken Arrow is the same
    -- emergency. After the journey has resumed it is a new one, with its own
    -- incident that nobody has acknowledged yet.
    IF previous_status = 'broken_arrow' THEN
      SELECT i.id INTO incident_id FROM public.incidents i
        WHERE i.journey_id = p_journey_id AND i.type = 'BROKEN ARROW'
          AND i.status::text NOT IN ('resolved', 'closed')
        ORDER BY i.created_at DESC LIMIT 1;
    END IF;
    IF incident_id IS NULL THEN
      INSERT INTO public.incidents (journey_id, type, severity, description, status, reported_by, created_by)
      VALUES (
        p_journey_id, 'BROKEN ARROW', 'critical',
        'BROKEN ARROW declared' || CASE WHEN p_source IS NOT NULL THEN ' from ' || replace(p_source, '_', ' ') ELSE '' END
          || '. Major incident: Cheetah immobilized.' || coalesce(' Note: ' || notes, ''),
        'open', caller, caller
      )
      RETURNING id INTO incident_id;
    END IF;
  END IF;

  -- The timeline shows when the officer reported; a replay keeps its tap time
  -- (never in the future, never more than a day back). created_at is when the
  -- server received it.
  event_at := CASE WHEN p_replayed AND p_client_at IS NOT NULL
    THEN greatest(least(p_client_at, now()), now() - interval '24 hours') ELSE now() END;

  INSERT INTO public.journey_events (journey_id, event_type, description, triggered_by, triggered_at, report_id, metadata)
  VALUES (
    p_journey_id, label::public.call_sign, notes, caller, event_at, p_report_id,
    jsonb_build_object(
      'previous_status', previous_status,
      'status_changed', status_changed,
      'replayed', coalesce(p_replayed, false),
      'client_at', p_client_at,
      'source', p_source,
      'incident_id', incident_id
    )
  )
  RETURNING id INTO event_id;

  -- The emergency alert goes out with the report itself. A failed alert never
  -- costs the report: it is logged, and the app's own alert request, which
  -- skips an emergency already announced, sends it instead.
  IF p_call_sign = 'broken_arrow' THEN
    BEGIN
      PERFORM public.alert_journey_emergency(p_journey_id, incident_id, caller);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Broken Arrow alert not sent from the database: %', SQLERRM;
    END;
  END IF;

  RETURN jsonb_build_object(
    'report_id', p_report_id,
    'journey_id', p_journey_id,
    'call_sign', p_call_sign,
    'status', journey.status::text,
    'status_changed', status_changed,
    'received_at', now(),
    'incident_id', incident_id,
    'duplicate', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.report_journey_call_sign(uuid, uuid, text, text, boolean, timestamptz, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_journey_call_sign(uuid, uuid, text, text, boolean, timestamptz, timestamptz, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.report_journey_call_sign(uuid, uuid, text, text, boolean, timestamptz, timestamptz, text)
  IS 'Records a call sign (status, timeline and Broken Arrow incident) in one transaction and returns a receipt; repeat calls with the same report id return the first receipt. Vanguard and Arrived are recorded on the timeline and leave the status alone.';

NOTIFY pgrst, 'reload schema';

COMMIT;
