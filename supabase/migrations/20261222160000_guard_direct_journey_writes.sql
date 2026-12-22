-- A duty officer changes a journey only the way the app does (2026-12-22).
--
-- journeys_update_role_scoped lets an assigned duty officer, even one who has
-- not accepted yet, update the journey row. The policy decides who may update,
-- not which columns, so a direct call could change the lead officer, the
-- programme, the vehicle, the route or the status of the journey.
--
-- 1. A trigger limits direct updates by anyone who is not leadership to:
--      - eta and etd (Set Times on the Operations Monitor);
--      - cancelling an open journey, or completing one that has no Papa
--        (the Journeys page), and only once they have accepted the duty.
--    Call signs, Undo, the return escort, travel and completion go through
--    SECURITY DEFINER functions with their own checks. Inside those,
--    current_user is the function owner, so the trigger steps aside. The same
--    holds for the service role and for foreign-key and vehicle syncs.
-- 2. archive_journey, complete_journey and update_journey_status came from
--    before this migration history. They check nothing about the caller and the
--    app no longer calls them. Signed-in users can no longer execute them.
--
-- No row is touched. Leadership and administrators keep every permission.
-- Safe to re-run.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.guard_direct_journey_writes()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  -- Everything else, including columns added later, is refused.
  may_change constant text[] := ARRAY['eta','etd','updated_at','status','current_status','status_updated_at'];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  -- The same leadership the update policies on journeys accept.
  IF public.is_admin() OR public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain',
    'head_of_command','head_of_operations','command','hod','hop']::text[]) THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - may_change) IS DISTINCT FROM (to_jsonb(OLD) - may_change) THEN
    RAISE EXCEPTION 'Only leadership can change these journey details' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF NEW.current_status IS DISTINCT FROM OLD.current_status
      OR NEW.status_updated_at IS DISTINCT FROM OLD.status_updated_at THEN
      RAISE EXCEPTION 'The journey status is changed by sending a call sign' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT public.can_confirm_do_duty(OLD.id) THEN
    RAISE EXCEPTION 'Accept this duty before changing its status' USING ERRCODE = '42501';
  END IF;
  IF OLD.status::text IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Only leadership can reopen a closed journey' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(NEW.status::text = 'cancelled' OR (NEW.status::text = 'completed' AND OLD.papa_id IS NULL), false) THEN
    RAISE EXCEPTION 'The journey status is changed by sending a call sign' USING ERRCODE = '42501';
  END IF;
  NEW.current_status := NEW.status::text;
  NEW.status_updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_direct_journey_writes() FROM PUBLIC, anon, authenticated;

-- Named to run before journeys_guard_do_completion, on the row as it was sent.
DROP TRIGGER IF EXISTS journeys_guard_direct_writes ON public.journeys;
CREATE TRIGGER journeys_guard_direct_writes BEFORE UPDATE ON public.journeys
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_journey_writes();

DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.archive_journey(uuid)',
    'public.complete_journey(uuid)',
    'public.update_journey_status(uuid, character varying, text)'
  ] LOOP
    IF to_regprocedure(signature) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', signature);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
