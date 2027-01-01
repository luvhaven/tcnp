'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle, CloudOff, Pause, Plane, Timer } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isConnected } from '@/lib/connection'
import { hapticSuccess, hapticWarning } from '@/lib/haptics'
import { fetchReportHealth, onJourneyReceipt, onSitrepReceipt, receiptTime, sendSitrep } from '@/lib/journey-report'
import { getCallSignLabel } from '@/lib/constants/call-signs'
import { notificationService } from '@/lib/services/notificationService'
import { friendlyErrorMessage } from '@/lib/notify'
import { SITREP_INTERVAL_MS, sitrepPaused, sitrepTravelling } from '@/lib/sitrep'

export { SITREP_INTERVAL_MS }

/** How the card reads the last report and sends "All normal". Replaceable so the card can be shown with sample data. */
export interface SitrepTransport {
  fetchHealth: typeof fetchReportHealth
  send: typeof sendSitrep
}
const LIVE_TRANSPORT: SitrepTransport = {
  fetchHealth: ids => fetchReportHealth(ids),
  send: input => sendSitrep(input),
}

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
  // Through the service worker: a page-made notification does not appear on
  // Android or iPhone. Silent while the officer is looking at the clock.
  void notificationService.showNotification({
    title: 'SITREP due', body: 'Tap All normal, or send a call sign.', tag: 'sitrep-due', silent: !document.hidden,
  }).catch(() => { /* The toast has already said it. */ })
}

/**
 * The SITREP clock and its one-tap check-in.
 *
 * The deadline is three minutes after the journey's last report. Any report
 * counts: a call sign, a traffic report or "All normal". It is read from the
 * server once when the card opens, then kept up to date from the receipts this
 * phone gets, so it costs no requests while the officer is reporting on time.
 * When a deadline passes, the card checks once whether a team mate reported
 * before it alerts. Paused at the Theatre, while the officer is travelling
 * with the Papa to another city, and while a reported arrival stands.
 */
