-- A Cheetah can say which Papa it carries (2027-01-01).
--
-- cheetahs.papa_id is optional and is chosen in the Cheetah form after the
-- programme. The pickers show that Papa's last name beside the call sign, read
-- from papas_basic, so correcting a Papa's name corrects it everywhere.
--
-- A car shared by all the music ministers has no one Papa. For that,
-- cheetahs.music_ministers_program_id holds the Cheetah's own programme. It is
-- the programme and not a yes/no, so a stale choice cannot follow the car to its
-- next programme. It has no foreign key on purpose: a second link from cheetahs
-- to programs would make the app's "cheetahs with programs(name)" reads
-- ambiguous. The trigger below keeps it right, deletions included.
--
-- Both are only ever about the Cheetah's own programme. When a Cheetah moves to
-- another programme, by any route, they are cleared.
--
-- Nothing existing changes: the columns start empty and no policy is touched.
-- Both tables are small; the migration gives up after 3 seconds rather than
-- make officers wait. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.cheetahs
  ADD COLUMN IF NOT EXISTS papa_id uuid REFERENCES public.papas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS music_ministers_program_id uuid;

ALTER TABLE public.cheetahs DROP CONSTRAINT IF EXISTS cheetahs_papa_or_music_ministers;
ALTER TABLE public.cheetahs ADD CONSTRAINT cheetahs_papa_or_music_ministers
  CHECK (papa_id IS NULL OR music_ministers_program_id IS NULL);

COMMENT ON COLUMN public.cheetahs.papa_id IS
  'The Papa this Cheetah carries on its programme. Cleared when the Cheetah changes programme.';
COMMENT ON COLUMN public.cheetahs.music_ministers_program_id IS
  'Equal to program_id while this Cheetah carries all of that programme''s music ministers, otherwise empty.';

-- SECURITY DEFINER: Tango officers cannot read every row of papas.
CREATE OR REPLACE FUNCTION public.cheetah_papa_on_programme()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  papa_programme uuid;
BEGIN
  IF NEW.music_ministers_program_id IS DISTINCT FROM NEW.program_id THEN
    NEW.music_ministers_program_id := NULL;
  END IF;
  IF NEW.papa_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT papa.program_id INTO papa_programme FROM public.papas papa WHERE papa.id = NEW.papa_id;
  IF papa_programme = NEW.program_id THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.papa_id = OLD.papa_id THEN
    NEW.papa_id := NULL;
    RETURN NEW;
  END IF;
  -- The Tango page shows a message with this hint to the officer as it is.
  RAISE EXCEPTION 'That Papa is not on this Cheetah''s programme.' USING ERRCODE = '23514', HINT = 'tango_driver_guard';
END;
$$;

REVOKE ALL ON FUNCTION public.cheetah_papa_on_programme() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cheetahs_papa_on_programme ON public.cheetahs;
CREATE TRIGGER cheetahs_papa_on_programme
BEFORE INSERT OR UPDATE OF papa_id, music_ministers_program_id, program_id ON public.cheetahs
FOR EACH ROW EXECUTE FUNCTION public.cheetah_papa_on_programme();

NOTIFY pgrst, 'reload schema';

COMMIT;
