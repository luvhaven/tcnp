-- Photos in team chats (2026-12-14).
--
-- For now only these officers may post a photo, and only in a team chat
-- (Strength, Wisdom, Swift) they can open:
--   - admins and executives (platform rank 80 and above),
--   - the Head of Command,
--   - the head of that team.
-- Everyone in the room can see the photo.
--
-- No table change: the photo is described in chat_messages.attachments, a
-- column that already exists, was never used by the app, and that the
-- existing guard already refuses to change after a message is sent. Until
-- now nothing checked what an officer put there on INSERT; this migration
-- closes that: an attachment must be exactly one photo, in the sender's own
-- folder, posted by someone allowed to.
--
-- The files live in a private bucket. Reading one needs access to the team's
-- room, so a link cannot be opened by someone outside the team.
--
-- Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.can_post_chat_photo(target_team text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT target_team IN ('strength', 'wisdom', 'swift')
    AND public.can_access_chat_room(NULL, NULL, target_team)
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active'
        AND (
          coalesce(public.current_user_platform_rank(), 0) >= 80
          OR u.role::text = 'head_of_command'
          OR (coalesce(u.is_team_head, false) AND u.team = target_team)
        )
    );
$$;

COMMENT ON FUNCTION public.can_post_chat_photo(text) IS
  'True when the caller may post a photo in this team chat: admins, executives, the Head of Command, and the head of that team, each only in a team room they can open.';

REVOKE ALL ON FUNCTION public.can_post_chat_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_post_chat_photo(text) TO authenticated, service_role;

-- Runs after chat_messages_guard_changes (triggers fire in name order), which
-- has already checked the room, the sender and the text.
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
  IF NEW.team IS NULL OR NOT public.can_post_chat_photo(NEW.team) THEN
    RAISE EXCEPTION 'Only admins, executives, the Head of Command and the team head can post photos here' USING ERRCODE = '42501';
  END IF;
  -- The file must be the sender's own upload for this room.
  IF coalesce(photo ->> 'path', '') !~ ('^' || NEW.team || '/' || NEW.sender_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
    RAISE EXCEPTION 'That photo could not be attached' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_chat_message_photo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_guard_photo ON public.chat_messages;
CREATE TRIGGER chat_messages_guard_photo BEFORE INSERT ON public.chat_messages
FOR EACH ROW EXECUTE FUNCTION public.guard_chat_message_photo();

-- Private bucket: 3 MB a photo (the app shrinks photos before upload).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-photos', 'chat-photos', false, 3145728, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- Paths are <team>/<uploader id>/<message id>.<ext>.
DROP POLICY IF EXISTS chat_photos_select ON storage.objects;
CREATE POLICY chat_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat-photos' AND public.can_access_chat_room(NULL, NULL, split_part(name, '/', 1)));
DROP POLICY IF EXISTS chat_photos_insert ON storage.objects;
CREATE POLICY chat_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-photos'
    AND split_part(name, '/', 2) = auth.uid()::text
    AND public.can_post_chat_photo(split_part(name, '/', 1)));
DROP POLICY IF EXISTS chat_photos_delete ON storage.objects;
CREATE POLICY chat_photos_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'chat-photos'
    AND (split_part(name, '/', 2) = auth.uid()::text OR public.is_platform_admin()));

NOTIFY pgrst, 'reload schema';

COMMIT;
