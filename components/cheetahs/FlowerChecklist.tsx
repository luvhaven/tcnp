'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { PanelNotice, TickBox } from '@/components/units/panel-parts'
import { notifyError, UserFacingError } from '@/lib/notify'
import { useUnitAccess } from '@/hooks/useUnitAccess'
import { formatLagosDateTime, formatLagosTime, todayInLagos } from '@/lib/lagos-date'
import { cn } from '@/lib/utils'

const FLOWER_ITEMS = [
    { key: 'F', letter: 'F', label: 'Fuel', description: 'The tank is full or nearly full before any operation.' },
    { key: 'L', letter: 'L', label: 'Light', description: 'All lights work. Replace any blown bulb before departure.' },
    { key: 'O', letter: 'O', label: 'Oil', description: 'The engine oil is at the right level. Check the dipstick.' },
    { key: 'W', letter: 'W', label: 'Water', description: 'The water is at the right level, no coolant leaks, and the washer fluid is topped up.' },
    { key: 'E', letter: 'E', label: 'Electrics', description: 'No electrical faults and a good battery. Start the car and let it run where it stands.' },
    { key: 'R', letter: 'R', label: 'Rubber', description: 'All four tyres and the spare are in date and at the right pressure.' },
]

interface ChecklistState {
    F: boolean; L: boolean; O: boolean; W: boolean; E: boolean; R: boolean
}

export type FlowerLog = { cheetah_id: string; performed_at: string; performed_by_name: string | null; all_passed: boolean | null }

const BLANK: ChecklistState = { F: false, L: false, O: false, W: false, E: false, R: false }

/** Prefix of every FLOWER read; a saved check refreshes them all. */
export const FLOWER_LOGS_KEY = ['cheetah-flower-logs'] as const

/** True when the check was logged on today's date in Lagos. */
export function checkedToday(performedAt: string | null | undefined, now: Date = new Date()): boolean {
    if (!performedAt) return false
    const date = new Date(performedAt)
    return !Number.isNaN(date.getTime()) && todayInLagos(date) === todayInLagos(now)
}

/** Today's checks for the whole fleet, newest first per Cheetah, so a list can say which cars are still to do. */
export function useTodaysFlowerLogs(enabled: boolean) {
    const supabase = createClient()
    const today = todayInLagos()
    return useQuery({
        queryKey: [...FLOWER_LOGS_KEY, 'today', today],
        enabled,
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('cheetah_flower_logs')
                .select('cheetah_id, performed_at, performed_by_name, all_passed')
                .gte('performed_at', new Date(`${today}T00:00:00+01:00`).toISOString())
                .order('performed_at', { ascending: false })
                .limit(500)
            if (error) throw error
            const latest: Record<string, FlowerLog> = {}
            for (const log of (data ?? []) as FlowerLog[]) latest[log.cheetah_id] ??= log
            return latest
        },
    })
}

interface FlowerChecklistProps {
    cheetahId: string
    cheetahCallSign: string
    /** Without its own panel, for a dialog that already is one. */
    flat?: boolean
    /** How many items are ticked and not logged yet, so what holds this can ask before it closes. */
    onTicked?: (count: number) => void
}

