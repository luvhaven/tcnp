'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle, CloudOff, Pause, Timer } from 'lucide-react'
import { cn } from '@/lib/utils'
import { hapticSuccess, hapticWarning } from '@/lib/haptics'
import { fetchReportHealth, onJourneyReceipt, onSitrepReceipt, receiptTime, sendSitrep } from '@/lib/journey-report'
import { getCallSignLabel } from '@/lib/constants/call-signs'
import { SITREP_INTERVAL_MS, sitrepPaused } from '@/lib/sitrep'

export { SITREP_INTERVAL_MS }

/** The newest report this card knows of. */
interface KnownReport {
  journeyId: string
  at: number
  label: string
  /** Saved on this phone, not yet received by the server. */
  queued?: boolean
}

function alertSitrepDue(missed: number) {
  toast.warning(missed > 1 ? `SITREP overdue (${missed} missed)` : 'SITREP due', {
    description: 'Tap All normal, or send a call sign.', duration: 15000, id: 'sitrep-due',
  })
  hapticWarning()
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('SITREP due', { body: 'Tap All normal, or send a call sign.', icon: '/icon-192.png', tag: 'sitrep-due' })
    } catch { /* Some browsers only allow notifications from the service worker. */ }
  }
}

/**
 * The SITREP clock and its one-tap check-in.
 *
 * The deadline is three minutes after the journey's last report. Any report
 * counts: a call sign, a traffic report or "All normal". It is read from the
 * server once when the card opens, then kept up to date from the receipts this
 * phone gets, so it costs no requests while the officer is reporting on time.
 * When a deadline passes, the card checks once whether a team mate reported
 * before it alerts. Paused at the Theatre.
 */
