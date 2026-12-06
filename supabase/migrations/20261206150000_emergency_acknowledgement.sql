-- Command acknowledges a Broken Arrow, and the duty officer is told.
--
-- "Acknowledge & Dismiss" on the Broken Arrow alarm only closed the alarm on
-- that one screen. Nothing was recorded, so the duty officer who declared the
-- emergency could not tell whether anyone at Command had seen it.
--
--   * incidents gains acknowledged_at and acknowledged_by.
--   * acknowledge_journey_emergency(journey) records the first Command
--     officer to acknowledge the journey's open Broken Arrow incident. Later
--     calls return that first acknowledgement. It also touches the journey's
--     updated_at, which is how the duty officer's phone hears of it over the
--     listener it already has (no new channel, no polling).
--   * journey_emergency_status(journey) returns the open incident, when it was
--     opened, and who acknowledged it and when.
--
-- Two nullable columns (no rewrite), no new indexes. Idempotent.
BEGIN;

ALTER TABLE public.incidents ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
ALTER TABLE public.incidents ADD COLUMN IF NOT EXISTS acknowledged_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.journey_emergency_status(p_journey_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  found_incident record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Sign in with an active account' USING ERRCODE = '42501';
  END IF;
  SELECT i.id, i.created_at, i.acknowledged_at, u.full_name AS acknowledged_by
    INTO found_incident
    FROM public.incidents i LEFT JOIN public.users u ON u.id = i.acknowledged_by
    WHERE i.journey_id = p_journey_id AND i.type = 'BROKEN ARROW'
      AND i.status::text NOT IN ('resolved', 'closed')
    ORDER BY i.created_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'incident_id', found_incident.id,
    'opened_at', found_incident.created_at,
    'acknowledged_at', found_incident.acknowledged_at,
    'acknowledged_by', found_incident.acknowledged_by
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.acknowledge_journey_emergency(p_journey_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller uuid := auth.uid();
  found_incident record;
  already boolean;
BEGIN
  IF caller IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Sign in with an active account to acknowledge an emergency' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop']::text[]) THEN
    RAISE EXCEPTION 'Only Command can acknowledge an emergency' USING ERRCODE = '42501';
  END IF;

  SELECT i.id, i.acknowledged_at INTO found_incident
    FROM public.incidents i
    WHERE i.journey_id = p_journey_id AND i.type = 'BROKEN ARROW'
      AND i.status::text NOT IN ('resolved', 'closed')
    ORDER BY i.created_at DESC LIMIT 1
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no open emergency on this journey' USING ERRCODE = 'P0002';
  END IF;

  already := found_incident.acknowledged_at IS NOT NULL;
  IF NOT already THEN
    UPDATE public.incidents
      SET acknowledged_at = now(), acknowledged_by = caller
      WHERE id = found_incident.id;
    -- The duty officer's phone listens for changes to its journey.
    UPDATE public.journeys SET updated_at = now() WHERE id = p_journey_id;
  END IF;

  RETURN public.journey_emergency_status(p_journey_id) || jsonb_build_object('duplicate', already);
END;
$$;

REVOKE ALL ON FUNCTION public.journey_emergency_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journey_emergency_status(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.acknowledge_journey_emergency(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_journey_emergency(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.acknowledge_journey_emergency(uuid)
  IS 'Records the first Command officer to acknowledge a journey''s open Broken Arrow incident; repeat calls return that acknowledgement.';
COMMENT ON FUNCTION public.journey_emergency_status(uuid)
  IS 'The open Broken Arrow incident of a journey: when it was opened and who acknowledged it, or null.';

NOTIFY pgrst, 'reload schema';
COMMIT;
