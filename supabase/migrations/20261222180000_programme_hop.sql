-- A Head of Operations (HOP) for each programme (2026-12-22).
--
-- programs.hop_user_id names one officer who runs that programme. While the
-- programme is in planning or active they have an administrator's rights over
-- it, and over nothing else: no role changes, no other programme opens.
--
-- What the HOP may do on their own programme:
--   * edit it and move it through planning, active and completed;
--   * plan its schedule, add officers and ask for availability;
--   * create, edit and delete its journeys and choose their duty teams;
--   * send call signs, close and reopen its duties;
--   * receive and acknowledge its Broken Arrow alerts.
-- Not included: deleting or archiving the programme, choosing its HOP, and
-- anything not tied to the programme (Papa profiles, unit pages, accounts).
--
-- Only platform administrators choose the HOP, the same people who assign
-- programme titles. The rights end by themselves when the programme is
-- completed or archived, the HOP is changed, or their account is deactivated.
--
-- The HOP is a column, not only a title: an officer holds one title per
-- programme, so adding them again under their usual title would silently take
-- the role away. The title is still given when they hold none, so they are on
-- the programme's officer list and in its chat.
--
-- Six functions are restated with one extra condition each; everything else
-- in them is unchanged. Safe to re-run.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. Who the HOP is ──────────────────────────────────────────────────────

ALTER TABLE public.programs ADD COLUMN IF NOT EXISTS hop_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS programs_hop_user_id_idx ON public.programs (hop_user_id) WHERE hop_user_id IS NOT NULL;
COMMENT ON COLUMN public.programs.hop_user_id IS 'Head of Operations for this programme. Has administrator rights over this programme only, while it is planning or active.';

CREATE OR REPLACE FUNCTION public.is_programme_head(target_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT target_program IS NOT NULL AND public.is_active_member() AND EXISTS (
    SELECT 1 FROM public.programs programme
    WHERE programme.id = target_program AND programme.hop_user_id = auth.uid()
      AND lower(btrim(coalesce(programme.status, ''))) IN ('planning', 'active')
  );
$$;
CREATE OR REPLACE FUNCTION public.is_journey_programme_head(target_journey uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_programme_head((SELECT journey.program_id FROM public.journeys journey WHERE journey.id = target_journey));
$$;
-- Asked once per query, so list policies cost other officers nothing per row.
CREATE OR REPLACE FUNCTION public.heads_a_programme()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.programs programme WHERE programme.hop_user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_programme_head(uuid), public.is_journey_programme_head(uuid), public.heads_a_programme() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_programme_head(uuid), public.is_journey_programme_head(uuid), public.heads_a_programme() TO authenticated, service_role;

-- ─── 2. The programme itself ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_programme_hop()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  may_change constant text[] := ARRAY['name','description','theatre_id','start_date','end_date','status','updated_at'];
  appointed boolean := CASE WHEN TG_OP = 'INSERT' THEN NEW.hop_user_id IS NOT NULL ELSE NEW.hop_user_id IS DISTINCT FROM OLD.hop_user_id END;
BEGIN
  IF appointed AND NEW.hop_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = NEW.hop_user_id AND u.is_active IS TRUE AND u.activation_status::text = 'active'
  ) THEN
    RAISE EXCEPTION 'Choose an active officer as HOP' USING ERRCODE = '23514';
  END IF;
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF appointed AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Only an administrator can choose the HOP' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NOT public.is_admin() THEN
    IF (to_jsonb(NEW) - may_change) IS DISTINCT FROM (to_jsonb(OLD) - may_change)
      OR lower(coalesce(NEW.status, '')) NOT IN ('planning', 'active', 'completed') THEN
      RAISE EXCEPTION 'Only leadership can change these programme details' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_programme_hop() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS programs_guard_hop ON public.programs;
CREATE TRIGGER programs_guard_hop BEFORE INSERT OR UPDATE ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.guard_programme_hop();

-- Keeps the officer list in step and tells the new HOP.
CREATE OR REPLACE FUNCTION public.sync_programme_hop()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE hop_title uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.hop_user_id IS NOT DISTINCT FROM OLD.hop_user_id THEN RETURN NULL; END IF;
  SELECT id INTO hop_title FROM public.official_titles WHERE code = 'HEAD_OF_OPERATIONS';
  IF TG_OP = 'UPDATE' AND OLD.hop_user_id IS NOT NULL THEN
    UPDATE public.title_assignments SET is_active = false
      WHERE program_id = NEW.id AND user_id = OLD.hop_user_id AND title_id = hop_title AND is_active;
  END IF;
  IF NEW.hop_user_id IS NULL THEN RETURN NULL; END IF;
  IF hop_title IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.title_assignments ta WHERE ta.program_id = NEW.id AND ta.user_id = NEW.hop_user_id AND ta.is_active
  ) THEN
    INSERT INTO public.title_assignments (user_id, title_id, program_id, assigned_by, is_active)
      VALUES (NEW.hop_user_id, hop_title, NEW.id, auth.uid(), true)
      ON CONFLICT (user_id, title_id, program_id) DO UPDATE
        SET is_active = true, assigned_by = EXCLUDED.assigned_by, assigned_at = now();
  END IF;
  IF NEW.hop_user_id IS DISTINCT FROM auth.uid() THEN
    INSERT INTO public.notifications (user_id, title, message, type, channel, metadata)
      VALUES (NEW.hop_user_id, 'You are the HOP for ' || NEW.name,
        'You can now manage this programme: its details, officers, journeys and duty teams.', 'info', 'push',
        jsonb_build_object('kind', 'programme_hop', 'program_id', NEW.id, 'url', '/programs'));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_programme_hop() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS programs_sync_hop ON public.programs;
