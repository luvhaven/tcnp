-- The Operations Monitor in one bounded request.
--
-- Each refresh of the monitor made three requests: every column of every
-- active journey (with the Papa, Cheetah and lead officer), every duty officer
-- row of those journeys, and their report health. A refresh happens on open,
-- each minute, and shortly after any journey changes, on every open monitor.
--
-- ops_monitor_snapshot returns the same picture in one request: the active
-- journeys (newest first, 200 at most), each with its Papa, Cheetah, duty
-- team, last report, last traffic or emergency broadcast, and whether Command
-- has acknowledged an open Broken Arrow. It also returns the server time, so
-- the monitor can say when its picture was last confirmed.
--
-- It runs with the caller's own access (SECURITY INVOKER): nobody sees a
-- journey, officer or incident through it that they could not already read.
-- The Papa's name and title come from papas_basic, as elsewhere, so officers
-- without access to the full Papa record no longer see "Unknown Papa".
--
-- No new tables, columns or indexes. Depends on journey_report_health
-- (20261206140000) and the acknowledgement columns (20261206150000).
-- Idempotent.
BEGIN;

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

REVOKE ALL ON FUNCTION public.ops_monitor_snapshot(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_monitor_snapshot(integer) TO authenticated, service_role;
COMMENT ON FUNCTION public.ops_monitor_snapshot(integer)
  IS 'Operations Monitor: the active journeys with Papa, Cheetah, duty team, last report, last broadcast and emergency acknowledgement, in one request under the caller''s own access.';

NOTIFY pgrst, 'reload schema';
COMMIT;
