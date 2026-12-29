-- Officers type their own names, some in capitals and some in small letters.
-- Whatever is typed, "ABIOLA OYENIRAN" and "abiola oyeniran" are kept as
-- "Abiola Oyeniran". It is done here because the profile page, signup and the
-- admin pages all save names, and every screen, message and report reads them.

CREATE OR REPLACE FUNCTION public.tidy_person_name(p_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE STRICT
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_name text := btrim(regexp_replace(p_name, '\s+', ' ', 'g'));
  v_mixed boolean := v_name <> upper(v_name) AND v_name <> lower(v_name);
  v_out text := '';
  v_part text;
  v_before text := '';  -- the word before the last mark
  v_mark text := ' ';   -- what stands between it and this word
BEGIN
  FOR v_part IN SELECT m[1] FROM regexp_matches(v_name, '([^\s''’.,()/&-]+|[\s''’.,()/&-]+)', 'g') AS m LOOP
    IF v_part ~ '^[\s''’.,()/&-]+$' THEN
      v_out := v_out || v_part;
      v_mark := v_part;
      CONTINUE;
    END IF;

    IF v_mark IN ('''', '’') AND length(v_before) > 1 THEN
      -- Ma'aruf and Sa'adatu, but O'Brien and D'Souza
      v_out := v_out || lower(v_part);
    ELSIF v_part IN ('II', 'III', 'IV') THEN
      v_out := v_out || v_part;
    ELSIF v_mixed AND length(v_part) = 2 AND v_part = upper(v_part) AND strpos(' ' || v_name || ' ', ' ' || v_part || ' ') > 0 THEN
      -- Initials in a name that is otherwise written properly: TJ Bello
      v_out := v_out || v_part;
    ELSIF left(v_part, 1) = upper(left(v_part, 1)) AND v_part <> upper(v_part)
      AND NOT EXISTS (
        SELECT 1 FROM generate_series(2, length(v_part)) AS i
        WHERE substr(v_part, i, 1) <> lower(substr(v_part, i, 1))
          AND (i = 2 OR i = length(v_part) OR substr(v_part, i + 1, 1) <> lower(substr(v_part, i + 1, 1)))
      ) THEN
      -- Already written with care: Abiola, McDonald, OluwaTosin
      v_out := v_out || v_part;
    ELSE
      v_out := v_out || upper(left(v_part, 1)) || lower(substr(v_part, 2));
    END IF;
    v_before := v_part;
  END LOOP;
  RETURN v_out;
END;
$$;

-- Officers save their own profile, so the rule has to run as them.
GRANT EXECUTE ON FUNCTION public.tidy_person_name(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.users_tidy_full_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  NEW.full_name := public.tidy_person_name(NEW.full_name);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.users_tidy_full_name() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS users_tidy_full_name ON public.users;
CREATE TRIGGER users_tidy_full_name
  BEFORE INSERT OR UPDATE OF full_name ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_tidy_full_name();

-- The names already there. Only the ones that change are touched.
UPDATE public.users
SET full_name = public.tidy_person_name(full_name)
WHERE full_name IS DISTINCT FROM public.tidy_person_name(full_name);
