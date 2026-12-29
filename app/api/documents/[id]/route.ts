import { NextResponse } from 'next/server'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import {
  documentError, findUnsentDocument, getDocumentCaller, isSameOrigin, PRIVATE_HEADERS, removeDocument,
} from '@/lib/documents/store'

export const runtime = 'nodejs'

/**
 * Withdraws a document the officer uploaded but did not send, and its stored
 * file. A document that was sent goes when its message is deleted.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isSameOrigin(request)) return documentError('Open TCNP to delete documents', 403)
    const caller = await getDocumentCaller()
    if ('error' in caller) return caller.error
    const document = await findUnsentDocument(caller, (await params).id)
    if (!document) return documentError('Document not found', 404)

    await removeDocument(caller.admin, document)
    return NextResponse.json({ ok: true }, { headers: PRIVATE_HEADERS })
  } catch (error) {
    reportServerError(error, { tags: { feature: 'documents', stage: 'delete' } })
    return documentError('The document could not be deleted, please try again', 500)
  }
}
