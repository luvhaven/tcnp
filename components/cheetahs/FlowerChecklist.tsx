'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { CheckCircle2, Circle, ClipboardCheck, AlertTriangle, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { useUnitAccess } from '@/hooks/useUnitAccess'
import { formatLagosDateTime, formatLagosTime, todayInLagos } from '@/lib/lagos-date'
import { cn } from '@/lib/utils'

const FLOWER_ITEMS = [
    { key: 'F', letter: 'F', label: 'Fuel', description: 'Ascertain fuel consumption — tank should be full or near full before any operation.' },
    { key: 'L', letter: 'L', label: 'Light', description: 'Ensure all lights are functioning. Replace any blown bulbs before departure.' },
    { key: 'O', letter: 'O', label: 'Oil', description: 'Confirm engine oil levels are optimal. Check the dipstick.' },
    { key: 'W', letter: 'W', label: 'Water', description: 'Ascertain water consumption, check for coolant leaks, confirm windshield washer fluid is topped up.' },
    { key: 'E', letter: 'E', label: 'Electrics', description: 'Ensure no electrical faults. Confirm battery is optimal. Start and run the car in stationary position.' },
    { key: 'R', letter: 'R', label: 'Rubber', description: 'Inspect all 4 tyres + spare. Ensure they are within shelf life and correctly pressurized.' },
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

export default function FlowerChecklist({ cheetahId, cheetahCallSign }: { cheetahId: string; cheetahCallSign: string }) {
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
            setChecks(BLANK)
            void queryClient.invalidateQueries({ queryKey: FLOWER_LOGS_KEY })
        } catch (err: any) {
            notifyError(err, 'The FLOWER check could not be saved')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card className="border-border/50 overflow-hidden">
            <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                        <ClipboardCheck className="h-4 w-4 text-success" aria-hidden="true" />
                        FLOWER Pre-Op Checklist
                        <Badge variant="secondary" className="text-caption font-mono">TCNP.01.05</Badge>
                    </CardTitle>
                    {lastQuery.isSuccess && (
                        doneToday
                            ? <Badge variant="success" className="text-caption">Checked today</Badge>
                            : <Badge variant="outline" className="gap-1 text-caption text-warning"><AlertTriangle className="h-3 w-3" aria-hidden="true" />Not checked today</Badge>
                    )}
                </div>
                {lastLog && (
                    <p className="text-caption text-muted-foreground mt-1">
                        Last check: {lastLog.all_passed ? 'all clear' : 'not all clear'}, by <span className="font-medium text-foreground">{lastLog.performed_by_name || 'an officer'}</span>,{' '}
                        {doneToday ? `today at ${formatLagosTime(lastLog.performed_at)}` : formatLagosDateTime(lastLog.performed_at)}
                    </p>
                )}
                {lastQuery.isSuccess && !lastLog && <p className="text-caption text-muted-foreground mt-1">No check has been logged for this Cheetah.</p>}
                {lastQuery.isError && !lastLog && (
                    <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-caption text-destructive">
                        <span>The last check could not be loaded.</span>
                        <Button type="button" size="sm" variant="outline" pending={lastQuery.isFetching} onClick={() => void lastQuery.refetch()}>Try again</Button>
                    </div>
                )}
            </CardHeader>
            <CardContent className="p-4 space-y-2">
                {readOnly ? (
                    <p className="text-sm text-muted-foreground">
                        Tango logs this check. If it has not been done today, ask your Tango officer before you depart.
                    </p>
                ) : (
                    <>
                        {FLOWER_ITEMS.map((item) => {
                            const checked = checks[item.key as keyof ChecklistState]
                            return (
                                <button
                                    key={item.key}
                                    type="button"
                                    aria-pressed={checked}
                                    onClick={() => handleToggle(item.key as keyof ChecklistState)}
                                    className={cn(
                                        'w-full flex items-start gap-3 rounded-lg border p-3 text-left transition-all',
                                        checked
                                            ? 'bg-success/5 border-success/30 text-foreground'
                                            : 'bg-muted/30 border-border/40 hover:bg-muted/60'
                                    )}
                                >
                                    <span aria-hidden="true" className={cn(
                                        'flex-shrink-0 w-7 h-7 rounded-md flex items-center justify-center font-bold text-sm transition-colors',
                                        checked ? 'bg-success text-success-foreground' : 'bg-muted text-muted-foreground'
                                    )}>
                                        {item.letter}
                                    </span>
                                    <span className="flex-1 min-w-0">
                                        <span className="flex items-center gap-2">
                                            <span className={cn('text-sm font-semibold', checked ? 'text-success' : 'text-foreground')}>
                                                {item.label}
                                            </span>
                                            {checked
                                                ? <CheckCircle2 className="h-3.5 w-3.5 text-success flex-shrink-0" aria-hidden="true" />
                                                : <Circle className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
                                            }
                                        </span>
                                        <span className="block text-caption text-muted-foreground leading-snug mt-0.5">{item.description}</span>
                                    </span>
                                </button>
                            )
                        })}

                        <div className="flex gap-2 pt-2">
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setChecks(BLANK)}
                                className="gap-1 text-caption"
                                disabled={saving || checkedCount === 0}
                            >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Reset
                            </Button>
                            <Button
                                size="sm"
                                onClick={handleSubmit}
                                pending={saving}
                                disabled={checkedCount === 0}
                                className="flex-1 gap-1 text-caption"
                            >
                                {!saving && <ClipboardCheck className="h-3 w-3" aria-hidden="true" />}
                                {saving ? 'Logging…' : `Log Check (${checkedCount}/6)`}
                            </Button>
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    )
}
