-- Fixes from the 2026-11-28 end-to-end audit. Each gap below was reproduced on
-- the live database with QA accounts before this was written.
--
-- Every statement is small and fast: function and policy replacements plus one
-- trigger. No table is rewritten and no rows are touched.

-- 1. Any officer could set their own is_directory_hidden = true. A hidden
--    officer disappears from the Officers list, and the deactivate / edit /
--    delete routes then answer "Officer not found", so the account could no
--    longer be switched off in the app while it kept full access.
--    Only the permanent owner hides their own profile (remove-my-profile), and
--    that stays allowed; the service role stays allowed.
CREATE OR REPLACE FUNCTION public.guard_directory_hidden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_directory_hidden IS DISTINCT FROM OLD.is_directory_hidden
    AND NOT public.is_trusted_backend()
    AND NOT (
      OLD.role::text = 'super_admin'
      AND auth.uid() = OLD.id
      AND NEW.is_directory_hidden = true
    )
  THEN
    RAISE EXCEPTION 'Only the platform owner can remove an officer profile from the directory'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_directory_hidden() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS users_guard_directory_hidden ON public.users;
CREATE TRIGGER users_guard_directory_hidden
  BEFORE UPDATE OF is_directory_hidden ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_directory_hidden();

-- 2. "Admins can update any user" still listed head_of_command, which the app
--    treats as Command (rank 60), not a platform administrator (rank 80). With
--    a direct API call a Head of Command could deactivate any officer, activate
--    a pending signup with no decision record, promote anyone to Command, and
--    rewrite other officers' phone and unit. Every account-management screen
--    already goes through service-role routes that check rank 80, so nothing
--    in the app relies on the wider rule.
ALTER POLICY "Admins can update any user" ON public.users
  USING (public.is_platform_admin());

-- 3. Any active officer, including a Viewer, could read every shared live
--    location (the table and the RPC only asked for an active account), while
--    the app shows Live Tracking to leadership only. Officers keep their own
--    rows; leadership (SQL is_admin(): admins, executives, Command) sees all.
DROP POLICY IF EXISTS user_locations_leadership_or_own ON public.user_locations;
CREATE POLICY user_locations_leadership_or_own ON public.user_locations
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE OR REPLACE FUNCTION public.get_active_user_locations()
RETURNS TABLE(user_id uuid,full_name text,oscar text,role public.user_role,latitude numeric,longitude numeric,accuracy numeric,speed numeric,heading numeric,battery_level integer,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT DISTINCT ON (ul.user_id) u.id,u.full_name,u.oscar,u.role,ul.latitude,ul.longitude,ul.accuracy,ul.speed,ul.heading,ul.battery_level,ul.updated_at
 FROM public.user_locations ul JOIN public.users u ON u.id=ul.user_id
 WHERE (public.is_trusted_backend() OR public.is_admin() OR (public.is_active_member() AND ul.user_id = auth.uid()))
 AND ul.is_active=true
 AND u.location_sharing_enabled=true AND u.is_active=true AND u.activation_status='active'
 AND ul.updated_at>now()-interval '30 minutes' ORDER BY ul.user_id,ul.updated_at DESC;
$$;

-- 4. Journey timeline. On live a plain Command officer saw only the events
--    they sent themselves, Head of Operations saw none, and a second duty
--    officer saw only their own: Ops Monitor and the journey timeline were
--    incomplete for the people running the operation. This adds read access
--    for leadership (SQL is_admin()) and for every duty officer assigned to
--    the journey. It is an extra permissive rule: nobody loses access.
DROP POLICY IF EXISTS journey_events_select_command_and_assigned ON public.journey_events;
CREATE POLICY journey_events_select_command_and_assigned ON public.journey_events
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()) OR public.is_assigned_do_for_journey(journey_id));
