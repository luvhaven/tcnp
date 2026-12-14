-- Stale "online" flags are cleared once a day (2026-12-13).
--
-- Why: an open app sets users.is_online = true and refreshes last_seen every
-- minute. Signing out clears the flag; closing the app does not. On
-- 2026-12-13, 70 officers carried the flag and 3 were really online; the
-- oldest had not been seen since March.
--
-- The app is not affected: every screen only counts an officer as online when
-- last_seen is within three minutes (lib/presence.ts). This keeps the stored
-- flag honest for anything that reads it directly (reports, queries).
--
-- What changes: once a day a job sets is_online = false for every officer not
-- seen for 10 minutes. An officer who is really online sets the flag again at
-- the next heartbeat, so a wrong clear heals within a minute. last_seen is
-- not touched, and online/last-seen changes are not written to the audit log.
-- Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.clear_stale_online_flags()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE cleared integer;
BEGIN
  UPDATE public.users
  SET is_online = false
  WHERE is_online
    AND (last_seen IS NULL OR last_seen < now() - interval '10 minutes');
  GET DIAGNOSTICS cleared = ROW_COUNT;
  RETURN cleared;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_stale_online_flags() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_stale_online_flags() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'tcnp-clear-stale-online-flags';
    -- 03:17 UTC (04:17 in Lagos): the quietest hour, and off the minute marks
    -- the other jobs use.
    PERFORM cron.schedule('tcnp-clear-stale-online-flags', '17 3 * * *', 'SELECT public.clear_stale_online_flags()');
  END IF;
END $$;

COMMIT;
