-- A Papa has one journey per trip, so a duty ending at Eagle Square can mean two
-- things: his sessions are over, or he is off to another city (Abuja, Kaduna) for
-- the next one and is still with us. Only the first ends his operation and opens
-- the duty officer's post-op report, so the officer now records which it was:
--
--   flight_departed   he has boarded and his sessions are over
--   flight_onward     he has boarded for another city and is still with us (new)
--   flight_landed     no longer offered in the app; still valid, for history
--
-- Boarding is enough: the plane need not have taken off. The database never
-- checked for take-off, only its messages said so, and those are reworded.
--
-- guard_do_duty_completion and complete_do_journey are restated from their
-- latest definitions (20261222180000 and 20261213140000) with only the new
-- checkpoint and those messages changed. No existing row changes.
--
-- Also: music ministers are one "Music Ministers" group per programme, kept as a
-- row in papas (lib/music-ministers.ts). The index stops two people creating the
-- group at the same moment from ending up with two. If a programme already has
-- two such rows the index is left out, with a notice, rather than failing the
-- duty change above: the app then uses the older row.
--
-- Idempotent.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.journeys DROP CONSTRAINT IF EXISTS journeys_do_completion_reason_check;
ALTER TABLE public.journeys ADD CONSTRAINT journeys_do_completion_reason_check
  CHECK (do_completion_reason IN ('nest_settled','flight_departed','flight_onward','flight_landed','papa_departed'));

