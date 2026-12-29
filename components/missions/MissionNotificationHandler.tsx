"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import { ShieldAlert, CheckCircle2, XCircle } from "lucide-react"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { sayWhenTold } from '@/hooks/useJourneyStatus'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { uniqueTopic } from '@/lib/realtime/topic'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Button } from "@/components/ui/button"

const ALREADY_CHANGED = 'This assignment has already changed. Open My Operations to see your duties.'
const CLOSED = ['completed', 'cancelled']

/**
 * "You have been assigned": accept or decline from any page except My
 * Operations, where the mission card itself asks. It makes no sound and asks
 * for no permission: the assignment's own notification chimes, and only a tap
 * on Enable may ask for permission. An unexplained question that is refused
 * switches off closed-app alerts on that phone for good.
 */
export default function MissionNotificationHandler() {
    const supabase = createClient()
    const queryClient = useQueryClient()
    const pathname = usePathname()
    const router = useRouter()
    const confirm = useConfirm()
    const userId = useCurrentUser().data?.id ?? null

    const { data: pendingAssignments = [] } = useQuery({
        queryKey: ['pending-assignments', userId],
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('journey_duty_officers')
                .select(`
          id,
          journey_id,
          is_lead,
          journeys (
            papa_id,
            status,
            origin,
            destination,
            etd,
            scheduled_departure,
            papas!journeys_papa_id_fkey (
              full_name,
              title
            )
          )
        `)
                .eq('user_id', userId)
                .eq('status', 'pending')

            if (error) throw error
            // Nothing left to accept on a journey that is over.
            const rows = ((data || []) as any[]).filter(row => !CLOSED.includes(row.journeys?.status))
            // The papas table is closed to most officers, so the embedded Papa is
            // null for the officer being assigned. papas_basic (name and title) is
            // readable by everyone.
            const nameless = Array.from(new Set(rows.filter(row => row.journeys?.papa_id && !row.journeys.papas).map(row => row.journeys.papa_id as string)))
            if (nameless.length) {
                const { data: basic } = await (supabase as any).from('papas_basic').select('id, full_name, title').in('id', nameless)
                const byId = new Map<string, any>((basic || []).map((row: any) => [row.id, row]))
                for (const row of rows) if (row.journeys?.papa_id && !row.journeys.papas) row.journeys.papas = byId.get(row.journeys.papa_id) ?? null
            }
            return rows
        },
        enabled: !!userId,
        refetchInterval: 30000 // Fallback for a missed live change
    })

    useEffect(() => {
        if (!userId) return

        const channel = supabase
            .channel(uniqueTopic('journey_duty_officers_changes'))
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'journey_duty_officers',
                    filter: `user_id=eq.${userId}`
                },
                (payload) => {
                    if (payload.new.status === 'pending') {
                        void queryClient.invalidateQueries({ queryKey: ['pending-assignments', userId] })
                    }
                }
            )
            .subscribe()

        return () => {
            void supabase.removeChannel(channel)
        }
    }, [supabase, queryClient, userId])

    // Both answers change the row only while it is still waiting: a notice left
    // over from before the officer answered on another device could otherwise
    // turn an accepted duty into a declined one.
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['pending-assignments'] })
    const acceptMutation = useMutation({
        mutationFn: async (assignmentId: string) => {
            const [data] = await mustSave<{ id: string; journey_id: string }>((supabase as any)
                .from('journey_duty_officers')
                .update({ status: 'acknowledged', acknowledged_at: new Date().toISOString() })
                .eq('id', assignmentId)
                .eq('status', 'pending')
                .select('id, journey_id'), ALREADY_CHANGED)
            broadcastJourneyUpdate(data?.journey_id, 'acknowledged')
        },
        onSuccess: () => {
            toast.success("Assignment accepted", { action: { label: 'My Operations', onClick: () => router.push('/my-operations') } })
        },
        onError: (e: unknown) => notifyError(e, "The assignment was not accepted"),
        onSettled: refresh,
    })

    const rejectMutation = useMutation({
        mutationFn: async (assignmentId: string) => {
            const [data] = await mustSave<{ id: string; journey_id: string }>((supabase as any)
                .from('journey_duty_officers')
                .update({ status: 'rejected' })
                .eq('id', assignmentId)
                .eq('status', 'pending')
                .select('id, journey_id'), ALREADY_CHANGED)
            // Command hears, so another officer can be assigned.
            sayWhenTold(broadcastJourneyUpdate(data?.journey_id, 'declined'), 'Assignment declined')
        },
        onError: (e: unknown) => notifyError(e, "The assignment was not declined"),
        onSettled: refresh,
    })

    const decline = async (assignmentId: string) => {
        if (!await confirm({
            title: 'Decline this assignment?',
            message: 'Command will see that you declined and will need to assign another duty officer.',
            confirmText: 'Decline assignment',
            variant: 'destructive',
        })) return
        rejectMutation.mutate(assignmentId)
    }

    const answering = rejectMutation.isPending || acceptMutation.isPending
    const showing = pendingAssignments.length > 0 && !pathname?.startsWith('/my-operations')

    // Holds back the install card, also where the browser has no :has() (globals.css).
    useEffect(() => {
        if (!showing) return
        document.documentElement.setAttribute('data-mission-alert', '')
        return () => document.documentElement.removeAttribute('data-mission-alert')
    }, [showing])

    if (pendingAssignments.length === 0) return null
    // On My Operations the mission card itself asks for the answer, so the
    // notice does not sit on top of it.
    if (pathname?.startsWith('/my-operations')) return null

    return (
        <div className="pointer-events-auto flex max-h-[calc(var(--app-h)*0.6)] w-full flex-col gap-4 overflow-y-auto overscroll-contain">
            <AnimatePresence>
                {pendingAssignments.map((assignment: any) => {
                    const journey = assignment.journeys
                    const papa = journey?.papas
                    const papaName = [papa?.title, papa?.full_name].filter(Boolean).join(' ') || 'Name not available'
                    const details = [
                        ['Papa', papaName],
                        ['Your role', assignment.is_lead ? 'Lead duty officer' : 'Duty officer'],
                        ['Leaves', formatLagosDateTime(journey?.etd ?? journey?.scheduled_departure, 'Time not set yet')],
                        ['Route', [journey?.origin, journey?.destination].filter(Boolean).join(' to ') || 'Not set yet'],
                    ]

                    return (
                        <motion.section
                            aria-label={`Duty assignment: ${papaName}`}
                            initial={{ opacity: 0, y: 50, scale: 0.95 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            key={assignment.id}
                            className="mission-assignment-alert relative flex max-h-[calc(var(--app-h)*0.6)] shrink-0 flex-col overflow-hidden rounded-xl border border-l-4 border-primary bg-card text-card-foreground shadow-elevation-xl"
                        >
                            <div className="min-h-0 overflow-y-auto p-4">
                                <h3 className="flex items-center gap-2 text-base font-semibold">
                                    <ShieldAlert className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                                    New duty assignment
                                </h3>
                                <dl className="mt-3 space-y-1.5 text-sm">
                                    {details.map(([label, value]) => (
                                        <div key={label} className="flex gap-3">
                                            <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
                                            <dd className="min-w-0 break-words font-medium">{value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>

                            {/* Apart from each other, so a thumb aimed at one does not land on the other. */}
                            <div className="flex shrink-0 items-center justify-between gap-4 border-t bg-muted/40 p-3">
                                <Button
                                    variant="outline"
                                    onClick={() => void decline(assignment.id)}
                                    disabled={answering}
                                >
                                    <XCircle aria-hidden="true" /> Decline
                                </Button>

                                <Button
                                    onClick={() => acceptMutation.mutate(assignment.id)}
                                    pending={acceptMutation.isPending && acceptMutation.variables === assignment.id}
                                    disabled={answering}
                                >
                                    <CheckCircle2 aria-hidden="true" /> Accept
                                </Button>
                            </div>
                        </motion.section>
                    )
                })}
            </AnimatePresence>
        </div>
    )
}
