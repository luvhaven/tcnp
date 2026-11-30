-- Read receipts out of chat_messages, cheaper unread counts, and fewer tables
-- in the realtime feed (2026-11-30).
--
-- Why: on 2026-11-29 the live database stalled for seven hours. For a 10-day
-- programme with ~50 officers online, realtime alone was projected at 18-30
-- million messages (Pro includes 5 million; with the spend cap on, realtime is
-- cut off when the quota runs out):
--   * Each read receipt rewrote chat_messages.read_by, and Supabase sends that
--     UPDATE to every app viewing the room, once per reader per message.
--   * Every location upload and every presence heartbeat went through the
--     realtime feed too.
-- The unread badge also counted through row-level security, which checks room
-- access once per message, so it slowed down as messages piled up.
--
-- What changes:
--   1. chat_message_reads holds one row per reader per message. It is not in
--      the realtime publication, so marking a message read sends nothing live.
--      Existing read_by values are copied in; the column stays for apps still
--      running older code but is no longer written.
--   2. mark_chat_messages_read / mark_messages_as_read write the new table.
--   3. mark_chat_room_read(room) marks a whole room read in one call.
--   4. get_chat_message_reads(ids) returns who read the visible messages,
--      checking room access once per room.
--   5. get_unread_message_count(uuid) counts unread messages per room and
--      checks access once per room, not once per message.
--   6. users and user_locations leave the realtime publication. The app no
--      longer subscribes to either (the live map polls; the location-sharing
--      switch is re-checked on a timer and on focus).
--   7. Retired location rows older than 24 hours are pruned every 10 minutes,
--      and a partial index keeps each upload from scanning old history.
--
-- Safe to re-run. Apply at a quiet time, not during a programme.

BEGIN;

