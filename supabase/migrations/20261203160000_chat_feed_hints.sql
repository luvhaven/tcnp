-- Live chat delivery: a "message changed" hint per room (2026-12-03).
--
-- Why: an open chat room listened to chat_messages through Postgres Changes.
-- Supabase checks row-level security once per listening officer for every
-- message, one after another, before anyone receives it. With 80 officers in
-- a room a message took 1-2 seconds to reach the others.
--
-- What changes:
--   1. After a chat message is saved, edited or deleted, the database sends
--      a small hint to the room's private topic chat-feed:<room>. The hint
--      holds the message id and the kind of change. No content, no sender.
--      The app then reads that message through the API, under the same
--      row-level security as before, so nobody receives anything they could
--      not already read.
--   2. Only officers who can open the room can join its topic; the check runs
--      once, when they join, not once per message. Nobody can send on it from
--      an app.
--
-- Not hinted: restricted (private) messages, which keep reaching their
-- recipients through row-level security only; read receipts; archiving; and
-- messages removed because their programme or Papa was deleted.
--
-- Deploy order: this migration first, then the app. Before the app update
-- nobody listens to the new topics and nothing else changes.
-- Safe to re-run. Apply at a quiet time, not during a programme.

BEGIN;

-- ─── 1. Who may listen to a room's feed ─────────────────────────────────────
-- chat-feed:<kind>:<id> follows the same rule as the typing topic
-- chat-room:<kind>:<id>.
CREATE OR REPLACE FUNCTION public.can_receive_chat_feed(topic text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
    left(topic, 10) = 'chat-feed:'
    AND public.can_access_chat_topic('chat-room:' || substring(topic FROM 11)),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.can_receive_chat_feed(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_receive_chat_feed(text) TO authenticated, service_role;

DROP POLICY IF EXISTS chat_feed_receive ON realtime.messages;
CREATE POLICY chat_feed_receive ON realtime.messages FOR SELECT TO authenticated
USING (extension = 'broadcast' AND public.can_receive_chat_feed((SELECT realtime.topic())));

-- Restrictive policies are ANDed with every other policy, so a broad policy
-- added later cannot open these topics.
DROP POLICY IF EXISTS chat_feed_receive_guard ON realtime.messages;
CREATE POLICY chat_feed_receive_guard ON realtime.messages AS RESTRICTIVE FOR SELECT TO authenticated
USING (
  coalesce(left((SELECT realtime.topic()), 10), '') <> 'chat-feed:'
  OR (extension = 'broadcast' AND public.can_receive_chat_feed((SELECT realtime.topic())))
);

-- Hints come from the database only.
DROP POLICY IF EXISTS chat_feed_send_guard ON realtime.messages;
CREATE POLICY chat_feed_send_guard ON realtime.messages AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (coalesce(left((SELECT realtime.topic()), 10), '') <> 'chat-feed:');

-- ─── 2. The hint ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.broadcast_chat_message_hint()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  message public.chat_messages%ROWTYPE;
  topic text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    message := OLD;
    -- Messages removed together with their programme, Papa or sender can be
    -- thousands at once; those deletions are already announced on the
    -- dashboard-deletions topic.
    IF (message.program_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.programs parent WHERE parent.id = message.program_id))
      OR (message.papa_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.papas parent WHERE parent.id = message.papa_id))
      OR (message.sender_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users parent WHERE parent.id = message.sender_id))
    THEN RETURN NULL; END IF;
  ELSE
    message := NEW;
    -- Restricted messages are delivered through row-level security only.
    IF coalesce(message.is_private, false) THEN RETURN NULL; END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Archiving a programme rewrites every message in its rooms at once.
    IF NEW.is_archived IS DISTINCT FROM OLD.is_archived THEN RETURN NULL; END IF;
    -- Older app versions still rewrite read_by; that is not a change to show.
    IF (to_jsonb(NEW) - 'read_by' - 'updated_at') = (to_jsonb(OLD) - 'read_by' - 'updated_at') THEN
      RETURN NULL;
    END IF;
  END IF;

  -- The same room names as conversationKey() in lib/chat-conversation.ts.
  topic := CASE
    WHEN left(message.team, 6) = 'oscar:' THEN 'chat-feed:' || message.team
    WHEN message.team IS NOT NULL THEN 'chat-feed:team:' || message.team
    WHEN message.papa_id IS NOT NULL THEN 'chat-feed:papa:' || message.papa_id::text
    WHEN message.program_id IS NOT NULL THEN 'chat-feed:program:' || message.program_id::text
  END;
  IF topic IS NULL THEN RETURN NULL; END IF;

  -- A hint that cannot be sent must never stop the message being saved.
  BEGIN
    PERFORM realtime.send(
      jsonb_build_object('message_id', message.id, 'op', TG_OP),
      'message',
      topic,
      true
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG 'chat feed hint not sent: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_chat_message_hint() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_broadcast_hint ON public.chat_messages;
CREATE TRIGGER chat_messages_broadcast_hint
AFTER INSERT OR UPDATE OR DELETE ON public.chat_messages
FOR EACH ROW EXECUTE FUNCTION public.broadcast_chat_message_hint();

COMMIT;
