-- An officer's own profile edit cannot change the fields an administrator
-- manages. Email joins role, unit, team and title in that list: it belongs to
-- the sign-in account and is changed on the admin screen, which updates both.
--
-- Same function as 20260901093000 with one added condition. The admin routes
-- use the service role, so auth.uid() is null there and they are unaffected.
CREATE OR REPLACE FUNCTION public.guard_user_self_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() = OLD.id THEN
    IF NEW.role IS DISTINCT FROM OLD.role
      OR NEW.oscar IS DISTINCT FROM OLD.oscar
      OR NEW.unit IS DISTINCT FROM OLD.unit
      OR NEW.team IS DISTINCT FROM OLD.team
      OR NEW.email IS DISTINCT FROM OLD.email
      OR NEW.activation_status IS DISTINCT FROM OLD.activation_status
      OR NEW.is_active IS DISTINCT FROM OLD.is_active
      OR NEW.current_title_id IS DISTINCT FROM OLD.current_title_id
      OR (coalesce(NEW.is_team_head, false) = true AND coalesce(OLD.is_team_head, false) = false)
    THEN
      RAISE EXCEPTION 'Privileged account fields must be changed by an authorized administrator or Head of Unit';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
