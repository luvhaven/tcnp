-- Tango members on a programme can add drivers and Cheetahs (2026-12-14).
--
-- Until now only the Tango head, sub-leads, a programme's Tango Team Lead,
-- Command and admins could add a driver profile or a Cheetah. Tango officers
-- working a programme had to ask one of them for every vehicle and driver.
--
-- A Tango member who is active on a programme that is being planned or is
-- under way can now:
--   - add a Cheetah,
--   - add a driver profile and its photo, and correct a driver they added.
-- Nothing else changes for them: editing or deleting other records, licence
-- numbers, the roster and allocations stay with the coordinators. Nobody
-- loses anything; these are extra permissive policies.
--
-- Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.is_tango_programme_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_unit_member('tango') AND EXISTS (
    SELECT 1 FROM public.programs programme
    WHERE lower(btrim(coalesce(programme.status, ''))) IN ('planning', 'active')
      AND public.is_program_active_officer(auth.uid(), programme.id)
  );
$$;

COMMENT ON FUNCTION public.is_tango_programme_member() IS
  'True for an active Tango member who is active on a programme that is being planned or is under way. Lets them add drivers and Cheetahs.';

REVOKE ALL ON FUNCTION public.is_tango_programme_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tango_programme_member() TO authenticated, service_role;

DROP POLICY IF EXISTS cheetahs_tango_programme_member_add ON public.cheetahs;
CREATE POLICY cheetahs_tango_programme_member_add ON public.cheetahs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_tango_programme_member());

DROP POLICY IF EXISTS tango_drivers_programme_member_add ON public.tango_drivers;
CREATE POLICY tango_drivers_programme_member_add ON public.tango_drivers
  FOR INSERT TO authenticated
  WITH CHECK (public.is_tango_programme_member() AND created_by = auth.uid());

-- Only the driver they added themselves, so a slip in the form can be fixed.
DROP POLICY IF EXISTS tango_drivers_programme_member_correct_own ON public.tango_drivers;
CREATE POLICY tango_drivers_programme_member_correct_own ON public.tango_drivers
  FOR UPDATE TO authenticated
  USING (public.is_tango_programme_member() AND created_by = auth.uid())
  WITH CHECK (public.is_tango_programme_member() AND created_by = auth.uid());

-- Driver photos: same bucket and limits as before (20261129120100).
DROP POLICY IF EXISTS tango_driver_photos_programme_member_add ON storage.objects;
CREATE POLICY tango_driver_photos_programme_member_add ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'tango-driver-photos' AND public.is_tango_programme_member());

NOTIFY pgrst, 'reload schema';

COMMIT;
