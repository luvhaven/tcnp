-- Only the duty officer sends call signs (2027-01-02).
--
-- Command could send any call sign for any journey from the Journeys page. One
-- tap there moved a journey that had not started to Cocktail. A call sign says
-- where the Papa is, so from now on it is accepted only from a duty officer who
-- has accepted that journey.
--
-- Unchanged: Command and a Head of Programme can still declare Broken Arrow,
-- so an emergency can be raised for an officer whose phone is dead; cancel a
-- journey; record the escort and close the duty; and undo a report.
--
-- report_journey_call_sign keeps its name, arguments, result and grants. The
-- body is the one from 20261222120000 with the permission check replaced. No
-- table is touched and no data changes. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '3s';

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
  on_duty boolean;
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

  -- A call sign says where the Papa is, so it comes from the officer who is with
  -- him: one who has accepted this journey (or its lead from before teams were
  -- recorded). Command and a Head of Programme follow the journey and may
  -- declare Broken Arrow for an officer who cannot, nothing else.
  on_duty := EXISTS (
    SELECT 1 FROM public.journey_duty_officers officer
    WHERE officer.journey_id = p_journey_id AND officer.user_id = caller
      AND coalesce(officer.status, 'acknowledged') = 'acknowledged'
  ) OR EXISTS (
    SELECT 1 FROM public.journeys lead
    WHERE lead.id = p_journey_id AND lead.assigned_duty_officer_id = caller
      AND NOT EXISTS (
        SELECT 1 FROM public.journey_duty_officers officer
        WHERE officer.journey_id = lead.id AND officer.user_id = caller
      )
  );
  IF NOT on_duty THEN
    IF NOT (
      public.can_confirm_do_duty(p_journey_id)
      OR public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop']::text[])
    ) THEN
      RAISE EXCEPTION 'Only a duty officer who has accepted this journey can send its call signs' USING ERRCODE = '42501';
    END IF;
    IF p_call_sign <> 'broken_arrow' THEN
      RAISE EXCEPTION 'Only the duty officer on this journey sends its call signs. Ask the duty officer to send it from My Operations.' USING ERRCODE = '42501';
    END IF;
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
  IS 'Records a call sign (status, timeline and Broken Arrow incident) in one transaction and returns a receipt; repeat calls with the same report id return the first receipt. Vanguard and Arrived are recorded on the timeline and leave the status alone. Only a duty officer who has accepted the journey can send one; Command can declare Broken Arrow and nothing else.';

NOTIFY pgrst, 'reload schema';

COMMIT;
