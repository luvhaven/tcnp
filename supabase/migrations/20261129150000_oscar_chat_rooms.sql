-- Oscar chat rooms: one members-only room per Oscar (unit).
--
-- A room is a chat_messages row with program_id/papa_id NULL and
-- team = 'oscar:<unit slug>' (e.g. 'oscar:alpha'). Reusing the team column
-- keeps every existing chat path (room guard, visibility, reply checks, read
-- receipts, unread counts, moderation) working unchanged: they all pass
-- (program_id, papa_id, team) to can_access_chat_room().
--
-- Who is in a room:
--   * active members (member / sub_lead / head) of that active unit;
--   * platform admins and executives (is_platform_admin) see and post in every
--     Oscar room. Who is LISTED as a member is decided by the app
--     (/api/chat/room-members): executives in every room, admins only in the
--     Oscar they belong to.
-- Moderation (soft delete / clear reports) runs through /api/admin/chat with
-- the service role: the Oscar's head, executives and admins.
--
-- Echo is not a standalone Oscar any more and gets no room.
-- Repeatable: CREATE OR REPLACE, DROP ... IF EXISTS.

BEGIN;

-- ─── 1. Allow 'oscar:<slug>' in chat_messages.team ──────────────────────────
DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.conrelid = 'public.chat_messages'::regclass AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%team%'
  LOOP
    EXECUTE format('ALTER TABLE public.chat_messages DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END;
$$;

ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_room_team_check
  CHECK (team IS NULL OR team IN ('strength', 'wisdom', 'swift') OR team ~ '^oscar:[a-z_]+$');

-- ─── 2. Which units have a chat room ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_chat_oscar_unit(unit_slug text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT unit_slug IS NOT NULL AND unit_slug <> 'echo' AND EXISTS (
    SELECT 1 FROM public.units unit_record
    WHERE unit_record.slug = unit_slug AND unit_record.is_active = true
  );
$$;

-- ─── 3. Room access ─────────────────────────────────────────────────────────
-- Same body as 20261031121000_chat_auto_members_and_removals.sql, plus the
-- Oscar branch inside the team block.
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
BEGIN
  SELECT u.team INTO caller_team FROM public.users u
  WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active';
  IF NOT FOUND THEN RETURN false; END IF;
  platform_admin := public.is_platform_admin();

  IF target_team IS NOT NULL THEN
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
  IF target_papa_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.papas p WHERE p.id = target_papa_id
      AND p.program_id = target_program_id AND coalesce(p.is_deleted, false) = false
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
  'Team room: that team; Oscar room (team = oscar:<slug>): active unit members; Program room: title assignees and available journey DOs; Papa room: that Papa''s DOs; plus explicit invitations; minus admin removals. Platform admins and executives: every room.';

-- ─── 4. Realtime typing/presence topics: chat-room:oscar:<slug> ─────────────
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
  IF kind = 'papa' THEN
    SELECT p.program_id INTO program_id FROM public.papas p WHERE p.id = identifier::uuid;
    IF program_id IS NULL THEN RETURN false; END IF;
    RETURN public.can_access_chat_room(program_id, identifier::uuid, NULL);
  END IF;
  RETURN false;
END;
$$;

-- ─── 5. Permissive read/post for Oscar rooms ────────────────────────────────
-- The legacy permissive team policies only accept team IS NULL, the caller's
-- own team, or is_admin(). These add Oscar rooms. The restrictive guards
-- (chat_room_access_guard, chat_message_visibility_guard,
-- chat_message_sender_guard) and the change-guard trigger still apply.
DROP POLICY IF EXISTS chat_oscar_room_read ON public.chat_messages;
CREATE POLICY chat_oscar_room_read ON public.chat_messages FOR SELECT TO authenticated
USING (left(team, 6) = 'oscar:' AND public.can_access_chat_room(program_id, papa_id, team));

DROP POLICY IF EXISTS chat_oscar_room_post ON public.chat_messages;
CREATE POLICY chat_oscar_room_post ON public.chat_messages FOR INSERT TO authenticated
WITH CHECK (
  left(team, 6) = 'oscar:' AND sender_id = auth.uid()
  AND public.can_access_chat_room(program_id, papa_id, team)
);

REVOKE ALL ON FUNCTION public.is_chat_oscar_unit(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_chat_oscar_unit(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.can_access_chat_room(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_room(uuid, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.can_access_chat_topic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_topic(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
