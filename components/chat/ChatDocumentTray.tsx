'use client'

import { useEffect, useId, useRef, type RefObject } from 'react'
import { Check, File, FileSpreadsheet, FileText, FileUp, Presentation, RefreshCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DOCUMENT_ACCEPT, documentExtension, formatDocumentSize } from '@/lib/documents/rules'
import type { UploadItem, useChatDocumentUploads } from '@/hooks/useChatDocumentUploads'

type Props = {
  uploads: ReturnType<typeof useChatDocumentUploads>
  refusal: string | null
  onFiles: (files: File[]) => void
  onClose: () => void
  /** Files are being dragged over the chat. */
  dragging: boolean
  sending: boolean
  chooseRef: RefObject<HTMLButtonElement | null>
}

/** Opened by the paperclip: drop or select documents, and see each one upload. */
export function ChatDocumentTray({ uploads, refusal, onFiles, onClose, dragging, sending, chooseRef }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const helpId = useId()
  const { items, message, retry, dismiss } = uploads
  // Files just chosen may land below the visible part of the panel.
  const panelRef = useRef<HTMLElement>(null)
  const newest = items[items.length - 1]?.key
  useEffect(() => { if (newest && panelRef.current) panelRef.current.scrollTop = panelRef.current.scrollHeight }, [newest])
  return (
    <section ref={panelRef} aria-label="Documents to send" className="mb-2.5 max-h-[min(28rem,calc(var(--app-h)*0.52))] space-y-2.5 overflow-y-auto overscroll-contain">
      <div className={cn(
        'relative flex flex-col items-center rounded-lg border-[1.5px] border-dashed px-4 py-4 text-center',
        dragging ? 'border-foreground bg-accent' : 'border-input bg-muted',
      )}>
        {items.length === 0 && <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close documents" className="absolute right-1 top-1"><X aria-hidden="true" /></Button>}
        <FileUp className="h-6 w-6" aria-hidden="true" />
        <p className="mt-2 text-body-lg font-bold">Drag &amp; drop your files</p>
        {/* The common types only. Every type in DOCUMENT_TYPES is still accepted. */}
        <div id={helpId} className="mt-0.5 text-caption text-muted-foreground">
          <p>Supported formats: <strong className="font-semibold">XLS, XLSX, PDF, DOC</strong></p>
          <p>Max. file size: <strong className="font-semibold">10 MB</strong></p>
          <p>You can upload up to <strong className="font-semibold">5 files</strong></p>
        </div>
        <Button ref={chooseRef} type="button" variant="dark" disabled={sending} aria-describedby={helpId} onClick={() => inputRef.current?.click()}
          className="mt-3">Select files</Button>
        <input ref={inputRef} type="file" multiple accept={DOCUMENT_ACCEPT} className="hidden" tabIndex={-1} aria-hidden="true"
          onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; onFiles(files) }} />
      </div>
      {refusal && <p role="alert" className="text-caption font-semibold text-destructive-text">{refusal}</p>}
      <p role="status" className="sr-only">{message}</p>
      {items.length > 0 && <ul className="space-y-2">
        {items.map(item => <FileCard key={item.key} item={item} sending={sending}
          onRetry={() => { retry(item.key); chooseRef.current?.focus() }}
          onDismiss={() => { dismiss(item.key); chooseRef.current?.focus() }} />)}
      </ul>}
    </section>
  )
}

function FileIcon({ name }: { name: string }) {
  const extension = documentExtension(name)
  const look = { className: 'h-6 w-6 shrink-0', 'aria-hidden': true } as const
  if (!extension) return <File {...look} />
  if (['xls', 'xlsx', 'ods', 'csv'].includes(extension)) return <FileSpreadsheet {...look} />
  if (['ppt', 'pptx', 'odp'].includes(extension)) return <Presentation {...look} />
  return <FileText {...look} />
}

function timeLeft(seconds: number | undefined): string {
  if (seconds === undefined) return 'Uploading'
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'} remaining`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'} remaining`
}

function FileCard({ item, sending, onRetry, onDismiss }: { item: UploadItem; sending: boolean; onRetry: () => void; onDismiss: () => void }) {
  const active = item.state === 'waiting' || item.state === 'uploading' || item.state === 'checking'
  const note = { waiting: 'Waiting', uploading: timeLeft(item.secondsLeft), checking: 'Checking the file', done: 'Ready to send', error: item.error }[item.state]
  return (
    <li className="rounded-lg border border-border py-1.5 pl-3 pr-1">
      <div className="flex items-center gap-3">
        <FileIcon name={item.name} />
        <div className="min-w-0 flex-1">
          <bdi className="block truncate text-body font-bold" title={item.name}>{item.name}</bdi>
          <p className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">
            <span className="tabular-nums">{formatDocumentSize(item.size)}</span>
            {item.state === 'error'
              ? <span role="alert" className="font-semibold text-destructive-text"><span className="sr-only">{item.name}: </span>{note}</span>
              : <span className="flex items-center gap-1 tabular-nums">{item.state === 'done' && <Check className="h-4 w-4 text-success-text" aria-hidden="true" />}{note}</span>}
          </p>
        </div>
        <div className="flex shrink-0">
          {item.state === 'error' && item.canRetry && <Button type="button" variant="ghost" size="icon" onClick={onRetry} aria-label={`Try uploading ${item.name} again`} title="Try again"><RefreshCcw aria-hidden="true" /></Button>}
          <Button type="button" variant="ghost" size="icon" disabled={sending} onClick={onDismiss} aria-label={active ? `Cancel uploading ${item.name}` : `Remove ${item.name}`} title={active ? 'Cancel' : 'Remove'}><X aria-hidden="true" /></Button>
        </div>
      </div>
      {active && <div className="mb-1 mt-1 flex items-center gap-3 pr-2">
        <div role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.percent} aria-valuetext={`${item.percent}%, ${note}`} className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full bg-foreground transition-[width] duration-200', item.state === 'checking' && 'motion-safe:animate-pulse')} style={{ width: `${item.percent}%` }} />
        </div>
        <span className="text-caption tabular-nums text-muted-foreground" aria-hidden="true">{item.percent}%</span>
      </div>}
    </li>
  )
}
