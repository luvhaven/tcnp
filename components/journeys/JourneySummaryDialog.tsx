'use client'

import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Fact, Facts } from '@/components/route/PageParts'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/error-state'
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { NOT_HELD_LABEL } from '@/lib/journey-not-held'
import type { JourneySummary, JourneySummaryIncident } from '@/lib/journey-summary'
import { span } from '@/lib/journey-time'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { cn } from '@/lib/utils'

const OUTCOME_LABEL: Record<JourneySummary['outcome'], string> = {
  completed: 'Completed', cancelled: 'Cancelled', not_held: NOT_HELD_LABEL, open: 'Not finished',
}
const MINUTE = 60_000

/** "12 min late", "5 min early", "on time". */
function punctuality(lateMs: number | null): string | null {
  if (lateMs === null) return null
  if (Math.abs(lateMs) < MINUTE) return 'on time'
  return `${span(Math.abs(lateMs))} ${lateMs > 0 ? 'late' : 'early'}`
}

const words = (value: string) => value.replace(/_/g, ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase())

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-4">
      <h3 className="mb-1 text-title-sm">{title}</h3>
      {children}
    </section>
  )
}

function Time({ at, blank, late = null }: { at: string | null; blank: string; late?: number | null }) {
  const said = punctuality(late)
  if (!at) return <span className="font-normal text-muted-foreground">{blank}</span>
  return <>{formatLagosDateTime(at)}{said && <span className={cn('block text-caption', late! >= MINUTE ? 'font-semibold text-warning-text' : 'font-normal text-muted-foreground')}>{said}</span>}</>
}

function Incident({ incident }: { incident: JourneySummaryIncident }) {
  return (
    <li className="break-words py-3">
      <p className="text-row">{[words(incident.type), incident.severity && words(incident.severity), incident.status && words(incident.status)].filter(Boolean).join(', ')}</p>
      {incident.description && <p className="mt-0.5 text-body">{incident.description}</p>}
      <p className="mt-0.5 text-caption text-muted-foreground">
        {[
          `Reported ${formatLagosDateTime(incident.openedAt, 'at an unknown time')}${incident.reportedBy ? ` by ${incident.reportedBy}` : ''}`,
          incident.acknowledgedAt && `acknowledged ${formatLagosDateTime(incident.acknowledgedAt)}`,
          incident.resolvedAt && `resolved ${formatLagosDateTime(incident.resolvedAt)}`,
        ].filter(Boolean).join(', ')}
      </p>
    </li>
  )
}

const unread = (what: string) => <p className="text-body font-semibold text-destructive-text" role="alert">{what} could not be read just now. Close this and open it again.</p>

