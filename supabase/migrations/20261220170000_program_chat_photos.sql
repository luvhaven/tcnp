-- Photos in programme chats (2026-12-20).
--
-- Team chats already take photos from their heads, admins and executives
-- (20261214130000). This lets anyone who can open a programme's chat post a
-- photo there. Team chats keep their rule; Papa and Oscar rooms still take
-- no photos.
--
-- Nothing new is stored: a photo is still one entry in
-- chat_messages.attachments, and the file is still in the private
-- `chat-photos` bucket. Programme photos use their own folder:
--   program/<programme id>/<uploader id>/<message id>.<ext>
-- Team photos stay at <team>/<uploader id>/<message id>.<ext>.
--
-- Reading a programme photo needs access to that programme's chat, so a link
-- cannot be opened by someone outside it.
--
-- Safe to re-run. The app works without it: until it is applied the upload is
-- refused and the app says programme photos are not switched on yet.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The programme a photo path belongs to, or NULL for any other path.
CREATE OR REPLACE FUNCTION public.chat_photo_program(object_name text)
RETURNS uuid
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN object_name ~ '^program/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
      THEN split_part(object_name, '/', 2)::uuid
  END;
$$;

REVOKE ALL ON FUNCTION public.chat_photo_program(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_photo_program(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_post_program_chat_photo(target_program uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT target_program IS NOT NULL
    AND public.can_access_chat_room(target_program, NULL, NULL)
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active'
    );
$$;

COMMENT ON FUNCTION public.can_post_program_chat_photo(uuid) IS
  'True when the caller may post a photo in this programme''s chat: any active officer who can open that chat.';

REVOKE ALL ON FUNCTION public.can_post_program_chat_photo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_post_program_chat_photo(uuid) TO authenticated, service_role;

-- Restated from 20261214130000 with the programme branch added. The checks on
-- the shape of the attachment and the team rule are unchanged.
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

-- The bucket and its 3 MB limit are unchanged. Each policy keeps its team
-- rule for team paths and adds the programme rule for programme paths.
DROP POLICY IF EXISTS chat_photos_select ON storage.objects;
CREATE POLICY chat_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-photos' AND CASE
    WHEN public.chat_photo_program(name) IS NOT NULL
      THEN public.can_access_chat_room(public.chat_photo_program(name), NULL, NULL)
    ELSE public.can_access_chat_room(NULL, NULL, split_part(name, '/', 1))
  END);
DROP POLICY IF EXISTS chat_photos_insert ON storage.objects;
CREATE POLICY chat_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-photos' AND CASE
    WHEN public.chat_photo_program(name) IS NOT NULL
      THEN split_part(name, '/', 3) = auth.uid()::text
        AND public.can_post_program_chat_photo(public.chat_photo_program(name))
    ELSE split_part(name, '/', 2) = auth.uid()::text
      AND public.can_post_chat_photo(split_part(name, '/', 1))
  END);
DROP POLICY IF EXISTS chat_photos_delete ON storage.objects;
CREATE POLICY chat_photos_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'chat-photos' AND (
    public.is_platform_admin()
    OR CASE
      WHEN public.chat_photo_program(name) IS NOT NULL THEN split_part(name, '/', 3) = auth.uid()::text
      ELSE split_part(name, '/', 2) = auth.uid()::text
    END));

NOTIFY pgrst, 'reload schema';

COMMIT;