-- ─── 1. Read receipts table ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chat_message_reads (
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_message_reads_user_idx ON public.chat_message_reads (user_id);

-- Only the functions below (SECURITY DEFINER) touch this table.
ALTER TABLE public.chat_message_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_message_reads FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.chat_message_reads TO service_role;

COMMENT ON TABLE public.chat_message_reads IS
  'Who has read which chat message. Replaces chat_messages.read_by so marking read sends no realtime event to the room.';

-- Copy existing receipts. Ids that are not current users are skipped.
INSERT INTO public.chat_message_reads (message_id, user_id)
SELECT message.id, reader.id
FROM public.chat_messages message
CROSS JOIN LATERAL jsonb_array_elements_text(
  CASE WHEN jsonb_typeof(message.read_by) = 'array' THEN message.read_by ELSE '[]'::jsonb END
) AS receipt(value)
JOIN public.users reader ON reader.id::text = receipt.value
ON CONFLICT DO NOTHING;

-- ─── 2. Marking messages read ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mark_chat_messages_read(message_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'An active account is required' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(message_ids, 1), 0) > 100 THEN
    RAISE EXCEPTION 'Mark at most 100 messages at once' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.chat_message_reads (message_id, user_id)
  SELECT message.id, auth.uid()
  FROM public.chat_messages message
  WHERE message.id = ANY(message_ids)
    AND public.can_access_chat_message(message.id)
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_messages_as_read(p_user_id uuid, p_program_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'You can only mark messages read for yourself' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.chat_message_reads (message_id, user_id)
  SELECT message.id, auth.uid()
  FROM public.chat_messages message
  WHERE message.program_id = p_program_id
    AND public.can_access_chat_message(message.id)
  ON CONFLICT DO NOTHING;
END;
$$;

-- ─── 3. Mark a whole room read (opening a room clears its badge) ───────────
CREATE OR REPLACE FUNCTION public.mark_chat_room_read(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE marked integer;
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'An active account is required' USING ERRCODE = '42501';
  END IF;
  -- Room access is checked once here instead of once per message.
  IF NOT public.can_access_chat_room(target_program_id, target_papa_id, target_team) THEN
    RAISE EXCEPTION 'You do not have access to this chat room' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.chat_message_reads (message_id, user_id)
  SELECT message.id, auth.uid()
  FROM public.chat_messages message
  WHERE message.program_id IS NOT DISTINCT FROM target_program_id
    AND message.papa_id IS NOT DISTINCT FROM target_papa_id
    AND message.team IS NOT DISTINCT FROM target_team
    AND message.sender_id IS DISTINCT FROM auth.uid()
    AND message.deleted_at IS NULL
    AND coalesce(message.is_archived, false) = false
    AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? auth.uid()::text)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS marked = ROW_COUNT;
  RETURN marked;
END;
$$;

-- ─── 4. Who read the messages on screen ─────────────────────────────────────
-- Mirrors chat_message_visibility_guard; room access is checked once per room.
CREATE OR REPLACE FUNCTION public.get_chat_message_reads(message_ids uuid[])
RETURNS TABLE (message_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH visible AS (
    SELECT message.id, message.program_id, message.papa_id, message.team
    FROM public.chat_messages message
    WHERE message.id = ANY(message_ids)
      AND (
        public.is_platform_admin()
        OR (
          message.deleted_at IS NULL AND coalesce(message.is_archived, false) = false
          AND (
            coalesce(message.is_private, false) = false
            OR message.sender_id = auth.uid()
            OR coalesce(message.mentions, '[]'::jsonb) ? auth.uid()::text
          )
        )
      )
  ),
  rooms AS (
    SELECT DISTINCT visible.program_id, visible.papa_id, visible.team FROM visible
  ),
  allowed AS (
    SELECT rooms.* FROM rooms
    WHERE public.can_access_chat_room(rooms.program_id, rooms.papa_id, rooms.team)
  )
  SELECT receipt.message_id, receipt.user_id
  FROM visible
  JOIN allowed
    ON allowed.program_id IS NOT DISTINCT FROM visible.program_id
   AND allowed.papa_id IS NOT DISTINCT FROM visible.papa_id
   AND allowed.team IS NOT DISTINCT FROM visible.team
  JOIN public.chat_message_reads receipt ON receipt.message_id = visible.id
  WHERE public.is_active_member()
    AND coalesce(array_length(message_ids, 1), 0) <= 200;
$$;

-- ─── 5. Unread badge ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_unread_message_count(user_uuid uuid)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF user_uuid IS DISTINCT FROM auth.uid() OR NOT public.is_active_member() THEN
    RETURN 0;
  END IF;
  RETURN coalesce((
    SELECT sum(grouped.unread)::integer FROM (
      SELECT message.program_id, message.papa_id, message.team, count(*) AS unread
      FROM public.chat_messages message
      WHERE message.deleted_at IS NULL
        AND coalesce(message.is_archived, false) = false
        AND message.sender_id IS DISTINCT FROM user_uuid
        AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? user_uuid::text)
        AND NOT EXISTS (
          SELECT 1 FROM public.chat_message_reads receipt
          WHERE receipt.message_id = message.id AND receipt.user_id = user_uuid
        )
      GROUP BY message.program_id, message.papa_id, message.team
    ) grouped
    WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team)
  ), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_chat_messages_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_messages_read(uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_messages_as_read(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_messages_as_read(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_chat_room_read(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_room_read(uuid, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_chat_message_reads(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_message_reads(uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_unread_message_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_message_count(uuid) TO authenticated, service_role;

-- ─── 6. Smaller realtime feed ───────────────────────────────────────────────
-- Every presence heartbeat updates users and every location upload updates
-- user_locations. No current screen listens to either table live.
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['users', 'user_locations'] LOOP
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = target
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', target);
    END IF;
  END LOOP;
END $$;

-- ─── 7. Location history stays small ────────────────────────────────────────
-- Every upload retires the officer's previous row and inserts a new one, and
-- nothing ever removed retired rows: 50 officers sharing for a 10-day
-- programme could add over a million. Retiring the previous row scanned all
-- of that officer's history, so uploads slowed as it grew.
-- Readers need only current rows (the live map) or the last 12 hours (silent
-- duty officer alerts), so retired rows older than 24 hours are removed.
CREATE INDEX IF NOT EXISTS user_locations_active_user_idx
  ON public.user_locations (user_id, updated_at DESC) WHERE is_active;

CREATE OR REPLACE FUNCTION public.prune_location_history()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE removed integer;
BEGIN
  -- Batched so a long backlog never holds locks for long.
  DELETE FROM public.user_locations
  WHERE ctid IN (
    SELECT ctid FROM public.user_locations
    WHERE is_active = false AND updated_at < now() - interval '24 hours'
    LIMIT 10000
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;
REVOKE ALL ON FUNCTION public.prune_location_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_location_history() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'tcnp-prune-location-history';
    -- Up to 60,000 rows an hour; a busy programme adds at most ~18,000.
    PERFORM cron.schedule('tcnp-prune-location-history', '*/10 * * * *', 'SELECT public.prune_location_history()');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