CREATE TRIGGER programs_sync_hop AFTER INSERT OR UPDATE OF hop_user_id ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.sync_programme_hop();

DROP POLICY IF EXISTS programs_hop_update ON public.programs;
CREATE POLICY programs_hop_update ON public.programs FOR UPDATE TO authenticated
  USING (public.is_programme_head(id)) WITH CHECK (hop_user_id = (SELECT auth.uid()));

-- ─── 3. Its schedule and availability answers ───────────────────────────────

DROP POLICY IF EXISTS program_days_hop ON public.program_days;
CREATE POLICY program_days_hop ON public.program_days FOR ALL TO authenticated
  USING ((SELECT public.heads_a_programme()) AND public.is_programme_head(program_id))
  WITH CHECK (public.is_programme_head(program_id));
DROP POLICY IF EXISTS program_sessions_hop ON public.program_sessions;
CREATE POLICY program_sessions_hop ON public.program_sessions FOR ALL TO authenticated
  USING ((SELECT public.heads_a_programme()) AND EXISTS (SELECT 1 FROM public.program_days d WHERE d.id = day_id AND public.is_programme_head(d.program_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.program_days d WHERE d.id = day_id AND public.is_programme_head(d.program_id)));
DROP POLICY IF EXISTS session_speakers_hop ON public.session_speakers;
CREATE POLICY session_speakers_hop ON public.session_speakers FOR ALL TO authenticated
  USING ((SELECT public.heads_a_programme()) AND EXISTS (SELECT 1 FROM public.program_sessions s JOIN public.program_days d ON d.id = s.day_id WHERE s.id = session_id AND public.is_programme_head(d.program_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.program_sessions s JOIN public.program_days d ON d.id = s.day_id WHERE s.id = session_id AND public.is_programme_head(d.program_id)));
DROP POLICY IF EXISTS mission_requests_hop_select ON public.mission_requests;
CREATE POLICY mission_requests_hop_select ON public.mission_requests FOR SELECT TO authenticated
  USING ((SELECT public.heads_a_programme()) AND public.is_programme_head(program_id));

DROP POLICY IF EXISTS mission_responses_hop_select ON public.mission_responses;
CREATE POLICY mission_responses_hop_select ON public.mission_responses FOR SELECT TO authenticated
  USING ((SELECT public.heads_a_programme()) AND EXISTS (SELECT 1 FROM public.mission_requests r WHERE r.id = request_id AND public.is_programme_head(r.program_id)));

-- ─── 4. Its journeys ────────────────────────────────────────────────────────

DROP POLICY IF EXISTS journeys_hop_insert ON public.journeys;
CREATE POLICY journeys_hop_insert ON public.journeys FOR INSERT TO authenticated
  WITH CHECK (public.is_programme_head(program_id));
DROP POLICY IF EXISTS journeys_hop_update ON public.journeys;
CREATE POLICY journeys_hop_update ON public.journeys FOR UPDATE TO authenticated
  USING (public.is_programme_head(program_id)) WITH CHECK (public.is_programme_head(program_id));
DROP POLICY IF EXISTS journeys_hop_delete ON public.journeys;
CREATE POLICY journeys_hop_delete ON public.journeys FOR DELETE TO authenticated
  USING (public.is_programme_head(program_id));

DROP POLICY IF EXISTS journey_papas_hop_insert ON public.journey_papas;
CREATE POLICY journey_papas_hop_insert ON public.journey_papas FOR INSERT TO authenticated
  WITH CHECK (public.is_journey_programme_head(journey_id));
DROP POLICY IF EXISTS journey_papas_hop_delete ON public.journey_papas;
CREATE POLICY journey_papas_hop_delete ON public.journey_papas FOR DELETE TO authenticated
  USING (public.is_journey_programme_head(journey_id));

DROP POLICY IF EXISTS journey_events_hop_select ON public.journey_events;
CREATE POLICY journey_events_hop_select ON public.journey_events FOR SELECT TO authenticated
  USING ((SELECT public.heads_a_programme()) AND public.is_journey_programme_head(journey_id));

-- Restated from 20261222160000, 20261222140000, 20261213150000, 20261213140000,
-- 20261222120000 and 20261206150000, each with the HOP added.
CREATE OR REPLACE FUNCTION public.guard_direct_journey_writes()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  -- Everything else, including columns added later, is refused.
  may_change constant text[] := ARRAY['eta','etd','updated_at','status','current_status','status_updated_at'];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  -- The same leadership the update policies on journeys accept.
  IF public.is_admin() OR public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain',
    'head_of_command','head_of_operations','command','hod','hop']::text[])
    -- The programme's own HOP, who cannot move a journey to another programme.
    OR (public.is_programme_head(OLD.program_id) AND public.is_programme_head(NEW.program_id)) THEN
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
    AND NOT public.is_journey_programme_head(target_journey_id)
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

