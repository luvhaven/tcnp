'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { CheckCircle2, Circle, ClipboardCheck, AlertTriangle, Hotel } from 'lucide-react'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { cn } from '@/lib/utils'

// Worded so a tick always means it is in order. Saved checks are matched by
// position, so keep the order and add new ones at the end.
const COMFORT_ITEMS = [
    'The room is on a suitable floor',
    'There are no safety concerns with the room',
    'There are no health concerns with the room',
    'The room and the floor smell pleasant',
    'The room is well ventilated',
    'The air-conditioning works',
    'The bathrooms are clean and working',
    'The shower and tap water pressure is right',
    'The toilet water pressure is right',
    'The hotel internet works',
    'The mini-bar is stocked',
    'The closets are clear of anything a previous guest left',
    'The welcome note from the church is in the room',
    'The flowers and welcome packs are in the room',
    'Room service is available for the guest',
    'Food can be brought into the hotel',
    'The room and hotel speak excellence (no stains, good ambience and reputation)',
]

const blankChecks = () => Array<boolean>(COMFORT_ITEMS.length).fill(false)
const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

type LastCheck = { performed_at: string; officer_name: string; all_passed: boolean; checks: boolean[] }

/**
 * `canLog`: may log a check (nest_comfort_logs insert: own row AND (Command OR
 * a November (Nest) member)), and starts from a blank list: ticks carried over from
 * the last guest let a check be logged without looking. Everyone else sees the
 * last check read-only.
 */
