-- The default programme: the one every programme picker opens on.
--
-- With two programmes running at once (WOFBEC and WOFBEC Teens), each screen
-- opened on whichever came first in its own list. Now an admin says which
-- programme is the default, and every screen opens on it while it is running.
-- With no default set, or once it has ended, screens choose as they did before.
--
-- One row, in its own table: nothing is added to programs and none of its
-- policies or triggers change.

CREATE TABLE IF NOT EXISTS public.default_programme (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL,
  set_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.default_programme (singleton) VALUES (true) ON CONFLICT DO NOTHING;

ALTER TABLE public.default_programme ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.default_programme FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.default_programme TO authenticated;
GRANT ALL ON public.default_programme TO service_role;

-- Every active officer reads it. It is written only through the function below.
DROP POLICY IF EXISTS "Active officers read the default programme" ON public.default_programme;
CREATE POLICY "Active officers read the default programme" ON public.default_programme
  FOR SELECT TO authenticated
  USING ((SELECT public.is_active_member()));

-- An admin chooses the default; null clears it.
CREATE OR REPLACE FUNCTION public.set_default_programme(target_program uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Only an admin can choose the default programme.' USING ERRCODE = '42501';
  END IF;
  IF target_program IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.programs WHERE id = target_program) THEN
    RAISE EXCEPTION 'That programme no longer exists.' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.default_programme
  SET program_id = target_program, set_by = auth.uid(), set_at = now()
  WHERE singleton;
  RETURN target_program;
END;
$$;

REVOKE ALL ON FUNCTION public.set_default_programme(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_default_programme(uuid) TO authenticated, service_role;
