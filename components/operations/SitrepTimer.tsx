'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createPortal } from 'react-dom'
import { Check, CloudOff, Pause, Plane, TrafficCone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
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

/** The clock and both answers stand on one line down to 340 wide; under that the answers share a line of their own. */
const ANSWER = 'h-auto min-h-14 shrink-0 px-3 text-row [@media(max-width:379px)]:px-2.5 [@media(max-width:339px)]:flex-1'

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
export function SitrepTimer({ journeyId, status, underWay, returning, lastStatusAt, travellingTo = null, awayCity = null, arrivedAt = null, transport = LIVE_TRANSPORT, onTraffic, clockSlot = null }: {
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
  /** Opens the traffic reports: Blue Cocktail, Red Cocktail, Re-order. */
  onTraffic?: () => void
  /** A place in the hood that repeats the time left while the clock itself is further down. */
  clockSlot?: HTMLElement | null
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
    const online = typeof navigator === 'undefined' || navigator.onLine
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
    return <PausedNote Icon={Plane}>SITREPs are paused while you travel to {travellingTo}. They start again when you report arrival.</PausedNote>
  }

  if (arrivedPaused && !paused) {
    return <PausedNote Icon={Pause}>SITREPs are paused while you are at {arrivedAt}. They start again when you move.</PausedNote>
  }

  if (paused) {
    return (
      <PausedNote Icon={Pause}>
        {awayCity
          ? `SITREPs are paused at the venue in ${awayCity}. They start again when Papa moves.`
          : 'SITREPs are paused at the Theatre. They start again when the return leg begins.'}
      </PausedNote>
    )
  }

  const remainingMs = SITREP_INTERVAL_MS - elapsed
  const overdue = remainingMs <= 0
  const shown = Math.ceil(Math.abs(remainingMs) / 1000)
  const mins = Math.floor(shown / 60)
  const secs = (shown % 60).toString().padStart(2, '0')
  const dotsDone = Math.min(DOTS, Math.round((elapsed / SITREP_INTERVAL_MS) * DOTS))

  return (
    <section aria-label="SITREP" className={cn('rounded-xl pb-1 pl-4 pr-2.5 pt-2.5 text-card-foreground', overdue ? 'bg-warning-wash [--sf:var(--warning-wash)]' : 'bg-card')}>
      {clockSlot && createPortal(`SITREP ${overdue ? 'late ' : ''}${mins}:${secs}`, clockSlot)}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <div className="min-w-0 flex-[1_0_5.75rem] [@media(max-width:339px)]:basis-full">
          <p className={cn('text-caption', overdue ? 'font-bold text-warning-text' : 'text-muted-foreground')}>{overdue ? 'SITREP late by' : 'Next SITREP'}</p>
          <span
            role="timer"
            aria-label={overdue ? `SITREP overdue by ${mins} minutes ${secs} seconds` : `${mins} minutes ${secs} seconds until the next SITREP`}
            className="block text-[2rem] font-extrabold leading-[2.125rem] tracking-[-0.03em] tabular-nums"
          >
            {mins}:{secs}
          </span>
          <span className="mt-1 flex w-[92px] gap-[3px]" aria-hidden>
            {Array.from({ length: DOTS }, (_, dot) => (
              <span key={dot} className={cn('h-[5px] flex-1 rounded-[2px]', dot < dotsDone ? 'bg-foreground' : overdue ? 'bg-input' : 'bg-border')} />
            ))}
          </span>
        </div>
        <Button variant="outline" className={ANSWER} pending={sending} onClick={() => void sendAllNormal()}>
          {!sending && <Check aria-hidden />}
          {sending ? 'Sending' : 'All normal'}
        </Button>
        {onTraffic && (
          <Button variant="outline" className={ANSWER} onClick={onTraffic} aria-haspopup="dialog">
            <TrafficCone className="[@media(max-height:749px)]:hidden [@media(max-width:379px)]:hidden" aria-hidden />
            Traffic
          </Button>
        )}
      </div>

      {noteOpen && (
        <Input
          type="text"
          value={note}
          maxLength={500}
          autoFocus
          onChange={event => setNote(event.target.value)}
          aria-label="SITREP note"
          placeholder="Note, sent with All normal"
          className="mt-2.5"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 pr-1.5">
        <p className="flex min-w-0 items-center gap-1.5 py-1.5 text-caption tabular-nums text-muted-foreground" role="status">
          {last?.queued && <CloudOff className="h-4 w-4 shrink-0 text-warning-text" aria-hidden />}
          {last
            ? `Last report: ${last.label} at ${receiptTime(new Date(last.at).toISOString())}${last.queued ? ', saved on this phone' : ''}`
            : 'Every 3 minutes in transit. Any call sign counts.'}
        </p>
        {!noteOpen && (
          <button type="button" onClick={() => setNoteOpen(true)} className="min-h-11 text-body font-bold underline underline-offset-4">
            Add a note
          </button>
        )}
      </div>
    </section>
  )
}

const DOTS = 12

function PausedNote({ Icon, children }: { Icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 rounded-xl bg-card px-4 py-3 text-body text-card-foreground">
      <Icon className="h-5 w-5 shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  )
}
