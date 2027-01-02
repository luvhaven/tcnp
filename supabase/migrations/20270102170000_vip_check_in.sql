-- Check-in and check-out on the senior ministers' access list.
--
-- Every check-in and every check-out is one row here, and rows are never
-- changed or removed by the app: this is the daily record. Whether someone is
-- in right now is the last row for them today (the day in Lagos), so the list
-- starts each day with everyone out and nothing has to run at midnight.
--
-- The row keeps the person's name and the officer's name as they were, so the
-- record still reads properly after a person is taken off the list or an
-- officer's account is removed.

CREATE TABLE IF NOT EXISTS public.theatre_vip_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vip_id uuid REFERENCES public.theatre_vips(id) ON DELETE SET NULL,
  vip_name text NOT NULL DEFAULT '',
  program_id uuid REFERENCES public.programs(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('in', 'out')),
  day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Lagos')::date),
  done_at timestamptz NOT NULL DEFAULT now(),
  done_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  done_by_name text
);

CREATE INDEX IF NOT EXISTS theatre_vip_attendance_programme_day_idx
  ON public.theatre_vip_attendance (program_id, day, done_at DESC);
CREATE INDEX IF NOT EXISTS theatre_vip_attendance_vip_idx
  ON public.theatre_vip_attendance (vip_id, done_at DESC);

-- The officer sends who and whether in or out. Everything else is filled in
-- here, so the time, the day, the programme and the officer cannot be made up.
CREATE OR REPLACE FUNCTION public.stamp_vip_attendance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person record;
BEGIN
  SELECT full_name, program_id INTO person FROM public.theatre_vips WHERE id = NEW.vip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This person is no longer on the access list.' USING ERRCODE = 'P0002';
  END IF;
  IF person.program_id IS NULL THEN
    RAISE EXCEPTION 'Add this person to a programme before checking them in.' USING ERRCODE = '23514';
  END IF;
  NEW.vip_name := person.full_name;
  NEW.program_id := person.program_id;
  IF auth.uid() IS NOT NULL THEN
    NEW.done_by := auth.uid();
    NEW.done_by_name := (SELECT full_name FROM public.users WHERE id = auth.uid());
    NEW.done_at := now();
    NEW.day := (now() AT TIME ZONE 'Africa/Lagos')::date;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.stamp_vip_attendance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS theatre_vip_attendance_stamp ON public.theatre_vip_attendance;
CREATE TRIGGER theatre_vip_attendance_stamp
  BEFORE INSERT ON public.theatre_vip_attendance
  FOR EACH ROW EXECUTE FUNCTION public.stamp_vip_attendance();

ALTER TABLE public.theatre_vip_attendance ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.theatre_vip_attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.theatre_vip_attendance TO authenticated;
GRANT ALL ON public.theatre_vip_attendance TO service_role;

-- Read: every active officer, as for the access list itself.
DROP POLICY IF EXISTS "Active officers read VIP attendance" ON public.theatre_vip_attendance;
CREATE POLICY "Active officers read VIP attendance" ON public.theatre_vip_attendance
  FOR SELECT TO authenticated
  USING ((SELECT public.is_active_member()));

-- Check in or out: whoever may manage the access list (the same rule as
-- "Leadership can manage VIPs" on theatre_vips). No policy for UPDATE or
-- DELETE: the record stays as it was written.
DROP POLICY IF EXISTS "Access list managers record VIP attendance" ON public.theatre_vip_attendance;
CREATE POLICY "Access list managers record VIP attendance" ON public.theatre_vip_attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_active_member())
    AND (
      auth.uid() IN (
        SELECT users.id FROM public.users
        WHERE users.role = ANY (ARRAY['super_admin','dev_admin','admin','captain','head_of_command']::public.user_role[])
      )
      OR public.can_coordinate_unit('alpha')
      OR public.can_coordinate_unit('victor')
      OR public.can_work_unit_programme('alpha', program_id)
      OR public.can_work_unit_programme('victor', program_id)
    )
  );

COMMENT ON TABLE public.theatre_vip_attendance IS
  'One row per check-in or check-out on the senior ministers'' access list. Never updated or deleted by the app.';
