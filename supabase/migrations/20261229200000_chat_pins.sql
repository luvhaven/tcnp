-- Pinned messages in chats (2026-12-29).
--
-- Up to three messages can be pinned at the top of a chat, for everyone in it.
-- Admins, executives, the Head of Command and the Head of Operations may pin
-- in any chat they can open; a programme's own HOP in that programme's chats.
--
-- The pins live in a small table of their own, so sending and reading messages
-- is unchanged. Nobody reads or writes the table directly:
--   get_chat_room_pins()      checks once that the caller may open the room.
--   set_chat_message_pinned() checks who may pin, that they can read the
--                             message, and keeps the room to three.
-- A restricted (@@) message cannot be pinned: a pin is for the whole room.
-- A deleted message is never shown as pinned; erasing it removes its pin.
--
-- Open phones hear about a change on the room's existing private topic, as a
-- separate 'pins' event that older versions of the app ignore.
--
-- Adds one table and two functions; changes nothing that exists. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.chat_pins (
  message_id uuid PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  -- The message's room; the same three values as chat_messages.
  program_id uuid,
  papa_id uuid,
  team text,
  pinned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  pinned_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.chat_pins IS
  'Messages pinned at the top of a chat, at most three a room. Read and written only through get_chat_room_pins() and set_chat_message_pinned().';

ALTER TABLE public.chat_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_pins FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.chat_pins TO service_role;

-- The pins of one room, newest first. A room the caller may not open has none.
CREATE OR REPLACE FUNCTION public.get_chat_room_pins(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS TABLE(message_id uuid, sender_id uuid, content text, attachments jsonb, created_at timestamptz, pinned_by uuid, pinned_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.can_access_chat_room(target_program_id, target_papa_id, target_team) IS NOT TRUE THEN RETURN; END IF;
  RETURN QUERY
  SELECT message.id, message.sender_id, left(message.content, 300), message.attachments, message.created_at, pin.pinned_by, pin.pinned_at
  FROM public.chat_pins pin
  JOIN public.chat_messages message ON message.id = pin.message_id
  WHERE pin.program_id IS NOT DISTINCT FROM target_program_id
    AND pin.papa_id IS NOT DISTINCT FROM target_papa_id
    AND pin.team IS NOT DISTINCT FROM target_team
    AND message.deleted_at IS NULL
    AND coalesce(message.is_archived, false) = false
    AND coalesce(message.is_private, false) = false
  ORDER BY pin.pinned_at DESC, message.id
  LIMIT 3;
END;
$$;
REVOKE ALL ON FUNCTION public.get_chat_room_pins(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_room_pins(uuid, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_chat_message_pinned(target_message_id uuid, pinned boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  message public.chat_messages%ROWTYPE;
  topic text;
BEGIN
  IF public.can_access_chat_message(target_message_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'This message is not available.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO message FROM public.chat_messages m WHERE m.id = target_message_id;

  IF NOT (public.is_platform_admin()
    OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active'
      AND u.role::text IN ('head_of_command', 'head_of_operations', 'hop'))
    OR public.is_programme_head(message.program_id)) THEN
    RAISE EXCEPTION 'Only admins, the Head of Command, HOPs and executives can pin messages.' USING ERRCODE = '42501';
  END IF;

  -- One change at a time in a room, so two people pinning together cannot pass three.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pins:' || concat_ws('|', message.program_id::text, message.papa_id::text, message.team), 0));

  IF pinned IS TRUE THEN
    IF message.deleted_at IS NOT NULL OR coalesce(message.is_archived, false) OR coalesce(message.is_private, false) THEN
      RAISE EXCEPTION 'This message cannot be pinned.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.chat_pins(message_id, program_id, papa_id, team, pinned_by)
    VALUES (message.id, message.program_id, message.papa_id, message.team, auth.uid())
    ON CONFLICT ON CONSTRAINT chat_pins_pkey DO NOTHING;
    -- Deleted messages give up their place first, then the oldest pin does.
    DELETE FROM public.chat_pins old WHERE old.message_id IN (
      SELECT pin.message_id FROM public.chat_pins pin JOIN public.chat_messages m ON m.id = pin.message_id
      WHERE pin.program_id IS NOT DISTINCT FROM message.program_id
        AND pin.papa_id IS NOT DISTINCT FROM message.papa_id
        AND pin.team IS NOT DISTINCT FROM message.team
      ORDER BY (m.deleted_at IS NOT NULL OR coalesce(m.is_archived, false)), pin.pinned_at DESC
      OFFSET 3
    );
  ELSE
    DELETE FROM public.chat_pins old WHERE old.message_id = message.id;
  END IF;

  -- The same room names as broadcast_chat_message_hint().
  topic := CASE
    WHEN left(message.team, 6) = 'oscar:' THEN 'chat-feed:' || message.team
    WHEN message.team = 'music_ministers' AND message.program_id IS NOT NULL THEN 'chat-feed:music:' || message.program_id::text
    WHEN message.team IS NOT NULL THEN 'chat-feed:team:' || message.team
    WHEN message.papa_id IS NOT NULL THEN 'chat-feed:papa:' || message.papa_id::text
    WHEN message.program_id IS NOT NULL THEN 'chat-feed:program:' || message.program_id::text
  END;
  -- News that cannot be sent must never stop the pin being saved.
  IF topic IS NOT NULL THEN
    BEGIN
      PERFORM realtime.send(jsonb_build_object('message_id', message.id), 'pins', topic, true);
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'chat pin news not sent: %', SQLERRM;
    END;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_chat_message_pinned(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_chat_message_pinned(uuid, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