export function SitrepTimer({ journeyId, status, underWay, returning, lastStatusAt }: {
  journeyId: string
  status: string
  /** The journey has been started and is not finished. */
  underWay: boolean
  /** The return escort has been recorded. */
  returning: boolean
  /** When the journey's status last changed (server time). */
  lastStatusAt: string | null
}) {
  const paused = sitrepPaused(status, returning)
  const running = underWay && !paused
  const [mountedAt] = useState(() => Date.now())
  const [fetched, setFetched] = useState<KnownReport | null>(null)
  const [local, setLocal] = useState<KnownReport | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [sending, setSending] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  const inFlight = useRef(false)

  // The last report on record, read once per journey.
  useEffect(() => {
    if (!underWay) return
    let cancelled = false
    void fetchReportHealth([journeyId]).then(rows => {
      const row = rows?.[0]
      const at = row?.lastReportAt ? Date.parse(row.lastReportAt) : NaN
      if (!cancelled && Number.isFinite(at)) setFetched({ journeyId, at: Math.min(at, Date.now()), label: row?.lastReportLabel ?? 'Report' })
    }).catch(() => { /* The status time below is the fallback. */ })
    return () => { cancelled = true }
  }, [journeyId, underWay])

  // Reports this phone sends (from this card, the call-sign buttons or the outbox).
  useEffect(() => {
    const offReport = onJourneyReceipt(receipt => {
      if (receipt.journeyId !== journeyId) return
      setLocal({ journeyId, at: Date.now(), label: getCallSignLabel(receipt.callSign) })
    })
    const offSitrep = onSitrepReceipt(receipt => {
      if (receipt.journeyId !== journeyId) return
      const at = Date.parse(receipt.reportedAt)
      setLocal(previous => {
        const next = { journeyId, at: Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now(), label: 'All normal' }
        return previous && previous.journeyId === journeyId && previous.at > next.at ? { ...previous, queued: false } : next
      })
    })
    return () => { offReport(); offSitrep() }
  }, [journeyId])

  useEffect(() => {
    if (!running) return
    const tick = () => setNow(Date.now())
    tick()
    const id = setInterval(tick, 1000)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [running])

  // Newest of: the server's record, this phone's receipts, the last status change.
  const statusAt = lastStatusAt ? Date.parse(lastStatusAt) : NaN
  const candidates: KnownReport[] = [
    ...(fetched?.journeyId === journeyId ? [fetched] : []),
    ...(local?.journeyId === journeyId ? [local] : []),
    ...(Number.isFinite(statusAt) ? [{ journeyId, at: statusAt, label: getCallSignLabel(status) }] : []),
  ]
  const last = candidates.reduce<KnownReport | null>((best, c) => (!best || c.at > best.at ? c : best), null)
  const lastAt = last?.at ?? mountedAt
  const elapsed = Math.max(0, now - lastAt)
  const missed = running ? Math.floor(elapsed / SITREP_INTERVAL_MS) : 0

  // Alert once per missed deadline, never for ones already past when the card
  // opened. Before alerting, look once for a team mate's report.
  const alerted = useRef<{ base: number; missed: number } | null>(null)
  useEffect(() => {
    if (!running) { alerted.current = null; return }
    if (!alerted.current || alerted.current.base !== lastAt) { alerted.current = { base: lastAt, missed }; return }
    if (missed <= alerted.current.missed) return
    alerted.current = { base: lastAt, missed }
    let cancelled = false
    const online = typeof navigator === 'undefined' || navigator.onLine
    void (online ? fetchReportHealth([journeyId]) : Promise.resolve(null)).then(rows => {
      if (cancelled) return
      const row = rows?.[0]
      const at = row?.lastReportAt ? Date.parse(row.lastReportAt) : NaN
      if (Number.isFinite(at) && at > lastAt + 1000) setFetched({ journeyId, at: Math.min(at, Date.now()), label: row?.lastReportLabel ?? 'Report' })
      else alertSitrepDue(missed)
    }).catch(() => { if (!cancelled) alertSitrepDue(missed) })
    return () => { cancelled = true }
  }, [missed, lastAt, running, journeyId])

  const sendAllNormal = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    try {
      const outcome = await sendSitrep({ journeyId, note, allowQueue: true })
      hapticSuccess()
      setNote('')
      setNoteOpen(false)
      if (outcome.state === 'received') {
        toast.success(`SITREP sent · received ${receiptTime(outcome.receipt.receivedAt)}`, { id: 'sitrep-due' })
      } else {
        setLocal({ journeyId, at: Date.now(), label: 'All normal', queued: true })
        toast.warning('SITREP saved on this phone · sends when connected', { id: 'sitrep-due' })
      }
    } catch (error: any) {
      hapticWarning()
      toast.error('SITREP not sent', { description: error?.message ? String(error.message).slice(0, 160) : 'Try again, or send it by radio.' })
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  if (!underWay) return null

  if (paused) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
        <Pause className="h-4 w-4 shrink-0" aria-hidden />
        SITREPs are paused at the Theatre. They start again when the return leg begins.
      </p>
    )
  }

  const remainingMs = SITREP_INTERVAL_MS - elapsed
  const overdue = remainingMs <= 0
  const shown = Math.ceil(Math.abs(remainingMs) / 1000)
  const mins = Math.floor(shown / 60)
  const secs = (shown % 60).toString().padStart(2, '0')
  const pctElapsed = Math.min(100, (elapsed / SITREP_INTERVAL_MS) * 100)
  const isCritical = overdue || remainingMs <= 30_000

  return (
    <div className={cn('rounded-xl border p-3', isCritical ? 'border-red-500/40 bg-red-500/10' : 'border-border bg-muted/30')}>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Timer className={cn('h-4 w-4', isCritical ? 'text-red-600 dark:text-red-400' : 'text-primary')} aria-hidden />
          {overdue ? 'SITREP overdue by' : 'Next SITREP in'}
        </p>
        <span
          role="timer"
          aria-label={overdue ? `SITREP overdue by ${mins} minutes ${secs} seconds` : `${mins} minutes ${secs} seconds until the next SITREP`}
          className={cn('font-mono text-2xl font-bold tabular-nums', isCritical ? 'text-red-600 dark:text-red-400' : 'text-foreground')}
        >
          {mins}:{secs}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full', isCritical ? 'bg-red-500' : 'bg-primary')} style={{ width: `${pctElapsed}%` }} />
      </div>

      <button
        type="button"
        disabled={sending}
        onClick={() => void sendAllNormal()}
        className={cn(
          'mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border px-4 text-base font-semibold',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60',
          overdue ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
        )}
      >
        <CheckCircle className="h-5 w-5" aria-hidden />
        {sending ? 'Sending…' : 'All normal'}
      </button>

      {noteOpen ? (
        <input
          type="text"
          value={note}
          maxLength={500}
          onChange={event => setNote(event.target.value)}
          aria-label="SITREP note"
          placeholder="Note for Command (sent with All normal)"
          className="mt-2 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
        />
      ) : (
        <button type="button" onClick={() => setNoteOpen(true)} className="mt-1 min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline">
          Add a note
        </button>
      )}

      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
        {last?.queued && <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        {last
          ? `Last report: ${last.label} at ${receiptTime(new Date(last.at).toISOString())}${last.queued ? ' · saved on this phone' : ''}. `
          : ''}
        Every 3 minutes in transit. Any call sign counts.
      </p>
    </div>
  )
}
