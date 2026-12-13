-- Command can record the return escort and close a duty on a duty officer's behalf.
--
-- The Journeys screen already offers these buttons to Command, Head of Command
-- and Head of Operations, and report_journey_call_sign already accepts their
-- call signs, but can_confirm_do_duty admitted only administrators (rank 80+)
-- and the accepted duty officer. When a duty officer's phone died, Command got
-- an error and the duty could not be closed.
--
-- This widens the one permission check to the Command ranks (60+). Every rule
-- about WHEN a duty may close (return escort first, the right final checkpoint)
-- is untouched: those live in guard_do_duty_completion and complete_do_journey.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.can_confirm_do_duty(target_journey_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.is_active_member() AND (
    coalesce(public.current_user_platform_rank(), 0) >= 60 OR EXISTS (
      SELECT 1 FROM public.journey_duty_officers officer WHERE officer.journey_id=target_journey_id
        AND officer.user_id=auth.uid() AND coalesce(officer.status,'acknowledged')='acknowledged'
    ) OR EXISTS (
      SELECT 1 FROM public.journeys journey WHERE journey.id=target_journey_id
        AND journey.assigned_duty_officer_id=auth.uid()
        AND NOT EXISTS (SELECT 1 FROM public.journey_duty_officers officer WHERE officer.journey_id=journey.id AND officer.user_id=auth.uid())
    )
  );
$$;

COMMIT;
