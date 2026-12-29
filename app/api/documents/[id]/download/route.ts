import { reportServerError } from '@/lib/monitoring/report-server-error'
import { attachmentDisposition } from '@/lib/documents/rules'
import { DOCUMENT_BUCKET, documentError, findDocument, getDocumentCaller, PRIVATE_HEADERS } from '@/lib/documents/store'

export const runtime = 'nodejs'
// Long enough for 10 MB on a weak phone connection.
export const maxDuration = 300

/**
 * Streams a chat document to an officer who can read its message. Always a download, never
 * a page: with `attachment` and `nosniff` nothing inside can run on our domain.
 * No storage link is ever given out.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caller = await getDocumentCaller()
    if ('error' in caller) return caller.error
    const document = await findDocument(caller, (await params).id)
    if (!document || !document.verified_at) return documentError('Document not found', 404)
    if (document.status !== 'clean') return documentError('This document is still being checked', 409)

    const { data: stream, error } = await caller.admin.storage.from(DOCUMENT_BUCKET).download(document.storage_key).asStream()
    if (error || !stream) throw error ?? new Error('The stored document is missing')
    return new Response(stream, {
      headers: {
        ...PRIVATE_HEADERS,
        // The type our own check confirmed, not one the uploader sent.
        'Content-Type': document.mime_type.startsWith('text/') ? `${document.mime_type}; charset=utf-8` : document.mime_type,
        'Content-Length': String(document.size_bytes),
        'Content-Disposition': attachmentDisposition(document.original_name),
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    })
  } catch (error) {
    reportServerError(error, { tags: { feature: 'documents', stage: 'download' } })
    return documentError('The document could not be downloaded, please try again', 500)
  }
}