export default function ComfortChecklist({ nestId, nestName, canLog = true }: { nestId: string; nestName: string; canLog?: boolean }) {
    const supabase = createClient()
    const [checks, setChecks] = useState<boolean[]>(blankChecks)
    const [saving, setSaving] = useState(false)
    const [lastLog, setLastLog] = useState<LastCheck | null>(null)
    const [lastFailed, setLastFailed] = useState(false)

    useEffect(() => {
        let stopped = false
        const load = async () => {
            const { data, error } = await (supabase as any)
                .from('nest_comfort_logs')
                .select('performed_at, performed_by_name, checks, all_passed')
                .eq('nest_id', nestId)
                .order('performed_at', { ascending: false })
                .limit(1)
                .maybeSingle()
            if (stopped) return
            setLastFailed(Boolean(error))
            if (data) {
                setLastLog({
                    performed_at: data.performed_at,
                    officer_name: data.performed_by_name,
                    all_passed: data.all_passed,
                    checks: Array.isArray(data.checks) ? data.checks : [],
                })
            }
        }
        void load().catch(() => { if (!stopped) setLastFailed(true) })
        return () => { stopped = true }
    }, [nestId, supabase])

    const shown = canLog ? checks : lastLog?.checks ?? blankChecks()
    const lastMissed = lastLog ? COMFORT_ITEMS.filter((_, idx) => !lastLog.checks[idx]) : []
    const checkedCount = shown.filter(Boolean).length
    const allChecked = checkedCount === COMFORT_ITEMS.length

    const handleToggle = (idx: number) => {
        setChecks(prev => prev.map((v, i) => i === idx ? !v : v))
    }

    const handleSubmit = async () => {
        setSaving(true)
        try {
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) throw new UserFacingError('Sign in again before logging the check')
            const { data: ud } = await supabase.from('users').select('full_name').eq('id', user.id).single()

            const { error: insertError } = await (supabase as any).from('nest_comfort_logs').insert([{
                nest_id: nestId,
                checks,
                all_passed: allChecked,
                performed_by: user.id,
                performed_by_name: ud?.full_name || user.email,
                performed_at: new Date().toISOString(),
            }])
            // A rejected insert (RLS, network) must not be reported as logged.
            if (insertError) throw insertError

            setLastLog({ performed_at: new Date().toISOString(), officer_name: ud?.full_name || 'You', all_passed: allChecked, checks })
            setLastFailed(false)
            // Blank again for the next guest.
            setChecks(blankChecks())
            toast.success(`Comfort checklist logged for ${nestName}`, { description: allChecked ? 'All 17 checks passed' : `${checkedCount} of 17 checks passed` })
        } catch (err: any) {
            notifyError(err, 'Failed to save checklist')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card className="border-border/50 overflow-hidden">
            <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                        <Hotel className="h-4 w-4 text-info-text" />
                        Cave Comfort Checklist
                        <Badge variant="secondary" className="text-caption font-mono">TCNP.01.07</Badge>
                    </CardTitle>
                    <div className="flex items-center gap-2">
                        <span className="text-caption text-muted-foreground font-mono">{checkedCount}/{COMFORT_ITEMS.length}</span>
                        {allChecked ? (
                            <Badge className="bg-success-wash text-success-text border-success-text/30 text-caption">
                                <CheckCircle2 className="h-3 w-3 mr-1" />Cave Ready
                            </Badge>
                        ) : (
                            <Badge variant="outline" className="text-caption text-warning-text border-warning-edge/40">
                                <AlertTriangle className="h-3 w-3 mr-1" />Pending
                            </Badge>
                        )}
                    </div>
                </div>
                {lastLog && (
                    <div className="mt-1 text-caption text-muted-foreground">
                        <p>
                            Last checked by <span className="font-medium text-foreground">{lastLog.officer_name}</span> · {LAGOS_TIME.format(new Date(lastLog.performed_at))}
                            {lastLog.all_passed && <span className="ml-1 text-success">All passed</span>}
                        </p>
                        {canLog && !lastLog.all_passed && lastMissed.length > 0 && (
                            <details>
                                <summary className="flex min-h-11 cursor-pointer items-center sm:min-h-0">{lastMissed.length} not ticked last time</summary>
                                <ul className="list-disc space-y-1 pl-4">{lastMissed.map(item => <li key={item}>{item}</li>)}</ul>
                            </details>
                        )}
                    </div>
                )}
                {lastFailed && !lastLog && <p role="alert" className="mt-1 text-caption text-destructive">The last check could not be loaded.</p>}
            </CardHeader>
            <CardContent className="p-4 space-y-2">
                <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:bg-border/40 [&::-webkit-scrollbar-thumb]:rounded">
                    {COMFORT_ITEMS.map((item, idx) => {
                        const checked = shown[idx]
                        return (
                            <button
                                key={idx}
                                type="button"
                                onClick={() => handleToggle(idx)}
                                disabled={!canLog}
                                aria-pressed={Boolean(checked)}
                                className={cn(
                                    'disabled:cursor-default',
                                    'w-full min-h-11 flex items-start gap-2.5 rounded-lg border p-2.5 text-left text-caption transition-all',
                                    checked
                                        ? 'bg-success-wash border-success-text/20 text-foreground'
                                        : 'bg-muted/20 border-border/30 hover:bg-muted/50'
                                )}
                            >
                                {checked
                                    ? <CheckCircle2 className="h-3.5 w-3.5 text-success-text flex-shrink-0 mt-0.5" />
                                    : <Circle className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0 mt-0.5" />
                                }
                                <span className={cn('leading-snug', checked ? 'text-muted-foreground' : 'text-foreground')}>{item}</span>
                            </button>
                        )
                    })}
                </div>

                {/* Progress bar */}
                <div className="pt-2">
                    <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                        <div
                            className={cn('h-full rounded-full transition-all duration-500', allChecked ? 'bg-success' : 'bg-primary')}
                            style={{ width: `${(checkedCount / COMFORT_ITEMS.length) * 100}%` }}
                        />
                    </div>
                </div>

                {canLog ? (
                    <Button
                        size="sm"
                        onClick={handleSubmit}
                        disabled={saving || checkedCount === 0}
                        className={cn('w-full gap-1 text-caption mt-1 min-h-11 sm:min-h-9', allChecked ? 'bg-success text-success-foreground hover:bg-success/90' : '')}
                    >
                        <ClipboardCheck className="h-3 w-3" />
                        {saving ? 'Saving…' : `Log Comfort Check (${checkedCount}/${COMFORT_ITEMS.length})`}
                    </Button>
                ) : (
                    <p className="mt-1 text-caption text-muted-foreground">Only November (Nest) officers log comfort checks.</p>
                )}
            </CardContent>
        </Card>
    )
}
