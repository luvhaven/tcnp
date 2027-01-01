-- Tango members on a programme can use Cheetahs and drivers again (2027-01-01).
--
-- 20261214140000 let a Tango member who is active on an open programme add a
-- new Cheetah or driver. Putting one that is already on record on a programme
-- stayed with the coordinators, because it changes an existing record.
--
-- These functions let the same members do that, and only that, on the open
-- programmes they are active on:
--   tango_programmes_to_add_to()       which programmes those are
--   tango_put_cheetahs_on_programme()  sets a Cheetah's programme, nothing else
--   tango_roster_drivers()             adds roster rows, in the caller's name
-- Editing, releasing and deleting stay where they were. The driver guard, the
-- unique indexes and the audit trail apply as for everyone.
--
-- Functions only: no table is locked and no policy changes. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.tango_programmes_to_add_to()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT programme.id
  FROM public.programs programme
  WHERE public.is_unit_member('tango')
    AND lower(btrim(coalesce(programme.status, ''))) IN ('planning', 'active')
    AND public.is_program_active_officer(auth.uid(), programme.id);
$$;

COMMENT ON FUNCTION public.tango_programmes_to_add_to() IS
  'Open programmes the signed-in Tango member is active on, and so may put existing Cheetahs and drivers on.';

CREATE OR REPLACE FUNCTION public.tango_put_cheetahs_on_programme(target_program uuid, target_cheetahs uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  changed integer;
BEGIN
  IF target_program IS NULL OR target_program NOT IN (SELECT public.tango_programmes_to_add_to()) THEN
    RAISE EXCEPTION 'You are not active on this programme.' USING ERRCODE = '42501';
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
  'A Tango member puts Cheetahs already in the fleet on an open programme they are active on. Changes program_id only.';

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
    RAISE EXCEPTION 'You are not active on this programme.' USING ERRCODE = '42501';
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
  'A Tango member puts drivers already on record on the roster of an open programme they are active on.';

REVOKE ALL ON FUNCTION public.tango_programmes_to_add_to() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tango_put_cheetahs_on_programme(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tango_roster_drivers(uuid, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tango_programmes_to_add_to() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tango_put_cheetahs_on_programme(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tango_roster_drivers(uuid, uuid[], uuid[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
