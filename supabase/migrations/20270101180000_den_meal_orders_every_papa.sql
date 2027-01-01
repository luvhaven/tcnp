-- November (Den): take meal orders for every Papa on the programme.
--
-- The rules on papa_meal_orders ask whether the officer can read the Papa's
-- row in papas, and November can only once he has a Nest. So the Den could not
-- order for, or see the orders of, a Papa with no Nest yet.
--
-- These policies are added beside the existing ones, which stay as they are.
-- The papas table is not opened any wider: the questions are answered by
-- functions that return only yes or no.
--   * see orders:       whoever can see the Papa for Den purposes
--                       (can_view_den_guest: Den lead, sub-leads, Den members on
--                       his programme, leadership);
--   * take and change:  Den lead and sub-leads, and Den members who may work
--                       his programme (can_work_unit_programme, e.g. floor
--                       access). Deleting is unchanged.

BEGIN;
SET LOCAL lock_timeout = '3s';

-- May the caller take this Papa's order? With a programme given, it must be the
-- Papa's own, so an order is never filed under a programme he is not on.
CREATE OR REPLACE FUNCTION public.can_take_den_order(target_papa uuid, target_program uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.papas p
    WHERE p.id = target_papa
      AND coalesce(p.is_deleted, false) = false
      AND p.program_id IS NOT NULL
      AND (target_program IS NULL OR p.program_id = target_program)
      AND (
        public.can_coordinate_unit('november_den')
        OR public.can_work_unit_programme('november_den', p.program_id)
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_take_den_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_take_den_order(uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS papa_meal_orders_den_team_select ON public.papa_meal_orders;
CREATE POLICY papa_meal_orders_den_team_select ON public.papa_meal_orders
FOR SELECT TO authenticated
USING (public.can_view_den_guest(papa_id));

DROP POLICY IF EXISTS papa_meal_orders_den_team_insert ON public.papa_meal_orders;
CREATE POLICY papa_meal_orders_den_team_insert ON public.papa_meal_orders
FOR INSERT TO authenticated
WITH CHECK (program_id IS NOT NULL AND public.can_take_den_order(papa_id, program_id));

-- USING leaves the programme out: an order taken before the Papa moved to
-- another programme can still be brought up to date.
DROP POLICY IF EXISTS papa_meal_orders_den_team_update ON public.papa_meal_orders;
CREATE POLICY papa_meal_orders_den_team_update ON public.papa_meal_orders
FOR UPDATE TO authenticated
USING (public.can_take_den_order(papa_id))
WITH CHECK (program_id IS NOT NULL AND public.can_take_den_order(papa_id, program_id));

COMMIT;
