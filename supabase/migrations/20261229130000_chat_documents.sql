-- Documents in chats (2026-12-29).
--
-- Anyone who can open a chat can send documents in it (PDF, Office,
-- OpenDocument, RTF, text), in every kind of room: team, programme, Papa,
-- Oscar and Music Ministers. Whoever can read the message can download its
-- documents, so a restricted (@@) message keeps them to the same people.
--
-- Every upload is treated as hostile:
--   1. The server reserves a random storage key (reserve_chat_document).
--   2. For five minutes, that officer may create that one object. Nobody may
--      read, replace, list or delete objects in the bucket from a browser.
--   3. The server reads the object back, checks its real content, and only
--      then sets verified_at. Anything that fails is removed.
--   4. A message may name only the sender's own checked documents, reserved
--      for that same room. The name and size it shows come from this table,
--      never from the sender.
-- Downloads are streamed by the server, and only when status = 'clean'.
-- Removing a message removes its documents.
--
-- Rows are written only by the server and the triggers below.
--
-- Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.chat_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- The room it was reserved for; the same three values as chat_messages.
  program_id uuid,
  papa_id uuid,
  team text,
  -- The message that carries it, set when that message is sent. Not a foreign
  -- key: the row must outlive its message until the stored file is gone.
  message_id uuid,
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 255),
  storage_key text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'clean', 'rejected')),
  -- Set when the server has checked the stored content.
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set first when a document is removed: it disappears at once, and the row
  -- stays only until the stored file is gone too, so nothing is orphaned.
  deleted_at timestamptz,
  CONSTRAINT chat_documents_clean_is_verified CHECK (status <> 'clean' OR verified_at IS NOT NULL)
);

COMMENT ON TABLE public.chat_documents IS
  'Documents sent in chats. Written only by the server; files live in the private chat-documents bucket.';

