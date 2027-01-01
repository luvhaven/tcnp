'use client'

import { useState, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { PanelNotice, TickBox } from '@/components/units/panel-parts'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { formatLagosDateTime, formatLagosTime } from '@/lib/lagos-date'
import { isOpenProgramme } from '@/lib/use-programmes'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { eoStatus, passedCount, type EoCheck } from './eo-check'

// ─── Singleton client ───
const supabase = createClient()

const EO_ITEMS = [
    'Mics are available with FULL battery power at Den',
    'Confirmed which mic is designated for the Papa (from Command Centre)',
    'Signal confirmed with Mike Uniform — mic is seen and ready',
    'Backup handheld mic is available',
    'Umbrellas are placed at the Den (strategic locations)',
    'Umbrellas are in ALL Cheetahs',
    'Torches are available at Den, in each Cheetah, and with DOs (for night ops)',
    'Temporary communication devices for the Papa are working — tested at Den and in Cheetah',
    'Internet/Data/WiFi device is loaded, working, and fully charged at Den and in Cheetah',
]

export type EOChecklistProgram = { id: string; name: string; status: string | null }

const NO_TICKS: boolean[] = Array(EO_ITEMS.length).fill(false)

/**
 * EO pre-op equipment check. The officer picks which programme the check is
 * for; it defaults to the single open (planning/active) programme when there
 * is exactly one, and otherwise waits for a choice.
 */
export default function EOChecklist({ programs, programsFailed = false, onRetryPrograms }: {
    programs: EOChecklistProgram[]
    /** The programmes could not be read, which is not the same as having none. */
    programsFailed?: boolean
    onRetryPrograms?: () => void
}) {
    const [chosenId, setChosenId] = useState<string | null>(null)

    const openPrograms = useMemo(() => programs.filter(isOpenProgramme), [programs])
    const defaultId = openPrograms.length === 1 ? openPrograms[0].id : ''
    // A choice that no longer exists (programme deleted) falls back to the default.
    const programId = chosenId && programs.some(p => p.id === chosenId) ? chosenId : defaultId
    const program = programs.find(p => p.id === programId) ?? null

    // Open programmes first, then the rest; each group keeps the incoming (name) order.
    const ordered = useMemo(
        () => [...openPrograms, ...programs.filter(p => !isOpenProgramme(p))],
        [openPrograms, programs],
    )

    return (
        <section aria-labelledby="eo-check-title" className="min-w-0 rounded-xl bg-card p-4 text-card-foreground [--sf:var(--card)] nav:p-5">
            {/* Not keyed by programme: the body resets itself when switching between
                two programmes, but keeps ticks made before the first choice. */}
            <ChecklistBody
                programId={programId}
                program={program}
                hasPrograms={programs.length > 0}
                programsFailed={programsFailed && programs.length === 0}
                onRetryPrograms={onRetryPrograms}
                picker={programs.length > 0 && (
                    <div className="mt-3 space-y-1.5 nav:max-w-md">
                        <Label htmlFor="eo-checklist-program">Programme</Label>
                        <Select value={programId} onValueChange={setChosenId}>
                            <SelectTrigger id="eo-checklist-program" className="w-full" aria-label="Programme for this equipment check">
                                <SelectValue placeholder="Choose a programme" />
                            </SelectTrigger>
                            <SelectContent>
                                {ordered.map(p => (
                                    <SelectItem key={p.id} value={p.id}>
                                        {p.name}{isOpenProgramme(p) ? '' : ` (${p.status})`}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
            />
        </section>
    )
}

function ChecklistBody({
    programId,
    program,
    hasPrograms,
    programsFailed,
    onRetryPrograms,
    picker,
}: {
    programId: string
    program: EOChecklistProgram | null
    hasPrograms: boolean
    programsFailed: boolean
    onRetryPrograms?: () => void
    picker: ReactNode
}) {
    const queryClient = useQueryClient()
    const { data: currentUser } = useCurrentUser()
    // Always starts empty: ticks from an earlier check would say something was
    // tested today when it was not.
    const [checks, setChecks] = useState<boolean[]>(NO_TICKS)
    const [saving, setSaving] = useState(false)
    const [prevProgramId, setPrevProgramId] = useState(programId)
    // The programme the current ticks belong to ('' while none has been chosen).
    const [checksFor, setChecksFor] = useState(programId)

    // Ticks made before any programme was chosen are kept and adopted by the first choice;
    // ticks that belong to a different programme are cleared, even if the selection
    // passed through "none" on the way.
    if (programId !== prevProgramId) {
        setPrevProgramId(programId)
        if (programId && checksFor && checksFor !== programId) {
            setChecks(NO_TICKS)
            setChecksFor(programId)
        } else if (programId && !checksFor) {
            setChecksFor(programId)
        }
    }

    const lastKey = ['eo-last-check', programId] as const
    const lastQuery = useQuery<EoCheck | null>({
        queryKey: lastKey,
        enabled: Boolean(programId),
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('eo_checklist_logs')
                .select('performed_at, performed_by_name, checks, all_passed')
                .eq('program_id', programId)
                .order('performed_at', { ascending: false })
                .limit(1)
                .maybeSingle()
            if (error) throw error
            return data ?? null
        },
    })
    const last = lastQuery.data ?? null
    const status = eoStatus(last)
    // Until the last check has been read, "not checked today" would be a guess.
    const statusKnown = !programsFailed && (!programId || lastQuery.data !== undefined)

    const checkedCount = checks.filter(Boolean).length
    const allChecked = checkedCount === EO_ITEMS.length
    // With programmes to choose from, a check must be logged against one of them.
    // With none at all, it can still be logged on its own, as before.
    const needsProgramme = (hasPrograms || programsFailed) && !programId

    const handleToggle = (idx: number) => {
        setChecks(prev => prev.map((v, i) => i === idx ? !v : v))
    }

    const handleSubmit = async () => {
        if (needsProgramme) {
            toast.error('Choose the programme this check is for')
            return
        }
        setSaving(true)
        try {
            if (!currentUser) throw new UserFacingError('We could not confirm who you are. Check your connection and try again.')

            const performedAt = new Date().toISOString()
            const performedByName = currentUser.full_name || currentUser.email
            // eo_logs_echo_insert: the row must be the signed-in officer's own
            // (performed_by = auth.uid()) and the officer an Echo member or admin/Command.
            const { error } = await (supabase as any).from('eo_checklist_logs').insert([{
                program_id: programId || null,
                checks,
                all_passed: allChecked,
                performed_by: currentUser.id,
                performed_by_name: performedByName,
                performed_at: performedAt,
            }])
            if (error?.code === '42501') {
                throw new UserFacingError('Only Echo members, Command and admins can log the EO check.')
            }
            if (error) throw error

            // Shown above as the last check; the list is empty again for the next one.
            queryClient.setQueryData<EoCheck>(lastKey, { performed_at: performedAt, performed_by_name: performedByName, checks, all_passed: allChecked })
            setChecks(NO_TICKS)
            toast.success('Equipment check logged', {
                description: `${program ? `${program.name}: ` : ''}${allChecked ? 'All equipment is ready' : `${checkedCount}/${EO_ITEMS.length} items checked`}`,
            })
        } catch (err) {
            notifyError(err, 'The check could not be saved. Your ticks are still here.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h2 id="eo-check-title" className="text-title-sm">Equipment check before the operation</h2>
                {/* From what was logged today, never from the ticks below. */}
                {!statusKnown ? (
                    <Badge variant="secondary">{lastQuery.isError || programsFailed ? 'Last check not known' : 'Reading the last check'}</Badge>
                ) : status === 'ready' ? (
                    <Badge variant="success">Ready today</Badge>
                ) : (
                    <Badge variant="warning">
                        <TriangleAlert className="h-4 w-4" aria-hidden="true" />{status === 'part' ? 'Not complete today' : 'Not checked today'}
                    </Badge>
                )}
            </div>
            <p className="mt-1 text-caption text-muted-foreground">
                {last && (
                    <>Last check: <span className="font-semibold tabular-nums text-foreground">{passedCount(last)}/{EO_ITEMS.length}</span>, {status === 'none' ? formatLagosDateTime(last.performed_at) : `today at ${formatLagosTime(last.performed_at)}`}, by {last.performed_by_name || 'an officer'}. </>
                )}
                {!programsFailed && !hasPrograms && 'No programmes yet. This check will be logged without one. '}
                SOP TCNP.01.10.
            </p>
            {picker}
            {lastQuery.isError && !last && (
                <PanelNotice className="mt-3" retryLabel="Try again" onRetry={() => { void lastQuery.refetch() }} retrying={lastQuery.isFetching}>
                    The last check could not be loaded.
                </PanelNotice>
            )}
            {programsFailed && (
                <PanelNotice className="mt-3" retryLabel="Try again" onRetry={onRetryPrograms}>
                    The programmes could not be loaded, so this check cannot be logged yet.
                </PanelNotice>
            )}
            {status === 'part' && checkedCount === 0 && (
                <Button type="button" variant="outline" className="mt-3" onClick={() => setChecks(EO_ITEMS.map((_, idx) => Boolean(last?.checks?.[idx])))}>
                    Continue today&apos;s check
                </Button>
            )}

            <ul role="list" className="mt-2 divide-y divide-border">
                {EO_ITEMS.map((item, idx) => (
                    <li key={idx}>
                        <button
                            type="button"
                            role="checkbox"
                            aria-checked={checks[idx]}
                            onClick={() => handleToggle(idx)}
                            className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px]"
                        >
                            <TickBox ticked={checks[idx]} />
                            <span className="min-w-0 flex-1 break-words text-row font-normal">{item}</span>
                        </button>
                    </li>
                ))}
            </ul>

            {needsProgramme && !programsFailed && (
                <p className="mt-2 text-caption font-semibold text-warning-text">Choose the programme this check is for before logging it.</p>
            )}
            <Button
                type="button"
                size="lg"
                onClick={handleSubmit}
                pending={saving}
                disabled={checkedCount === 0 || needsProgramme}
                className="mt-3 w-full sm:w-auto"
            >
                {`Log equipment check (${checkedCount}/${EO_ITEMS.length})`}
            </Button>
        </>
    )
}
