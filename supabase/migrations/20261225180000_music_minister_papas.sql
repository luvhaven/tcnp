-- Music ministers are Papas, and share one chat per programme (2026-12-25).
--
-- A music minister is added like any other Papa and marked as one
-- (papas.is_music_minister). The difference is the chat: a Papa has a room of
-- his own, while all the music ministers of a programme share a single room
-- named "Music Ministers". It exists by itself as soon as the programme has a
-- music minister, exactly as a Papa's room does; nobody creates it.
--
-- The room is a chat_messages scope like every other:
--     program_id = the programme, papa_id NULL, team = 'music_ministers'
-- That pair was refused until now, so no existing message or query can be
-- mistaken for it. Every programme-room query already asks for team IS NULL,
-- so a phone still on the previous version does not show these messages in the
-- Program chat.
--
-- Who is in the room, following the rules of a Papa room:
--   * the duty officers on a live journey for any of the programme's music
--     ministers, automatically;
--   * officers an administrator adds, and never one an administrator removed;
--   * administrators and executives, always.
--
-- A music minister's own Papa room closes. Its messages are kept, and return
-- if he is no longer marked as a music minister.
--
-- This replaces the single "Music Ministers" group record allowed by
-- 20261225120000. Its unique index goes; no record is changed or removed.
--
-- Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. The mark on a Papa ──────────────────────────────────────────────────
ALTER TABLE public.papas ADD COLUMN IF NOT EXISTS is_music_minister boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.papas.is_music_minister IS
  'A music minister: shares the programme''s one Music Ministers chat instead of having a Papa room.';

CREATE INDEX IF NOT EXISTS papas_music_ministers_idx ON public.papas (program_id) WHERE is_music_minister;
DROP INDEX IF EXISTS public.papas_one_music_ministers_group;

-- ─── 2. The room's scope ────────────────────────────────────────────────────
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_room_team_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_room_team_check CHECK (
  team IS NULL
  OR team IN ('strength', 'wisdom', 'swift')
  OR team ~ '^oscar:[a-z_]+$'
  OR (team = 'music_ministers' AND program_id IS NOT NULL AND papa_id IS NULL)
);

