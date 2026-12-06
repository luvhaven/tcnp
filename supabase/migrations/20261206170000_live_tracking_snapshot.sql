-- The live map in one request, with ages the server computes.
--
-- Every 10 seconds each open map asked for the pins, then for every journey
-- under way with its duty team (to work out which Papa each officer is with),
-- and sometimes for the Papa names as well. The age of a pin was then worked
-- out against the viewer's own clock, so a viewer whose clock was slow kept a
-- dead phone looking live.
--
-- live_tracking_snapshot returns, in one request:
--   * the same pins get_active_user_locations returns, under the same access
--     rule (it calls that function; nothing about who may see whom changes);
--   * age_seconds for each pin, measured by the server;
--   * the Papa the officer is escorting right now, by one rule: the officer
--     has ACCEPTED the duty (or is the legacy lead with no team row), the
--     journey has set off and is not finished, and if there are several, the
--     one that moved most recently. Before, a pending or declined officer
--     could be shown as escorting, and an officer on two journeys got whichever
--     loaded last.
--
-- No new tables, columns or indexes. Idempotent.
BEGIN;

CREATE OR REPLACE FUNCTION public.live_tracking_snapshot()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'at', now(),
    'locations', coalesce(jsonb_agg(jsonb_build_object(
      'user_id', l.user_id,
      'full_name', l.full_name,
      'oscar', l.oscar,
      'role', l.role,
      'latitude', l.latitude,
      'longitude', l.longitude,
      'accuracy', l.accuracy,
      'speed', l.speed,
      'heading', l.heading,
      'battery_level', l.battery_level,
      'updated_at', l.updated_at,
      'age_seconds', greatest(0, floor(extract(epoch FROM (now() - l.updated_at))))::integer,
      'journey_id', escort.journey_id,
      'journey_status', escort.status,
      'papa_name', escort.papa_name
    ) ORDER BY l.full_name), '[]'::jsonb)
  )
  FROM public.get_active_user_locations() l
  LEFT JOIN LATERAL (
    SELECT j.id AS journey_id, j.status::text AS status,
           nullif(concat_ws(' ', nullif(btrim(pb.title), ''), nullif(btrim(pb.full_name), '')), '') AS papa_name
    FROM public.journeys j
    LEFT JOIN public.papas_basic pb ON pb.id = j.papa_id
    WHERE j.status::text NOT IN ('completed', 'cancelled', 'planned', 'scheduled', 'planning')
      AND j.is_deleted IS NOT TRUE
      AND (
        EXISTS (
          SELECT 1 FROM public.journey_duty_officers o
          WHERE o.journey_id = j.id AND o.user_id = l.user_id
            AND coalesce(o.status, 'acknowledged') = 'acknowledged'
        )
        OR (
          j.assigned_duty_officer_id = l.user_id
          AND NOT EXISTS (
            SELECT 1 FROM public.journey_duty_officers o
            WHERE o.journey_id = j.id AND o.user_id = l.user_id
          )
        )
      )
    ORDER BY j.status_updated_at DESC NULLS LAST, j.created_at DESC
    LIMIT 1
  ) escort ON true;
$$;

REVOKE ALL ON FUNCTION public.live_tracking_snapshot() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_tracking_snapshot() TO authenticated, service_role;
COMMENT ON FUNCTION public.live_tracking_snapshot()
  IS 'Live map: the pins the caller may see (get_active_user_locations), each with a server-measured age and the Papa the officer is escorting now.';

NOTIFY pgrst, 'reload schema';
COMMIT;
