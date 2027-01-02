'use client'

import { useState, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CheckCircle2, Circle, ClipboardCheck, AlertTriangle, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { cn } from '@/lib/utils'
import { formatLagosDateTime, formatLagosTime } from '@/lib/lagos-date'
import { isOpenProgramme } from '@/lib/use-programmes'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { eoStatus, passedCount, type EoCheck } from './eo-check'
import { onlyOrDefault } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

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
    const appDefaultProgramme = useDefaultProgrammeId()
  const defaultId = onlyOrDefault(openPrograms, appDefaultProgramme)?.id ?? ''
    // A choice that no longer exists (programme deleted) falls back to the default.
    const programId = chosenId && programs.some(p => p.id === chosenId) ? chosenId : defaultId
    const program = programs.find(p => p.id === programId) ?? null

    // Open programmes first, then the rest; each group keeps the incoming (name) order.
    const ordered = useMemo(
        () => [...openPrograms, ...programs.filter(p => !isOpenProgramme(p))],
        [openPrograms, programs],
    )

    return (
        <Card className="border-border/50 overflow-hidden min-w-0">
            {/* Not keyed by programme: the body resets itself when switching between
                two programmes, but keeps ticks made before the first choice. */}
            <ChecklistBody
                programId={programId}
                program={program}
                hasPrograms={programs.length > 0}
                programsFailed={programsFailed && programs.length === 0}
                onRetryPrograms={onRetryPrograms}
                picker={programs.length > 0 && (
                    <div className="mt-2 space-y-1">
                        <Label htmlFor="eo-checklist-program" className="text-xs text-muted-foreground">Programme</Label>
                        <Select value={programId} onValueChange={setChosenId}>
                            <SelectTrigger id="eo-checklist-program" className="h-9 w-full text-xs" aria-label="Programme for this equipment check">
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
        </Card>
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
            if (!currentUser) throw new UserFacingError('We could not confirm who you are. Please try again.')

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
                description: `${program ? `${program.name} · ` : ''}${allChecked ? 'All equipment is ready' : `${checkedCount}/${EO_ITEMS.length} items checked`}`,
            })
        } catch (err) {
            notifyError(err, 'The check could not be saved. Your ticks are still here.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <>
            <CardHeader className="pb-3 bg-gradient-to-r from-primary/5 to-transparent">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
                        <Volume2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        EO Pre-Op Equipment Check
                        <Badge variant="secondary" className="text-[11px] font-mono">TCNP.01.10</Badge>
                    </CardTitle>
                    <div className="flex items-center gap-2">
                        {/* From what was logged today, never from the ticks below. */}
                        {!statusKnown ? (
                            <Badge variant="outline" className="text-muted-foreground">{lastQuery.isError || programsFailed ? 'Last check not known' : 'Reading the last check'}</Badge>
                        ) : status === 'ready' ? (
                            <Badge variant="outline" className="border-success/30 bg-success/10 text-success">
                                <CheckCircle2 className="h-3 w-3 mr-1" aria-hidden="true" />Ready today
                            </Badge>
                        ) : (
                            <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                                <AlertTriangle className="h-3 w-3 mr-1" aria-hidden="true" />{status === 'part' ? 'Not complete today' : 'Not checked today'}
                            </Badge>
                        )}
                    </div>
                </div>
                {picker}
                {last && (
                    <p className="text-xs text-muted-foreground mt-1">
                        Last check: <span className="font-medium text-foreground">{passedCount(last)}/{EO_ITEMS.length}</span>, {status === 'none' ? formatLagosDateTime(last.performed_at) : `today at ${formatLagosTime(last.performed_at)}`}, by {last.performed_by_name || 'an officer'}
                    </p>
                )}
                {lastQuery.isError && !last && (
                    <p role="status" className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        The last check could not be loaded.
                        <Button variant="outline" size="sm" onClick={() => { void lastQuery.refetch() }} pending={lastQuery.isFetching}>Try again</Button>
                    </p>
                )}
                {status === 'part' && checkedCount === 0 && (
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => setChecks(EO_ITEMS.map((_, idx) => Boolean(last?.checks?.[idx])))}>
                        Continue today&apos;s check
                    </Button>
                )}
                {programsFailed ? (
                    <p role="status" className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        The programmes could not be loaded, so this check cannot be logged yet.
                        {onRetryPrograms && <Button variant="outline" size="sm" onClick={onRetryPrograms}>Try again</Button>}
                    </p>
                ) : !hasPrograms && (
                    <p className="text-xs text-muted-foreground mt-1">No programmes yet. This check will be logged without one.</p>
                )}
            </CardHeader>
            <CardContent className="p-4 space-y-2">
                {EO_ITEMS.map((item, idx) => {
                    const checked = checks[idx]
                    return (
                        <button
                            key={idx}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => handleToggle(idx)}
                            className={cn(
                                'w-full min-h-11 flex items-start gap-2.5 rounded-lg border p-2.5 text-left text-xs transition-all',
                                checked
                                    ? 'bg-success/5 border-success/30'
                                    : 'bg-muted/20 border-border/30 hover:bg-muted/50'
                            )}
                        >
                            {checked
                                ? <CheckCircle2 className="h-3.5 w-3.5 text-success flex-shrink-0 mt-0.5" aria-hidden="true" />
                                : <Circle className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0 mt-0.5" aria-hidden="true" />
                            }
                            <span className={cn('leading-snug', checked ? 'text-muted-foreground line-through' : 'text-foreground')}>{item}</span>
                        </button>
                    )
                })}

                {/* Progress bar */}
                <div className="pt-1">
                    <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                        <div
                            className={cn('h-full rounded-full transition-all duration-500', allChecked ? 'bg-success' : 'bg-primary')}
                            style={{ width: `${(checkedCount / EO_ITEMS.length) * 100}%` }}
                        />
                    </div>
                </div>

                {needsProgramme && !programsFailed && (
                    <p className="text-xs text-warning">Choose the programme this check is for before logging it.</p>
                )}
                <Button
                    size="sm"
                    onClick={handleSubmit}
                    pending={saving}
                    disabled={checkedCount === 0 || needsProgramme}
                    className="w-full min-h-11 gap-1 text-xs sm:min-h-9"
                >
                    {!saving && <ClipboardCheck className="h-3 w-3" aria-hidden="true" />}
                    {`Log equipment check (${checkedCount}/${EO_ITEMS.length})`}
                </Button>
            </CardContent>
        </>
    )
}
