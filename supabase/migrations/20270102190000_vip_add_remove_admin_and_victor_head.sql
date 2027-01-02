-- Only an admin or the head of Victor adds people to the senior ministers'
-- access list or removes them from it.
--
-- Before, one policy ("Leadership can manage VIPs", FOR ALL) let Command, the
-- Alpha and Victor coordinators and sub-leads, and the members working a
-- programme add and remove as well. The screen already showed the buttons to
-- admins and the Victor head only; this makes the database say the same.
--
-- Editing a person's details is left as it was.
--
-- Checking people in and out is opened to every member of Victor: they are the
-- officers at the door. Those who could already record still can.
--
-- is_unit_head('victor') is true for a platform admin and for the active head
-- of Victor.

DROP POLICY IF EXISTS "Leadership can manage VIPs" ON public.theatre_vips;

DROP POLICY IF EXISTS "Admins and the Victor head add VIPs" ON public.theatre_vips;
CREATE POLICY "Admins and the Victor head add VIPs" ON public.theatre_vips
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_unit_head('victor')));

DROP POLICY IF EXISTS "Admins and the Victor head remove VIPs" ON public.theatre_vips;
CREATE POLICY "Admins and the Victor head remove VIPs" ON public.theatre_vips
  FOR DELETE TO authenticated
  USING ((SELECT public.is_unit_head('victor')));

-- The rule "Leadership can manage VIPs" had, now for edits only.
DROP POLICY IF EXISTS "Access list managers edit VIPs" ON public.theatre_vips;
CREATE POLICY "Access list managers edit VIPs" ON public.theatre_vips
  FOR UPDATE TO authenticated
  USING (
    auth.uid() IN (
      SELECT users.id FROM public.users
      WHERE users.role = ANY (ARRAY['super_admin','dev_admin','admin','captain','head_of_command']::public.user_role[])
    )
    OR public.can_coordinate_unit('alpha')
    OR public.can_coordinate_unit('victor')
    OR public.can_work_unit_programme('alpha', program_id)
    OR public.can_work_unit_programme('victor', program_id)
  )
  WITH CHECK (
    auth.uid() IN (
      SELECT users.id FROM public.users
      WHERE users.role = ANY (ARRAY['super_admin','dev_admin','admin','captain','head_of_command']::public.user_role[])
    )
    OR public.can_coordinate_unit('alpha')
    OR public.can_coordinate_unit('victor')
    OR public.can_work_unit_programme('alpha', program_id)
    OR public.can_work_unit_programme('victor', program_id)
  );

-- Check-in and check-out: every active member of Victor, as well as those who
-- could already record (the rule from 20270102170000).
DROP POLICY IF EXISTS "Access list managers record VIP attendance" ON public.theatre_vip_attendance;
DROP POLICY IF EXISTS "Victor members record VIP attendance" ON public.theatre_vip_attendance;
CREATE POLICY "Victor members record VIP attendance" ON public.theatre_vip_attendance
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_active_member())
    AND (
      public.is_unit_member('victor')
      OR auth.uid() IN (
        SELECT users.id FROM public.users
        WHERE users.role = ANY (ARRAY['super_admin','dev_admin','admin','captain','head_of_command']::public.user_role[])
      )
      OR public.can_coordinate_unit('alpha')
      OR public.can_coordinate_unit('victor')
      OR public.can_work_unit_programme('alpha', program_id)
      OR public.can_work_unit_programme('victor', program_id)
    )
  );
