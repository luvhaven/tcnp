-- Only a role or the admin grant can change a journey's duty team (2026-12-22).
--
-- replace_journey_duty_officers also accepted any active officer whose Oscar
-- label contained "command" or "captain". "Command" can be picked at sign-up
-- and is not an authority, so an ordinary officer could call the function
-- directly, remove a journey's duty officers and become its lead, already
-- accepted. 20261019160000 had closed this; 20261120120000 brought it back.
--
-- The app is unaffected: its only path to this function,
-- app/api/journey-duty-officers, already ignores the Oscar label. The two
-- label conditions are removed; nothing else in the function changes. No table
-- or row is touched. Safe to re-run.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.replace_journey_duty_officers(target_journey_id uuid, assignments jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_role text;
  caller_admin boolean;
  assignment_count integer;
  lead_count integer;
BEGIN
  SELECT role::text, coalesce(has_admin_access, false) INTO caller_role, caller_admin FROM public.users
    WHERE id = auth.uid() AND coalesce(is_active, true)
      AND coalesce(activation_status, 'active') = 'active';
  IF caller_role IS NULL OR (
    NOT caller_admin
    AND caller_role <> ALL(ARRAY[
      'super_admin','dev_admin','admin','captain','vice_captain',
      'head_of_operations','head_of_command','command','hod','hop'
    ])
  ) THEN
    RAISE EXCEPTION 'Not authorized to assign duty officers' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.journeys WHERE id = target_journey_id) THEN
    RAISE EXCEPTION 'Journey not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(assignments) <> 'array' THEN
    RAISE EXCEPTION 'assignments must be an array';
  END IF;

  assignment_count := jsonb_array_length(assignments);
  SELECT count(*) INTO lead_count FROM jsonb_array_elements(assignments) entry
    WHERE coalesce((entry->>'is_lead')::boolean, false);
  IF assignment_count > 0 AND lead_count <> 1 THEN
    RAISE EXCEPTION 'Exactly one duty officer must be marked as team lead';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(assignments) entry
      GROUP BY entry->>'user_id' HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'A duty officer cannot be assigned more than once';
  END IF;

  -- Officers taken off the journey, and rejected officers being assigned again.
  DELETE FROM public.journey_duty_officers d
  WHERE d.journey_id = target_journey_id
    AND (
      NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(assignments) entry
        WHERE (entry->>'user_id')::uuid = d.user_id
      )
      OR coalesce(d.status, '') = 'rejected'
    );

  -- Officers who stay: only the lead flag can change.
  UPDATE public.journey_duty_officers d
  SET is_lead = wanted.is_lead
  FROM (
    SELECT (entry->>'user_id')::uuid AS user_id, coalesce((entry->>'is_lead')::boolean, false) AS is_lead
    FROM jsonb_array_elements(assignments) entry
  ) wanted
  WHERE d.journey_id = target_journey_id
    AND d.user_id = wanted.user_id
    AND d.is_lead IS DISTINCT FROM wanted.is_lead;

  INSERT INTO public.journey_duty_officers (journey_id, user_id, is_lead, status, acknowledged_at)
  SELECT target_journey_id, wanted.user_id, wanted.is_lead,
    CASE WHEN wanted.user_id = auth.uid() THEN 'acknowledged' ELSE 'pending' END,
    CASE WHEN wanted.user_id = auth.uid() THEN now() ELSE NULL END
  FROM (
    SELECT (entry->>'user_id')::uuid AS user_id, coalesce((entry->>'is_lead')::boolean, false) AS is_lead
    FROM jsonb_array_elements(assignments) entry
  ) wanted
  WHERE NOT EXISTS (
    SELECT 1 FROM public.journey_duty_officers d
    WHERE d.journey_id = target_journey_id AND d.user_id = wanted.user_id
  );

  UPDATE public.journeys
    SET assigned_duty_officer_id = (
          SELECT user_id FROM public.journey_duty_officers
          WHERE journey_id = target_journey_id AND is_lead LIMIT 1
        ),
        assigned_do_id = (
          SELECT user_id FROM public.journey_duty_officers
          WHERE journey_id = target_journey_id AND is_lead LIMIT 1
        )
    WHERE id = target_journey_id;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_journey_duty_officers(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_journey_duty_officers(uuid, jsonb) TO authenticated;

COMMIT;
