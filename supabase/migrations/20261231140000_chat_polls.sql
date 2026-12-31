-- Polls in chats (2026-12-31).
--
-- A poll is an ordinary chat message whose attachments hold one entry:
--   { type: 'poll', question, options, multiple, anonymous, closes_at }
-- It is sent, listed, pinned, answered and removed like any other message, so
-- opening a chat reads nothing new unless a poll is on the page.
--
-- Who may create one: admins, executives and the Head of Command in any chat
-- they can open; a programme's own HOP in that programme's chats only.
-- Who may vote: everyone who can read the message.
--
-- Nobody reads or writes the two tables directly:
--   get_chat_polls()        the counts for one room, access checked once.
--   vote_chat_poll()        sets, changes or takes back the caller's own vote.
--   get_chat_poll_voters()  who chose what; refused for an anonymous poll.
--   close_chat_poll()       its creator, or anyone who may create one here.
--   announce_chat_poll()    sends counts held back during a burst of votes.
--
-- Open phones hear new counts on the room's existing private topic as a
-- separate 'polls' event, which older versions of the app ignore. The counts
-- travel with the news, so no phone reads anything back, and one poll sends at
-- most one such event every two seconds however many officers vote at once.
--
-- Adds two tables, ten functions and three triggers that run for poll
-- messages only. One function is restated with one word more
-- (guard_chat_message_photo). Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.chat_polls (
  message_id uuid PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  option_count smallint NOT NULL CHECK (option_count BETWEEN 2 AND 12),
  multiple boolean NOT NULL DEFAULT false,
  anonymous boolean NOT NULL DEFAULT false,
  closes_at timestamptz,
  closed_at timestamptz,
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Goes up with every change, so a phone never shows older counts over newer.
  version integer NOT NULL DEFAULT 0,
  announced_version integer NOT NULL DEFAULT 0,
  announced_at timestamptz
);
COMMENT ON TABLE public.chat_polls IS
  'Polls sent in chats, one per poll message. Read and written only through the chat poll functions.';