export default function FlowerChecklist({ cheetahId, cheetahCallSign, flat = false, onTicked }: FlowerChecklistProps) {
    const supabase = createClient()
    const queryClient = useQueryClient()
    const tango = useUnitAccess('tango')
    // Always blank. These used to be copied from the last check, however old,
    // so a car nobody had looked at opened as "All Clear".
    const [checks, setChecks] = useState<ChecklistState>(BLANK)
    const [saving, setSaving] = useState(false)

    const lastQuery = useQuery({
        queryKey: [...FLOWER_LOGS_KEY, 'last', cheetahId],
        queryFn: async (): Promise<FlowerLog | null> => {
            const { data, error } = await (supabase as any)
                .from('cheetah_flower_logs')
                .select('cheetah_id, performed_at, performed_by_name, all_passed')
                .eq('cheetah_id', cheetahId)
                .order('performed_at', { ascending: false })
                .limit(1)
                .maybeSingle()
            if (error) throw error
            return data ?? null
        },
    })
    const lastLog = lastQuery.data ?? null
    const doneToday = checkedToday(lastLog?.performed_at)

    // The database takes this check from Tango members and Command only
    // (flower_logs_tango_insert). A Duty Officer used to fill it in and then be
    // refused. While access is loading or unknown the form stays.
    const readOnly = !tango.isLoading && !tango.loadFailed && !tango.isMember && !tango.isCommand

    const allChecked = Object.values(checks).every(Boolean)
    const checkedCount = Object.values(checks).filter(Boolean).length

    const handleToggle = (key: keyof ChecklistState) => {
        setChecks(prev => ({ ...prev, [key]: !prev[key] }))
        onTicked?.(checkedCount + (checks[key] ? -1 : 1))
    }

    const clear = () => {
        setChecks(BLANK)
        onTicked?.(0)
    }

    const handleSubmit = async () => {
        if (saving) return
        setSaving(true)
        try {
            const user = tango.currentUser
            if (!user) throw new UserFacingError('Your profile has not loaded yet. Check your connection and try again.')

            const { error: insertError } = await (supabase as any).from('cheetah_flower_logs').insert([{
                cheetah_id: cheetahId,
                checks,
                all_passed: allChecked,
                performed_by: user.id,
                performed_by_name: user.full_name || user.email,
                performed_at: new Date().toISOString(),
            }])
            // Supabase reports a failed write in `error` rather than throwing,
            // so without this check a rejected insert still showed success.
            if (insertError) throw insertError

            toast.success(`FLOWER check logged for ${cheetahCallSign}`, { description: allChecked ? 'All six checks passed.' : `${checkedCount} of 6 items ticked` })
            clear()
            void queryClient.invalidateQueries({ queryKey: FLOWER_LOGS_KEY })
        } catch (err: any) {
            notifyError(err, 'The FLOWER check could not be saved')
        } finally {
            setSaving(false)
        }
    }

    return (
        <section aria-label="FLOWER check" className={cn('min-w-0', !flat && 'rounded-xl bg-card p-4 text-card-foreground [--sf:var(--card)]')}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 className="text-title-sm">FLOWER check</h3>
                {lastQuery.isSuccess && (
                    doneToday
                        ? <Badge variant="success">Checked today</Badge>
                        : <Badge variant="warning"><TriangleAlert className="h-4 w-4" aria-hidden="true" />Not checked today</Badge>
                )}
            </div>
            <p className="mt-1 text-caption text-muted-foreground">
                {lastLog ? (
                    <>
                        Last check {doneToday ? `today at ${formatLagosTime(lastLog.performed_at)}` : formatLagosDateTime(lastLog.performed_at)}, {lastLog.all_passed ? 'all clear' : 'not all clear'}, by {lastLog.performed_by_name || 'an officer'}. SOP TCNP.01.05.
                    </>
                ) : lastQuery.isSuccess ? 'No check has been logged for this Cheetah. SOP TCNP.01.05.' : 'SOP TCNP.01.05.'}
            </p>
            {lastQuery.isError && !lastLog && (
                <PanelNotice role="alert" className="mt-3" onRetry={() => void lastQuery.refetch()} retrying={lastQuery.isFetching}>The last check could not be loaded.</PanelNotice>
            )}
            {readOnly ? (
                <p className="mt-3 text-body">
                    Tango logs this check. If it has not been done today, ask your Tango officer before you depart.
                </p>
            ) : (
                <>
                    <ul role="list" className="mt-2 divide-y divide-border">
                        {FLOWER_ITEMS.map((item) => {
                            const checked = checks[item.key as keyof ChecklistState]
                            return (
                                <li key={item.key}>
                                    <button
                                        type="button"
                                        aria-pressed={checked}
                                        onClick={() => handleToggle(item.key as keyof ChecklistState)}
                                        className="flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left"
                                    >
                                        <TickBox ticked={checked} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-row">{item.label}</span>
                                            <span className="mt-0.5 block text-caption text-muted-foreground">{item.description}</span>
                                        </span>
                                    </button>
                                </li>
                            )
                        })}
                    </ul>
                    <div className="mt-3 flex gap-2">
                        <Button type="button" variant="outline" onClick={clear} disabled={saving || checkedCount === 0}>Clear</Button>
                        <Button type="button" variant="dark" onClick={handleSubmit} pending={saving} disabled={checkedCount === 0} className="flex-1">
                            {saving ? 'Logging…' : `Log check, ${checkedCount} of 6`}
                        </Button>
                    </div>
                </>
            )}
        </section>
    )
}

