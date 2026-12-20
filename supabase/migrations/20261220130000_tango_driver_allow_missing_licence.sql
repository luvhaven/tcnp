-- Tango drivers: a driver with no licence on record may be assigned again.
--
-- 20261116193000_tango_drivers.sql made "no driving licence on record" a hard
-- block in tango_driver_blocker(), which every driver guard calls: the
-- programme roster (guard_tango_driver_assignment), journey allocations
-- (tango_journey_cheetah_driver, including the Cheetah default-driver copy)
-- and the vehicle default driver (tango_cheetah_default_driver).
--
-- The drivers this operation has to use have no licence on record, so that
-- branch is dropped here. Everything else the guard checks is unchanged:
--   * suspended and inactive drivers still cannot be assigned;
--   * a licence that IS on record must still be in date, and must still run to
--     the end of the assignment.
-- The roster still reports licence_state 'missing' and the panel still shows
-- "No licence on record", so the gap stays visible; it just no longer blocks.
--
-- To put the block back, restore the
--   WHEN licence.driver_id IS NULL THEN ... 'has no driving licence on record.'
-- branch below. No other object needs changing.

CREATE OR REPLACE FUNCTION public.tango_driver_blocker(target_driver uuid, needed_until date)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH today AS (SELECT (now() AT TIME ZONE 'Africa/Lagos')::date AS d)
  SELECT CASE
    WHEN driver.id IS NULL THEN 'That driver no longer exists.'
    WHEN driver.status = 'suspended' THEN driver.full_name || ' is suspended and cannot be assigned.'
    WHEN driver.status = 'inactive' THEN driver.full_name || ' is inactive and cannot be assigned.'
    WHEN licence.expires_on < today.d THEN
      driver.full_name || '''s driving licence expired on ' || to_char(licence.expires_on, 'DD Mon YYYY') || '.'
    WHEN licence.expires_on < greatest(today.d, coalesce(needed_until, today.d)) THEN
      driver.full_name || '''s driving licence expires on ' || to_char(licence.expires_on, 'DD Mon YYYY')
        || ', before this assignment ends.'
  END
  FROM today
  LEFT JOIN public.tango_drivers driver ON driver.id = target_driver
  LEFT JOIN public.tango_driver_licences licence ON licence.driver_id = driver.id;
$$;

REVOKE ALL ON FUNCTION public.tango_driver_blocker(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tango_driver_blocker(uuid, date) TO service_role;