CREATE TABLE IF NOT EXISTS public.chat_poll_votes (
  message_id uuid NOT NULL REFERENCES public.chat_polls(message_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The option's place in the poll, from 0.
  choice smallint NOT NULL CHECK (choice BETWEEN 0 AND 11),
  voted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (message_id, user_id, choice)
);
CREATE INDEX IF NOT EXISTS chat_poll_votes_user_idx ON public.chat_poll_votes(user_id);
COMMENT ON TABLE public.chat_poll_votes IS
  'One row per option an officer chose. Read and written only through the chat poll functions.';

ALTER TABLE public.chat_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_poll_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_polls, public.chat_poll_votes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.chat_polls, public.chat_poll_votes TO service_role;

-- ─── Who may create a poll ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.can_create_chat_poll(target_program_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(public.is_platform_admin(), false)
    OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active = true
      AND u.activation_status = 'active' AND u.role::text = 'head_of_command')
    OR coalesce(public.is_programme_head(target_program_id), false);
$$;
REVOKE ALL ON FUNCTION public.can_create_chat_poll(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_chat_poll(uuid) TO authenticated, service_role;

-- ─── Sending one ────────────────────────────────────────────────────────────

-- Restated from 20261229130000. The only change: a poll is not a photo; it is
-- checked in full by guard_chat_message_poll() below.
CREATE OR REPLACE FUNCTION public.guard_chat_message_photo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  photo jsonb;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF NEW.attachments IS NULL OR NEW.attachments = '[]'::jsonb THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.attachments) = 'array' AND NEW.attachments -> 0 ->> 'type' IN ('document', 'poll') THEN RETURN NEW; END IF;

  IF jsonb_typeof(NEW.attachments) <> 'array' OR jsonb_array_length(NEW.attachments) <> 1 THEN
    RAISE EXCEPTION 'A message can carry one photo' USING ERRCODE = '23514';
  END IF;
  photo := NEW.attachments -> 0;
  IF jsonb_typeof(photo) <> 'object'
    OR photo ->> 'type' IS DISTINCT FROM 'image'
    OR jsonb_typeof(photo -> 'width') IS DISTINCT FROM 'number'
    OR jsonb_typeof(photo -> 'height') IS DISTINCT FROM 'number'
    OR (photo ->> 'width')::numeric NOT BETWEEN 1 AND 10000
    OR (photo ->> 'height')::numeric NOT BETWEEN 1 AND 10000
    OR (SELECT count(*) FROM jsonb_object_keys(photo)) <> 4 THEN
    RAISE EXCEPTION 'That photo could not be attached' USING ERRCODE = '23514';
  END IF;

  IF NEW.team IS NOT NULL THEN
    IF NOT public.can_post_chat_photo(NEW.team) THEN
      RAISE EXCEPTION 'Only admins, executives, the Head of Command and the team head can post photos here' USING ERRCODE = '42501';
    END IF;
    -- The file must be the sender's own upload for this room.
    IF coalesce(photo ->> 'path', '') !~ ('^' || NEW.team || '/' || NEW.sender_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
      RAISE EXCEPTION 'That photo could not be attached' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.program_id IS NOT NULL AND NEW.papa_id IS NULL THEN
    IF NOT public.can_post_program_chat_photo(NEW.program_id) THEN
      RAISE EXCEPTION 'You cannot post photos in this chat' USING ERRCODE = '42501';
    END IF;
    IF coalesce(photo ->> 'path', '') !~ ('^program/' || NEW.program_id::text || '/' || NEW.sender_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
      RAISE EXCEPTION 'That photo could not be attached' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Photos cannot be posted in this chat' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_chat_message_photo() FROM PUBLIC, anon, authenticated;

-- Runs after chat_messages_guard_changes, _documents and _photo (triggers fire
-- in name order), and only for a message that carries a poll.
CREATE OR REPLACE FUNCTION public.guard_chat_message_poll()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  poll jsonb := NEW.attachments -> 0;
  question text;
  options text[];
  closes timestamptz;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A poll cannot be edited' USING ERRCODE = '42501';
  END IF;
  IF public.can_create_chat_poll(NEW.program_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only admins, executives, the Head of Command and this programme''s HOP can create polls' USING ERRCODE = '42501';
  END IF;
  IF coalesce(NEW.is_private, false) THEN
    RAISE EXCEPTION 'A poll is for everyone in the chat' USING ERRCODE = '23514';
  END IF;
  IF jsonb_array_length(NEW.attachments) <> 1 OR jsonb_typeof(poll -> 'options') IS DISTINCT FROM 'array'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(poll -> 'options') item WHERE jsonb_typeof(item) <> 'string') THEN
    RAISE EXCEPTION 'That poll could not be created' USING ERRCODE = '23514';
  END IF;

  question := btrim(regexp_replace(coalesce(poll ->> 'question', ''), '\s+', ' ', 'g'));
  IF char_length(question) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'A poll needs a question of up to 300 characters' USING ERRCODE = '23514';
  END IF;
  SELECT array_agg(btrim(regexp_replace(item, '\s+', ' ', 'g')) ORDER BY place) INTO options
  FROM jsonb_array_elements_text(poll -> 'options') WITH ORDINALITY listed(item, place);
  IF coalesce(cardinality(options), 0) NOT BETWEEN 2 AND 12
    OR EXISTS (SELECT 1 FROM unnest(options) item WHERE char_length(item) NOT BETWEEN 1 AND 100)
    OR (SELECT count(DISTINCT lower(item)) FROM unnest(options) item) <> cardinality(options) THEN
    RAISE EXCEPTION 'A poll needs 2 to 12 different options of up to 100 characters' USING ERRCODE = '23514';
  END IF;
  BEGIN
    closes := (poll ->> 'closes_at')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'That closing time could not be read' USING ERRCODE = '23514';
  END;
  IF closes IS NOT NULL AND (closes <= clock_timestamp() OR closes > clock_timestamp() + interval '1 year') THEN
    RAISE EXCEPTION 'Choose a closing time that has not passed' USING ERRCODE = '23514';
  END IF;

  NEW.attachments := jsonb_build_array(jsonb_build_object('type', 'poll', 'question', question, 'options', to_jsonb(options),
    'multiple', coalesce(poll -> 'multiple' = 'true'::jsonb, false), 'anonymous', coalesce(poll -> 'anonymous' = 'true'::jsonb, false), 'closes_at', closes));
  -- What alerts, quotes, pins and older versions of the app show.
  NEW.content := '📊 ' || question;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_chat_message_poll() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_guard_poll ON public.chat_messages;
CREATE TRIGGER chat_messages_guard_poll BEFORE INSERT ON public.chat_messages
FOR EACH ROW WHEN (NEW.attachments @> '[{"type": "poll"}]'::jsonb)
EXECUTE FUNCTION public.guard_chat_message_poll();
-- Officers answer the question as it was asked.
DROP TRIGGER IF EXISTS chat_messages_guard_poll_edit ON public.chat_messages;
CREATE TRIGGER chat_messages_guard_poll_edit BEFORE UPDATE OF content ON public.chat_messages
FOR EACH ROW WHEN (NEW.content IS DISTINCT FROM OLD.content AND OLD.attachments @> '[{"type": "poll"}]'::jsonb)
EXECUTE FUNCTION public.guard_chat_message_poll();

CREATE OR REPLACE FUNCTION public.open_chat_poll()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  poll jsonb := NEW.attachments -> 0;
BEGIN
  INSERT INTO public.chat_polls(message_id, option_count, multiple, anonymous, closes_at)
  VALUES (NEW.id, jsonb_array_length(poll -> 'options'), coalesce((poll ->> 'multiple')::boolean, false),
    coalesce((poll ->> 'anonymous')::boolean, false), (poll ->> 'closes_at')::timestamptz);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.open_chat_poll() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_messages_open_poll ON public.chat_messages;
CREATE TRIGGER chat_messages_open_poll AFTER INSERT ON public.chat_messages
FOR EACH ROW WHEN (NEW.attachments @> '[{"type": "poll"}]'::jsonb)
EXECUTE FUNCTION public.open_chat_poll();

-- ─── Results ────────────────────────────────────────────────────────────────

-- What everyone in the room may see: never who is behind an anonymous vote.
-- faces: the latest three voters of each option, for their photos.
CREATE OR REPLACE FUNCTION public.chat_poll_results(poll public.chat_polls)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'message_id', poll.message_id, 'version', poll.version, 'closed_at', poll.closed_at,
    'voters', (SELECT count(DISTINCT v.user_id) FROM public.chat_poll_votes v WHERE v.message_id = poll.message_id),
    'counts', jsonb_agg(coalesce(tally.votes, 0) ORDER BY place.n),
    'faces', CASE WHEN poll.anonymous THEN NULL ELSE jsonb_agg(coalesce(to_jsonb(tally.latest), '[]'::jsonb) ORDER BY place.n) END)
  FROM generate_series(0, poll.option_count - 1) place(n)
  LEFT JOIN (
    SELECT v.choice, count(*) AS votes, (array_agg(v.user_id ORDER BY v.voted_at DESC, v.user_id))[1:3] AS latest
    FROM public.chat_poll_votes v WHERE v.message_id = poll.message_id GROUP BY v.choice
  ) tally ON tally.choice = place.n;
$$;
REVOKE ALL ON FUNCTION public.chat_poll_results(public.chat_polls) FROM PUBLIC, anon, authenticated;

-- The results of the polls on the page. Access is checked once, for the room.
CREATE OR REPLACE FUNCTION public.get_chat_polls(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL,
  message_ids uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(cardinality(message_ids), 0) = 0
    OR public.can_access_chat_room(target_program_id, target_papa_id, target_team) IS NOT TRUE THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(public.chat_poll_results(poll) || jsonb_build_object('mine', coalesce((
      SELECT jsonb_agg(v.choice ORDER BY v.choice) FROM public.chat_poll_votes v
      WHERE v.message_id = poll.message_id AND v.user_id = auth.uid()), '[]'::jsonb)))
    FROM public.chat_polls poll
    JOIN public.chat_messages message ON message.id = poll.message_id
    WHERE poll.message_id = ANY (message_ids[1:200])
      AND message.program_id IS NOT DISTINCT FROM target_program_id
      AND message.papa_id IS NOT DISTINCT FROM target_papa_id
      AND message.team IS NOT DISTINCT FROM target_team
      AND message.deleted_at IS NULL AND coalesce(message.is_archived, false) = false
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_chat_polls(uuid, uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_polls(uuid, uuid, text, uuid[]) TO authenticated, service_role;

-- Sends the room the latest counts, at most once every two seconds a poll
-- unless `now_please`. False when they were held back.
CREATE OR REPLACE FUNCTION public.send_chat_poll_news(target_message_id uuid, now_please boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  poll public.chat_polls%ROWTYPE;
  message public.chat_messages%ROWTYPE;
  topic text;
BEGIN
  SELECT * INTO poll FROM public.chat_polls p WHERE p.message_id = target_message_id;
  IF NOT FOUND OR poll.announced_version >= poll.version THEN RETURN true; END IF;
  IF NOT now_please AND poll.announced_at > clock_timestamp() - interval '2 seconds' THEN RETURN false; END IF;
  UPDATE public.chat_polls p SET announced_version = poll.version, announced_at = clock_timestamp() WHERE p.message_id = target_message_id;
  SELECT * INTO message FROM public.chat_messages m WHERE m.id = target_message_id;
  -- The same room names as broadcast_chat_message_hint().
  topic := CASE
    WHEN left(message.team, 6) = 'oscar:' THEN 'chat-feed:' || message.team
    WHEN message.team = 'music_ministers' AND message.program_id IS NOT NULL THEN 'chat-feed:music:' || message.program_id::text
    WHEN message.team IS NOT NULL THEN 'chat-feed:team:' || message.team
    WHEN message.papa_id IS NOT NULL THEN 'chat-feed:papa:' || message.papa_id::text
    WHEN message.program_id IS NOT NULL THEN 'chat-feed:program:' || message.program_id::text
  END;
  -- News that cannot be sent must never stop a vote being saved.
  IF topic IS NOT NULL THEN
    BEGIN
      PERFORM realtime.send(public.chat_poll_results(poll), 'polls', topic, true);
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'chat poll news not sent: %', SQLERRM;
    END;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.send_chat_poll_news(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ─── Voting ─────────────────────────────────────────────────────────────────

-- `choices` is the whole vote: it replaces the one before, and none takes it back.
CREATE OR REPLACE FUNCTION public.vote_chat_poll(target_message_id uuid, choices integer[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  poll public.chat_polls%ROWTYPE;
  wanted integer[] := coalesce((SELECT array_agg(DISTINCT c ORDER BY c) FROM unnest(choices) c), '{}');
  removed integer;
  added integer;
  announced boolean := true;
BEGIN
  IF public.can_access_chat_message(target_message_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'This poll is not available.' USING ERRCODE = '42501';
  END IF;
  -- One vote at a time in a poll: the counts sent out always match the rows.
  SELECT * INTO poll FROM public.chat_polls p WHERE p.message_id = target_message_id FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = target_message_id AND (m.deleted_at IS NOT NULL OR coalesce(m.is_archived, false))) THEN
    RAISE EXCEPTION 'This poll is not available.' USING ERRCODE = '42501';
  END IF;
  IF poll.closed_at IS NOT NULL OR poll.closes_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'This poll has closed.' USING ERRCODE = '22023';
  END IF;
  IF array_position(wanted, NULL) IS NOT NULL
    OR EXISTS (SELECT 1 FROM unnest(wanted) c WHERE c < 0 OR c >= poll.option_count)
    OR (cardinality(wanted) > 1 AND NOT poll.multiple) THEN
    RAISE EXCEPTION 'That vote could not be saved.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.chat_poll_votes v WHERE v.message_id = target_message_id AND v.user_id = auth.uid() AND v.choice <> ALL (wanted);
  GET DIAGNOSTICS removed = ROW_COUNT;
  INSERT INTO public.chat_poll_votes(message_id, user_id, choice)
  SELECT target_message_id, auth.uid(), c FROM unnest(wanted) c ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  -- The same vote again (a retry on a bad line) changes and announces nothing.
  IF removed + added > 0 THEN
    UPDATE public.chat_polls p SET version = p.version + 1 WHERE p.message_id = target_message_id RETURNING p.* INTO poll;
    announced := public.send_chat_poll_news(target_message_id, false);
  END IF;
  RETURN public.chat_poll_results(poll) || jsonb_build_object('mine', to_jsonb(wanted), 'announced', announced);
END;
$$;
REVOKE ALL ON FUNCTION public.vote_chat_poll(uuid, integer[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vote_chat_poll(uuid, integer[]) TO authenticated, service_role;

-- The phone whose vote was held back asks for the counts to go out a moment
-- later. All but the first of these find it done.
CREATE OR REPLACE FUNCTION public.announce_chat_poll(target_message_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Usually another phone has done it: nothing is locked or checked then.
  IF NOT EXISTS (SELECT 1 FROM public.chat_polls p WHERE p.message_id = target_message_id AND p.announced_version < p.version) THEN RETURN; END IF;
  IF public.can_access_chat_message(target_message_id) IS NOT TRUE THEN RETURN; END IF;
  PERFORM 1 FROM public.chat_polls p WHERE p.message_id = target_message_id FOR UPDATE;
  PERFORM public.send_chat_poll_news(target_message_id, false);
END;
$$;
REVOKE ALL ON FUNCTION public.announce_chat_poll(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.announce_chat_poll(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.close_chat_poll(target_message_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  message public.chat_messages%ROWTYPE;
BEGIN
  SELECT * INTO message FROM public.chat_messages m WHERE m.id = target_message_id;
  IF public.can_access_chat_message(target_message_id) IS NOT TRUE
    OR NOT (message.sender_id = auth.uid() OR public.can_create_chat_poll(message.program_id)) THEN
    RAISE EXCEPTION 'You cannot close this poll.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_polls p SET closed_at = clock_timestamp(), closed_by = auth.uid(), version = p.version + 1
  WHERE p.message_id = target_message_id AND p.closed_at IS NULL;
  PERFORM public.send_chat_poll_news(target_message_id, true);
END;
$$;
REVOKE ALL ON FUNCTION public.close_chat_poll(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_chat_poll(uuid) TO authenticated, service_role;

-- Read only when an officer opens the list of votes.
CREATE OR REPLACE FUNCTION public.get_chat_poll_voters(target_message_id uuid)
RETURNS TABLE(user_id uuid, full_name text, choice integer, voted_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.can_access_chat_message(target_message_id) IS NOT TRUE
    OR NOT EXISTS (SELECT 1 FROM public.chat_polls p JOIN public.chat_messages m ON m.id = p.message_id
      WHERE p.message_id = target_message_id AND NOT p.anonymous AND m.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'These votes are not available.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT v.user_id, u.full_name::text, v.choice::integer, v.voted_at
  FROM public.chat_poll_votes v JOIN public.users u ON u.id = v.user_id
  WHERE v.message_id = target_message_id
  ORDER BY v.choice, v.voted_at DESC, v.user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_chat_poll_voters(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_poll_voters(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