-- ─── 3. Who an administrator added or removed ───────────────────────────────
-- One row an officer per programme: allowed = added, not allowed = removed. A
-- table of its own because chat_room_memberships and chat_room_removals read
-- "programme without a Papa" as the Program chat.
CREATE TABLE IF NOT EXISTS public.chat_music_room_members (
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  allowed boolean NOT NULL,
  changed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_music_room_members_user_idx ON public.chat_music_room_members (user_id);
COMMENT ON TABLE public.chat_music_room_members IS
  'Officers an administrator added to (allowed) or removed from (not allowed) a programme''s Music Ministers chat. Written by /api/chat/room-members only.';

ALTER TABLE public.chat_music_room_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_music_room_members FROM anon, authenticated;
GRANT SELECT ON public.chat_music_room_members TO authenticated;
GRANT ALL ON public.chat_music_room_members TO service_role;
DROP POLICY IF EXISTS chat_music_room_members_read ON public.chat_music_room_members;
CREATE POLICY chat_music_room_members_read ON public.chat_music_room_members FOR SELECT TO authenticated
  USING ((SELECT public.is_active_member()) AND (user_id = (SELECT auth.uid()) OR (SELECT public.is_platform_admin())));

-- ─── 4. Access ──────────────────────────────────────────────────────────────
-- The rule of is_papa_duty_officer(), for any music minister of the programme.
CREATE OR REPLACE FUNCTION public.is_music_minister_duty_officer(target_user uuid, target_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.journeys j
    WHERE coalesce(j.is_deleted, false) = false
      AND j.status::text <> 'cancelled'
      AND (j.assigned_duty_officer_id = target_user OR j.assigned_do_id = target_user OR EXISTS (
        SELECT 1 FROM public.journey_duty_officers d
        WHERE d.journey_id = j.id AND d.user_id = target_user AND coalesce(d.status, '') <> 'rejected'))
      AND EXISTS (
        SELECT 1 FROM public.papas p
        WHERE p.program_id = target_program AND p.is_music_minister AND coalesce(p.is_deleted, false) = false
          AND (p.id = j.papa_id OR EXISTS (
            SELECT 1 FROM public.journey_papas jp WHERE jp.journey_id = j.id AND jp.papa_id = p.id)))
  );
$$;
REVOKE ALL ON FUNCTION public.is_music_minister_duty_officer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_music_minister_duty_officer(uuid, uuid) TO authenticated, service_role;

-- Restated from 20261129150000_oscar_chat_rooms.sql with two changes: the Music
-- Ministers room, and no Papa room for a music minister.
CREATE OR REPLACE FUNCTION public.can_access_chat_room(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_team text;
  platform_admin boolean;
  oscar_slug text;
  music_room boolean := coalesce(target_team = 'music_ministers', false);
  room_choice boolean;
BEGIN
  SELECT u.team INTO caller_team FROM public.users u
  WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active';
  IF NOT FOUND THEN RETURN false; END IF;
  platform_admin := public.is_platform_admin();

  IF target_team IS NOT NULL AND NOT music_room THEN
    IF target_program_id IS NOT NULL OR target_papa_id IS NOT NULL THEN RETURN false; END IF;
    IF left(target_team, 6) = 'oscar:' THEN
      oscar_slug := substring(target_team FROM 7);
      RETURN public.is_chat_oscar_unit(oscar_slug)
        AND (platform_admin OR public.is_unit_member(oscar_slug));
    END IF;
    RETURN target_team IN ('strength', 'wisdom', 'swift')
      AND (platform_admin OR caller_team = target_team);
  END IF;
  IF target_program_id IS NULL THEN RETURN false; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.programs p WHERE p.id = target_program_id
      AND lower(trim(coalesce(p.status, ''))) <> 'archived'
      AND coalesce((to_jsonb(p)->>'is_archived')::boolean, false) = false
      AND coalesce((to_jsonb(p)->>'is_deleted')::boolean, false) = false
  ) THEN RETURN false; END IF;

  IF music_room THEN
    -- The room exists while the programme has a music minister.
    IF target_papa_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.papas p WHERE p.program_id = target_program_id
        AND p.is_music_minister AND coalesce(p.is_deleted, false) = false
    ) THEN RETURN false; END IF;
    IF platform_admin THEN RETURN true; END IF;
    -- An administrator's choice overrides the automatic rule, either way.
    SELECT member.allowed INTO room_choice FROM public.chat_music_room_members member
    WHERE member.program_id = target_program_id AND member.user_id = auth.uid();
    IF FOUND THEN RETURN room_choice; END IF;
    RETURN public.is_music_minister_duty_officer(auth.uid(), target_program_id);
  END IF;

  IF target_papa_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.papas p WHERE p.id = target_papa_id
      AND p.program_id = target_program_id AND coalesce(p.is_deleted, false) = false
      AND NOT p.is_music_minister
  ) THEN RETURN false; END IF;

  IF platform_admin THEN RETURN true; END IF;

  -- An executive/admin removal overrides every automatic rule below.
  IF EXISTS (
    SELECT 1 FROM public.chat_room_removals removal
    WHERE removal.user_id = auth.uid()
      AND removal.program_id = target_program_id
      AND removal.papa_id IS NOT DISTINCT FROM target_papa_id
  ) THEN RETURN false; END IF;

  IF target_papa_id IS NULL AND (
    EXISTS (
      SELECT 1 FROM public.current_title_assignments assignment
      WHERE assignment.program_id = target_program_id
        AND assignment.user_id = auth.uid() AND assignment.is_active = true
    ) OR public.is_available_program_duty_officer(auth.uid(), target_program_id)
  ) THEN RETURN true; END IF;

  IF target_papa_id IS NOT NULL AND public.is_papa_duty_officer(auth.uid(), target_papa_id) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.chat_room_memberships membership
    WHERE membership.user_id = auth.uid()
      AND membership.program_id = target_program_id
      AND membership.papa_id IS NOT DISTINCT FROM target_papa_id
  );
END;
$$;

COMMENT ON FUNCTION public.can_access_chat_room(uuid, uuid, text) IS
  'Team room: that team; Oscar room (team = oscar:<slug>): active unit members; Program room: title assignees and available journey DOs; Papa room: that Papa''s DOs; Music Ministers room (team = music_ministers with a programme): the DOs of its music ministers, who have no Papa room; plus explicit invitations; minus admin removals. Platform admins and executives: every room.';
