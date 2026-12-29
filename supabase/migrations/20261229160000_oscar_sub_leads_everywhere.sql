-- Sub-Team Leads in every Oscar, and leads on every programme and chat (2026-12-29).
--
-- 1. SUB-TEAM LEADS. November (Den) could already have them: a unit_memberships
--    row at level 'sub_lead'. Every Oscar can now.
--      * The Oscar's Team Lead (is_unit_head) appoints any of its members.
--      * Administrators, executives and the Head of Command
--        (can_approve_program_additions) do the same in any Oscar, and theirs
--        is the final word: once they have made someone a sub-lead, or taken a
--        Team Lead's choice away, only they can change it back
--        (oscar_sub_lead_decisions). Undoing their own appointment hands the
--        choice back to the Team Lead.
--    The rule is kept by triggers on unit_memberships, so it holds however the
--    row is written.
--
-- 2. EVERY PROGRAMME. Team Leads and Sub-Team Leads are put on the officers list
--    of every programme being planned or run, now and as each is created. The
--    entry is an ordinary title_assignments row, as for a programme's HOP, with
--    a title of its own. It gives no authority, and it does not use up the one
--    "Team Lead - <Oscar>" place a programme has. An officer already on a
--    programme keeps the title they have. When someone stops being a lead, the
--    automatic entries on open programmes go; finished programmes keep theirs.
--    Super Admin test programmes and test accounts are left out.
--
-- 3. EVERY CHAT. can_access_chat_room() lets them into every programme, Papa,
--    Music Ministers, Oscar and team room. An administrator can still remove
--    them from a programme, Papa or Music Ministers room.
--
-- "Oscar" means a unit with a chat room, so Echo, which is no longer a
-- standalone Oscar, is left out. Nobody's role changes. No alert is sent by
-- applying this. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. Who leads an Oscar ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_oscar_lead(target_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.unit_memberships membership
    JOIN public.units unit_record ON unit_record.id = membership.unit_id
    JOIN public.users user_record ON user_record.id = membership.user_id
    WHERE membership.user_id = target_user
      AND membership.status = 'active'
      AND membership.access_level IN ('head', 'sub_lead')
      AND unit_record.is_active = true
      AND unit_record.slug <> 'echo'
      AND user_record.is_active = true
      AND user_record.activation_status = 'active'
  );
