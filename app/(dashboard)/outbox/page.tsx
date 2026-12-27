'use client'

import { useEffect, useState } from 'react'
import { offlineQueue, OutboxOwnerUnknownError, type QueuedSubmission } from '@/lib/offline-queue'
import { syncService } from '@/lib/sync-service'
import { notifyError } from '@/lib/notify'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import Link from 'next/link'
import { toast } from 'sonner'
import { SubmissionSummary } from '@/components/ui/submission-summary'
import { getCallSignLabel } from '@/lib/constants/call-signs'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { ArrowLeft, CheckCheck, Inbox, RefreshCw, Trash2, WifiOff } from 'lucide-react'

const labels: Record<QueuedSubmission['type'], string> = {
  journey: 'Journey', incident: 'Incident report', papa: 'Papa details', program: 'Programme',
  chat_message: 'Chat message', journey_update: 'Journey update', journey_event: 'Journey event',
  journey_report: 'Call sign',
  journey_sitrep: 'SITREP',
}

/** What it is, in the officer's words: "Cocktail · Pastor Ade: Nest → Theatre". */
function headingOf(entry: QueuedSubmission): string {
  const what = entry.type === 'journey_report' && entry.data?.call_sign ? getCallSignLabel(entry.data.call_sign)
    : entry.type === 'journey_sitrep' ? 'All normal (SITREP)'
    : labels[entry.type] || 'Saved report'
  return entry.about ? `${what} · ${entry.about}` : what
}

/** Call signs and check-ins are said in full by their heading; forms still show what was filled in. */
const isReport = (entry: QueuedSubmission) => entry.type === 'journey_report' || entry.type === 'journey_sitrep'
const noteOf = (entry: QueuedSubmission): string | null => entry.data?.notes || entry.data?.note || null

function stateOf(entry: QueuedSubmission): { text: string; tone: string } {
  if (entry.refused) return { text: 'Not accepted', tone: 'bg-destructive/10 text-destructive' }
  if (entry.isEmergency) return { text: 'Emergency, not sent', tone: 'bg-destructive/10 text-destructive' }
  return { text: entry.retries ? 'Trying again' : 'Waiting to send', tone: 'bg-muted text-muted-foreground' }
}

// Emergencies first, then oldest first, so the most urgent work is never below the fold.
const byUrgency = (a: QueuedSubmission, b: QueuedSubmission) =>
  Number(Boolean(b.isEmergency)) - Number(Boolean(a.isEmergency)) || a.timestamp - b.timestamp

