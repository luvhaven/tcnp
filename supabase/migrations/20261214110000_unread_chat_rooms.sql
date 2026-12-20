-- Unread chat messages per room, and whether any of them mentions the caller
-- (2026-12-14).
--
-- Why: the app only knew one number, the total unread. Officers could not
-- tell which room the unread messages were in, or that someone had
-- mentioned them. The chat page now marks each room, and the Chat badge
-- shows "@" when a mention is waiting.
--
-- The count is the same one get_unread_message_count makes at a full count
-- (20261203150000): the last 7 days, not deleted, not archived, not the
-- caller's own, restricted messages only when the caller is mentioned, no
-- read receipt, and room access checked once per room. It is read once when
-- the app opens; after that the app keeps the figures up to date itself from
-- the messages it already receives, so this adds no repeated query.
--
-- Read only. No table changes. Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_unread_chat_rooms()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  reader uuid := auth.uid();
  rooms jsonb;
BEGIN
  IF reader IS NULL OR NOT public.is_active_member() THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'program_id', grouped.program_id,
    'papa_id', grouped.papa_id,
    'team', grouped.team,
    'unread', grouped.unread,
    'mentions', grouped.mentions
  )), '[]'::jsonb)
  INTO rooms
  FROM (
    SELECT message.program_id, message.papa_id, message.team,
      count(*) AS unread,
      count(*) FILTER (WHERE coalesce(message.mentions, '[]'::jsonb) ? reader::text) AS mentions
    FROM public.chat_messages message
    WHERE message.created_at > now() - interval '7 days'
      AND message.deleted_at IS NULL
      AND coalesce(message.is_archived, false) = false
      AND message.sender_id IS DISTINCT FROM reader
      AND (coalesce(message.is_private, false) = false OR coalesce(message.mentions, '[]'::jsonb) ? reader::text)
      AND NOT EXISTS (
        SELECT 1 FROM public.chat_message_reads receipt
        WHERE receipt.message_id = message.id AND receipt.user_id = reader
      )
    GROUP BY message.program_id, message.papa_id, message.team
    -- Keeps the room check below on the grouped rows: one check per room.
    OFFSET 0
  ) grouped
  WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team);

  RETURN rooms;
END;
$$;

COMMENT ON FUNCTION public.get_unread_chat_rooms() IS
  'Per room the caller can open: unread chat messages from the last 7 days and how many of them mention the caller. Same rules as get_unread_message_count.';

REVOKE ALL ON FUNCTION public.get_unread_chat_rooms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_chat_rooms() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
