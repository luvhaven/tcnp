-- A post-op report can be saved and finished later (2026-12-31).
--
-- A Duty Officer may save the report as often as needed, and sends it once.
-- What is saved but not sent lives in a table of its own, so After-Op Reports,
-- its export and the activity counts only ever hold reports that were sent.
--
-- One draft for each officer and Papa, like the report itself; a journey with
-- no Papa has its own. Nobody reads or writes the table directly: the app's
-- /api/post-op-report checks who is asking.
--
-- A sent report is final, so the app's own sign-ins lose the right to change or
-- remove one. Nothing in the app does either.
--
-- Adds one table and changes no data. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.do_feedback_drafts (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- 'papa:<id>', or 'journey:<id>' for a journey with no Papa.
  report_key text NOT NULL,
  papa_id uuid REFERENCES public.papas(id) ON DELETE CASCADE,
  journey_id uuid REFERENCES public.journeys(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, report_key),
  CONSTRAINT do_feedback_drafts_one_subject CHECK (num_nonnulls(papa_id, journey_id) = 1)
);
CREATE INDEX IF NOT EXISTS do_feedback_drafts_papa_idx ON public.do_feedback_drafts(papa_id);
CREATE INDEX IF NOT EXISTS do_feedback_drafts_journey_idx ON public.do_feedback_drafts(journey_id);
COMMENT ON TABLE public.do_feedback_drafts IS
  'Post-op reports saved but not sent. Private to the officer; read and written only through /api/post-op-report.';

ALTER TABLE public.do_feedback_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.do_feedback_drafts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.do_feedback_drafts TO service_role;

REVOKE UPDATE, DELETE ON public.do_feedback_forms FROM PUBLIC, anon, authenticated;

COMMIT;
