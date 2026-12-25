-- papas_basic says who is a music minister (2026-12-25).
--
-- Most officers cannot read the papas table; papas_basic is the name-and-title
-- view they read instead. Two screens need to know that a Papa is a music
-- minister and only have this view: My Operations (a duty officer is not asked
-- for his slides) and the programme schedule (he is not offered as a speaker).
--
-- The view is the one in 20261213120000_platform_controls_and_test_mode.sql
-- with one column added at the end. CREATE OR REPLACE keeps its owner, its
-- grants and everything that reads it. No record is changed.
--
-- Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW public.papas_basic
WITH (security_invoker = false) AS
SELECT id, full_name, title, profile_photo_url, program_id, is_music_minister
FROM public.papas
WHERE is_deleted IS NOT TRUE
  AND CASE (SELECT public.test_scope()) WHEN 'both' THEN true WHEN 'test' THEN is_test ELSE NOT is_test END;

NOTIFY pgrst, 'reload schema';

COMMIT;
