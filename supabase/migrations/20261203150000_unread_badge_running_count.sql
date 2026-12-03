-- Unread chat badge: a running count per officer (2026-12-03).
--
-- Why: get_unread_message_count read every chat message of the last 7 days
-- on every call: 6 ms with about 1,200 messages, 14 ms with about 1,900, and
-- it is called after every read and once a minute by every open app. A busy
-- 10-12 day programme could reach tens of thousands of messages in 7 days,
-- which would bring back the slowdown the 50-officer load test found.
--
-- What changes:
--   1. chat_unread_cache keeps, per officer, the unread count up to a moment
--      one minute before it was last worked out.
--   2. get_unread_message_count returns that count plus the unread messages
--      that arrived since, so a normal call reads a few minutes of messages
--      and not the whole week. The full 7-day count runs at most once every
--      5 minutes per officer, and straight away after the officer reads a
--      message older than the stored moment (opening a room with a backlog).
--   3. The three mark-read functions flag the stored count for a recount
--      when they mark such an older message.
--
-- Same answers as before at every full count. In between, a change that
-- nobody read their way into (a moderator deleting an old unread message, an
-- officer being added to or removed from a room) reaches the badge at the
-- next full count, at most 5 minutes later, where it used to take up to a
-- minute.
--
-- No app change is needed: every function keeps its name, arguments and
-- result. Safe to re-run. Apply at a quiet time, not during a programme.

BEGIN;

-- ─── 1. The stored count ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chat_unread_cache (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  -- Unread messages created at or before this moment are in base_count.
  counted_through timestamptz NOT NULL,
  base_count integer NOT NULL DEFAULT 0 CHECK (base_count >= 0),
  -- '-infinity' means: work it out again on the next call.
  computed_at timestamptz NOT NULL
);

-- Only the functions below (SECURITY DEFINER) touch this table.
ALTER TABLE public.chat_unread_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_unread_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.chat_unread_cache TO service_role;

COMMENT ON TABLE public.chat_unread_cache IS
  'Per officer: unread chat messages up to counted_through, so the badge only reads messages newer than that. Rebuilt at most every 5 minutes and after an older message is read.';

-- One officer's mark-read and full count never overlap, so a full count can
-- never store a number that misses a read still in progress. Held until the
-- transaction ends; other officers are not affected.
CREATE OR REPLACE FUNCTION public.lock_chat_unread_cache(reader uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('tcnp.chat_unread:' || reader::text, 0));
$$;

-- Called after receipts were written: if any of those messages is already in
-- the stored count, the stored count is out of date.
CREATE OR REPLACE FUNCTION public.settle_chat_unread_cache(reader uuid, read_message_ids uuid[])
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE public.chat_unread_cache cache
  SET computed_at = '-infinity'
  WHERE cache.user_id = reader
    AND cache.computed_at > '-infinity'
    AND EXISTS (
      SELECT 1 FROM public.chat_messages message
      WHERE message.id = ANY(read_message_ids)
        AND message.created_at <= cache.counted_through
        AND message.sender_id IS DISTINCT FROM reader
    );
$$;

REVOKE ALL ON FUNCTION public.lock_chat_unread_cache(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_chat_unread_cache(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.settle_chat_unread_cache(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_chat_unread_cache(uuid, uuid[]) TO service_role;

-- ─── 2. Unread badge ────────────────────────────────────────────────────────
-- VOLATILE because it stores the count. The app calls it with POST, which
-- runs it in a writable transaction; a read-only caller still gets the right
-- number, worked out in full and not stored.
CREATE OR REPLACE FUNCTION public.get_unread_message_count(user_uuid uuid)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  read_only boolean := coalesce(current_setting('transaction_read_only', true), 'off') = 'on';
  unread_total integer;
  counted_to timestamptz;
  older_total integer;
  newer_total integer;
BEGIN
  IF user_uuid IS DISTINCT FROM auth.uid() OR NOT public.is_active_member() THEN
    RETURN 0;
  END IF;

  FOR attempt IN 1..2 LOOP
    -- The usual call: the stored count plus what arrived after it, read in
    -- one statement so both halves see the same moment.
    SELECT cache.base_count + coalesce((
      SELECT sum(grouped.unread)::integer FROM (
        SELECT message.program_id, message.papa_id, message.team, count(*) AS unread
        FROM public.chat_messages message
        WHERE message.created_at > cache.counted_through
          AND message.deleted_at IS NULL
          AND coalesce(message.is_archived, false) = false
          AND message.sender_id IS DISTINCT FROM user_uuid
          AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? user_uuid::text)
          AND NOT EXISTS (
            SELECT 1 FROM public.chat_message_reads receipt
            WHERE receipt.message_id = message.id AND receipt.user_id = user_uuid
          )
        GROUP BY message.program_id, message.papa_id, message.team
        -- Keeps the room check below on the grouped rows: one check per room.
        OFFSET 0
      ) grouped
      WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team)
    ), 0)
    INTO unread_total
    FROM public.chat_unread_cache cache
    WHERE cache.user_id = user_uuid
      AND cache.computed_at > now() - interval '5 minutes';
    IF FOUND THEN RETURN unread_total; END IF;
    EXIT WHEN read_only OR attempt = 2;
    -- Wait for this officer's mark-read or full count in progress, then look
    -- again: another call may just have stored a fresh count.
    PERFORM public.lock_chat_unread_cache(user_uuid);
  END LOOP;

  -- Full count of the last 7 days. Messages from the last minute are left
  -- out of the stored part, so one that is still being saved is never missed.
  counted_to := now() - interval '1 minute';
  SELECT coalesce(sum(grouped.older_unread), 0)::integer, coalesce(sum(grouped.newer_unread), 0)::integer
  INTO older_total, newer_total
  FROM (
    SELECT message.program_id, message.papa_id, message.team,
      count(*) FILTER (WHERE message.created_at <= counted_to) AS older_unread,
      count(*) FILTER (WHERE message.created_at > counted_to) AS newer_unread
    FROM public.chat_messages message
    WHERE message.created_at > now() - interval '7 days'
      AND message.deleted_at IS NULL
      AND coalesce(message.is_archived, false) = false
      AND message.sender_id IS DISTINCT FROM user_uuid
      AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? user_uuid::text)
      AND NOT EXISTS (
        SELECT 1 FROM public.chat_message_reads receipt
        WHERE receipt.message_id = message.id AND receipt.user_id = user_uuid
      )
    GROUP BY message.program_id, message.papa_id, message.team
    -- Keeps the room check below on the grouped rows: one check per room.
    OFFSET 0
  ) grouped
  WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team);

  IF NOT read_only THEN
    INSERT INTO public.chat_unread_cache AS cache (user_id, counted_through, base_count, computed_at)
    VALUES (user_uuid, counted_to, older_total, now())
    ON CONFLICT (user_id) DO UPDATE
      SET counted_through = EXCLUDED.counted_through,
          base_count = EXCLUDED.base_count,
          computed_at = EXCLUDED.computed_at;
  END IF;
  RETURN older_total + newer_total;
