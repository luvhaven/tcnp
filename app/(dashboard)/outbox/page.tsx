'use client'

import { useEffect, useState } from 'react'
import { offlineQueue, OutboxOwnerUnknownError, type QueuedSubmission } from '@/lib/offline-queue'
import { syncService } from '@/lib/sync-service'
import { notifyError } from '@/lib/notify'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { RouteLink } from '@/components/route/ActionSign'
import { CallSignGlyph } from '@/components/route/CallSignGlyph'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { PageHood } from '@/components/route/PageHood'
import { Rows, Section } from '@/components/route/PageParts'
import { toast } from 'sonner'
import { SubmissionSummary } from '@/components/ui/submission-summary'
import { getCallSignLabel } from '@/lib/constants/call-signs'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { CircleAlert, Clock, RefreshCw, Trash2, WifiOff } from 'lucide-react'

const labels: Record<QueuedSubmission['type'], string> = {
  journey: 'Journey', incident: 'Incident report', papa: 'Papa details', program: 'Programme',
  chat_message: 'Chat message', journey_update: 'Journey update', journey_event: 'Journey event',
  journey_report: 'Call sign',
  journey_sitrep: 'SITREP',
}

/** What it is, in the officer's words: "Cocktail, Pastor Ade: Nest → Theatre". */
function headingOf(entry: QueuedSubmission): string {
  const what = entry.type === 'journey_report' && entry.data?.call_sign ? getCallSignLabel(entry.data.call_sign)
    : entry.type === 'journey_sitrep' ? 'All normal (SITREP)'
    : labels[entry.type] || 'Saved report'
  return entry.about ? `${what}, ${entry.about}` : what
}

/** Call signs and check-ins are said in full by their heading; forms still show what was filled in. */
const isReport = (entry: QueuedSubmission) => entry.type === 'journey_report' || entry.type === 'journey_sitrep'
const noteOf = (entry: QueuedSubmission): string | null => entry.data?.notes || entry.data?.note || null

/** Red only for what failed or is an emergency. Waiting is what the Outbox is for. */
function stateOf(entry: QueuedSubmission): { text: string; urgent: boolean } {
  if (entry.refused) return { text: 'Not accepted', urgent: true }
  if (entry.isEmergency) return { text: 'Emergency, not sent', urgent: true }
  return { text: entry.retries ? 'Trying again' : 'Waiting to send', urgent: false }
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
  return (
    <div className="mx-auto max-w-3xl space-y-6" aria-busy={loading || busy}>
      <PageHood title="Outbox" description="Saved on this device, not sent" />

      {!online && (
        <p role="status" className="flex items-start gap-2.5 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
          <WifiOff aria-hidden="true" className="h-5 w-5 shrink-0 text-warning-text" />
          <span>You’re offline. Your saved reports are sent when you reconnect. Don’t clear TCNP’s saved data on this phone, or they are lost.</span>
        </p>
      )}

      {error && (
        <Card role="alert" className="p-0">
          <RoadMessage state="failed" title="Your reports are still on this phone" action={<Button variant="outline" onClick={() => void refresh()}>Reload outbox</Button>}>{error}</RoadMessage>
        </Card>
      )}

      {loading ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading saved reports</span>
          {[1, 2, 3].map(item => <Skeleton key={item} className="h-[76px] w-full rounded-xl" />)}
        </div>
      ) : !error && entries.length === 0 ? (
        <Card role="status" className="p-0">
          <RoadMessage title="Nothing waiting to send" action={<Button asChild variant="outline"><RouteLink href="/my-operations">Open My Ops</RouteLink></Button>}>
            Every report made on this device has been sent. New ones are sent as soon as there is a connection.
          </RoadMessage>
        </Card>
      ) : entries.length > 0 && (
        <Section
          title={<span role="status">{entries.length} {entries.length === 1 ? 'report' : 'reports'} not sent</span>}
          actions={(
            <Button onClick={retry} disabled={busy || !online || Boolean(discarding)}>
              <RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : ''} />{busy ? 'Sending' : 'Send now'}
            </Button>
          )}
        >
          <Rows>
            {entries.map(entry => {
              const state = stateOf(entry)
              const StateIcon = state.urgent ? CircleAlert : Clock
              return (
                <li key={entry.id} className="relative space-y-2 px-3.5 py-3.5 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words text-body-lg font-bold">{headingOf(entry)}</h3>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-caption tabular-nums text-muted-foreground">
                        <span className={state.urgent ? 'inline-flex items-center gap-1.5 font-bold text-destructive-text' : 'inline-flex items-center gap-1.5 font-bold text-foreground'}>
                          <StateIcon aria-hidden="true" className="h-4 w-4 shrink-0" />{state.text}
                        </span>
                        <span>saved <time dateTime={new Date(entry.timestamp).toISOString()}>{formatLagosDateTime(entry.timestamp)}</time>{entry.retries > 0 && `, tried ${entry.retries} ${entry.retries === 1 ? 'time' : 'times'}`}</span>
                      </p>
                    </div>
                    {entry.type === 'journey_report' && entry.data?.call_sign && <span className="flex h-6 shrink-0 items-center"><CallSignGlyph sign={entry.data.call_sign} /></span>}
                  </div>
                  {entry.refused && <p className="break-words text-body"><strong>{entry.refused.reason}</strong> It will not be tried again by itself. Tell Command if it still matters, then discard it here, or tap Send now to try once more.</p>}
                  {isReport(entry) ? noteOf(entry) && <p className="break-words text-body">Note: {noteOf(entry)}</p> : <SubmissionSummary data={entry.data} />}
                  <div className="flex flex-wrap items-start justify-between gap-x-3">
                    <details className="min-w-0 flex-[1_1_9rem]">
                      <summary className="flex min-h-11 w-fit cursor-pointer items-center text-caption text-muted-foreground underline underline-offset-4 hover:text-foreground">Technical details</summary>
                      <pre className="mb-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-caption">{JSON.stringify(entry.data, null, 2)}</pre>
                    </details>
                    <Button
                      variant="ghost"
                      className="-mr-2 text-destructive-text hover:text-destructive-text"
                      disabled={busy || (discarding !== null && discarding !== entry.id)}
                      pending={discarding === entry.id}
                      onClick={() => void discard(entry)}
                      aria-label={`Discard ${headingOf(entry)}, saved ${formatLagosDateTime(entry.timestamp)}`}
                    >
                      {discarding !== entry.id && <Trash2 aria-hidden="true" />}
                      Discard
                    </Button>
                  </div>
                </li>
              )
            })}
          </Rows>
        </Section>
      )}
    </div>
  )
}
