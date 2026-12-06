-- SITREPs become records.
--
-- Until now the 3-minute SITREP was only a reminder on the duty officer's
-- phone. Nothing was stored, so Command could not tell an officer who was
-- reporting from one whose phone was in a pocket.
--
--   * journey_sitreps holds one row per "All normal" check-in. It is kept out
--     of journey_events on purpose: the audit trail stays a list of call signs,
--     and recognition scores (which count call signs) are not inflated.
--   * record_journey_sitrep stores a check-in and returns a receipt. The phone
--     chooses the report id, so a double tap or an outbox replay records it
--     once. Only a duty officer who has accepted the journey can check in.
--   * journey_report_health answers "when did each journey last report, and
--     what was its last traffic or emergency broadcast" in one bounded query.
--     Any call sign counts as a report. The Operations Monitor uses it in place
--     of downloading every timeline row of every active journey on each refresh.
--
-- Load: a check-in is one small insert per journey every three minutes. The
-- table is on realtime so the Operations Monitor sees it at once without
-- polling; that is one message per check-in to the open monitors only. Adds
-- one index on journey_events (journey_id, triggered_at) for the lookups.
-- Idempotent.
BEGIN;

CREATE TABLE IF NOT EXISTS public.journey_sitreps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL UNIQUE,
  journey_id uuid NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  note text,
  journey_status text,
  replayed boolean NOT NULL DEFAULT false,
  -- When the officer checked in (their tap time for an outbox replay).
  reported_at timestamptz NOT NULL DEFAULT now(),
  -- When the server received it.
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS journey_sitreps_journey_reported_idx ON public.journey_sitreps (journey_id, reported_at DESC);
CREATE INDEX IF NOT EXISTS journey_events_journey_triggered_idx ON public.journey_events (journey_id, triggered_at DESC);

ALTER TABLE public.journey_sitreps ENABLE ROW LEVEL SECURITY;
-- Read by active members; written only through record_journey_sitrep.
DROP POLICY IF EXISTS journey_sitreps_select ON public.journey_sitreps;
CREATE POLICY journey_sitreps_select ON public.journey_sitreps FOR SELECT TO authenticated
  USING ((SELECT public.is_active_member()));
REVOKE ALL ON public.journey_sitreps FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.journey_sitreps FROM authenticated;
GRANT SELECT ON public.journey_sitreps TO authenticated;

CREATE OR REPLACE FUNCTION public.record_journey_sitrep(
  p_report_id uuid,
  p_journey_id uuid,
  p_note text DEFAULT NULL,
  p_replayed boolean DEFAULT false,
  p_client_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller uuid := auth.uid();
  note text := nullif(btrim(coalesce(p_note, '')), '');
  journey_state text;
  existing record;
  reported timestamptz;
BEGIN
  IF caller IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Sign in with an active account to send a SITREP' USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NULL OR p_journey_id IS NULL THEN
    RAISE EXCEPTION 'A SITREP needs its id and journey' USING ERRCODE = '22023';
  END IF;
  IF note IS NOT NULL AND char_length(note) > 500 THEN
    RAISE EXCEPTION 'Keep the note under 500 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT public.can_confirm_do_duty(p_journey_id) THEN
    RAISE EXCEPTION 'Only a duty officer who has accepted this journey can send its SITREPs' USING ERRCODE = '42501';
  END IF;

  SELECT j.status::text INTO journey_state FROM public.journeys j
    WHERE j.id = p_journey_id AND NOT coalesce((to_jsonb(j) ->> 'is_deleted')::boolean, false);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This journey no longer exists' USING ERRCODE = 'P0002';
  END IF;

  -- Already received: the same receipt again.
  SELECT s.journey_id, s.reported_at, s.created_at INTO existing FROM public.journey_sitreps s WHERE s.report_id = p_report_id;
  IF FOUND THEN
    IF existing.journey_id <> p_journey_id THEN
      RAISE EXCEPTION 'That report id belongs to another journey' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('report_id', p_report_id, 'journey_id', p_journey_id,
      'reported_at', existing.reported_at, 'received_at', existing.created_at, 'duplicate', true);
  END IF;

  IF journey_state IN ('planned', 'scheduled') THEN
    RAISE EXCEPTION 'Start the journey before sending a SITREP' USING ERRCODE = '23514';
  END IF;
  -- A check-in saved offline was true when it was tapped, so it is still
  -- recorded if the journey has closed since.
  IF journey_state IN ('completed', 'cancelled') AND NOT coalesce(p_replayed, false) THEN
    RAISE EXCEPTION 'This journey is already closed' USING ERRCODE = '23514';
  END IF;

  reported := CASE WHEN p_replayed AND p_client_at IS NOT NULL
    THEN greatest(least(p_client_at, now()), now() - interval '24 hours') ELSE now() END;

  INSERT INTO public.journey_sitreps (report_id, journey_id, user_id, note, journey_status, replayed, reported_at)
  VALUES (p_report_id, p_journey_id, caller, note, journey_state, coalesce(p_replayed, false), reported)
  ON CONFLICT (report_id) DO NOTHING;

  RETURN jsonb_build_object('report_id', p_report_id, 'journey_id', p_journey_id,
    'reported_at', reported, 'received_at', now(), 'duplicate', false);
END;
$$;

REVOKE ALL ON FUNCTION public.record_journey_sitrep(uuid, uuid, text, boolean, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_journey_sitrep(uuid, uuid, text, boolean, timestamptz) TO authenticated, service_role;
COMMENT ON FUNCTION public.record_journey_sitrep(uuid, uuid, text, boolean, timestamptz)
  IS 'Records an "All normal" SITREP check-in for a journey and returns a receipt; repeat calls with the same report id return the first receipt.';

-- The last report of each journey (a call sign or a check-in, whichever is
-- newer) and its last traffic or emergency broadcast. Runs with the caller's
-- own access. At most 200 journeys per call; two index lookups per journey.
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
    SELECT e.event_type::text AS code, e.description AS note, e.triggered_at AS ts
      FROM public.journey_events e
      WHERE e.journey_id = j.id AND e.triggered_at IS NOT NULL
        AND e.event_type::text IN ('Blue Cocktail', 'Red Cocktail', 'Re-order', 'Broken Arrow')
      ORDER BY e.triggered_at DESC LIMIT 1
  ) broadcast ON true;
$$;

REVOKE ALL ON FUNCTION public.journey_report_health(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journey_report_health(uuid[]) TO authenticated, service_role;
COMMENT ON FUNCTION public.journey_report_health(uuid[])
  IS 'Per journey: the time, kind and sender of the last report (call sign or SITREP check-in) and the last traffic or emergency broadcast.';

-- The Operations Monitor hears a check-in as it lands.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'journey_sitreps'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.journey_sitreps;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
