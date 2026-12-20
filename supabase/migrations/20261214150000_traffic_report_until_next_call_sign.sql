-- A traffic report stands until the next call sign.
--
-- journey_report_health returns each journey's "broadcast": the report the
-- Operations Monitor shows under the journey status (Blue Cocktail, Red
-- Cocktail, Re-order, Broken Arrow). Until now that was the journey's last
-- traffic report ever, so the monitor went on showing "Blue Cocktail" beside
-- Chapman long after the officer had reported that the traffic was behind him.
-- The monitor already drops the report the moment a new call sign arrives
-- live; a minute later its refresh read this function and put it back.
--
-- Now the broadcast is the journey's latest call sign, when that call sign is
-- a traffic or emergency one. The next call sign of any kind ends it, which
-- is also what the duty officer's own screen shows as "Current". An
-- "All normal" check-in is not a call sign and does not end it.
--
-- One index lookup per journey (journey_events_journey_triggered_idx), where
-- the old filter could walk back through every later call sign. The function
-- keeps its name, arguments, columns and grants, so ops_monitor_snapshot and
-- the app need no change. Restated from 20261206140000. Idempotent.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
    WHERE last_sign.code IN ('Blue Cocktail', 'Red Cocktail', 'Re-order', 'Broken Arrow')
  ) broadcast ON true;
$$;

REVOKE ALL ON FUNCTION public.journey_report_health(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journey_report_health(uuid[]) TO authenticated, service_role;
COMMENT ON FUNCTION public.journey_report_health(uuid[])
  IS 'Per journey: the time, kind and sender of the last report (call sign or SITREP check-in), and the latest call sign when it is a traffic or emergency one.';

NOTIFY pgrst, 'reload schema';
COMMIT;
