"use client"

import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { ErrorState } from "@/components/ui/error-state"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CallSignGlyph, signToneClass } from "@/components/route/CallSignGlyph"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { Notice } from "@/components/journeys/FormParts"
import { routeSign } from "@/lib/route/signs"
import { cn } from "@/lib/utils"

type JourneyEvent = {
    id: string
    event_type: string
    description: string | null
    triggered_at: string
    /** Set by undo_journey_report: the report was corrected, not deleted. */
    metadata?: { undone_at?: string; restored_status?: string } | null
    users?: {
        full_name: string | null
        role: string | null
    } | null
}

export function JourneyTimelineDialog({
    journeyId,
    papaName,
    open,
    onOpenChange
}: {
    journeyId: string | null
    papaName?: string
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    // One entry per journey: opening a second one used to keep the first one's
    // events on screen under the new Papa's name when its own read failed.
    const { data: events, isError, isFetching, refetch } = useQuery({
        queryKey: ['journey-timeline', journeyId],
        enabled: open && Boolean(journeyId),
        // This is the official record: always read it again on opening.
        staleTime: 0,
        queryFn: async (): Promise<JourneyEvent[]> => {
            const { data, error } = await createClient()
                .from('journey_events')
                .select(`
          id,
          event_type,
          description,
          triggered_at,
          metadata,
          users:triggered_by (
            full_name,
            role
          )
        `)
                .eq('journey_id', journeyId!)
                .order('triggered_at', { ascending: false }) // Newest first
            if (error) throw error
            return (data ?? []) as unknown as JourneyEvent[]
        },
    })

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-xl">
                <DialogHeader>
                    <DialogTitle>Journey timeline</DialogTitle>
                    <DialogDescription>
                        Every call sign and event recorded for {papaName || 'this journey'}, newest first.
                    </DialogDescription>
                </DialogHeader>

                <div className="mt-4">
                    {isError && events && (
                        <Notice role="alert" className="mb-3" action={<Button variant="outline" pending={isFetching} onClick={() => { void refetch() }}>Try again</Button>}>
                            This could not be refreshed, so the newest events may be missing.
                        </Notice>
                    )}
                    {isError && !events ? (
                        <ErrorState title="Couldn't load the timeline" onRetry={() => { void refetch() }} retrying={isFetching} />
                    ) : !events ? (
                        <ListSkeleton label="Loading the timeline" rows={4} />
                    ) : events.length === 0 ? (
                        <RoadMessage title="Nothing recorded yet">Each call sign sent on this journey is listed here.</RoadMessage>
                    ) : (
                        <ol className="divide-y divide-border border-y border-border">
                            {events.map(event => {
                                const sign = routeSign(event.event_type)
                                const undone = event.metadata?.undone_at
                                const role = event.users?.role?.replace(/_/g, ' ')
                                return (
                                    <li key={event.id} className="flex items-start gap-3 py-3">
                                        <CallSignGlyph sign={event.event_type} className="mt-0.5" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                                <p className={cn('text-row', undone ? 'text-muted-foreground line-through' : signToneClass(sign))}>{event.event_type ? sign.word : 'Planned'}</p>
                                                <p className="text-caption tabular-nums text-muted-foreground">{formatLagosDateTime(event.triggered_at)}</p>
                                            </div>
                                            <p className="mt-0.5 break-words text-caption text-muted-foreground">
                                                By {event.users?.full_name || 'the app'}{role && `, ${role}`}
                                            </p>
                                            {undone && (
                                                <p className="mt-0.5 text-caption font-semibold">
                                                    Undone {formatLagosDateTime(undone)}
                                                    {event.metadata?.restored_status ? `, back to ${routeSign(event.metadata.restored_status).word}` : ''}
                                                </p>
                                            )}
                                            {event.description && <p className="mt-1.5 break-words text-body">{event.description}</p>}
                                        </div>
                                    </li>
                                )
                            })}
                        </ol>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
