'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Check } from 'lucide-react'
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
export default function ComfortChecklist({ nestId, nestName, canLog = true, onTouched }: {
    nestId: string
    nestName: string
    canLog?: boolean
    /** Told whether something is ticked and not logged yet, so its window can ask before it closes. */
    onTouched?: (touched: boolean) => void
}) {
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
        const next = checks.map((v, i) => i === idx ? !v : v)
        setChecks(next)
        onTouched?.(next.some(Boolean))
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
            onTouched?.(false)
            toast.success(`Comfort checklist logged for ${nestName}`, { description: allChecked ? 'All 17 checks passed' : `${checkedCount} of 17 checks passed` })
        } catch (err: any) {
            notifyError(err, 'Failed to save checklist')
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="space-y-4">
            {lastLog && (
                <div className="text-caption text-muted-foreground">
                    <p>
                        Last checked by <span className="font-semibold text-foreground">{lastLog.officer_name}</span>, {LAGOS_TIME.format(new Date(lastLog.performed_at))}
                        {lastLog.all_passed && <span className="ml-1.5 inline-flex items-center gap-1 text-foreground"><Check className="h-4 w-4 text-success-text" aria-hidden="true" />All passed</span>}
                    </p>
                    {canLog && !lastLog.all_passed && lastMissed.length > 0 && (
                        <details>
                            <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-warning-text">{lastMissed.length} not ticked last time</summary>
                            <ul className="list-disc space-y-1 pl-5">{lastMissed.map(item => <li key={item}>{item}</li>)}</ul>
                        </details>
                    )}
                </div>
            )}
            {lastFailed && !lastLog && <p role="alert" className="rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">The last check could not be loaded.</p>}

            <ul className="divide-y divide-border">
                {COMFORT_ITEMS.map((item, idx) => {
                    const checked = Boolean(shown[idx])
                    return (
                        <li key={idx}>
                            <button
                                type="button"
                                onClick={() => handleToggle(idx)}
                                disabled={!canLog}
                                aria-pressed={checked}
                                className="flex min-h-[3.25rem] w-full items-center gap-3 py-2 text-left text-body focus-visible:outline-offset-[-3px] disabled:cursor-default"
                            >
                                <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-sm border-[1.5px]', checked ? 'border-foreground bg-foreground text-card' : 'border-input')} aria-hidden="true">
                                    {checked && <Check className="h-5 w-5" strokeWidth={3} />}
                                </span>
                                <span className="min-w-0 flex-1 break-words">{item}</span>
                            </button>
                        </li>
                    )
                })}
            </ul>

            {canLog ? (
                <Button size="lg" variant="dark" onClick={handleSubmit} pending={saving} disabled={checkedCount === 0} className="w-full">
                    Log comfort check ({checkedCount} of {COMFORT_ITEMS.length})
                </Button>
            ) : (
                <p className="text-caption text-muted-foreground">Only November (Nest) officers log comfort checks.</p>
            )}
        </div>
    )
}
