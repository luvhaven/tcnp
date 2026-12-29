/**
 * Documents in chats. A document message is an ordinary chat message whose
 * `attachments` holds one to five entries: { type: 'document', id, name, mime,
 * size }. The database checks each one and writes the name and size itself
 * (20261229130000_chat_documents.sql). The file is fetched through
 * /api/documents/<id>/download, which checks the reader can see the message.
 */

/** The text of a document sent without a message: what previews, alerts and replies show. */
export const CHAT_DOCUMENT_PLACEHOLDER = '📄 Document'

export type ChatDocument = { id: string; name: string; mime: string; size: number }

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The documents a message carries. Anything malformed is treated as none. */
export function chatDocumentsOf(attachments: unknown): ChatDocument[] {
  if (!Array.isArray(attachments) || attachments.length > 5) return []
  const documents: ChatDocument[] = []
  for (const entry of attachments as (Record<string, unknown> | null)[]) {
    if (!entry || typeof entry !== 'object' || entry.type !== 'document') return []
    const { id, name, mime, size } = entry
    if (typeof id !== 'string' || !ID.test(id) || typeof name !== 'string' || typeof mime !== 'string' || typeof size !== 'number') return []
    documents.push({ id, name, mime, size })
  }
  return documents
}

/** The text to show under the documents: nothing when they were sent without any. */
export function chatDocumentCaption(content: string | null | undefined): string {
  const text = (content ?? '').trim()
  return text === CHAT_DOCUMENT_PLACEHOLDER ? '' : text
}
