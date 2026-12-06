-- One way to send a call sign, with a receipt.
--
-- Until now My Operations, the Journeys page and the Operations Monitor each
-- wrote a call sign from the browser in their own way: a status update, then a
-- separate timeline insert, then (sometimes) an incident. A refused update
-- looked like success, a failed timeline write was swallowed, Broken Arrow from
-- the Operations Monitor created no incident, and a repeated tap or an offline
-- retry could record the same report twice.
--
-- report_journey_call_sign does all of it in one transaction and returns a
-- receipt: the report's id, when the server received it, whether the journey's
-- status changed, and for Broken Arrow the incident it opened.
--
--   * The phone chooses the report id before sending, so a double tap, a lost
--     response or an offline replay returns the first receipt instead of a
--     second report (journey_events.report_id is unique).
--   * Only an active officer who is on the duty team and has accepted it, or
--     Command (the roles journeys_update_role_scoped already allows), can
--     report. A pending or declined assignment cannot.
--   * A report replayed from the offline outbox does not overwrite a status
--     someone else sent after this phone last saw the journey; it is still
--     recorded on the timeline. Broken Arrow is never skipped.
--   * Broken Arrow always opens a critical incident, or returns the one still
--     open for that journey.
--
-- Cost: one request per call sign instead of three or four. Adds one nullable
-- column (no rewrite) and one index on journey_events. Idempotent.
BEGIN;

ALTER TABLE public.journey_events ADD COLUMN IF NOT EXISTS report_id uuid;
ALTER TABLE public.journey_events ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.journey_events ADD COLUMN IF NOT EXISTS triggered_at timestamptz DEFAULT now();
ALTER TABLE public.journey_events ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.journeys ADD COLUMN IF NOT EXISTS status_updated_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS journey_events_report_id_key ON public.journey_events (report_id);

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

  previous_status := journey.status::text;
  IF moves_status THEN
    -- A report replayed from the outbox yields to one sent after this phone
    -- last saw the journey. Both are server times, so phone clocks do not matter.
    status_changed := NOT (
      p_replayed AND p_call_sign <> 'broken_arrow'
      AND p_seen_status_at IS NOT NULL AND journey.status_updated_at IS NOT NULL
      AND journey.status_updated_at > p_seen_status_at
    );
    IF status_changed THEN
      UPDATE public.journeys
        SET status = p_call_sign::public.journey_status, status_updated_at = now(), updated_at = now()
        WHERE id = p_journey_id
        RETURNING * INTO journey;
    END IF;
  END IF;

  IF p_call_sign = 'broken_arrow' THEN
    SELECT i.id INTO incident_id FROM public.incidents i
      WHERE i.journey_id = p_journey_id AND i.type = 'BROKEN ARROW'
        AND i.status::text NOT IN ('resolved', 'closed')
      ORDER BY i.created_at DESC LIMIT 1;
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
      'source', p_source,
      'incident_id', incident_id
    )
  )
  RETURNING id INTO event_id;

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
  IS 'Records a call sign (status, timeline and Broken Arrow incident) in one transaction and returns a receipt; repeat calls with the same report id return the first receipt.';

NOTIFY pgrst, 'reload schema';
COMMIT;
