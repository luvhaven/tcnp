-- An officer with the admin grant can assign duty officers.
--
-- users.has_admin_access gives an officer administrator authority without
-- changing their role (20261109120000). The journey insert policy and the
-- assignment API already honour it, but replace_journey_duty_officers checked
-- the role alone, so such an officer could create a journey and then got
-- "some assignments could not be saved".
--
-- The function is restated from 20261120120000 with that one extra condition;
-- nothing else in it changes.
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
  caller_oscar text;
  caller_admin boolean;
  assignment_count integer;
  lead_count integer;
BEGIN
  SELECT role::text, oscar, coalesce(has_admin_access, false) INTO caller_role, caller_oscar, caller_admin FROM public.users
    WHERE id = auth.uid() AND coalesce(is_active, true)
      AND coalesce(activation_status, 'active') = 'active';
  IF caller_role IS NULL OR (
    NOT caller_admin
    AND caller_role <> ALL(ARRAY[
      'super_admin','dev_admin','admin','captain','vice_captain',
      'head_of_operations','head_of_command','command','hod','hop'
    ])
    AND lower(coalesce(caller_oscar, '')) NOT LIKE '%command%'
    AND lower(coalesce(caller_oscar, '')) NOT LIKE '%captain%'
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