REVOKE ALL ON FUNCTION public.can_access_chat_room(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_room(uuid, uuid, text) TO authenticated, service_role;

-- Restated from 20261129150000 with the 'music' line.
CREATE OR REPLACE FUNCTION public.can_access_chat_topic(topic text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE room_key text; kind text; identifier text; program_id uuid;
BEGIN
  IF left(topic, 10) <> 'chat-room:' THEN RETURN false; END IF;
  room_key := substring(topic FROM 11);
  IF array_length(string_to_array(room_key, ':'), 1) <> 2 THEN RETURN false; END IF;
  kind := split_part(room_key, ':', 1);
  identifier := split_part(room_key, ':', 2);
  IF kind = 'team' THEN RETURN public.can_access_chat_room(NULL, NULL, identifier); END IF;
  IF kind = 'oscar' THEN RETURN public.can_access_chat_room(NULL, NULL, 'oscar:' || identifier); END IF;
  IF identifier !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  IF kind = 'program' THEN RETURN public.can_access_chat_room(identifier::uuid, NULL, NULL); END IF;
  IF kind = 'music' THEN RETURN public.can_access_chat_room(identifier::uuid, NULL, 'music_ministers'); END IF;
  IF kind = 'papa' THEN
    SELECT p.program_id INTO program_id FROM public.papas p WHERE p.id = identifier::uuid;
    IF program_id IS NULL THEN RETURN false; END IF;
    RETURN public.can_access_chat_room(program_id, identifier::uuid, NULL);
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.can_access_chat_topic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_topic(text) TO authenticated, service_role;

-- As for Oscar rooms: the older permissive policies only accept no team, the
-- caller's own team, or is_admin(). The restrictive guards still apply.
DROP POLICY IF EXISTS chat_music_room_read ON public.chat_messages;
CREATE POLICY chat_music_room_read ON public.chat_messages FOR SELECT TO authenticated
USING (team = 'music_ministers' AND public.can_access_chat_room(program_id, papa_id, team));

DROP POLICY IF EXISTS chat_music_room_post ON public.chat_messages;
CREATE POLICY chat_music_room_post ON public.chat_messages FOR INSERT TO authenticated
WITH CHECK (
  team = 'music_ministers' AND sender_id = auth.uid()
  AND public.can_access_chat_room(program_id, papa_id, team)
);

-- ─── 5. Live updates ────────────────────────────────────────────────────────
-- Restated from 20261220150000 with one line: this room's own topic.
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
    WHEN message.team = 'music_ministers' THEN 'chat-feed:music:' || message.program_id::text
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

-- ─── 6. Put on duty again after a removal ───────────────────────────────────
-- Restated from 20261120120000: making an officer the duty officer of a music
-- minister also lifts their removal from the Music Ministers room.
CREATE OR REPLACE FUNCTION public.clear_journey_chat_removals(target_user uuid, target_journey uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  journey_program uuid;
  journey_papa uuid;
BEGIN
  IF target_user IS NULL OR target_journey IS NULL THEN RETURN; END IF;
  SELECT j.program_id, j.papa_id INTO journey_program, journey_papa
  FROM public.journeys j
  WHERE j.id = target_journey
    AND coalesce(j.is_deleted, false) = false
    AND j.status::text <> 'cancelled';
  IF NOT FOUND OR journey_program IS NULL THEN RETURN; END IF;

  DELETE FROM public.chat_room_removals removal
  WHERE removal.user_id = target_user
    AND removal.program_id = journey_program
    AND (
      removal.papa_id IS NULL
      OR removal.papa_id = journey_papa
      OR removal.papa_id IN (SELECT jp.papa_id FROM public.journey_papas jp WHERE jp.journey_id = target_journey)
    );

  DELETE FROM public.chat_music_room_members member
  WHERE member.user_id = target_user
    AND member.program_id = journey_program
    AND NOT member.allowed
    AND EXISTS (
      SELECT 1 FROM public.papas p
      WHERE p.program_id = journey_program AND p.is_music_minister
        AND (p.id = journey_papa
          OR p.id IN (SELECT jp.papa_id FROM public.journey_papas jp WHERE jp.journey_id = target_journey))
    );
END;
$$;

-- ─── 7. Telling an officer they were added ──────────────────────────────────
-- As notify_chat_room_join() does for the Program chat and Papa rooms.
CREATE OR REPLACE FUNCTION public.notify_music_room_join()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE program_name text;
BEGIN
  IF NOT NEW.allowed THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' THEN IF OLD.allowed THEN RETURN NULL; END IF; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.user_id AND is_active = true AND activation_status = 'active') THEN RETURN NULL; END IF;
  SELECT name INTO program_name FROM public.programs WHERE id = NEW.program_id;
  INSERT INTO public.notifications(user_id, title, message, type, channel, metadata)
  VALUES (NEW.user_id, 'Added to a chat room',
    'You can now join the Music Ministers chat for ' || coalesce(program_name, 'this program') || '.', 'chat', 'push',
    jsonb_build_object('kind', 'chat_room_join', 'program_id', NEW.program_id, 'url', '/chat?programId=' || NEW.program_id || '&team=music_ministers'));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_music_room_join() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_music_room_notify_join ON public.chat_music_room_members;
CREATE TRIGGER chat_music_room_notify_join AFTER INSERT OR UPDATE OF allowed ON public.chat_music_room_members
  FOR EACH ROW EXECUTE FUNCTION public.notify_music_room_join();

NOTIFY pgrst, 'reload schema';

COMMIT;
