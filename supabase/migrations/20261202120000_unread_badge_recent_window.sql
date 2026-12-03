-- Unread chat badge: count the last 7 days only (2026-12-02).
--
-- Why: get_unread_message_count read every chat message ever sent, once a
-- minute for every open app and again after each read. During a 10-12 day
-- programme that work grows every day, on the busiest part of the database.
--
-- What changes:
--   1. The badge counts unread messages from the last 7 days. A message left
--      unread for more than a week stops counting towards the badge; it is
--      still in its room and is still marked read when the room is opened.
--   2. An index on chat_messages.created_at, added only if no index already
--      starts with that column, so the count reads recent rows instead of the
--      whole table.
--
-- No app change is needed: the function keeps its name, argument and result.
-- Safe to re-run. Apply at a quiet time, not during a programme.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index existing
    JOIN pg_attribute leading_column
      ON leading_column.attrelid = existing.indrelid
     AND leading_column.attnum = existing.indkey[0]
    WHERE existing.indrelid = 'public.chat_messages'::regclass
      AND existing.indpred IS NULL
      AND leading_column.attname = 'created_at'
  ) THEN
    CREATE INDEX chat_messages_created_at_idx ON public.chat_messages (created_at);
  END IF;
END;
$$;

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
    ) grouped
    WHERE public.can_access_chat_room(grouped.program_id, grouped.papa_id, grouped.team)
  ), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_unread_message_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_message_count(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_unread_message_count(uuid) IS
  'Unread chat messages from the last 7 days in rooms the caller can open. Room access is checked once per room.';

COMMIT;