export function SitrepTimer({ journeyId, status, underWay, returning, lastStatusAt, travellingTo = null, awayCity = null, arrivedAt = null, transport = LIVE_TRANSPORT }: {
  journeyId: string
  status: string
  /** The journey has been started and is not finished. */
  underWay: boolean
  /** The return escort has been recorded. */
  returning: boolean
  /** When the journey's status last changed (server time). */
  lastStatusAt: string | null
  /** The city the officer is on the way to with the Papa (arrival not yet reported). */
  travellingTo?: string | null
  /** The city the officer has arrived in with the Papa. */
  awayCity?: string | null
  /** The place the officer has reported Arrived at and not left ("the Nest"). */
  arrivedAt?: string | null
  transport?: SitrepTransport
}) {
  const paused = sitrepPaused(status, returning)
  const travelPaused = sitrepTravelling(status, Boolean(travellingTo))
  // Stopped at the place the trip was going to. An emergency is never paused.
  const arrivedPaused = Boolean(arrivedAt) && status !== 'broken_arrow'
  const running = underWay && !paused && !travelPaused && !arrivedPaused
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
    void transport.fetchHealth([journeyId]).then(rows => {
      const row = rows?.[0]
      const at = row?.lastReportAt ? Date.parse(row.lastReportAt) : NaN
      if (!cancelled && Number.isFinite(at)) setFetched({ journeyId, at: Math.min(at, Date.now()), label: row?.lastReportLabel ?? 'Report' })
    }).catch(() => { /* The status time below is the fallback. */ })
    return () => { cancelled = true }
  }, [journeyId, underWay, transport])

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
    const online = isConnected()
    void (online ? transport.fetchHealth([journeyId]) : Promise.resolve(null)).then(rows => {
      if (cancelled) return
      const row = rows?.[0]
      const at = row?.lastReportAt ? Date.parse(row.lastReportAt) : NaN
      if (Number.isFinite(at) && at > lastAt + 1000) setFetched({ journeyId, at: Math.min(at, Date.now()), label: row?.lastReportLabel ?? 'Report' })
      else alertSitrepDue(missed)
    }).catch(() => { if (!cancelled) alertSitrepDue(missed) })
    return () => { cancelled = true }
  }, [missed, lastAt, running, journeyId, transport])

  const sendAllNormal = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    try {
      const outcome = await transport.send({ journeyId, note, allowQueue: true })
      hapticSuccess()
      setNote('')
      setNoteOpen(false)
      if (outcome.state === 'received') {
        toast.success(`SITREP sent · received ${receiptTime(outcome.receipt.receivedAt)}`, { id: 'sitrep-due' })
      } else {
        setLocal({ journeyId, at: Date.now(), label: 'All normal', queued: true })
        toast.warning('SITREP saved on this phone · sends when connected', { id: 'sitrep-due' })
      }
    } catch (error) {
      hapticWarning()
      toast.error('SITREP not sent', { description: friendlyErrorMessage(error, 'Try again, or send it by radio.') })
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  if (!underWay) return null

  if (travelPaused) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-info/30 bg-info/10 p-3 text-sm text-foreground">
        <Plane className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
        <span>SITREPs are paused while you travel to {travellingTo}. They start again when you report arrival.</span>
      </p>
    )
  }

  if (arrivedPaused && !paused) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
        <Pause className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>SITREPs are paused while you are at {arrivedAt}. They start again when you move.</span>
      </p>
    )
  }

  if (paused) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
        <Pause className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          {awayCity
            ? `SITREPs are paused at the venue in ${awayCity}. They start again when Papa moves.`
            : 'SITREPs are paused at the Theatre. They start again when the return leg begins.'}
        </span>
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
    <div className={cn('rounded-xl border p-3', isCritical ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-muted/30')}>
      <div className="flex items-center gap-3 large-text:flex-wrap">
        <div className="min-w-0 flex-1 large-text:min-w-min">
          <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Timer className={cn('h-4 w-4', isCritical ? 'text-destructive' : 'text-primary')} aria-hidden />
            {overdue ? 'SITREP overdue by' : 'Next SITREP in'}
          </p>
          <span
            role="timer"
            aria-label={overdue ? `SITREP overdue by ${mins} minutes ${secs} seconds` : `${mins} minutes ${secs} seconds until the next SITREP`}
            className={cn('font-mono text-3xl font-bold leading-tight tabular-nums', isCritical ? 'text-destructive' : 'text-foreground')}
          >
            {mins}:{secs}
          </span>
        </div>
        <button
          type="button"
          disabled={sending}
          onClick={() => void sendAllNormal()}
          className={cn(
            'flex min-h-14 shrink-0 items-center justify-center gap-2 rounded-xl border px-5 text-base font-semibold',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60',
            overdue ? 'border-transparent bg-primary text-primary-foreground shadow-md' : 'border-border bg-card text-foreground',
          )}
        >
          <CheckCircle className="h-5 w-5" aria-hidden />
          {sending ? 'Sending…' : 'All normal'}
        </button>
      </div>
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn('h-full rounded-full', isCritical ? 'bg-destructive' : 'bg-primary')} style={{ width: `${pctElapsed}%` }} />
      </div>

      {noteOpen && (
        <input
          type="text"
          value={note}
          maxLength={500}
          autoFocus
          onChange={event => setNote(event.target.value)}
          aria-label="SITREP note"
          placeholder="Note for Command (sent with All normal)"
          className="mt-2.5 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
        />
      )}

      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" role="status">
          {last?.queued && <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          {last
            ? `Last report: ${last.label} at ${receiptTime(new Date(last.at).toISOString())}${last.queued ? ' · saved on this phone' : ''}`
            : 'Every 3 minutes in transit. Any call sign counts.'}
        </p>
        {!noteOpen && (
          <button type="button" onClick={() => setNoteOpen(true)} className="min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline">
            Add a note
          </button>
        )}
      </div>
    </div>
  )
}
