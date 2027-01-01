/** Server-only helpers for the documents API: who is asking, removal and logs. */
import { after, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { canSendDocumentsAnywhere } from './rules'
import { reportServerError } from '@/lib/monitoring/report-server-error'

export const DOCUMENT_BUCKET = 'chat-documents'
export const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }

/** An upload that was never finished, or finished but never sent. */
const ABANDONED_AFTER_MS = 60 * 60 * 1000
const CLEANUP_BATCH = 100
const CLEANUP_ROUNDS = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type AdminClient = ReturnType<typeof createAdminClient>

export function documentError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_HEADERS })
}

/** Sessions are cookies, so a change must come from our own pages. */
export function isSameOrigin(request: Request): boolean {
  return request.headers.get('origin') === new URL(request.url).origin
}

/** Who is asking, or the refusal to send back. A check that got no answer is a 503, never a refusal. */
export async function getDocumentCaller() {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError && isServerFault(authError)) return { error: documentError(ACCESS_NOT_CHECKED, 503) } as const
  if (authError || !user) return { error: documentError('Sign in to use documents', 401) } as const
  const { data: profile, error } = await auth.from('users')
    .select('id, role, has_admin_access, activation_status, is_active')
    .eq('id', user.id).maybeSingle()
  if (error) return { error: documentError(ACCESS_NOT_CHECKED, 503) } as const
  if (!profile || profile.activation_status !== 'active' || profile.is_active !== true) {
    return { error: documentError('Your account cannot use documents', 403) } as const
  }
  return {
    /** Carries the officer's own session, so RLS applies. */
    auth,
    /** Service role: bypasses RLS. Use only after a permission check. */
    admin: createAdminClient(),
    userId: profile.id,
    canSendAnywhere: canSendDocumentsAnywhere(profile),
  } as const
}

type Caller = Exclude<Awaited<ReturnType<typeof getDocumentCaller>>, { error: unknown }>

export const DOCUMENT_COLUMNS = 'id, owner_id, message_id, original_name, storage_key, mime_type, size_bytes, status, verified_at, created_at'

/**
 * A document the caller may see, or null: their own until it is sent, then
 * anyone's whose message they can read. RLS decides first; the same rule is
 * checked again here so neither layer is the only one.
 */