export default function OutboxPage() {
  const confirm = useConfirm()
  const [entries, setEntries] = useState<QueuedSubmission[]>([])
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [online, setOnline] = useState(true)
  const refresh = async () => {
    try { setEntries((await offlineQueue.getAllPending()).sort(byUrgency)); setError('') }
    catch (err) {
      setError(err instanceof OutboxOwnerUnknownError
        ? 'TCNP could not check who is signed in, so it cannot say what is waiting to be sent. Nothing has been deleted. Reconnect and try again.'
        : 'Your saved reports could not be read. Nothing has been deleted.')
    }
    finally { setLoading(false) }
  }
  useEffect(() => {
    void refresh()
    const offSync = syncService.onSync(() => { void refresh() })
    const offQueue = offlineQueue.onChange(() => { void refresh() })
    return () => { offSync(); offQueue() }
  }, [])
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  const retry = async () => {
    setBusy(true)
    try { await syncService.syncAll({ refused: true }); await refresh() }
    catch { setError('Your reports could not be sent. They are still saved here. Please try again.') }
    finally { setBusy(false) }
  }
  const discard = async (entry: QueuedSubmission) => {
    const ok = await confirm({
      title: entry.isEmergency ? 'Discard this emergency?' : 'Discard this report?',
      message: `${headingOf(entry)} will be removed from this phone and will never be sent. This cannot be undone.`,
      confirmText: 'Discard',
      variant: 'destructive',
    })
    if (!ok) return
    setDiscarding(entry.id)
    try {
      const result = await syncService.discard(entry.id)
      if (result === 'discarded') toast.success('Report discarded')
      else if (result === 'sent') toast.info('This was already sent, so there was nothing to discard.')
      else toast.info('This is being sent right now, so it can’t be discarded.')
      await refresh()
    } catch (err) {
      notifyError(err, 'Could not discard this report')
    } finally {
      setDiscarding(null)
    }
  }
  return <section className="mx-auto max-w-3xl space-y-6 py-4" aria-busy={loading || busy}>
    <PageHeader
      icon={Inbox}
      title="Outbox"
      badge="On this phone"
      description="Reports saved on this phone and not sent yet. They are sent as soon as there is a connection."
    />
    {!online && <p role="status" className="flex gap-3 rounded-xl border bg-muted/40 p-4 text-sm leading-6"><WifiOff aria-hidden="true" className="mt-1 h-4 w-4 shrink-0" />You’re offline. Your saved reports are sent when you reconnect. Don’t clear TCNP’s saved data on this phone, or they are lost.</p>}
    {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"><p>{error}</p><Button variant="outline" className="mt-3" onClick={() => void refresh()}>Reload outbox</Button></div>}
    {loading ? <div role="status" className="space-y-3 rounded-xl border p-6"><span className="sr-only">Loading saved reports…</span>{[1, 2, 3].map(item => <div key={item} className="h-14 animate-pulse rounded-lg bg-muted" />)}</div> : !error && entries.length === 0 ?
      <div role="status" className="rounded-2xl border bg-card px-6 py-14 text-center">
        <CheckCheck aria-hidden="true" className="mx-auto mb-5 h-9 w-9 text-muted-foreground" />
        <h2 className="text-xl font-semibold tracking-tight">Nothing waiting to send</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">Every report made on this phone has been sent.</p>
        <Button asChild variant="outline" className="mt-6"><Link href="/my-operations"><ArrowLeft aria-hidden="true" />Back to My Operations</Link></Button>
      </div> : entries.length > 0 && <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b bg-muted/30 p-4 sm:px-6">
          <p role="status" className="text-sm font-medium">{entries.length} {entries.length === 1 ? 'report' : 'reports'} not sent</p>
          <Button onClick={retry} disabled={busy || !online || Boolean(discarding)}><RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : ''} />{busy ? 'Sending…' : 'Send now'}</Button>
        </div>
        <ul className="divide-y">{entries.map(entry => <li key={entry.id} className="space-y-3 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="min-w-0 break-words font-semibold">{headingOf(entry)}</h2><span className={`rounded-md px-2 py-1 text-caption font-medium ${stateOf(entry).tone}`}>{stateOf(entry).text}</span></div>
          <p className="text-sm leading-6 text-muted-foreground">Saved <time dateTime={new Date(entry.timestamp).toISOString()}>{formatLagosDateTime(entry.timestamp)}</time>{entry.retries > 0 && ` · tried ${entry.retries} ${entry.retries === 1 ? 'time' : 'times'}`}</p>
          {entry.refused && <p className="text-sm leading-6"><strong>{entry.refused.reason}</strong> It will not be tried again by itself. Tell Command if it still matters, then discard it here, or tap Send now to try once more.</p>}
          {isReport(entry) ? noteOf(entry) && <p className="break-words text-sm leading-6">Note: {noteOf(entry)}</p> : <SubmissionSummary data={entry.data} />}
          <details><summary className="w-fit cursor-pointer rounded py-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Technical details</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-4 text-caption leading-5">{JSON.stringify(entry.data, null, 2)}</pre></details>
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={busy || (discarding !== null && discarding !== entry.id)}
              pending={discarding === entry.id}
              onClick={() => void discard(entry)}
              aria-label={`Discard ${headingOf(entry)}, saved ${formatLagosDateTime(entry.timestamp)}`}
            >
              {discarding !== entry.id && <Trash2 aria-hidden="true" />}
              Discard
            </Button>
          </div>
        </li>)}</ul>
      </div>}
  </section>
}
