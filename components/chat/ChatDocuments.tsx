'use client'

import { useState } from 'react'
import { Download, FileText, Loader2 } from 'lucide-react'
import { downloadDocument } from '@/lib/documents/client'
import { documentTypeLabel, formatDocumentSize } from '@/lib/documents/rules'
import { notifyError } from '@/lib/notify'
import { cn } from '@/lib/utils'
import type { ChatDocument } from '@/lib/chat-documents'

type Props = { documents: ChatDocument[]; sender: string; isOwn: boolean; /** Still sending: nothing to download yet. */ pending?: boolean }

/** The documents inside a chat bubble: name, type and size, tap to download. */
export function ChatDocuments({ documents, sender, isOwn, pending }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const download = async (document: ChatDocument) => {
    setBusy(document.id)
    try { await downloadDocument(document) }
    catch (error) { notifyError(error, 'The document could not be downloaded, please try again') }
    finally { setBusy(null) }
  }
  return (
    <ul className="w-64 max-w-full space-y-1 whitespace-normal" aria-label={`Documents from ${sender}`}>
      {documents.map(document => (
        <li key={document.id}>
          <button
            type="button" disabled={pending || busy !== null} aria-busy={busy === document.id}
            onClick={event => { event.stopPropagation(); void download(document) }}
            aria-label={`Download ${document.name}, ${documentTypeLabel(document.mime)}, ${formatDocumentSize(document.size)}`}
            className={cn(
              'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left focus-visible:outline-offset-[-3px]',
              isOwn ? 'bg-background/15 hover:bg-background/25' : 'bg-muted hover:bg-accent',
            )}
          >
            <FileText className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <bdi className="block truncate text-body font-bold" title={document.name}>{document.name}</bdi>
              <span className={cn('block text-caption', isOwn ? 'text-background/80' : 'text-muted-foreground')}>{documentTypeLabel(document.mime)}, {formatDocumentSize(document.size)}</span>
            </span>
            {busy === document.id ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" /> : <Download className="h-5 w-5 shrink-0" aria-hidden="true" />}
          </button>
        </li>
      ))}
    </ul>
  )
}
