-- Vanguard and Arrived: where the duty officer is standing (2026-12-20).
--
-- Two things a duty officer could not say until now:
--
--   Vanguard  "I am at Eagle Square, waiting for Papa's flight to land."
--             Sent before an airport pickup starts.
--   Arrived   "We have reached the place this trip was going to": the Nest,
--             the Theatre (after Chapman at the gate), Eagle Square.
--
-- Both are call signs on the timeline. Neither is a journey status: the
-- journey keeps the status it had (planned, Cocktail, Chapman...), so the
-- return escort, the final checkpoint, travel with Papa and the post-op
-- report, which all read the status, behave exactly as before. A position
-- stands until the next call sign, the way a traffic report does
-- (20261214150000), and the app shows it beside the status.
--
-- What changes:
--   1. The call_sign type gains 'Vanguard' and 'Arrived'.
--   2. report_journey_call_sign accepts 'vanguard' and 'arrived'. They are
--      recorded on the timeline and leave journeys.status alone. For Arrived
--      the note carries the place.
--   3. journey_report_health returns them as the journey's standing report,
--      so the Operations Monitor (through ops_monitor_snapshot, unchanged)
--      and the officer's own card can show them.
--
-- No new table, column, index or trigger. Both functions keep their name,
-- arguments, result and grants; they are restated from 20261206120000 and
-- 20261214150000 with only the additions above. Safe to re-run.

-- A new value of a type cannot be used in the transaction that adds it, so
-- these two run on their own, before the functions.
ALTER TYPE public.call_sign ADD VALUE IF NOT EXISTS 'Vanguard';
ALTER TYPE public.call_sign ADD VALUE IF NOT EXISTS 'Arrived';

BEGIN;
SET LOCAL lock_timeout = '5s';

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
  IS 'Records a call sign (status, timeline and Broken Arrow incident) in one transaction and returns a receipt; repeat calls with the same report id return the first receipt. Vanguard and Arrived are recorded on the timeline and leave the status alone.';


CREATE OR REPLACE FUNCTION public.journey_report_health(p_journey_ids uuid[])
RETURNS TABLE (
  journey_id uuid,
  last_report_at timestamptz,
  last_report_label text,
  last_report_by text,
  broadcast_code text,
  broadcast_note text,
  broadcast_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT j.id, latest.ts, latest.label, latest.by, broadcast.code, broadcast.note, broadcast.ts
  FROM (SELECT DISTINCT id FROM unnest(p_journey_ids[1:200]) AS t(id) WHERE id IS NOT NULL) j
  LEFT JOIN LATERAL (
    SELECT r.ts, r.label, u.full_name AS by FROM (
      (SELECT e.triggered_at AS ts, e.event_type::text AS label, e.triggered_by AS user_id
         FROM public.journey_events e
         WHERE e.journey_id = j.id AND e.triggered_at IS NOT NULL
         ORDER BY e.triggered_at DESC LIMIT 1)
      UNION ALL
      (SELECT s.reported_at, 'All normal', s.user_id
         FROM public.journey_sitreps s
         WHERE s.journey_id = j.id
         ORDER BY s.reported_at DESC LIMIT 1)
    ) r
    LEFT JOIN public.users u ON u.id = r.user_id
    ORDER BY r.ts DESC LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT last_sign.code, last_sign.note, last_sign.ts FROM (
      SELECT e.event_type::text AS code, e.description AS note, e.triggered_at AS ts
        FROM public.journey_events e
        WHERE e.journey_id = j.id AND e.triggered_at IS NOT NULL
        ORDER BY e.triggered_at DESC LIMIT 1
    ) last_sign
    WHERE last_sign.code IN ('Blue Cocktail', 'Red Cocktail', 'Re-order', 'Broken Arrow', 'Vanguard', 'Arrived')
  ) broadcast ON true;
$$;

REVOKE ALL ON FUNCTION public.journey_report_health(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journey_report_health(uuid[]) TO authenticated, service_role;
COMMENT ON FUNCTION public.journey_report_health(uuid[])
  IS 'Per journey: the time, kind and sender of the last report (call sign or SITREP check-in), and the latest call sign when it is a traffic, emergency or position (Vanguard, Arrived) one.';


NOTIFY pgrst, 'reload schema';

COMMIT;