$$;
REVOKE ALL ON FUNCTION public.is_oscar_lead(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_oscar_lead(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.is_oscar_lead(uuid) IS
  'True for an active Team Lead (head) or Sub-Team Lead of any active Oscar. They are on every open programme and in every chat room.';

-- ─── 2. Leadership's decisions about sub-leads ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.oscar_sub_lead_decisions (
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  is_sub_lead boolean NOT NULL,
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (unit_id, user_id)
);
CREATE INDEX IF NOT EXISTS oscar_sub_lead_decisions_user_idx ON public.oscar_sub_lead_decisions (user_id);
CREATE INDEX IF NOT EXISTS oscar_sub_lead_decisions_decided_by_idx ON public.oscar_sub_lead_decisions (decided_by);
COMMENT ON TABLE public.oscar_sub_lead_decisions IS
  'Sub-Team Lead choices made by an administrator, executive or the Head of Command. While a row exists the Oscar''s Team Lead cannot change that officer''s level. Written by a trigger on unit_memberships; read through oscar_team().';
ALTER TABLE public.oscar_sub_lead_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.oscar_sub_lead_decisions FROM anon, authenticated;
GRANT ALL ON public.oscar_sub_lead_decisions TO service_role;

CREATE OR REPLACE FUNCTION public.oscar_sub_lead_decision(target_unit uuid, target_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT decision.is_sub_lead FROM public.oscar_sub_lead_decisions decision
  WHERE decision.unit_id = target_unit AND decision.user_id = target_user;
$$;
REVOKE ALL ON FUNCTION public.oscar_sub_lead_decision(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oscar_sub_lead_decision(uuid, uuid) TO authenticated, service_role;

-- A Team Lead's own writes only: the account sync and the server run as the
-- database owner or the service role and are not held back.
CREATE OR REPLACE FUNCTION public.guard_oscar_sub_lead_decision()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE decision boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR public.can_approve_program_additions() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'INSERT' THEN
    decision := public.oscar_sub_lead_decision(NEW.unit_id, NEW.user_id);
    IF decision IS NOT NULL AND NEW.access_level <> (CASE WHEN decision THEN 'sub_lead' ELSE 'member' END) THEN
      RAISE EXCEPTION 'Leadership has decided this officer''s level' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  decision := public.oscar_sub_lead_decision(OLD.unit_id, OLD.user_id);
  IF TG_OP = 'DELETE' THEN
    IF decision THEN RAISE EXCEPTION 'Leadership has decided this officer''s level' USING ERRCODE = '42501'; END IF;
    RETURN OLD;
  END IF;
  IF decision IS NOT NULL AND (
    NEW.access_level IS DISTINCT FROM OLD.access_level
    OR (decision AND NEW.status IS DISTINCT FROM OLD.status)
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Leadership has decided this officer''s level' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_oscar_sub_lead_decision() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS unit_memberships_guard_decision ON public.unit_memberships;
CREATE TRIGGER unit_memberships_guard_decision
  BEFORE INSERT OR UPDATE OR DELETE ON public.unit_memberships
  FOR EACH ROW EXECUTE FUNCTION public.guard_oscar_sub_lead_decision();

CREATE OR REPLACE FUNCTION public.record_oscar_sub_lead_decision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE before_level text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.access_level END;
BEGIN
  IF NEW.access_level IS NOT DISTINCT FROM before_level THEN RETURN NULL; END IF;
  -- Whoever makes them Team Lead has moved past the question.
  IF NEW.access_level = 'head' THEN
    DELETE FROM public.oscar_sub_lead_decisions WHERE unit_id = NEW.unit_id AND user_id = NEW.user_id;
    RETURN NULL;
  END IF;
  IF auth.uid() IS NULL OR NOT public.can_approve_program_additions() THEN RETURN NULL; END IF;
  IF NEW.access_level = 'member' THEN
    IF before_level IS DISTINCT FROM 'sub_lead' THEN RETURN NULL; END IF;
    -- Undoing leadership's own appointment leaves nothing decided.
    DELETE FROM public.oscar_sub_lead_decisions
      WHERE unit_id = NEW.unit_id AND user_id = NEW.user_id AND is_sub_lead;
    IF FOUND THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.oscar_sub_lead_decisions (unit_id, user_id, is_sub_lead, decided_by)
  VALUES (NEW.unit_id, NEW.user_id, NEW.access_level = 'sub_lead', auth.uid())
  ON CONFLICT (unit_id, user_id) DO UPDATE
    SET is_sub_lead = EXCLUDED.is_sub_lead, decided_by = EXCLUDED.decided_by, decided_at = now();
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.record_oscar_sub_lead_decision() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS unit_memberships_record_decision ON public.unit_memberships;
CREATE TRIGGER unit_memberships_record_decision
  AFTER INSERT OR UPDATE OF access_level ON public.unit_memberships
  FOR EACH ROW EXECUTE FUNCTION public.record_oscar_sub_lead_decision();

-- ─── 3. The team list and the appointment ───────────────────────────────────
-- Read by the Oscar's members, Command and administrators; no rows for others.
CREATE OR REPLACE FUNCTION public.oscar_team(unit_slug text)
RETURNS TABLE (user_id uuid, full_name text, photo_url text, access_level text, set_by_leadership boolean, can_change boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH viewer AS MATERIALIZED (
    SELECT public.can_approve_program_additions() AS leadership,
      public.is_unit_head(oscar_team.unit_slug) AS team_lead,
      public.is_admin() OR public.is_platform_admin() OR public.is_unit_member(oscar_team.unit_slug) AS may_read
  )
  SELECT member.user_id, person.full_name, person.photo_url, member.access_level,
    decision.user_id IS NOT NULL,
    member.access_level <> 'head' AND (viewer.leadership OR (viewer.team_lead AND decision.user_id IS NULL))
  FROM viewer
  JOIN public.units unit_record ON unit_record.slug = oscar_team.unit_slug AND unit_record.is_active = true
  JOIN public.unit_memberships member ON member.unit_id = unit_record.id AND member.status = 'active'
  JOIN public.users person ON person.id = member.user_id
  LEFT JOIN public.oscar_sub_lead_decisions decision ON decision.unit_id = member.unit_id AND decision.user_id = member.user_id
  WHERE viewer.may_read
    AND person.is_active = true AND person.activation_status = 'active'
    AND (coalesce((to_jsonb(person)->>'is_directory_hidden')::boolean, false) = false OR person.id = auth.uid())
  ORDER BY CASE member.access_level WHEN 'head' THEN 0 WHEN 'sub_lead' THEN 1 ELSE 2 END, person.full_name NULLS LAST;
$$;
REVOKE ALL ON FUNCTION public.oscar_team(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oscar_team(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_oscar_sub_lead(unit_slug text, target_user uuid, make_sub_lead boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  oscar public.units%ROWTYPE;
  member public.unit_memberships%ROWTYPE;
  leadership boolean := public.can_approve_program_additions();
  wanted text := CASE WHEN make_sub_lead THEN 'sub_lead' ELSE 'member' END;
BEGIN
  IF make_sub_lead IS NULL OR target_user IS NULL THEN
    RAISE EXCEPTION 'Say who, and whether they are a Sub-Team Lead' USING ERRCODE = '22004';
  END IF;
  IF NOT leadership AND NOT public.is_unit_head(set_oscar_sub_lead.unit_slug) THEN
    RAISE EXCEPTION 'Only the Team Lead, an administrator or the Head of Command can choose Sub-Team Leads' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO oscar FROM public.units u WHERE u.slug = set_oscar_sub_lead.unit_slug AND u.is_active = true AND u.slug <> 'echo';
  IF NOT FOUND THEN RAISE EXCEPTION 'Oscar not found' USING ERRCODE = 'P0002'; END IF;

  SELECT m.* INTO member FROM public.unit_memberships m
  JOIN public.users person ON person.id = m.user_id
  WHERE m.unit_id = oscar.id AND m.user_id = target_user AND m.status = 'active'
    AND person.is_active = true AND person.activation_status = 'active'
  FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'This officer is not an active member of this Oscar' USING ERRCODE = 'P0002'; END IF;
  IF member.access_level = 'head' THEN
    RAISE EXCEPTION 'This officer is already the Team Lead' USING ERRCODE = '23514';
  END IF;
  IF NOT leadership AND public.oscar_sub_lead_decision(oscar.id, target_user) IS NOT NULL THEN
    RAISE EXCEPTION 'Leadership has decided this officer''s level' USING ERRCODE = '42501';
  END IF;
  -- A second tap changes nothing.
  IF member.access_level = wanted THEN RETURN wanted; END IF;

  -- The message below covers every programme; see notify_program_chat_join().
  PERFORM set_config('tcnp.quiet_programme_joins', 'on', true);
  UPDATE public.unit_memberships m
  SET access_level = wanted,
    assigned_by = auth.uid(),
    updated_at = now(),
    -- An ordinary member follows their account again (sub-leads never do).
    managed_by_legacy = NOT make_sub_lead AND EXISTS (
      SELECT 1 FROM public.users person
      WHERE person.id = target_user AND public.legacy_matches_unit(oscar.slug, person.role::text, person.oscar))
  WHERE m.unit_id = oscar.id AND m.user_id = target_user;

  IF make_sub_lead AND target_user IS DISTINCT FROM auth.uid() THEN
    INSERT INTO public.notifications (user_id, title, message, type, channel, metadata, is_read)
    VALUES (target_user, 'You are now a Sub-Team Lead',
      'You are a Sub-Team Lead in ' || oscar.name || '. You are on every open programme and in every chat group.',
      'info', 'push', jsonb_build_object('kind', 'oscar_sub_lead', 'unit_slug', oscar.slug), false);
  END IF;
  RETURN wanted;
END;
$$;
REVOKE ALL ON FUNCTION public.set_oscar_sub_lead(text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_oscar_sub_lead(text, uuid, boolean) TO authenticated, service_role;

-- Restated from 20261116170000 with the last statement added.
CREATE OR REPLACE FUNCTION public.rebuild_legacy_unit_memberships(target_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.unit_memberships
  WHERE user_id = target_user AND managed_by_legacy = true;

  INSERT INTO public.unit_memberships (unit_id, user_id, access_level, status, managed_by_legacy)
  SELECT
    unit_record.id,
    usr.id,
    public.legacy_unit_access_level(unit_record.slug, usr.role::text, usr.oscar),
    CASE
      WHEN coalesce(usr.is_active, true)
        AND coalesce(usr.activation_status, 'active') = 'active'
      THEN 'active'
      ELSE 'inactive'
    END,
    true
  FROM public.users usr
  CROSS JOIN public.units unit_record
  WHERE usr.id = target_user
    AND public.legacy_matches_unit(unit_record.slug, usr.role::text, usr.oscar)
  ON CONFLICT (unit_id, user_id) DO NOTHING;

  -- A sub-lead given the Oscar's head role becomes its Team Lead. Their curated
  -- row stood in the way of the one above, so they stayed a sub-lead.
  UPDATE public.unit_memberships membership
  SET access_level = 'head', managed_by_legacy = true
  FROM public.users usr, public.units unit_record
  WHERE membership.user_id = target_user
    AND membership.access_level = 'sub_lead'
    AND membership.status = 'active'
    AND usr.id = membership.user_id
    AND unit_record.id = membership.unit_id
    AND public.legacy_unit_access_level(unit_record.slug, usr.role::text, usr.oscar) = 'head';
END;
$$;
REVOKE ALL ON FUNCTION public.rebuild_legacy_unit_memberships(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rebuild_legacy_unit_memberships(uuid) TO service_role;

-- ─── 4. Leads on every open programme ───────────────────────────────────────
INSERT INTO public.official_titles (code, name, unit, is_fixed, is_team_lead, max_positions, description)
VALUES
  ('OSCAR_TEAM_LEAD_AUTO', 'Oscar Team Lead', 'oscar', false, true, 1000, 'Added to every programme automatically for the Team Lead of an Oscar'),
  ('OSCAR_SUB_TEAM_LEAD_AUTO', 'Oscar Sub-Team Lead', 'oscar', false, false, 1000, 'Added to every programme automatically for a Sub-Team Lead of an Oscar')
ON CONFLICT (code) DO NOTHING;

-- Restated from 20261026120000 with the first check added.
CREATE OR REPLACE FUNCTION public.notify_program_chat_join() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE program_name text;
BEGIN
 -- One message covers every programme when an officer is made a sub-lead.
 IF current_setting('tcnp.quiet_programme_joins', true) = 'on' THEN RETURN NEW; END IF;
 IF NEW.program_id IS NULL OR NEW.is_active IS DISTINCT FROM true THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.program_id IS NOT DISTINCT FROM NEW.program_id AND OLD.user_id=NEW.user_id AND OLD.is_active=true THEN RETURN NEW; END IF; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=NEW.user_id AND is_active=true AND activation_status='active') THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.current_title_assignments a WHERE a.user_id=NEW.user_id AND a.program_id=NEW.program_id AND a.id<>NEW.id)
 OR EXISTS(SELECT 1 FROM public.chat_room_memberships WHERE user_id=NEW.user_id AND program_id=NEW.program_id AND papa_id IS NULL) THEN RETURN NEW; END IF;
 SELECT name INTO program_name FROM public.programs p WHERE p.id=NEW.program_id AND lower(coalesce(p.status::text,'')) NOT IN ('archived','cancelled','deleted')
 AND coalesce((to_jsonb(p)->>'is_archived')::boolean,false)=false AND coalesce((to_jsonb(p)->>'is_deleted')::boolean,false)=false;
 IF NOT FOUND THEN RETURN NEW; END IF;
 INSERT INTO public.notifications(user_id,title,message,type,channel,metadata)
 VALUES(NEW.user_id,'Added to Program chat','Your program assignment gives you access to '||program_name||' Program chat.','chat','push',jsonb_build_object('kind','chat_room_join','url','/chat?programId='||NEW.program_id));
 RETURN NEW;
END;
$$;

-- Puts one lead (or, with no officer named, every lead) on one open programme
-- (or every one), and takes off whoever no longer leads.
CREATE OR REPLACE FUNCTION public.sync_oscar_lead_programmes(target_user uuid, target_program uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  lead_title uuid;
  sub_title uuid;
  open_programmes uuid[];
BEGIN
  SELECT id INTO lead_title FROM public.official_titles WHERE code = 'OSCAR_TEAM_LEAD_AUTO';
  SELECT id INTO sub_title FROM public.official_titles WHERE code = 'OSCAR_SUB_TEAM_LEAD_AUTO';
  IF lead_title IS NULL OR sub_title IS NULL THEN RETURN; END IF;

  SELECT array_agg(p.id) INTO open_programmes FROM public.programs p
  WHERE (target_program IS NULL OR p.id = target_program)
    AND lower(btrim(coalesce(p.status::text, ''))) IN ('planning', 'active')
    AND coalesce((to_jsonb(p)->>'is_archived')::boolean, false) = false
    AND coalesce((to_jsonb(p)->>'is_deleted')::boolean, false) = false
    AND coalesce((to_jsonb(p)->>'is_test')::boolean, false) = false;
  IF open_programmes IS NULL THEN RETURN; END IF;

  DELETE FROM public.title_assignments held
  WHERE held.program_id = ANY (open_programmes)
    AND held.title_id IN (lead_title, sub_title)
    AND (target_user IS NULL OR held.user_id = target_user)
    AND NOT public.is_oscar_lead(held.user_id);

  WITH leads AS MATERIALIZED (
    SELECT person.id AS user_id,
      CASE WHEN bool_or(member.access_level = 'head') THEN lead_title ELSE sub_title END AS title_id
    FROM public.unit_memberships member
    JOIN public.units unit_record ON unit_record.id = member.unit_id AND unit_record.is_active = true AND unit_record.slug <> 'echo'
    JOIN public.users person ON person.id = member.user_id
    WHERE member.status = 'active' AND member.access_level IN ('head', 'sub_lead')
      AND (target_user IS NULL OR person.id = target_user)
      AND person.is_active = true AND person.activation_status = 'active'
      AND coalesce((to_jsonb(person)->>'is_directory_hidden')::boolean, false) = false
      AND coalesce(lower(to_jsonb(person)->>'email'), '') NOT LIKE '%@tcnp-qa.test'
    GROUP BY person.id
  ), relabelled AS (
    -- Team Lead to Sub-Team Lead, or the other way.
    UPDATE public.title_assignments held SET title_id = leads.title_id
    FROM leads
    WHERE held.user_id = leads.user_id AND held.program_id = ANY (open_programmes)
      AND held.title_id IN (lead_title, sub_title) AND held.title_id <> leads.title_id
  )
  INSERT INTO public.title_assignments (user_id, title_id, program_id, assigned_by, is_active)
  SELECT leads.user_id, leads.title_id, programme.id, NULL, true
  FROM leads CROSS JOIN unnest(open_programmes) AS programme(id)
  WHERE NOT EXISTS (
    -- On it already, or an administrator has taken the automatic entry off.
    SELECT 1 FROM public.title_assignments held
    WHERE held.user_id = leads.user_id AND held.program_id = programme.id
      AND (held.is_active OR held.title_id IN (lead_title, sub_title))
  )
  ON CONFLICT (user_id, title_id, program_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_oscar_lead_programmes(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_oscar_lead_programmes(uuid, uuid) TO service_role;

-- At COMMIT, on the final state: the account sync deletes and re-inserts a
-- Team Lead's row on every role, Oscar or activation change.
CREATE OR REPLACE FUNCTION public.oscar_lead_programmes_on_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  was_lead boolean := TG_OP <> 'INSERT' AND OLD.status = 'active' AND OLD.access_level IN ('head', 'sub_lead');
  is_lead boolean := TG_OP <> 'DELETE' AND NEW.status = 'active' AND NEW.access_level IN ('head', 'sub_lead');
BEGIN
  IF was_lead THEN PERFORM public.sync_oscar_lead_programmes(OLD.user_id, NULL); END IF;
  IF is_lead AND (NOT was_lead OR NEW.user_id <> OLD.user_id) THEN
    PERFORM public.sync_oscar_lead_programmes(NEW.user_id, NULL);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.oscar_lead_programmes_on_membership() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS unit_memberships_lead_programmes ON public.unit_memberships;
CREATE CONSTRAINT TRIGGER unit_memberships_lead_programmes
  AFTER INSERT OR UPDATE OR DELETE ON public.unit_memberships
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.oscar_lead_programmes_on_membership();

-- A sub-lead's row does not follow their account, so switching the account off
-- or on is noticed here.
CREATE OR REPLACE FUNCTION public.oscar_lead_programmes_on_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.unit_memberships m WHERE m.user_id = NEW.id AND m.access_level IN ('head', 'sub_lead')) THEN
    PERFORM public.sync_oscar_lead_programmes(NEW.id, NULL);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.oscar_lead_programmes_on_account() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS users_sync_oscar_lead_programmes ON public.users;
CREATE TRIGGER users_sync_oscar_lead_programmes
  AFTER UPDATE OF is_active, activation_status ON public.users
  FOR EACH ROW
  WHEN (OLD.is_active IS DISTINCT FROM NEW.is_active OR OLD.activation_status IS DISTINCT FROM NEW.activation_status)
  EXECUTE FUNCTION public.oscar_lead_programmes_on_account();

-- After programs_sync_hop (triggers run by name), so a lead who is the HOP keeps that title.
CREATE OR REPLACE FUNCTION public.oscar_leads_on_programme()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.sync_oscar_lead_programmes(NULL, NEW.id);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.oscar_leads_on_programme() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS programs_sync_oscar_leads ON public.programs;
CREATE TRIGGER programs_sync_oscar_leads AFTER INSERT OR UPDATE OF status, hop_user_id ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.oscar_leads_on_programme();

-- ─── 5. Leads in every chat room ────────────────────────────────────────────
-- Restated from 20261225180000 with oscar_lead added.
CREATE OR REPLACE FUNCTION public.can_access_chat_room(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_team text;
  platform_admin boolean;
  oscar_lead boolean;
  oscar_slug text;
  music_room boolean := coalesce(target_team = 'music_ministers', false);
  room_choice boolean;
BEGIN
  SELECT u.team INTO caller_team FROM public.users u
  WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active';
  IF NOT FOUND THEN RETURN false; END IF;
  platform_admin := public.is_platform_admin();
  oscar_lead := platform_admin OR public.is_oscar_lead(auth.uid());

  IF target_team IS NOT NULL AND NOT music_room THEN
    IF target_program_id IS NOT NULL OR target_papa_id IS NOT NULL THEN RETURN false; END IF;
    IF left(target_team, 6) = 'oscar:' THEN
      oscar_slug := substring(target_team FROM 7);
      RETURN public.is_chat_oscar_unit(oscar_slug)
        AND (oscar_lead OR public.is_unit_member(oscar_slug));
    END IF;
    RETURN target_team IN ('strength', 'wisdom', 'swift')
      AND (oscar_lead OR caller_team = target_team);
  END IF;
  IF target_program_id IS NULL THEN RETURN false; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.programs p WHERE p.id = target_program_id
      AND lower(trim(coalesce(p.status, ''))) <> 'archived'
      AND coalesce((to_jsonb(p)->>'is_archived')::boolean, false) = false
      AND coalesce((to_jsonb(p)->>'is_deleted')::boolean, false) = false
  ) THEN RETURN false; END IF;

  IF music_room THEN
    -- The room exists while the programme has a music minister.
    IF target_papa_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.papas p WHERE p.program_id = target_program_id
        AND p.is_music_minister AND coalesce(p.is_deleted, false) = false
    ) THEN RETURN false; END IF;
    IF platform_admin THEN RETURN true; END IF;
    -- An administrator's choice overrides the automatic rule, either way.
    SELECT member.allowed INTO room_choice FROM public.chat_music_room_members member
    WHERE member.program_id = target_program_id AND member.user_id = auth.uid();
    IF FOUND THEN RETURN room_choice; END IF;
    RETURN oscar_lead OR public.is_music_minister_duty_officer(auth.uid(), target_program_id);
  END IF;

  IF target_papa_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.papas p WHERE p.id = target_papa_id
      AND p.program_id = target_program_id AND coalesce(p.is_deleted, false) = false
      AND NOT p.is_music_minister
  ) THEN RETURN false; END IF;

  IF platform_admin THEN RETURN true; END IF;

  -- An executive/admin removal overrides every automatic rule below.
  IF EXISTS (
    SELECT 1 FROM public.chat_room_removals removal
    WHERE removal.user_id = auth.uid()
      AND removal.program_id = target_program_id
      AND removal.papa_id IS NOT DISTINCT FROM target_papa_id
  ) THEN RETURN false; END IF;

  -- Oscar Team Leads and Sub-Team Leads are in every programme and Papa room.
  IF oscar_lead THEN RETURN true; END IF;

  IF target_papa_id IS NULL AND (
    EXISTS (
      SELECT 1 FROM public.current_title_assignments assignment
      WHERE assignment.program_id = target_program_id
        AND assignment.user_id = auth.uid() AND assignment.is_active = true
    ) OR public.is_available_program_duty_officer(auth.uid(), target_program_id)
  ) THEN RETURN true; END IF;

  IF target_papa_id IS NOT NULL AND public.is_papa_duty_officer(auth.uid(), target_papa_id) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.chat_room_memberships membership
    WHERE membership.user_id = auth.uid()
      AND membership.program_id = target_program_id
      AND membership.papa_id IS NOT DISTINCT FROM target_papa_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.can_access_chat_room(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_room(uuid, uuid, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.can_access_chat_room(uuid, uuid, text) IS
  'Team room: that team; Oscar room (team = oscar:<slug>): active unit members; Program room: title assignees and available journey DOs; Papa room: that Papa''s DOs; Music Ministers room (team = music_ministers with a programme): the DOs of its music ministers, who have no Papa room; Oscar Team Leads and Sub-Team Leads: every room; plus explicit invitations; minus admin removals. Platform admins and executives: every room.';

-- The older permissive team policies accept only the officer's own team. The
-- restrictive guards still check the room and the sender.
DROP POLICY IF EXISTS chat_oscar_lead_team_read ON public.chat_messages;
CREATE POLICY chat_oscar_lead_team_read ON public.chat_messages FOR SELECT TO authenticated
USING (team IN ('strength', 'wisdom', 'swift') AND (SELECT public.is_oscar_lead((SELECT auth.uid()))));
DROP POLICY IF EXISTS chat_oscar_lead_team_post ON public.chat_messages;
CREATE POLICY chat_oscar_lead_team_post ON public.chat_messages FOR INSERT TO authenticated
WITH CHECK (team IN ('strength', 'wisdom', 'swift') AND sender_id = (SELECT auth.uid()) AND (SELECT public.is_oscar_lead((SELECT auth.uid()))));

-- ─── 6. Today's leads and programmes ────────────────────────────────────────
-- Quietly, and a chat removal an administrator made before today still stands
-- (a new programme title normally lifts it).
SELECT set_config('tcnp.quiet_programme_joins', 'on', true);
CREATE TEMP TABLE kept_chat_removals ON COMMIT DROP AS SELECT * FROM public.chat_room_removals;
SELECT public.sync_oscar_lead_programmes(NULL, NULL);
INSERT INTO public.chat_room_removals SELECT * FROM kept_chat_removals ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
