'use client'

import { useEffect, useId, useRef, type RefObject } from 'react'
import { CheckCircle2, File, FileSpreadsheet, FileText, FileUp, Presentation, RefreshCcw, X } from 'lucide-react'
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
    <section ref={panelRef} aria-label="Documents to send" className="mb-3 max-h-[min(28rem,52dvh)] space-y-3 overflow-y-auto overscroll-contain">
      <div className={cn(
        'relative flex flex-col items-center rounded-2xl border-2 border-dashed border-blue-600 px-4 py-5 text-center transition-colors dark:border-blue-400',
        dragging ? 'bg-blue-100 dark:bg-blue-950' : 'bg-sky-50 dark:bg-blue-950/30',
      )}>
        {items.length === 0 && <button type="button" onClick={onClose} aria-label="Close documents" className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-blue-100 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-blue-900"><X className="h-4 w-4" aria-hidden="true" /></button>}
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 text-blue-600 dark:bg-blue-900 dark:text-blue-300"><FileUp className="h-6 w-6" aria-hidden="true" /></span>
        <p className="mt-3 text-base font-medium text-foreground">Drag &amp; drop your files</p>
        {/* The common types only. Every type in DOCUMENT_TYPES is still accepted. */}
        <div id={helpId} className="mt-1 space-y-0.5 text-sm text-muted-foreground">
          <p>Supported formats: <strong className="font-semibold">XLS, XLSX, PDF, DOC</strong></p>
          <p>Max. file size: <strong className="font-semibold">10 MB</strong></p>
          <p>You can upload up to <strong className="font-semibold">5 files</strong></p>
        </div>
        <Button ref={chooseRef} type="button" disabled={sending} aria-describedby={helpId} onClick={() => inputRef.current?.click()}
          className="mt-3 h-11 rounded-xl bg-blue-600 px-5 text-white hover:bg-blue-700 focus-visible:ring-blue-600">Select files</Button>
        <input ref={inputRef} type="file" multiple accept={DOCUMENT_ACCEPT} className="hidden" tabIndex={-1} aria-hidden="true"
          onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; onFiles(files) }} />
      </div>
      {refusal && <p role="alert" className="px-1 text-sm text-destructive">{refusal}</p>}
      <p role="status" className="sr-only">{message}</p>
      {items.length > 0 && <ul className="space-y-2">
        {items.map(item => <FileCard key={item.key} item={item} sending={sending}
          onRetry={() => { retry(item.key); chooseRef.current?.focus() }}
          onDismiss={() => { dismiss(item.key); chooseRef.current?.focus() }} />)}
      </ul>}
    </section>
  )
}

const SHEET = { icon: FileSpreadsheet, tile: 'border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950 dark:text-green-400' }
const SLIDES = { icon: Presentation, tile: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-400' }
const PDF = { icon: FileText, tile: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-400' }
const WRITING = { icon: FileText, tile: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-400' }
const OTHER = { icon: File, tile: 'border-border bg-muted text-muted-foreground' }

function look(name: string) {
  const extension = documentExtension(name)
  if (!extension) return OTHER
  if (extension === 'pdf') return PDF
  if (['xls', 'xlsx', 'ods', 'csv'].includes(extension)) return SHEET
  if (['ppt', 'pptx', 'odp'].includes(extension)) return SLIDES
  return WRITING
}

function timeLeft(seconds: number | undefined): string {
  if (seconds === undefined) return 'Uploading'
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'} remaining`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'} remaining`
}

function FileCard({ item, sending, onRetry, onDismiss }: { item: UploadItem; sending: boolean; onRetry: () => void; onDismiss: () => void }) {
  const active = item.state === 'waiting' || item.state === 'uploading' || item.state === 'checking'
  const { icon: Icon, tile } = look(item.name)
  const note = { waiting: 'Waiting', uploading: timeLeft(item.secondsLeft), checking: 'Checking the file', done: 'Ready to send', error: item.error }[item.state]
  return (
    <li className="rounded-2xl border bg-card p-3">
      <div className="flex items-center gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border', tile)}><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <bdi className="block truncate text-sm font-medium text-foreground sm:text-base" title={item.name}>{item.name}</bdi>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground sm:text-sm">
            <span className="tabular-nums">{formatDocumentSize(item.size)}</span>
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" aria-hidden="true" />
            {item.state === 'error'
              ? <span role="alert" className="text-destructive"><span className="sr-only">{item.name}: </span>{note}</span>
              : <span className="flex items-center gap-1 tabular-nums">{item.state === 'done' && <CheckCircle2 className="h-4 w-4 text-[hsl(var(--success))]" aria-hidden="true" />}{note}</span>}
          </p>
        </div>
        {item.state === 'error' && item.canRetry && <button type="button" onClick={onRetry} aria-label={`Try uploading ${item.name} again`} title="Try again"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-foreground hover:bg-muted/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 sm:h-9 sm:w-9"><RefreshCcw className="h-4 w-4" aria-hidden="true" /></button>}
        <button type="button" disabled={sending} onClick={onDismiss} aria-label={active ? `Cancel uploading ${item.name}` : `Remove ${item.name}`} title={active ? 'Cancel' : 'Remove'}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50 dark:bg-red-950 dark:text-red-400 dark:hover:bg-red-900 sm:h-9 sm:w-9"><X className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {active && <div className="mt-2.5 flex items-center gap-3">
        <div role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.percent} aria-valuetext={`${item.percent}%, ${note}`} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full bg-gradient-to-r from-blue-200 to-blue-600 transition-[width] duration-200', item.state === 'checking' && 'motion-safe:animate-pulse')} style={{ width: `${item.percent}%` }} />
        </div>
        <span className="w-10 text-right text-sm tabular-nums text-muted-foreground" aria-hidden="true">{item.percent}%</span>
      </div>}
    </li>
  )
}
