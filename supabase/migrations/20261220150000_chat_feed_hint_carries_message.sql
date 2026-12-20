-- Chat: the room hint carries the message (2026-12-20).
--
-- Why: when a message is saved, the database tells the room "message X is
-- new" and every open phone then fetches message X. Measured on live, saving
-- a message takes about 6 ms and that fetch about 2 ms in the database, but
-- on a mobile connection the fetch is a whole extra round trip, and it is
-- what officers feel as "the chat takes seconds to update". It is also one
-- request per open phone for every message sent.
--
-- What changes: the hint for a saved or edited message now includes the
-- message row, so the room shows it as soon as the hint arrives. Nothing
-- else: the same trigger, the same private topic chat-feed:<room>, the same
-- rule for who may listen (can_receive_chat_feed, checked when the app joins).
--
-- Unchanged on purpose:
--   - Restricted (private) messages are still never hinted.
--   - Deletions still carry the id only.
--   - read_by is left out; receipts come from chat_message_reads.
--   - An app that does not know about the row keeps reading the message.
--
-- One difference worth knowing: a hint used to carry an id that was useless
-- without permission to read the message. It now carries the words. Someone
-- removed from a room stops listening at once in the app; a tampered app
-- could keep its open connection to that room until it next reconnects.
--
-- Only this one function is restated (from 20261203160000). Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.broadcast_chat_message_hint()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  message public.chat_messages%ROWTYPE;
  topic text;
  hint jsonb;
  saved jsonb;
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

  hint := jsonb_build_object('message_id', message.id, 'op', TG_OP);
  -- A saved or edited message travels with its hint, so the room shows it
  -- without reading it back. Only ordinary room messages reach this point
  -- (restricted ones returned above), and only officers who may open the room
  -- can listen. An unusually large row is left for the app to read.
  IF TG_OP <> 'DELETE' THEN
    saved := to_jsonb(message) - 'read_by';
    IF octet_length(saved::text) <= 16000 THEN
      hint := hint || jsonb_build_object('row', saved);
    END IF;
  END IF;

  -- A hint that cannot be sent must never stop the message being saved.
  BEGIN
    PERFORM realtime.send(
      hint,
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


COMMIT;
