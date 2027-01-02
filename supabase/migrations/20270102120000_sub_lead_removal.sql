-- Who can remove a Sub-Team Lead (2027-01-02).
--
-- Making a Sub-Team Lead an ordinary Team Member again is now open to:
--   * administrators, executives and the Head of Command, in any Oscar (as before);
--   * the Oscar's own Team Lead, for every Sub-Team Lead in it, including one
--     leadership appointed (before, only leadership could undo its own choice);
--   * the HOP of a programme that is being planned or run, in any Oscar. Every
--     Sub-Team Lead is on their programme and in its chats.
--
-- Appointing is unchanged: the Team Lead in their own Oscar, and leadership
-- anywhere. When leadership removes someone, that still stands: the Team Lead
-- cannot appoint them again. A HOP removes and never appoints.
--
-- Removal goes through set_oscar_sub_lead(). A Team Lead's direct write to
-- unit_memberships is held by the same trigger as before.
--
-- oscar_sub_leads() is new: every Sub-Team Lead the caller may remove, for the
-- Programmes page, because a HOP cannot open the Oscars' own pages.
-- No row changes when this is applied. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.heads_open_programme()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.programs programme
    JOIN public.users person ON person.id = programme.hop_user_id
    WHERE programme.hop_user_id = auth.uid()
      AND lower(btrim(coalesce(programme.status::text, ''))) IN ('planning', 'active')
      AND coalesce((to_jsonb(programme)->>'is_archived')::boolean, false) = false
      AND coalesce((to_jsonb(programme)->>'is_deleted')::boolean, false) = false
      AND person.is_active = true AND person.activation_status = 'active'
  );
$$;
REVOKE ALL ON FUNCTION public.heads_open_programme() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heads_open_programme() TO authenticated, service_role;
COMMENT ON FUNCTION public.heads_open_programme() IS
  'True for the HOP of a programme in planning or active. Such an officer can remove a Sub-Team Lead.';

-- Restated from 20261229160000: a Sub-Team Lead can also be changed by the
-- Team Lead whoever appointed them, and by a HOP.
CREATE OR REPLACE FUNCTION public.oscar_team(unit_slug text)
RETURNS TABLE (user_id uuid, full_name text, photo_url text, access_level text, set_by_leadership boolean, can_change boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH viewer AS MATERIALIZED (
    SELECT public.can_approve_program_additions() AS leadership,
      public.is_unit_head(oscar_team.unit_slug) AS team_lead,
      public.heads_open_programme() AS hop,
      public.is_admin() OR public.is_platform_admin() OR public.is_unit_member(oscar_team.unit_slug) AS may_read
  )
  SELECT member.user_id, person.full_name, person.photo_url, member.access_level,
    decision.user_id IS NOT NULL,
    CASE member.access_level
      WHEN 'head' THEN false
      WHEN 'sub_lead' THEN viewer.leadership OR viewer.team_lead OR viewer.hop
      ELSE viewer.leadership OR (viewer.team_lead AND decision.user_id IS NULL)
    END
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

-- Every Sub-Team Lead the caller may remove. No rows for anyone else.
CREATE OR REPLACE FUNCTION public.oscar_sub_leads()
RETURNS TABLE (user_id uuid, full_name text, photo_url text, unit_slug text, unit_name text, set_by_leadership boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH viewer AS MATERIALIZED (
    SELECT public.can_approve_program_additions() OR public.heads_open_programme() AS everywhere
  )
  SELECT member.user_id, person.full_name, person.photo_url, unit_record.slug, unit_record.name,
    decision.user_id IS NOT NULL
  FROM viewer
  JOIN public.units unit_record ON unit_record.is_active = true AND unit_record.slug <> 'echo'
  JOIN public.unit_memberships member ON member.unit_id = unit_record.id
    AND member.status = 'active' AND member.access_level = 'sub_lead'
  JOIN public.users person ON person.id = member.user_id
  LEFT JOIN public.oscar_sub_lead_decisions decision ON decision.unit_id = member.unit_id AND decision.user_id = member.user_id
  WHERE (viewer.everywhere OR public.is_unit_head(unit_record.slug))
    AND person.is_active = true AND person.activation_status = 'active'
    AND (coalesce((to_jsonb(person)->>'is_directory_hidden')::boolean, false) = false OR person.id = auth.uid())
  ORDER BY unit_record.name, person.full_name NULLS LAST;
$$;
REVOKE ALL ON FUNCTION public.oscar_sub_leads() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oscar_sub_leads() TO authenticated, service_role;
COMMENT ON FUNCTION public.oscar_sub_leads() IS
  'The Sub-Team Leads the caller may remove: all of them for leadership and for the HOP of an open programme, their own Oscar''s for a Team Lead.';

-- Restated from 20261229160000 with the new rule for a removal.
CREATE OR REPLACE FUNCTION public.set_oscar_sub_lead(unit_slug text, target_user uuid, make_sub_lead boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  oscar public.units%ROWTYPE;
  member public.unit_memberships%ROWTYPE;
  leadership boolean := public.can_approve_program_additions();
  team_lead boolean := public.is_unit_head(set_oscar_sub_lead.unit_slug);
  wanted text := CASE WHEN make_sub_lead THEN 'sub_lead' ELSE 'member' END;
BEGIN
  IF make_sub_lead IS NULL OR target_user IS NULL THEN
    RAISE EXCEPTION 'Say who, and whether they are a Sub-Team Lead' USING ERRCODE = '22004';
  END IF;
  IF make_sub_lead AND NOT leadership AND NOT team_lead THEN
    RAISE EXCEPTION 'Only the Team Lead, an administrator or the Head of Command can choose Sub-Team Leads' USING ERRCODE = '42501';
  END IF;
  IF NOT make_sub_lead AND NOT leadership AND NOT team_lead AND NOT public.heads_open_programme() THEN
    RAISE EXCEPTION 'Only the Team Lead, a programme''s HOP, an administrator or the Head of Command can remove a Sub-Team Lead' USING ERRCODE = '42501';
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
  -- Leadership's removal stands: the Team Lead cannot appoint them again.
  IF make_sub_lead AND NOT leadership AND public.oscar_sub_lead_decision(oscar.id, target_user) IS NOT NULL THEN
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

  -- A Team Lead or a HOP has undone leadership's appointment: nothing is
  -- decided any more. (Leadership's own writes are recorded by the trigger.)
  IF NOT make_sub_lead AND NOT leadership THEN
    DELETE FROM public.oscar_sub_lead_decisions decision
    WHERE decision.unit_id = oscar.id AND decision.user_id = target_user AND decision.is_sub_lead;
  END IF;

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

NOTIFY pgrst, 'reload schema';

COMMIT;
