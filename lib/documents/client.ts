/** Browser side of the documents API. */
import { createClient } from '@/lib/supabase/client'
import { getSupabaseBrowserConfig } from '@/lib/supabase/config'
import { saveFile } from '@/lib/save-file'
import type { ChatDocument } from '@/lib/chat-documents'
import { DOCUMENT_MESSAGES } from './rules'

export type UploadRoom = { programId?: string | null; papaId?: string | null; team?: string | null }

/** An error whose message is written for the officer (notifyError shows it as is). */
export class DocumentError extends Error {
  readonly userFacing = true
  constructor(message: string) { super(message); this.name = 'UserFacingError' }
}

async function call<T>(path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  const response = await fetch(`/api/documents${path}`, { cache: 'no-store', ...init })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new DocumentError(typeof body?.error === 'string' ? body.error : fallback)
  return body as T
}

/** Withdraws a document that has not been sent. */
export function deleteDocument(id: string) {
  return call(`/${id}`, { method: 'DELETE' }, 'The document could not be deleted, please try again')
}

export async function downloadDocument(document: Pick<ChatDocument, 'id' | 'name'>): Promise<void> {
  const response = await fetch(`/api/documents/${document.id}/download`, { cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new DocumentError(typeof body?.error === 'string' ? body.error : 'The document could not be downloaded, please try again')
  }
  await saveFile(await response.blob(), document.name)
}

type Reservation = { ok: true; id: string; storageKey: string; contentType: string } | { ok: false; error: string }

const cancelled = () => new DOMException('Upload cancelled', 'AbortError')

// signal.throwIfAborted() is missing before iOS 15.4.
function stopIfCancelled(signal: AbortSignal) {
  if (signal.aborted) throw cancelled()
}

/** Reserve, send the file to private storage, then have the server check it. */
export async function uploadDocument(
  file: File,
  room: UploadRoom,
  { signal, onProgress, onChecking }: { signal: AbortSignal; onProgress: (percent: number) => void; onChecking: () => void }
): Promise<ChatDocument> {
  const { results: [reservation] } = await call<{ results: Reservation[] }>('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, files: [{ name: file.name, size: file.size }] }),
  }, DOCUMENT_MESSAGES.failed)
  if (!reservation.ok) throw new DocumentError(reservation.error)

  try {
    stopIfCancelled(signal)
    await sendToStorage(file, reservation, signal, onProgress)
    stopIfCancelled(signal)
    onChecking()
    const { document } = await call<{ document: ChatDocument }>(`/${reservation.id}/verify`, { method: 'POST' }, DOCUMENT_MESSAGES.failed)
    stopIfCancelled(signal)
    return { id: document.id, name: document.name, mime: document.mime, size: document.size }
  } catch (error) {
    // Cancelled or failed: let go of the space it held. If this does not get
    // through, the server clears it up later.
    void deleteDocument(reservation.id).catch(() => undefined)
    throw error
  }
}

/** XMLHttpRequest because fetch cannot report upload progress. */
async function sendToStorage(
  file: File,
  target: { storageKey: string; contentType: string },
  signal: AbortSignal,
  onProgress: (percent: number) => void
): Promise<void> {
  const { data: { session } } = await createClient().auth.getSession()
  if (!session) throw new DocumentError('Your session expired, please sign in again')
  const { url, anonKey } = getSupabaseBrowserConfig()
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    const cancel = () => request.abort()
    const failed = () => reject(new DocumentError(DOCUMENT_MESSAGES.failed))
    request.open('POST', `${url}/storage/v1/object/chat-documents/${target.storageKey}`)
    request.setRequestHeader('Authorization', `Bearer ${session.access_token}`)
    request.setRequestHeader('apikey', anonKey)
    request.setRequestHeader('Content-Type', target.contentType)
    request.setRequestHeader('x-upsert', 'false')
    request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed())
    request.onerror = failed
    request.onabort = () => reject(cancelled())
    request.onloadend = () => signal.removeEventListener('abort', cancel)
    signal.addEventListener('abort', cancel)
    if (signal.aborted) { reject(cancelled()); return }
    request.send(file)
  })
}