CREATE INDEX IF NOT EXISTS chat_documents_owner_idx ON public.chat_documents(owner_id);
CREATE INDEX IF NOT EXISTS chat_documents_message_idx ON public.chat_documents(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_documents_cleanup_idx ON public.chat_documents(created_at)
  WHERE deleted_at IS NOT NULL OR message_id IS NULL;

ALTER TABLE public.chat_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.chat_documents TO authenticated;
GRANT ALL ON public.chat_documents TO service_role;

-- Not sent yet: only the officer who uploaded it. Sent: whoever can read the message.
CREATE OR REPLACE FUNCTION public.can_access_chat_document(document_owner uuid, document_message uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN document_message IS NULL
    THEN coalesce(document_owner = auth.uid(), false) AND public.is_active_member()
    ELSE public.can_access_chat_message(document_message)
  END;
$$;
REVOKE ALL ON FUNCTION public.can_access_chat_document(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chat_document(uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS chat_documents_select ON public.chat_documents;
CREATE POLICY chat_documents_select ON public.chat_documents FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND public.can_access_chat_document(owner_id, message_id));

-- Reserves one upload. The server has already checked that the officer can
-- open the room. The quota check and the insert run under a per-officer lock,
-- so parallel uploads cannot slip past the 100 MB total together.
CREATE OR REPLACE FUNCTION public.reserve_chat_document(
  p_owner uuid, p_program uuid, p_papa uuid, p_team text, p_name text, p_mime text, p_size bigint
)
RETURNS TABLE(document_id uuid, document_key text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  used bigint;
  new_id uuid := gen_random_uuid();
  new_key text := 'uploads/' || p_owner::text || '/' || gen_random_uuid()::text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_documents:' || p_owner::text, 0));
  SELECT coalesce(sum(d.size_bytes), 0) INTO used
  FROM public.chat_documents d WHERE d.owner_id = p_owner AND d.deleted_at IS NULL;
  IF used + p_size > 104857600 THEN
    RAISE EXCEPTION 'document quota reached' USING ERRCODE = 'P0001', HINT = 'quota';
  END IF;
  INSERT INTO public.chat_documents(id, owner_id, program_id, papa_id, team, original_name, storage_key, mime_type, size_bytes)
  VALUES (new_id, p_owner, p_program, p_papa, p_team, p_name, new_key, p_mime, p_size);
  RETURN QUERY SELECT new_id, new_key;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_chat_document(uuid, uuid, uuid, text, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_chat_document(uuid, uuid, uuid, text, text, text, bigint) TO service_role;

-- True while the caller may create this exact object: their own reservation,
-- not yet checked, less than five minutes old.
CREATE OR REPLACE FUNCTION public.can_upload_chat_document(object_name text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_member() AND EXISTS (
    SELECT 1 FROM public.chat_documents d
    WHERE d.storage_key = object_name
      AND d.owner_id = auth.uid()
      AND d.status = 'pending'
      AND d.verified_at IS NULL
      AND d.deleted_at IS NULL
      AND d.created_at > now() - interval '5 minutes'
  );
$$;
REVOKE ALL ON FUNCTION public.can_upload_chat_document(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_chat_document(text) TO authenticated, service_role;

-- Private bucket. Storage stops reading an upload once it passes 10 MB.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-documents', 'chat-documents', false, 10485760, ARRAY[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'application/rtf', 'text/plain', 'text/csv', 'text/markdown'
])
ON CONFLICT (id) DO UPDATE SET public = false,
  file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- INSERT only. With no SELECT, UPDATE or DELETE policy, a browser can never
-- read, list, overwrite or remove anything in this bucket.
DROP POLICY IF EXISTS chat_documents_insert ON storage.objects;
CREATE POLICY chat_documents_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-documents' AND public.can_upload_chat_document(name));

-- ─── Messages ───────────────────────────────────────────────────────────────

-- Runs after chat_messages_guard_changes and before chat_messages_guard_photo
-- (triggers fire in name order).
CREATE OR REPLACE FUNCTION public.guard_chat_message_documents()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  entry jsonb;
  document public.chat_documents;
  checked jsonb := '[]'::jsonb;
BEGIN
  IF public.is_trusted_backend() THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.attachments) IS DISTINCT FROM 'array' THEN RETURN NEW; END IF;
  -- Messages without a document are left to the photo rules.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.attachments) item WHERE item ->> 'type' = 'document') THEN RETURN NEW; END IF;

  IF jsonb_array_length(NEW.attachments) > 5 THEN
    RAISE EXCEPTION 'A message can carry up to 5 documents' USING ERRCODE = '23514';
  END IF;
  FOR entry IN SELECT item FROM jsonb_array_elements(NEW.attachments) item LOOP
    IF entry ->> 'type' IS DISTINCT FROM 'document'
      OR coalesce(entry ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'That document could not be attached' USING ERRCODE = '23514';
    END IF;
    UPDATE public.chat_documents d SET message_id = NEW.id
    WHERE d.id = (entry ->> 'id')::uuid
      AND d.owner_id = auth.uid() AND d.owner_id = NEW.sender_id
      AND d.program_id IS NOT DISTINCT FROM NEW.program_id
      AND d.papa_id IS NOT DISTINCT FROM NEW.papa_id
      AND d.team IS NOT DISTINCT FROM NEW.team
      AND d.message_id IS NULL
      AND d.verified_at IS NOT NULL AND d.status <> 'rejected' AND d.deleted_at IS NULL
    RETURNING d.* INTO document;
    IF NOT FOUND THEN
      -- A repeat of a message that was already saved: let the message's own
      -- id refuse it, which the app recognises as "already sent".
      IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = NEW.id AND m.sender_id = auth.uid()) THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'That document could not be attached' USING ERRCODE = '23514';
    END IF;
    checked := checked || jsonb_build_object('type', 'document', 'id', document.id,
      'name', document.original_name, 'mime', document.mime_type, 'size', document.size_bytes);
  END LOOP;
  NEW.attachments := checked;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_chat_message_documents() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_guard_documents ON public.chat_messages;
CREATE TRIGGER chat_messages_guard_documents BEFORE INSERT ON public.chat_messages
FOR EACH ROW EXECUTE FUNCTION public.guard_chat_message_documents();

-- Restated from 20261220170000. The only change: a message whose attachments
-- are documents has been checked in full above and is not a photo.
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

-- However a message is removed (by its sender, a moderator, a bulk delete or
-- with its sender's account), its documents go with it. The server then
-- removes the stored files (lib/documents/store.ts cleanUpDocuments).
CREATE OR REPLACE FUNCTION public.remove_chat_message_documents()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.chat_documents SET deleted_at = now()
  WHERE message_id = OLD.id AND deleted_at IS NULL;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.remove_chat_message_documents() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_documents_deleted ON public.chat_messages;
CREATE TRIGGER chat_messages_documents_deleted AFTER DELETE ON public.chat_messages
FOR EACH ROW WHEN (OLD.attachments IS NOT NULL AND OLD.attachments <> '[]'::jsonb)
EXECUTE FUNCTION public.remove_chat_message_documents();
DROP TRIGGER IF EXISTS chat_messages_documents_removed ON public.chat_messages;
CREATE TRIGGER chat_messages_documents_removed AFTER UPDATE OF deleted_at ON public.chat_messages
FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND OLD.attachments IS NOT NULL AND OLD.attachments <> '[]'::jsonb)
EXECUTE FUNCTION public.remove_chat_message_documents();

NOTIFY pgrst, 'reload schema';

COMMIT;
