"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import { Check } from "lucide-react"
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

const ALREADY_CHANGED = 'This assignment has already changed. Open My Ops to see your duties.'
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
            toast.success("Assignment accepted", { action: { label: 'My Ops', onClick: () => router.push('/my-operations') } })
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
            variant: 'dark',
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
        // The room around it is for the shadow, which a scrolling box cuts off at its edge.
        // Only the cards take a touch: that room lies over the page and the next notice.
        <div className="-m-3 flex max-h-[calc(var(--app-h)*0.6)] flex-col gap-2 overflow-y-auto overscroll-contain p-3">
            <AnimatePresence>
                {pendingAssignments.map((assignment: any) => {
                    const journey = assignment.journeys
                    const papa = journey?.papas
                    const papaName = [papa?.title, papa?.full_name].filter(Boolean).join(' ') || 'Name not available'
                    const role = assignment.is_lead ? 'Lead duty officer' : 'Duty officer'
                    const leaves = formatLagosDateTime(journey?.etd ?? journey?.scheduled_departure)
                    const route = [journey?.origin, journey?.destination].filter(Boolean).join(' to ')

                    return (
                        <motion.section
                            aria-label={`Duty assignment: ${papaName}`}
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.2, ease: 'easeOut' }}
                            key={assignment.id}
                            className="mission-assignment-alert pointer-events-auto max-h-[calc(var(--app-h)*0.6)] shrink-0 overflow-y-auto rounded-xl bg-popover p-4 text-popover-foreground shadow-elevation-md"
                        >
                            <h2 className="text-title-sm">New assignment</h2>
                            <p className="mt-2 break-words text-row">{papaName}</p>
                            <p className="mt-0.5 break-words text-body text-muted-foreground">
                                {role}, {leaves ? `leaves ${leaves}` : 'departure time not set yet'}
                            </p>
                            <p className="break-words text-body text-muted-foreground">{route || 'Route not set yet'}</p>

                            {/* Decline asks once more, so a thumb that lands on it by mistake changes nothing. */}
                            <div className="mt-3.5 flex flex-wrap gap-3">
                                <Button
                                    variant="dark"
                                    className="h-12 flex-[1.3_1_8rem] text-body-lg font-bold"
                                    onClick={() => acceptMutation.mutate(assignment.id)}
                                    pending={acceptMutation.isPending && acceptMutation.variables === assignment.id}
                                    disabled={answering}
                                >
                                    {!(acceptMutation.isPending && acceptMutation.variables === assignment.id) && <Check aria-hidden="true" />}
                                    Accept
                                </Button>
                                <Button
                                    variant="outline"
                                    className="h-12 flex-[1_1_6rem] text-body-lg font-bold"
                                    onClick={() => void decline(assignment.id)}
                                    disabled={answering}
                                >
                                    Decline
                                </Button>
                            </div>
                        </motion.section>
                    )
                })}
            </AnimatePresence>
        </div>
    )
}
