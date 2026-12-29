import { NextResponse } from 'next/server'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import { checkUserRateLimit } from '@/lib/security/rate-limit'
import { documentExtension, DOCUMENT_MESSAGES } from '@/lib/documents/rules'
import { readCapped, verifyDocument, type VerifyFailure } from '@/lib/documents/verify'
import { scanDocument } from '@/lib/documents/scan'
import {
  DOCUMENT_BUCKET, DOCUMENT_COLUMNS, documentError, findUnsentDocument, getDocumentCaller, isSameOrigin,
  logDocumentEvent, PRIVATE_HEADERS, publicDocument, removeDocument,
} from '@/lib/documents/store'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Step 2 of an upload: reads the stored file back and checks what it really
 * is. Until this passes, the document cannot be sent or downloaded.
 * A file that fails is deleted. Calling it again on a document that is still
 * pending repeats the virus scan.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isSameOrigin(request)) return documentError('Open TCNP to send documents', 403)
    const caller = await getDocumentCaller()
    if ('error' in caller) return caller.error
    const { admin, userId } = caller
    const document = await findUnsentDocument(caller, (await params).id)
    if (!document) return documentError('Document not found', 404)
    if (document.status === 'clean') return NextResponse.json({ document: publicDocument(document) }, { headers: PRIVATE_HEADERS })
    if (!(await checkUserRateLimit(userId, 'document-verify', 60, 60 * 60 * 1000)).success) return documentError(DOCUMENT_MESSAGES.rate, 429)

    const details = { userId, documentId: document.id, size: document.size_bytes, type: document.mime_type }
    const reject = async (reason: VerifyFailure | 'infected') => {
      await removeDocument(admin, document, { status: 'rejected' })
      await logDocumentEvent(admin, 'rejected', { ...details, reason })
      return documentError(DOCUMENT_MESSAGES[reason], 422)
    }

    const { data: stream, error: readError } = await admin.storage.from(DOCUMENT_BUCKET).download(document.storage_key).asStream()
    // Not there yet, or storage is unavailable. Unfinished uploads are cleaned up later.
    if (readError || !stream) return documentError(DOCUMENT_MESSAGES.failed, 409)

    // The size was fixed when the upload was reserved; read no further than that.
    const bytes = await readCapped(stream, document.size_bytes)
    if (!bytes) return await reject('size')
    if (bytes.length === 0) return await reject('empty')
    const extension = documentExtension(document.original_name)
    if (!extension || bytes.length !== document.size_bytes) return await reject('content')
    const result = verifyDocument(bytes, extension)
    if (!result.ok) return await reject(result.reason)

    const verdict = await scanDocument(bytes)
    if (verdict === 'infected') return await reject('infected')
    // Left unchecked, so it cannot be sent; the officer can try again.
    if (verdict === 'unavailable') return documentError(DOCUMENT_MESSAGES.scan, 503)

    const { data: saved, error } = await admin.from('chat_documents')
      .update({ status: verdict, verified_at: document.verified_at ?? new Date().toISOString() })
      .eq('id', document.id).is('deleted_at', null).select(DOCUMENT_COLUMNS).maybeSingle()
    if (error) throw error
    if (!saved) return documentError('Document not found', 404)
    if (!document.verified_at) await logDocumentEvent(admin, 'uploaded', details)
    return NextResponse.json({ document: publicDocument(saved) }, { headers: PRIVATE_HEADERS })
  } catch (error) {
    reportServerError(error, { tags: { feature: 'documents', stage: 'verify' } })
    return documentError(DOCUMENT_MESSAGES.failed, 500)
  }
}
