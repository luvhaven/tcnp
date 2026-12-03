-- Scheduled-job run log stays small (2026-12-03).
--
-- Why: the database writes one row to cron.job_run_details every time a
-- scheduled job runs and never removes any. One job runs every minute, so
-- this log was already the largest object in the database (15.6 MB, 17% of
-- the data) and would keep growing for as long as the project exists.
--
-- What changes: once an hour a job removes run records older than 7 days, at
-- most 10,000 per run, so the first clean-up never holds locks for long.
-- Seven days is enough to see why a job failed.
--
-- Nothing in the app reads this log. The file on disk does not shrink after
-- the first clean-up; the freed space is reused, so it stops growing.
-- Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.prune_cron_run_history()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM cron.job_run_details
  WHERE runid IN (
    SELECT run.runid FROM cron.job_run_details run
    -- A run that never finished has no end time; its start time is used.
    WHERE coalesce(run.end_time, run.start_time) < now() - interval '7 days'
    ORDER BY run.runid
    LIMIT 10000
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_cron_run_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_cron_run_history() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'tcnp-prune-cron-run-history';
    -- About 2,700 run records are written a day; an hourly run keeps up and
    -- clears the existing backlog (74,000 records) in 8 runs.
    PERFORM cron.schedule('tcnp-prune-cron-run-history', '23 * * * *', 'SELECT public.prune_cron_run_history()');
  END IF;
END $$;

COMMIT;
