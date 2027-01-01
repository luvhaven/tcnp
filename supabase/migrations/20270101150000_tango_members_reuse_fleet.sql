-- Tango members and a programme's HOP can use Cheetahs and drivers again
-- (2027-01-01).
--
-- 20261214140000 let a Tango member who is active on an open programme add a
-- new Cheetah or driver. Putting one that is already on record on a programme
-- stayed with the coordinators, because it changes an existing record. The HOP
-- of a programme (programs.hop_user_id) could do neither.
--
-- Both can now add new ones, and put existing ones on a programme: a Tango
-- member on the open programmes they are active on, a HOP on the open
-- programmes they head.
--   tango_programmes_to_add_to()       which programmes those are
--   tango_put_cheetahs_on_programme()  sets a Cheetah's programme, nothing else
--   tango_roster_drivers()             adds roster rows, in the caller's name
-- Editing, releasing and deleting stay where they were. The driver guard, the
-- unique indexes and the audit trail apply as for everyone.
--
-- To choose, a HOP reads the drivers and the roster as a Tango member does:
-- two extra read policies and tango_driver_roster(). Licence numbers stay with
-- the coordinators, and the access ends when the programme does.
--
-- The policies lock two small tables for an instant; the migration gives up
-- after 3 seconds rather than make officers wait. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '3s';

-- ─── 1. Who may add ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.heads_an_open_programme()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.programs programme
    WHERE programme.hop_user_id = auth.uid() AND public.is_programme_head(programme.id)
  );
$$;

COMMENT ON FUNCTION public.heads_an_open_programme() IS
  'True while the signed-in officer is HOP of a programme that is being planned or is under way.';

-- The policies of 20261214140000 ask this, so a HOP gains exactly what a Tango
-- member on a programme has: add a Cheetah, add a driver and their photo, and
-- correct a driver they added. The first half is unchanged.
CREATE OR REPLACE FUNCTION public.is_tango_programme_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (public.is_unit_member('tango') AND EXISTS (
    SELECT 1 FROM public.programs programme
    WHERE lower(btrim(coalesce(programme.status, ''))) IN ('planning', 'active')
      AND public.is_program_active_officer(auth.uid(), programme.id)
  )) OR public.heads_an_open_programme();
$$;

COMMENT ON FUNCTION public.is_tango_programme_member() IS
  'True for an active Tango member who is active on a programme that is being planned or is under way, and for the HOP of one. Lets them add drivers and Cheetahs.';

CREATE OR REPLACE FUNCTION public.tango_programmes_to_add_to()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT programme.id
  FROM public.programs programme
  WHERE lower(btrim(coalesce(programme.status, ''))) IN ('planning', 'active')
    AND (
      (public.is_unit_member('tango') AND public.is_program_active_officer(auth.uid(), programme.id))
      OR public.is_programme_head(programme.id)
    );
$$;

COMMENT ON FUNCTION public.tango_programmes_to_add_to() IS
  'Open programmes the signed-in officer may put existing Cheetahs and drivers on: as a Tango member active on them, or as their HOP.';

-- ─── 2. Putting existing ones on a programme ───────────────────────────────

CREATE OR REPLACE FUNCTION public.tango_put_cheetahs_on_programme(target_program uuid, target_cheetahs uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  changed integer;
BEGIN
  IF target_program IS NULL OR target_program NOT IN (SELECT public.tango_programmes_to_add_to()) THEN
    RAISE EXCEPTION 'You cannot add to this programme.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(target_cheetahs), 0) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose between 1 and 200 Cheetahs.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.cheetahs cheetah
  SET program_id = target_program
  WHERE cheetah.id = ANY (target_cheetahs)
    AND cheetah.status IS DISTINCT FROM 'retired';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

COMMENT ON FUNCTION public.tango_put_cheetahs_on_programme(uuid, uuid[]) IS
  'Puts Cheetahs already in the fleet on a programme from tango_programmes_to_add_to(). Changes program_id only.';

-- target_cheetahs runs beside target_drivers: the Cheetah each driver brings, or NULL.
CREATE OR REPLACE FUNCTION public.tango_roster_drivers(target_program uuid, target_drivers uuid[], target_cheetahs uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  added integer;
BEGIN
  IF target_program IS NULL OR target_program NOT IN (SELECT public.tango_programmes_to_add_to()) THEN
    RAISE EXCEPTION 'You cannot add to this programme.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(target_drivers), 0) NOT BETWEEN 1 AND 200
    OR cardinality(target_cheetahs) IS DISTINCT FROM cardinality(target_drivers)
  THEN
    RAISE EXCEPTION 'Choose between 1 and 200 drivers.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.tango_driver_assignments (program_id, driver_id, cheetah_id, role, status, assigned_by)
  SELECT target_program, chosen.driver_id, chosen.cheetah_id, 'primary', 'assigned', auth.uid()
  FROM unnest(target_drivers, target_cheetahs) AS chosen(driver_id, cheetah_id)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.tango_driver_assignments existing
    WHERE existing.program_id = target_program
      AND existing.driver_id = chosen.driver_id
      AND existing.status IN ('assigned', 'confirmed')
  );
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END;
$$;

COMMENT ON FUNCTION public.tango_roster_drivers(uuid, uuid[], uuid[]) IS
  'Puts drivers already on record on the roster of a programme from tango_programmes_to_add_to().';

-- ─── 3. What a HOP reads to choose ──────────────────────────────────────────

-- Same body as 20261213120000_platform_controls_and_test_mode.sql plus the HOP.
CREATE OR REPLACE FUNCTION public.tango_driver_roster()
RETURNS TABLE (
  id uuid, full_name text, phone text, alt_phone text, partner_id uuid,
  engagement_type text, status text, notes text, licence_class text,
  licence_expires_on date, licence_state text, licence_verified boolean, updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $body$
DECLARE
  scope text := public.test_scope();
BEGIN
  IF NOT (public.is_admin() OR public.is_unit_member('tango') OR public.heads_an_open_programme()) THEN
    RAISE EXCEPTION 'Only Tango members, Command and a programme''s HOP can read the driver roster' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    driver.id, driver.full_name, driver.phone, driver.alt_phone, driver.partner_id,
    driver.engagement_type, driver.status, driver.notes,
    licence.licence_class, licence.expires_on,
    public.tango_licence_state(licence.expires_on, NULL),
    licence.verified_at IS NOT NULL,
    driver.updated_at
  FROM public.tango_drivers driver
  LEFT JOIN public.tango_driver_licences licence ON licence.driver_id = driver.id
  WHERE CASE scope WHEN 'both' THEN true WHEN 'test' THEN driver.is_test ELSE NOT driver.is_test END
  ORDER BY lower(driver.full_name), driver.id;
END;
$body$;

DROP POLICY IF EXISTS tango_drivers_hop_read ON public.tango_drivers;
CREATE POLICY tango_drivers_hop_read ON public.tango_drivers
  FOR SELECT TO authenticated
  USING ((SELECT public.heads_an_open_programme()));

DROP POLICY IF EXISTS tango_driver_assignments_hop_read ON public.tango_driver_assignments;
CREATE POLICY tango_driver_assignments_hop_read ON public.tango_driver_assignments
  FOR SELECT TO authenticated
  USING ((SELECT public.heads_an_open_programme()));

REVOKE ALL ON FUNCTION public.heads_an_open_programme() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tango_programmes_to_add_to() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tango_put_cheetahs_on_programme(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tango_roster_drivers(uuid, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heads_an_open_programme() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tango_programmes_to_add_to() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tango_put_cheetahs_on_programme(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tango_roster_drivers(uuid, uuid[], uuid[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
