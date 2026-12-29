"use client"

import { useQuery } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import { createClient } from "@/lib/supabase/client"
import { ErrorState } from "@/components/ui/error-state"
import { formatLagosDateTime } from "@/lib/lagos-date"
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription
} from "@/components/ui/dialog"
import {
    Navigation,
    Flag,
    Clock,
    CheckCircle,
    AlertTriangle,
    Radio,
    Loader2,
    CalendarDays,
    XCircle
} from "lucide-react"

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

const getEventConfig = (eventType: string) => {
    switch (eventType) {
        case 'First Course':
            return { icon: Navigation, bg: 'bg-blue-100 dark:bg-blue-900/30', color: 'text-blue-600 dark:text-blue-400', label: 'First Course (Departed)' }
        case 'Chapman':
            return { icon: Flag, bg: 'bg-sky-100 dark:bg-sky-900/30', color: 'text-sky-700 dark:text-sky-300', label: 'Chapman (Checkpoint 1)' }
        case 'Dessert':
            return { icon: Clock, bg: 'bg-primary/10', color: 'text-primary', label: 'Dessert (Checkpoint 2)' }
        case 'Completed':
            return { icon: CheckCircle, bg: 'bg-green-100 dark:bg-green-900/30', color: 'text-green-600 dark:text-green-400', label: 'Completed' }
        case 'Broken Arrow':
            return { icon: AlertTriangle, bg: 'bg-red-100 dark:bg-red-900/30', color: 'text-red-600 dark:text-red-500', label: 'BROKEN ARROW' }
        case 'Cancelled':
            return { icon: XCircle, bg: 'bg-gray-100 dark:bg-gray-800', color: 'text-gray-500', label: 'Cancelled' }
        case 'In Progress':
            return { icon: Radio, bg: 'bg-yellow-100 dark:bg-yellow-900/30', color: 'text-yellow-600 dark:text-yellow-500', label: 'In Progress' }
        default:
            return { icon: CalendarDays, bg: 'bg-slate-100 dark:bg-slate-800', color: 'text-slate-500', label: eventType || 'Planned / Created' }
    }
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
            <DialogContent className="max-w-xl max-h-[85vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>Journey timeline</DialogTitle>
                    <DialogDescription>
                        Every call sign and event recorded for {papaName || 'this journey'}, newest first.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-hidden mt-4">
                    {isError && events && (
                        <p className="mb-3 text-sm text-destructive" role="alert">This could not be refreshed, so the newest events may be missing.</p>
                    )}
                    {isError && !events ? (
                        <ErrorState title="Couldn't load the timeline" onRetry={() => { void refetch() }} retrying={isFetching} />
                    ) : !events ? (
                        <div className="flex items-center justify-center h-48" role="status" aria-label="Loading the timeline">
                            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                        </div>
                    ) : events.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-48 text-muted-foreground">
                            <Clock className="h-10 w-10 opacity-20 mb-3" />
                            <p>Nothing has been recorded for this journey yet.</p>
                        </div>
                    ) : (
                        <div className="h-full pr-4 pb-4 overflow-y-auto">
                            <div className="relative border-l-2 border-muted ml-5 space-y-6">
                                <AnimatePresence>
                                    {events.map((event, index) => {
                                        const config = getEventConfig(event.event_type)
                                        const Icon = config.icon

                                        return (
                                            <motion.div
                                                key={event.id}
                                                initial={{ opacity: 0, x: -20, y: -10 }}
                                                animate={{ opacity: 1, x: 0, y: 0 }}
                                                transition={{ duration: 0.3, delay: Math.min(index, 6) * 0.08, type: "spring" }}
                                                className="relative pl-8"
                                            >
                                                {/* Status Icon Marker */}
                                                <div className={`absolute -left-3.5 top-0.5 p-1.5 rounded-full ring-4 ring-background ${config.bg}`}>
                                                    <Icon className={`w-4 h-4 ${config.color}`} />
                                                </div>

                                                <div className="flex flex-col gap-1">
                                                    <div className="flex flex-wrap justify-between items-baseline gap-x-3">
                                                        <span className={`font-semibold text-sm ${event.metadata?.undone_at ? 'line-through opacity-60' : ''}`}>{config.label}</span>
                                                        <span className="text-xs text-muted-foreground font-mono">
                                                            {formatLagosDateTime(event.triggered_at)}
                                                        </span>
                                                    </div>

                                                    <div className="text-sm text-foreground/80">
                                                        By {event.users?.full_name || 'the app'}
                                                        {event.users?.role && (
                                                            <span className="text-muted-foreground text-xs ml-1">
                                                                ({event.users.role.replace(/_/g, ' ')})
                                                            </span>
                                                        )}
                                                    </div>

                                                    {event.metadata?.undone_at && (
                                                        <div className="text-xs font-medium text-warning">
                                                            Undone {formatLagosDateTime(event.metadata.undone_at)}
                                                            {event.metadata.restored_status ? ` · back to ${event.metadata.restored_status.replace(/_/g, ' ')}` : ''}
                                                        </div>
                                                    )}

                                                    {event.description && (
                                                        <div className="mt-2 text-sm bg-muted/50 border-l-2 border-primary/20 pl-3 py-2 rounded-r-md text-muted-foreground">
                                                            {event.description}
                                                        </div>
                                                    )}
                                                </div>
                                            </motion.div>
                                        )
                                    })}
                                </AnimatePresence>
                            </div>
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
