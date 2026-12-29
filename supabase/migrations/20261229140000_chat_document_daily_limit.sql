-- Chat documents: 100 MB a day instead of 100 MB for good (2026-12-29).
--
-- The first version added up everything an officer had ever sent, so anyone who
-- sends documents regularly would have been stopped for good in the end. The
-- limit now covers the last 24 hours only: it still stops one account filling
-- the storage in an afternoon, and nobody has to delete old messages.
--
-- Everything else in the function is as in 20261229130000. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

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
  FROM public.chat_documents d
  WHERE d.owner_id = p_owner AND d.deleted_at IS NULL AND d.created_at > now() - interval '24 hours';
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

COMMIT;
