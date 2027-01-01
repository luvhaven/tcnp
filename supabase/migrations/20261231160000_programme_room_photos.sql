-- Photos in Papa rooms and Music Ministers rooms (2026-12-31).
--
-- A programme's main chat already takes photos from everyone in it, and team
-- chats from their heads, admins and executives. The other rooms of a
-- programme took none. Now admins, executives, the Head of Command, the Head
-- of Operations and the programme's own HOP can post photos there, in any such
-- room they can open. Everyone in the room can see them. Oscar rooms still
-- take none.
--
-- The files are in the same private `chat-photos` bucket, in folders of their own:
--   papa/<papa id>/<uploader id>/<message id>.<ext>
--   music/<programme id>/<uploader id>/<message id>.<ext>
--
-- Adds two functions, and restates one trigger function and three storage
-- policies with these rooms added; every existing rule is unchanged. No table
-- is changed. Safe to re-run. The app works without it: until it is applied
-- the upload is refused and the app says so.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.can_post_programme_room_photo(target_program uuid, target_papa uuid, target_team text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT target_program IS NOT NULL
    AND ((target_papa IS NOT NULL AND target_team IS NULL) OR (target_papa IS NULL AND target_team = 'music_ministers'))
    AND public.can_access_chat_room(target_program, target_papa, target_team)
    AND (
      public.is_platform_admin()
      OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active'
        AND u.role::text IN ('head_of_command', 'head_of_operations', 'hop'))
      OR public.is_programme_head(target_program)
    );
$$;
COMMENT ON FUNCTION public.can_post_programme_room_photo(uuid, uuid, text) IS
  'True when the caller may post a photo in this Papa room or Music Ministers room: admins, executives, the Head of Command, the Head of Operations and the programme''s own HOP, each only in a room they can open.';
REVOKE ALL ON FUNCTION public.can_post_programme_room_photo(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_post_programme_room_photo(uuid, uuid, text) TO authenticated, service_role;

-- Whether the caller may see (or, with posting, upload) a file in one of
-- these rooms' folders. NULL for a path that is not in one.
CREATE OR REPLACE FUNCTION public.can_use_programme_room_photo(object_name text, posting boolean)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  room_program uuid;
  room_papa uuid;
  room_team text;
BEGIN
  IF object_name IS NULL OR object_name !~ '^(papa|music)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' THEN RETURN NULL; END IF;
  IF split_part(object_name, '/', 1) = 'papa' THEN
    room_papa := split_part(object_name, '/', 2)::uuid;
    SELECT p.program_id INTO room_program FROM public.papas p WHERE p.id = room_papa;
  ELSE
    room_program := split_part(object_name, '/', 2)::uuid;
    room_team := 'music_ministers';
  END IF;
  IF room_program IS NULL THEN RETURN false; END IF;
  IF posting THEN
    RETURN split_part(object_name, '/', 3) = auth.uid()::text
      AND public.can_post_programme_room_photo(room_program, room_papa, room_team);
  END IF;
  RETURN public.can_access_chat_room(room_program, room_papa, room_team);
END;
$$;
REVOKE ALL ON FUNCTION public.can_use_programme_room_photo(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_use_programme_room_photo(text, boolean) TO authenticated, service_role;

-- Restated from 20261229130000 with the Papa and Music Ministers rooms added.
CREATE OR REPLACE FUNCTION public.guard_chat_message_photo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  photo jsonb;
  folder text;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF NEW.attachments IS NULL OR NEW.attachments = '[]'::jsonb THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.attachments) = 'array' AND NEW.attachments -> 0 ->> 'type' = 'document' THEN RETURN NEW; END IF;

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

  IF NEW.program_id IS NOT NULL AND (NEW.papa_id IS NOT NULL OR NEW.team = 'music_ministers') THEN
    IF public.can_post_programme_room_photo(NEW.program_id, NEW.papa_id, NEW.team) IS NOT TRUE THEN
      RAISE EXCEPTION 'Only admins, executives, the Head of Command and HOPs can post photos here' USING ERRCODE = '42501';
    END IF;
    folder := CASE WHEN NEW.papa_id IS NOT NULL THEN 'papa/' || NEW.papa_id::text ELSE 'music/' || NEW.program_id::text END;
  ELSIF NEW.team IS NOT NULL THEN
    IF NOT public.can_post_chat_photo(NEW.team) THEN
      RAISE EXCEPTION 'Only admins, executives, the Head of Command and the team head can post photos here' USING ERRCODE = '42501';
    END IF;
    folder := NEW.team;
  ELSIF NEW.program_id IS NOT NULL THEN
    IF NOT public.can_post_program_chat_photo(NEW.program_id) THEN
      RAISE EXCEPTION 'You cannot post photos in this chat' USING ERRCODE = '42501';
    END IF;
    folder := 'program/' || NEW.program_id::text;
  ELSE
    RAISE EXCEPTION 'Photos cannot be posted in this chat' USING ERRCODE = '42501';
  END IF;
  -- The file must be the sender's own upload for this room.
  IF coalesce(photo ->> 'path', '') !~ ('^' || folder || '/' || NEW.sender_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
    RAISE EXCEPTION 'That photo could not be attached' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_chat_message_photo() FROM PUBLIC, anon, authenticated;

-- Restated from 20261220170000, each with one line for these rooms.
DROP POLICY IF EXISTS chat_photos_select ON storage.objects;
CREATE POLICY chat_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-photos' AND CASE
    WHEN public.chat_photo_program(name) IS NOT NULL
      THEN public.can_access_chat_room(public.chat_photo_program(name), NULL, NULL)
    WHEN split_part(name, '/', 1) IN ('papa', 'music') THEN public.can_use_programme_room_photo(name, false)
    ELSE public.can_access_chat_room(NULL, NULL, split_part(name, '/', 1))
  END);
DROP POLICY IF EXISTS chat_photos_insert ON storage.objects;
CREATE POLICY chat_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-photos' AND CASE
    WHEN public.chat_photo_program(name) IS NOT NULL
      THEN split_part(name, '/', 3) = auth.uid()::text
        AND public.can_post_program_chat_photo(public.chat_photo_program(name))
    WHEN split_part(name, '/', 1) IN ('papa', 'music') THEN public.can_use_programme_room_photo(name, true)
    ELSE split_part(name, '/', 2) = auth.uid()::text
      AND public.can_post_chat_photo(split_part(name, '/', 1))
  END);
DROP POLICY IF EXISTS chat_photos_delete ON storage.objects;
CREATE POLICY chat_photos_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'chat-photos' AND (
    public.is_platform_admin()
    OR CASE
      WHEN split_part(name, '/', 1) IN ('program', 'papa', 'music') THEN split_part(name, '/', 3) = auth.uid()::text
      ELSE split_part(name, '/', 2) = auth.uid()::text
    END));

NOTIFY pgrst, 'reload schema';

COMMIT;