CREATE OR REPLACE FUNCTION public.guard_do_duty_completion()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE theatre_bound boolean; completing boolean; self_arrival boolean; travelled boolean;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.papa_id IS NOT NULL AND (NEW.status::text='completed' OR NEW.do_return_destination IS NOT NULL OR NEW.do_completion_reason IS NOT NULL) THEN
      RAISE EXCEPTION 'Create an active Papa duty, then record its escort and final checkpoint' USING ERRCODE='23514';
    END IF;
    IF NEW.do_travel_city IS NOT NULL OR NEW.do_travel_started_at IS NOT NULL OR NEW.do_travel_arrived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Travel with Papa is recorded on an active duty, with the travel report' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  -- Travel with Papa is written only by record_do_travel, which checks who and when.
  IF (NEW.do_travel_city IS DISTINCT FROM OLD.do_travel_city OR NEW.do_travel_started_at IS DISTINCT FROM OLD.do_travel_started_at
      OR NEW.do_travel_arrived_at IS DISTINCT FROM OLD.do_travel_arrived_at)
    AND coalesce(current_setting('tcnp.do_travel', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Travel with Papa is recorded with the travel report' USING ERRCODE='42501';
  END IF;
  IF OLD.papa_id IS DISTINCT FROM NEW.papa_id AND NOT public.is_platform_admin() AND NOT public.is_programme_head(OLD.program_id) THEN
    RAISE EXCEPTION 'Only an administrator can change the Papa assigned to a duty' USING ERRCODE='42501';
  END IF;
  IF OLD.status::text='completed' AND NEW.status::text='completed' AND OLD.papa_id IS DISTINCT FROM NEW.papa_id THEN
    RAISE EXCEPTION 'Reopen the duty before changing its Papa' USING ERRCODE='23514';
  END IF;
  IF OLD.papa_id IS NOT NULL AND OLD.status::text='completed' AND NEW.status::text<>'completed' THEN
    IF NOT public.is_platform_admin() AND NOT public.is_programme_head(OLD.program_id) THEN RAISE EXCEPTION 'Only an administrator can reopen a completed duty' USING ERRCODE='42501'; END IF;
    NEW.do_return_destination:=NULL; NEW.do_completion_reason:=NULL; NEW.completed_at:=NULL; NEW.completed_by:=NULL;
    RETURN NEW;
  END IF;
  completing := NEW.status::text='completed' AND (OLD.status::text<>'completed' OR OLD.papa_id IS DISTINCT FROM NEW.papa_id);
  IF NEW.papa_id IS NOT NULL AND NOT completing AND (NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.completed_by IS DISTINCT FROM OLD.completed_by) THEN
    RAISE EXCEPTION 'Completion attribution is recorded with the final checkpoint' USING ERRCODE='42501';
  END IF;
  IF NEW.do_return_destination IS DISTINCT FROM OLD.do_return_destination
    OR NEW.do_completion_reason IS DISTINCT FROM OLD.do_completion_reason OR (completing AND NEW.papa_id IS NOT NULL) THEN
    IF NOT public.can_confirm_do_duty(OLD.id) THEN RAISE EXCEPTION 'Only the assigned DO or an administrator can confirm this duty' USING ERRCODE='42501'; END IF;
    IF OLD.status::text IN ('completed','cancelled') THEN RAISE EXCEPTION 'This duty is already closed' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.do_return_destination IS DISTINCT FROM OLD.do_return_destination AND NOT completing THEN
    IF OLD.status::text NOT IN ('chapman','dessert') AND OLD.do_return_destination IS NULL THEN
      RAISE EXCEPTION 'Record theatre arrival before starting the return escort' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NOT completing AND NEW.do_completion_reason IS DISTINCT FROM OLD.do_completion_reason THEN
    RAISE EXCEPTION 'A final checkpoint is recorded only when duty is completed' USING ERRCODE='23514';
  END IF;
  IF completing AND NEW.papa_id IS NOT NULL THEN
    IF NEW.do_completion_reason IS NULL THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest or has boarded his flight' USING ERRCODE='23514'; END IF;
    theatre_bound := coalesce(OLD.destination,'') ~* '(theatre|theater|venue|church)' OR OLD.assigned_theatre_id IS NOT NULL;
    IF coalesce(OLD.destination,'') ~* '(nest|hotel|eagle|airport)' THEN theatre_bound:=false; END IF;
    self_arrival := coalesce((to_jsonb(OLD)->>'journey_type'='self_arrival' OR coalesce(to_jsonb(OLD)->>'origin','') ~* 'self[- ]?driven'), false);
    -- A DO who travelled with Papa to another city finishes there: Papa settled
    -- at his accommodation, or boarded for his flight after the event.
    travelled := OLD.do_travel_started_at IS NOT NULL;
    IF travelled THEN
      IF NEW.do_completion_reason NOT IN ('nest_settled','flight_departed','flight_onward') THEN RAISE EXCEPTION 'Confirm Papa is settled at his accommodation or has boarded his flight' USING ERRCODE='23514'; END IF;
      NEW.do_return_destination:=OLD.do_return_destination;
      NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
      RETURN NEW;
    END IF;
    IF NEW.do_completion_reason='papa_departed' AND (NOT self_arrival OR OLD.do_return_destination IS NOT NULL) THEN RAISE EXCEPTION 'Only a self-arrival Papa can leave in his own transport' USING ERRCODE='23514'; END IF;
    IF self_arrival THEN theatre_bound:=false; END IF;
    IF theatre_bound AND OLD.do_return_destination IS NULL THEN RAISE EXCEPTION 'Duty continues at the theatre; record the return escort first' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(nest|hotel)' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Nest settlement' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(eagle|airport)' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_onward','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa has boarded his flight' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='nest' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='eagle_square' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_onward','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa has boarded his flight' USING ERRCODE='23514'; END IF;
    NEW.do_return_destination:=CASE WHEN NEW.do_completion_reason='nest_settled' THEN 'nest' WHEN NEW.do_completion_reason='papa_departed' THEN NULL ELSE 'eagle_square' END;
    NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_do_journey(target_journey_id uuid, completion_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE journey public.journeys%ROWTYPE; theatre_bound boolean; self_arrival boolean; travelled boolean;
BEGIN
  IF NOT public.can_confirm_do_duty(target_journey_id) THEN RAISE EXCEPTION 'Only the assigned DO or an administrator can complete this duty' USING ERRCODE='42501'; END IF;
  SELECT * INTO journey FROM public.journeys WHERE id=target_journey_id FOR UPDATE;
  IF NOT FOUND OR journey.status::text IN ('completed','cancelled') THEN RAISE EXCEPTION 'This duty is already closed or unavailable' USING ERRCODE='23514'; END IF;
  IF journey.papa_id IS NOT NULL THEN
    IF completion_reason IS NULL OR completion_reason NOT IN ('nest_settled','flight_departed','flight_onward','flight_landed','papa_departed') THEN RAISE EXCEPTION 'Choose a verified final checkpoint' USING ERRCODE='22023'; END IF;
    travelled := journey.do_travel_started_at IS NOT NULL;
    IF travelled AND completion_reason NOT IN ('nest_settled','flight_departed','flight_onward') THEN RAISE EXCEPTION 'Confirm Papa is settled at his accommodation or has boarded his flight' USING ERRCODE='23514'; END IF;
    IF NOT travelled THEN
    theatre_bound:=coalesce(journey.destination,'') ~* '(theatre|theater|venue|church)' OR journey.assigned_theatre_id IS NOT NULL;
    IF coalesce(journey.destination,'') ~* '(nest|hotel|eagle|airport)' THEN theatre_bound:=false; END IF;
    self_arrival := coalesce((to_jsonb(journey)->>'journey_type'='self_arrival' OR coalesce(to_jsonb(journey)->>'origin','') ~* 'self[- ]?driven'), false);
    IF completion_reason='papa_departed' AND (NOT self_arrival OR journey.do_return_destination IS NOT NULL) THEN RAISE EXCEPTION 'Only a self-arrival Papa can leave in his own transport' USING ERRCODE='23514'; END IF;
    IF self_arrival THEN theatre_bound:=false; END IF;
    IF theatre_bound AND journey.do_return_destination IS NULL THEN RAISE EXCEPTION 'Remain with Papa at the theatre and record the return escort first' USING ERRCODE='23514'; END IF;
    IF journey.do_return_destination='nest' AND completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest' USING ERRCODE='23514'; END IF;
    IF journey.do_return_destination='eagle_square' AND completion_reason NOT IN ('flight_departed','flight_onward','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa has boarded his flight' USING ERRCODE='23514'; END IF;
    END IF;
  ELSE completion_reason:=NULL;
  END IF;
  UPDATE public.journeys SET status='completed',do_completion_reason=completion_reason,
    do_return_destination=CASE WHEN do_travel_started_at IS NOT NULL THEN do_return_destination WHEN completion_reason='nest_settled' THEN 'nest' WHEN completion_reason IN ('flight_departed','flight_onward','flight_landed') THEN 'eagle_square' ELSE do_return_destination END,
    completed_at=now(),completed_by=auth.uid(),status_updated_at=now(),updated_at=now() WHERE id=target_journey_id RETURNING * INTO journey;
  RETURN to_jsonb(journey);
END;
$$;

COMMENT ON FUNCTION public.complete_do_journey(uuid,text) IS 'A journey ends on Nest settlement, on boarding (sessions over, or for another city), or on Papa leaving in his own transport.';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.papas
    WHERE lower(btrim(full_name)) = 'music ministers' AND is_deleted = false AND program_id IS NOT NULL
    GROUP BY program_id HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'A programme has more than one Music Ministers group; merge them, then run this migration again to enforce one.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS papas_one_music_ministers_group
      ON public.papas (program_id)
      WHERE lower(btrim(full_name)) = 'music ministers' AND is_deleted = false;
  END IF;
END;
$$;

COMMIT;