END;
$$;

COMMENT ON FUNCTION public.get_unread_message_count(uuid) IS
  'Unread chat messages from the last 7 days in rooms the caller can open: a stored count (chat_unread_cache) plus messages newer than it. Room access is checked once per room.';

-- ─── 3. Marking messages read ───────────────────────────────────────────────
-- Same as 20261130120000_chat_reads_off_realtime.sql, plus the two calls
-- that keep the stored count honest.
CREATE OR REPLACE FUNCTION public.mark_chat_messages_read(message_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE newly_read uuid[];
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'An active account is required' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(message_ids, 1), 0) > 100 THEN
    RAISE EXCEPTION 'Mark at most 100 messages at once' USING ERRCODE = '22023';
  END IF;
  PERFORM public.lock_chat_unread_cache(auth.uid());
  WITH written AS (
    INSERT INTO public.chat_message_reads (message_id, user_id)
    SELECT message.id, auth.uid()
    FROM public.chat_messages message
    WHERE message.id = ANY(message_ids)
      AND public.can_access_chat_message(message.id)
    ON CONFLICT DO NOTHING
    RETURNING chat_message_reads.message_id
  )
  SELECT array_agg(written.message_id) INTO newly_read FROM written;
  IF newly_read IS NOT NULL THEN
    PERFORM public.settle_chat_unread_cache(auth.uid(), newly_read);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_messages_as_read(p_user_id uuid, p_program_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE newly_read uuid[];
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'You can only mark messages read for yourself' USING ERRCODE = '42501';
  END IF;
  PERFORM public.lock_chat_unread_cache(auth.uid());
  WITH written AS (
    INSERT INTO public.chat_message_reads (message_id, user_id)
    SELECT message.id, auth.uid()
    FROM public.chat_messages message
    WHERE message.program_id = p_program_id
      AND public.can_access_chat_message(message.id)
    ON CONFLICT DO NOTHING
    RETURNING chat_message_reads.message_id
  )
  SELECT array_agg(written.message_id) INTO newly_read FROM written;
  IF newly_read IS NOT NULL THEN
    PERFORM public.settle_chat_unread_cache(auth.uid(), newly_read);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_chat_room_read(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE newly_read uuid[];
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'An active account is required' USING ERRCODE = '42501';
  END IF;
  -- Room access is checked once here instead of once per message.
  IF NOT public.can_access_chat_room(target_program_id, target_papa_id, target_team) THEN
    RAISE EXCEPTION 'You do not have access to this chat room' USING ERRCODE = '42501';
  END IF;
  PERFORM public.lock_chat_unread_cache(auth.uid());
  WITH written AS (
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
    ON CONFLICT DO NOTHING
    RETURNING chat_message_reads.message_id
  )
  SELECT array_agg(written.message_id) INTO newly_read FROM written;
  IF newly_read IS NOT NULL THEN
    PERFORM public.settle_chat_unread_cache(auth.uid(), newly_read);
  END IF;
  RETURN coalesce(array_length(newly_read, 1), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_unread_message_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_message_count(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_chat_messages_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_messages_read(uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_messages_as_read(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_messages_as_read(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_chat_room_read(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_room_read(uuid, uuid, text) TO authenticated, service_role;

-- The API layer picks the read-only or writable transaction from each
-- function's declared volatility, so it must re-read the definitions.
NOTIFY pgrst, 'reload schema';

COMMIT;
