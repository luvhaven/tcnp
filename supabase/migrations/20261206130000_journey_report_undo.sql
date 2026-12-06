-- Undo corrects one specific report, and only while it still stands.
--
-- Undo used to write the previous status straight onto the journey, scoped
-- only by the journey id. If another duty officer reported in the seconds
-- before Undo was tapped, Undo overwrote their newer checkpoint, and the
-- correction left no trace on the timeline.
--
-- undo_journey_report(report_id) now:
--   * corrects only that report, sent by the caller (or Command), within
--     five minutes;
--   * refuses if anything has moved the journey since, naming the newer
--     report, its sender and time, so the officer can see why;
--   * puts back the status recorded with the report (journey_events.metadata
--     previous_status, written by report_journey_call_sign);
--   * marks the report undone on the timeline (undone_at, undone_by,
--     restored_status) instead of deleting it;
--   * is safe to repeat: undoing an already undone report returns the same
--     result.
-- Broken Arrow and traffic broadcasts cannot be undone this way.
--
-- Depends on 20261206120000_journey_report_receipts.sql. One request per Undo;
-- no new columns or indexes. Idempotent.
BEGIN;

CREATE OR REPLACE FUNCTION public.undo_journey_report(p_report_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller uuid := auth.uid();
  is_command boolean;
  report record;
  journey public.journeys%ROWTYPE;
  newer record;
  restored text;
BEGIN
  IF caller IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Sign in with an active account to undo a report' USING ERRCODE = '42501';
  END IF;
  IF p_report_id IS NULL THEN
    RAISE EXCEPTION 'Which report?' USING ERRCODE = '22023';
  END IF;

  SELECT e.id, e.journey_id, e.event_type::text AS event_type, e.triggered_by, e.created_at, coalesce(e.metadata, '{}'::jsonb) AS metadata
    INTO report FROM public.journey_events e WHERE e.report_id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That report was not found' USING ERRCODE = 'P0002';
  END IF;

  is_command := public.has_any_role(ARRAY['super_admin','dev_admin','admin','captain','vice_captain','head_of_command','head_of_operations','command','hod','hop']::text[]);
  IF NOT (
    (report.triggered_by = caller AND public.can_confirm_do_duty(report.journey_id))
    OR is_command
  ) THEN
    RAISE EXCEPTION 'Only the officer who sent this report, or Command, can undo it' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO journey FROM public.journeys WHERE id = report.journey_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This journey no longer exists' USING ERRCODE = 'P0002';
  END IF;

  -- Already undone: the same answer again.
  IF report.metadata ? 'undone_at' THEN
    RETURN jsonb_build_object(
      'report_id', p_report_id, 'journey_id', report.journey_id,
      'status', journey.status::text, 'restored_status', report.metadata ->> 'restored_status',
      'undone_at', report.metadata ->> 'undone_at', 'duplicate', true
    );
  END IF;

  IF report.event_type IN ('Broken Arrow', 'Blue Cocktail', 'Red Cocktail', 'Re-order') THEN
    RAISE EXCEPTION 'Broken Arrow and traffic reports cannot be undone' USING ERRCODE = '23514';
  END IF;
  IF coalesce((report.metadata ->> 'status_changed')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'This report did not change the journey, so there is nothing to undo' USING ERRCODE = '23514';
  END IF;
  restored := report.metadata ->> 'previous_status';
  IF restored IS NULL THEN
    RAISE EXCEPTION 'The status before this report is not known, so it cannot be undone' USING ERRCODE = '23514';
  END IF;
  IF report.created_at < now() - interval '5 minutes' THEN
    RAISE EXCEPTION 'Undo is only possible within five minutes of the report' USING ERRCODE = '23514';
  END IF;
  IF journey.status::text IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'This journey is already closed' USING ERRCODE = '23514';
  END IF;

  -- Still the latest word on this journey? A newer report that moved it, or
  -- any status change after this one (return escort, Command's edit), wins.
  SELECT e.event_type::text AS event_type, e.created_at, u.full_name
    INTO newer
    FROM public.journey_events e LEFT JOIN public.users u ON u.id = e.triggered_by
    WHERE e.journey_id = report.journey_id AND e.created_at > report.created_at AND e.id <> report.id
      AND coalesce((e.metadata ->> 'status_changed')::boolean, false)
      AND NOT coalesce(e.metadata, '{}'::jsonb) ? 'undone_at'
    ORDER BY e.created_at DESC LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION '% was reported after this by % at %, so this report can no longer be undone',
      newer.event_type, coalesce(newer.full_name, 'another officer'), to_char(newer.created_at AT TIME ZONE 'Africa/Lagos', 'HH24:MI')
      USING ERRCODE = '40001';
  END IF;
  IF journey.status_updated_at IS NOT NULL AND journey.status_updated_at > report.created_at + interval '1 second' THEN
    RAISE EXCEPTION 'The journey has changed since this report, so it can no longer be undone' USING ERRCODE = '40001';
  END IF;

  UPDATE public.journeys
    SET status = restored::public.journey_status, status_updated_at = now(), updated_at = now()
    WHERE id = report.journey_id
    RETURNING * INTO journey;

  UPDATE public.journey_events
    SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'undone_at', now(), 'undone_by', caller, 'restored_status', restored)
    WHERE id = report.id;

  RETURN jsonb_build_object(
    'report_id', p_report_id, 'journey_id', report.journey_id,
    'status', journey.status::text, 'restored_status', restored,
    'undone_at', now(), 'duplicate', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.undo_journey_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_journey_report(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.undo_journey_report(uuid)
  IS 'Undoes one call-sign report while it is still the latest change to its journey; marks it undone on the timeline.';

NOTIFY pgrst, 'reload schema';
COMMIT;