function Summary({ summary }: { summary: JourneySummary }) {
  const { times, incomplete } = summary
  const ran = summary.outcome !== 'not_held'
  return (
    <div className="space-y-4">
      <div>
        <p className="text-title">{OUTCOME_LABEL[summary.outcome]}</p>
        {summary.outcome !== 'completed' || summary.ending !== 'Completed' ? <p className="mt-0.5 break-words text-body text-muted-foreground">{summary.ending}.</p> : null}
      </div>

      <Section title="Times">
        <Facts>
          <Fact name="Planned to leave"><Time at={times.plannedDeparture} blank="Not set" /></Fact>
          <Fact name="Planned to arrive"><Time at={times.plannedArrival} blank="Not set" /></Fact>
          {ran && <>
            <Fact name="Set off"><Time at={times.setOff} blank="Not reported" late={times.departureLateMs} /></Fact>
            <Fact name="Arrived"><Time at={times.arrived} blank="Not reported" late={times.arrivalLateMs} /></Fact>
            <Fact name={summary.outcome === 'cancelled' ? 'Cancelled' : 'Finished'}>
              <Time at={times.closed} blank="Not recorded" />
              {times.closedBy && <span className="block text-caption font-normal text-muted-foreground">by {times.closedBy}</span>}
            </Fact>
            <Fact name="First report to finish">{times.durationMs === null ? <span className="font-normal text-muted-foreground">Not known</span> : span(times.durationMs)}</Fact>
          </>}
        </Facts>
      </Section>

      <Section title="Incidents">
        {incomplete.includes('incidents') ? unread('Incidents')
          : summary.incidents.length > 0 ? <ul className="divide-y divide-border">{summary.incidents.map(incident => <Incident key={incident.id} incident={incident} />)}</ul>
          : summary.alarmWithoutIncident ? <p className="text-body">Broken Arrow was declared, but its incident record is no longer there. See the reports below.</p>
          : <p className="text-body text-muted-foreground">No incidents were recorded.</p>}
      </Section>

      <Section title="People and Cheetah">
        <Facts>
          <Fact name="Duty officers">
            {incomplete.includes('officers') ? 'Could not be read' : summary.officers.length === 0 ? 'None assigned'
              : summary.officers.map((officer, index) => <span key={index} className="block">{officer.name}{officer.lead && summary.officers.length > 1 ? ' (lead)' : ''}</span>)}
          </Fact>
          <Fact name="Cheetah">
            {summary.cheetah ?? 'None assigned'}
            {summary.driver && <span className="block text-caption font-normal text-muted-foreground">Driver: {summary.driver}</span>}
          </Fact>
        </Facts>
      </Section>

      {ran && (
        <Section title="What was reported">
          {incomplete.includes('timeline') ? unread('The reports') : <>
            <p className="text-body text-muted-foreground">
              {[
                summary.traffic.length > 0 ? summary.traffic.map(row => `${row.sign} ${row.count === 1 ? 'once' : `${row.count} times`}`).join(', ') : 'No traffic or route changes reported',
                incomplete.includes('checkIns') ? 'Check-ins could not be read' : `${summary.checkIns} "all normal" ${summary.checkIns === 1 ? 'check-in' : 'check-ins'}`,
              ].join('. ')}
            </p>
            {summary.steps.length === 0 ? <p className="text-body text-muted-foreground">No call signs were recorded.</p> : (
              <ol className="mt-2 divide-y divide-border border-y border-border">
                {summary.steps.map(step => (
                  <li key={step.id} className="break-words py-3">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className={cn('text-row', step.undone && 'text-muted-foreground line-through')}>{step.sign}</span>
                      <span className="text-caption tabular-nums text-muted-foreground">{formatLagosDateTime(step.at)}</span>
                    </p>
                    <p className="mt-0.5 text-caption text-muted-foreground">By {step.by ?? 'the app'}{step.undone && ', undone afterwards'}</p>
                    {step.note && <p className="mt-1 text-body">{step.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </>}
        </Section>
      )}

      {summary.notes && <Section title="Notes"><p className="whitespace-pre-wrap break-words text-body">{summary.notes}</p></Section>}
    </div>
  )
}

/** How one finished journey went, read once when it is opened. */
export function JourneySummaryDialog({ journeyId, papaName, onClose }: { journeyId: string | null; papaName: string; onClose: () => void }) {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['journey-summary', journeyId],
    enabled: Boolean(journeyId),
    // Always read again on opening: an incident can be resolved after the trip.
    staleTime: 0,
    queryFn: async (): Promise<JourneySummary> => {
      const response = await fetch(`/api/journeys/summary?journey_id=${journeyId}`)
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.summary) throw new Error(body?.error ?? `The summary could not be loaded (${response.status})`)
      return body.summary
    },
  })
  return (
    <Dialog open={journeyId !== null} onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Journey summary</DialogTitle>
          <DialogDescription>
            {data ? [data.papa, data.origin && data.destination && `${data.origin} to ${data.destination}`, data.programme].filter(Boolean).join(', ') : papaName}
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4">
          {data ? <Summary summary={data} />
            : isError ? <ErrorState title="Couldn't load the summary" onRetry={() => { void refetch() }} retrying={isFetching} />
            : <ListSkeleton label="Loading the summary" rows={4} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}