export async function findDocument(caller: Caller, id: string) {
  if (!UUID.test(id)) return null
  const { data, error } = await caller.auth.from('chat_documents')
    .select(DOCUMENT_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw error
  if (!data) return null
  if (!data.message_id) return data.owner_id === caller.userId ? data : null
  const { data: readable, error: accessError } = await caller.auth.rpc('can_access_chat_message', { target_message_id: data.message_id })
  if (accessError) throw accessError
  return readable === true ? data : null
}

/** The caller's own document that no message carries yet: the only kind they may check or withdraw. */
export async function findUnsentDocument(caller: Caller, id: string) {
  const document = await findDocument(caller, id)
  return document && !document.message_id && document.owner_id === caller.userId ? document : null
}

type DocumentRow = NonNullable<Awaited<ReturnType<typeof findDocument>>>

/** What the browser needs, and no more: the storage key stays on the server. */
export function publicDocument(row: Pick<DocumentRow, 'id' | 'original_name' | 'mime_type' | 'size_bytes' | 'status'>) {
  return {
    id: row.id, name: row.original_name, mime: row.mime_type, size: row.size_bytes, status: row.status,
  }
}

/**
 * Hides an unsent document, then removes its file and its row. Returns false when the
 * file could not be removed yet: the hidden row stays and cleanUpDocuments
 * tries again, so nothing is orphaned.
 */
export async function removeDocument(
  admin: AdminClient,
  document: { id: string; storage_key: string },
  extra: { status?: 'rejected' } = {}
): Promise<boolean> {
  // Not if a message has taken it in the meantime.
  const { data, error } = await admin.from('chat_documents')
    .update({ deleted_at: new Date().toISOString(), ...extra }).eq('id', document.id).is('message_id', null)
    .select('id').maybeSingle()
  if (error) throw error
  return data ? purge(admin, [document]) : false
}

/** The files go first. Only once they are gone are the rows that name them removed. */
async function purge(admin: AdminClient, documents: { id: string; storage_key: string }[]): Promise<boolean> {
  if (documents.length === 0) return true
  const { error: fileError } = await admin.storage.from(DOCUMENT_BUCKET).remove(documents.map(row => row.storage_key))
  const { error: rowError } = fileError ? { error: null }
    : await admin.from('chat_documents').delete().in('id', documents.map(row => row.id))
  if (!fileError && !rowError) return true
  console.warn('[documents]', JSON.stringify({ event: 'cleanup_pending', documentIds: documents.map(row => row.id) }))
  reportServerError(fileError ?? rowError, { level: 'warning', tags: { feature: 'documents', stage: 'cleanup' } })
  return false
}

/**
 * Removes the stored files of removed messages, finishes removals that failed
 * part-way, and clears uploads nobody completed or sent. In batches, so a bulk
 * chat delete is worked through; anything left waits for the next call.
 */
export async function cleanUpDocuments(admin: AdminClient): Promise<void> {
  try {
    for (let round = 0; round < CLEANUP_ROUNDS; round += 1) {
      const abandoned = new Date(Date.now() - ABANDONED_AFTER_MS).toISOString()
      const { data, error } = await admin.from('chat_documents').select('id, storage_key, owner_id, message_id, mime_type, size_bytes')
        .or(`deleted_at.not.is.null,and(message_id.is.null,created_at.lt.${abandoned})`)
        .order('created_at').limit(CLEANUP_BATCH)
      if (error) throw error
      if (!data?.length) return
      // Hidden first, so a document cannot be sent while it is being removed.
      const { error: hideError } = await admin.from('chat_documents')
        .update({ deleted_at: new Date().toISOString() }).in('id', data.map(row => row.id)).is('deleted_at', null).is('message_id', null)
      if (hideError) throw hideError
      const { data: hidden, error: readError } = await admin.from('chat_documents').select('id')
        .in('id', data.map(row => row.id)).not('deleted_at', 'is', null)
      if (readError) throw readError
      const ready = data.filter(row => hidden?.some(item => item.id === row.id))
      if (!(await purge(admin, ready))) return
      for (const row of ready) {
        if (row.message_id) await logDocumentEvent(admin, 'deleted', { userId: row.owner_id, documentId: row.id, size: row.size_bytes, type: row.mime_type })
      }
      if (data.length < CLEANUP_BATCH) return
    }
  } catch (error) {
    reportServerError(error, { level: 'warning', tags: { feature: 'documents', stage: 'cleanup' } })
  }
}

/** Cleans up once the response has gone, so nobody waits for it. */
export function cleanUpDocumentsLater(admin: AdminClient): void {
  after(() => cleanUpDocuments(admin))
}

/**
 * Records an upload, removal or refusal in the server log and the audit log.
 * Never the file's name, contents or links.
 */
export async function logDocumentEvent(
  admin: AdminClient,
  event: 'uploaded' | 'deleted' | 'rejected',
  details: { /** Whose document it is. */ userId: string | null; documentId?: string; size?: number; type?: string; reason?: string }
): Promise<void> {
  console.info('[documents]', JSON.stringify({ event, ...details }))
  const { userId, documentId, ...metadata } = details
  const { error } = await admin.from('audit_logs').insert({
    user_id: userId,
    action: `document_${event}`,
    target_type: 'chat_documents',
    target_id: documentId ?? null,
    description: { uploaded: 'Uploaded a document', deleted: 'Deleted a document', rejected: 'Document upload refused' }[event],
    metadata,
  })
  if (error) console.warn('[documents] Audit log entry could not be written')
}
