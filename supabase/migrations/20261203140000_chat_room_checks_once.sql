-- Chat badge and read ticks: check access once per room, as intended (2026-12-03).
--
-- Why: both functions below group messages by room and then check room
-- access on each room. The database is free to move that check inside the
-- grouping, and it did: can_access_chat_room ran once for every message
-- instead of once per room. is_platform_admin ran once per message too.
-- Measured on a copy of the live database, same answers before and after:
--   get_unread_message_count  213 ms -> 3 ms   (667 recent messages)
--   get_chat_message_reads     60 ms -> 4 ms   (100 messages, 4,900 receipts)
-- In a 50-officer load test the unread count alone used four fifths of all
-- database time and slowed everything queued behind it.
--
-- What changes: nothing about the answers. OFFSET 0 and MATERIALIZED stop
-- the database moving the room check below the grouping, and
-- (SELECT is_platform_admin()) is worked out once for the whole call.
--
-- No app change is needed: both functions keep their name, arguments and
-- result. Safe to re-run. Apply at a quiet time, not during a programme.

BEGIN;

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
    WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team)
  ), 0);
END;
$$;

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
        -- Worked out once for the call, not once per message.
        (SELECT public.is_platform_admin())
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
  -- MATERIALIZED keeps the room check below on distinct rooms: one per room.
  rooms AS MATERIALIZED (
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

REVOKE ALL ON FUNCTION public.get_unread_message_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_message_count(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_chat_message_reads(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_message_reads(uuid[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_unread_message_count(uuid) IS
  'Unread chat messages from the last 7 days in rooms the caller can open. Room access is checked once per room (OFFSET 0 keeps the check above the grouping).';

COMMIT;