CREATE OR REPLACE FUNCTION public.can_confirm_do_duty(target_journey_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.is_active_member() AND (
    coalesce(public.current_user_platform_rank(), 0) >= 60 OR public.is_journey_programme_head(target_journey_id) OR EXISTS (
      SELECT 1 FROM public.journey_duty_officers officer WHERE officer.journey_id=target_journey_id
        AND officer.user_id=auth.uid() AND coalesce(officer.status,'acknowledged')='acknowledged'
    ) OR EXISTS (
      SELECT 1 FROM public.journeys journey WHERE journey.id=target_journey_id
        AND journey.assigned_duty_officer_id=auth.uid()
        AND NOT EXISTS (SELECT 1 FROM public.journey_duty_officers officer WHERE officer.journey_id=journey.id AND officer.user_id=auth.uid())
    )
  );
$$;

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
    IF NEW.do_completion_reason IS NULL THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest or the flight has taken off or landed' USING ERRCODE='23514'; END IF;
    theatre_bound := coalesce(OLD.destination,'') ~* '(theatre|theater|venue|church)' OR OLD.assigned_theatre_id IS NOT NULL;
    IF coalesce(OLD.destination,'') ~* '(nest|hotel|eagle|airport)' THEN theatre_bound:=false; END IF;
    self_arrival := coalesce((to_jsonb(OLD)->>'journey_type'='self_arrival' OR coalesce(to_jsonb(OLD)->>'origin','') ~* 'self[- ]?driven'), false);
    -- A DO who travelled with Papa to another city finishes there: Papa settled
    -- at his accommodation, or boarded for his flight after the event.
    travelled := OLD.do_travel_started_at IS NOT NULL;
    IF travelled THEN
      IF NEW.do_completion_reason NOT IN ('nest_settled','flight_departed') THEN RAISE EXCEPTION 'Confirm Papa is settled at his accommodation or has boarded his flight' USING ERRCODE='23514'; END IF;
      NEW.do_return_destination:=OLD.do_return_destination;
      NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
      RETURN NEW;
    END IF;
    IF NEW.do_completion_reason='papa_departed' AND (NOT self_arrival OR OLD.do_return_destination IS NOT NULL) THEN RAISE EXCEPTION 'Only a self-arrival Papa can leave in his own transport' USING ERRCODE='23514'; END IF;
    IF self_arrival THEN theatre_bound:=false; END IF;
    IF theatre_bound AND OLD.do_return_destination IS NULL THEN RAISE EXCEPTION 'Duty continues at the theatre; record the return escort first' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(nest|hotel)' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Nest settlement' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination IS NULL AND coalesce(OLD.destination,'') ~* '(eagle|airport)' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_landed') THEN RAISE EXCEPTION 'Confirm flight departure or landing' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='nest' AND NEW.do_completion_reason<>'nest_settled' THEN RAISE EXCEPTION 'Confirm Papa is settled at the Nest' USING ERRCODE='23514'; END IF;
    IF OLD.do_return_destination='eagle_square' AND NEW.do_completion_reason NOT IN ('flight_departed','flight_landed') THEN RAISE EXCEPTION 'Confirm Papa flight departure or landing' USING ERRCODE='23514'; END IF;
    NEW.do_return_destination:=CASE WHEN NEW.do_completion_reason='nest_settled' THEN 'nest' WHEN NEW.do_completion_reason='papa_departed' THEN NULL ELSE 'eagle_square' END;
    NEW.completed_at:=now(); NEW.completed_by:=auth.uid(); NEW.status_updated_at:=now(); NEW.updated_at:=now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.alert_journey_emergency(p_journey_id uuid, p_incident_id uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  journey jsonb;
  alert_key text := p_journey_id::text || ':broken_arrow:' || coalesce(p_incident_id::text, '');
  actor record;
  papa_name text;
  route text;
  away boolean;
  sent integer;
BEGIN
  SELECT to_jsonb(j) INTO journey FROM public.journeys j WHERE j.id = p_journey_id;
  IF journey IS NULL THEN
    RETURN 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.journey_id = p_journey_id AND n.metadata ->> 'event_key' = alert_key
      AND n.created_at >= now() - interval '10 minutes'
  ) THEN
    RETURN 0;
  END IF;

  SELECT coalesce(nullif(u.full_name, ''), 'A duty officer') AS full_name,
         coalesce(lower(u.email), '') LIKE '%@tcnp-qa.test' AS is_test
    INTO actor FROM public.users u WHERE u.id = p_actor;
  SELECT nullif(concat_ws(' ', nullif(p.title::text, ''), nullif(p.full_name, '')), '')
    INTO papa_name FROM public.papas p WHERE p.id = (journey ->> 'papa_id')::uuid;
  papa_name := coalesce(papa_name, 'the Papa');
  route := concat_ws(' ', journey ->> 'origin', journey ->> 'destination');
  -- In another city the units at home have nothing to act on.
  away := journey ->> 'do_travel_started_at' IS NOT NULL;

  WITH unit_slugs AS (
    SELECT slug, url FROM (VALUES
      ('alpha', '/alpha', route ~* 'eagle|airport' OR journey ->> 'assigned_eagle_square_id' IS NOT NULL
        OR coalesce(journey ->> 'do_return_destination', '') = 'eagle_square'),
      ('november_nest', '/nests', route ~* 'nest|hotel' OR journey ->> 'assigned_nest_id' IS NOT NULL
        OR coalesce(journey ->> 'do_return_destination', '') = 'nest'),
      ('victor', '/victor', route ~* 'theatre|theater|venue|church' OR journey ->> 'assigned_theatre_id' IS NOT NULL)
    ) AS place(slug, url, touched)
    WHERE touched AND NOT away
  ), audience AS (
    SELECT o.user_id, '/my-operations' AS url, 1 AS rank
      FROM public.journey_duty_officers o
      WHERE o.journey_id = p_journey_id AND coalesce(o.status::text, '') <> 'rejected'
    UNION ALL
    SELECT u.id, '/incidents', 2 FROM public.users u
      WHERE u.has_admin_access IS TRUE OR u.role::text IN
        ('super_admin','dev_admin','admin','captain','vice_captain','head_of_operations','head_of_command','command')
    UNION ALL
    SELECT p.hop_user_id, '/incidents', 2 FROM public.programs p
      WHERE p.id = (journey ->> 'program_id')::uuid AND p.hop_user_id IS NOT NULL
    UNION ALL
    SELECT m.user_id, s.url, 3
      FROM public.unit_memberships m
      JOIN public.units un ON un.id = m.unit_id AND un.is_active
      JOIN unit_slugs s ON s.slug = un.slug::text
      WHERE m.status::text = 'active' AND (
        m.access_level::text = 'head' OR EXISTS (
          SELECT 1 FROM public.current_title_assignments a
          WHERE a.user_id = m.user_id AND a.program_id = (journey ->> 'program_id')::uuid AND a.is_active))
  ), recipients AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.url
      FROM audience a JOIN public.users u ON u.id = a.user_id
      WHERE a.user_id IS DISTINCT FROM p_actor
        AND u.is_active IS TRUE AND u.activation_status::text = 'active'
        -- A rehearsal by a test account never reaches a real officer's phone.
        AND (NOT coalesce(actor.is_test, false) OR coalesce(lower(u.email), '') LIKE '%@tcnp-qa.test')
      ORDER BY a.user_id, a.rank, a.url
  )
  INSERT INTO public.notifications (user_id, title, message, type, channel, journey_id, metadata)
  SELECT r.user_id,
    'BROKEN ARROW: ' || papa_name,
    coalesce(actor.full_name, 'A duty officer') || ' declared Broken Arrow (distress) on ' || papa_name || '''s journey. Respond now.',
    'broken_arrow', 'push', p_journey_id,
    jsonb_build_object(
      'kind', 'journey_broken_arrow', 'event', 'broken_arrow', 'call_sign', NULL,
      'event_key', alert_key, 'url', r.url, 'program_id', journey ->> 'program_id',
      'sent_by', p_actor, 'incident_id', p_incident_id)
  FROM recipients r;
  GET DIAGNOSTICS sent = ROW_COUNT;
  RETURN sent;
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
  IF NOT public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop']::text[]) AND NOT public.is_journey_programme_head(p_journey_id) THEN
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

NOTIFY pgrst, 'reload schema';
COMMIT;
