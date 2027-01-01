"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { withMusicMinisterMark } from "@/lib/music-ministers"
import { papaChoices } from "@/lib/papa-reuse"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/ui/field"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { HoodTabs } from "@/components/route/HoodTabs"
import { NativeSelect, Notice } from "@/components/journeys/FormParts"
import { formatLagosDate } from "@/lib/lagos-date"
import { notifyError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"

type ProgramDay = {
    id: string
    date: string
    title: string
}

type ProgramSession = {
    id: string
    day_id: string
    title: string
    session_type: 'morning' | 'afternoon' | 'evening' | 'special'
    start_time: string
    end_time: string
    venue: string
}

type SessionSpeaker = {
    id: string
    session_id: string
    papa_id: string
    topic: string | null
    time_slot: string | null
    duration_minutes: number | null
    is_keynote: boolean
    papas: { full_name: string, title: string } | null
}

const BLANK_DAY = { date: '', title: '' }
const BLANK_SESSION = { title: '', session_type: 'morning', start_time: '', end_time: '', venue: '' }
const BLANK_SPEAKER = { papa_id: '', topic: '', time_slot: '', duration_minutes: '30', is_keynote: false }
const changed = (form: object, blank: object) => JSON.stringify(form) !== JSON.stringify(blank)
const TYPES: Record<string, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', special: 'Special' }

/** "Grace, 18:00, 30 min", leaving out whatever was not filled in. */
const speakerLine = (speaker: SessionSpeaker) => [
    speaker.topic,
    speaker.time_slot?.slice(0, 5),
    speaker.duration_minutes ? `${speaker.duration_minutes} min` : null,
].filter(Boolean).join(', ')

export default function ProgramSchedule({
    programId,
    // Defaults to false so a caller that forgets to pass this gets the safe,
    // read-only behaviour rather than silently exposing destructive controls.
    canManage = false,
}: { programId: string; canManage?: boolean }) {
    const [supabase] = useState(() => createClient())
    const confirm = useConfirm()
    const [days, setDays] = useState<ProgramDay[]>([])
    const [sessions, setSessions] = useState<ProgramSession[]>([])
    const [speakers, setSpeakers] = useState<SessionSpeaker[]>([])
    const [papas, setPapas] = useState<any[]>([])
    // Which programme is on screen; until it is this one, nothing has loaded.
    const [loadedFor, setLoadedFor] = useState<string | null>(null)
    const [loadFailed, setLoadFailed] = useState(false)
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const latestLoad = useRef(0)

    // Dialog States
    const [addDayOpen, setAddDayOpen] = useState(false)
    const [addSessionOpen, setAddSessionOpen] = useState(false)
    const [addSpeakerOpen, setAddSpeakerOpen] = useState(false)

    // Selection States
    const [selectedDayId, setSelectedDayId] = useState<string | null>(null)
    const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)

    // Forms
    const [dayForm, setDayForm] = useState(BLANK_DAY)
    const [sessionForm, setSessionForm] = useState(BLANK_SESSION)
    const [speakerForm, setSpeakerForm] = useState(BLANK_SPEAKER)

    const loadData = useCallback(async () => {
        const load = ++latestLoad.current
        setLoading(true)
        try {
            const db = supabase as any
            // Supabase answers a refused or failed read with an error, not a
            // throw: unchecked, it looked like an empty schedule.
            const read = async (request: PromiseLike<any>): Promise<any[]> => {
                const { data, error } = await request
                if (error) throw error
                return data ?? []
            }
            const [dayRows, papaRows] = await Promise.all([
                read(db.from('program_days').select('id, date, title').eq('program_id', programId).order('date')),
                read(withMusicMinisterMark(hasMark => db.from('papas_basic').select(`id, full_name, title, program_id${hasMark ? ', is_music_minister' : ''}`).order('full_name')) as Promise<any>),
            ])
            // Only this programme's: every programme's sessions and speakers were read before.
            const sessionRows = dayRows.length === 0 ? [] : await read(db.from('program_sessions')
                .select('id, day_id, title, session_type, start_time, end_time, venue').in('day_id', dayRows.map(day => day.id)).order('start_time'))
            const speakerRows = sessionRows.length === 0 ? [] : await read(db.from('session_speakers')
                .select('id, session_id, papa_id, topic, time_slot, duration_minutes, is_keynote').in('session_id', sessionRows.map(session => session.id)).order('time_slot'))
            if (load !== latestLoad.current) return

            const papasById = new Map(papaRows.map(papa => [papa.id, papa]))
            setDays(dayRows)
            setSelectedDayId(current => dayRows.some(day => day.id === current) ? current : dayRows[0]?.id ?? null)
            setSessions(sessionRows)
            setSpeakers(speakerRows.map(speaker => ({ ...speaker, papas: papasById.get(speaker.papa_id) ?? null })))
            setPapas(papaRows)
            setLoadedFor(programId)
            setLoadFailed(false)
        } catch (error) {
            if (load !== latestLoad.current) return
            console.error('Error loading schedule:', error)
            setLoadFailed(true)
        } finally {
            if (load === latestLoad.current) setLoading(false)
        }
    }, [programId, supabase])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the schedule when the programme changes
        void loadData()
    }, [loadData])

    useReloadOnDeletion(['program_days', 'program_sessions', 'session_speakers', 'papas'], () => { void loadData() })

    /** Adds one row, keeping the form open and filled in when it is refused. */
    const add = async (table: string, row: Record<string, unknown>, refusal: string, done: () => void) => {
        if (saving || !canManage) return
        setSaving(true)
        try {
            const { error } = await (supabase as any).from(table).insert([row])
            if (error) throw error
            done()
            void loadData()
        } catch (error) {
            notifyError(error, refusal)
        } finally {
            setSaving(false)
        }
    }

    const handleAddDay = (event: React.FormEvent) => {
        event.preventDefault()
        if (days.some(day => day.date === dayForm.date)) {
            toast.error('That date is already on the schedule.')
            return
        }
        void add('program_days', { program_id: programId, date: dayForm.date, title: dayForm.title.trim() || null }, 'We could not add this day', () => {
            toast.success('Day added')
            setAddDayOpen(false)
            setDayForm(BLANK_DAY)
        })
    }

    const handleAddSession = (event: React.FormEvent) => {
        event.preventDefault()
        if (!selectedDayId) return
        void add('program_sessions', { ...sessionForm, title: sessionForm.title.trim(), day_id: selectedDayId }, 'We could not add this session', () => {
            toast.success('Session added')
            setAddSessionOpen(false)
            setSessionForm(BLANK_SESSION)
        })
    }

    const handleAddSpeaker = (event: React.FormEvent) => {
        event.preventDefault()
        if (!selectedSessionId) return
        // An empty time or number is refused by the database; "not given" is null.
        void add('session_speakers', {
            ...speakerForm,
            topic: speakerForm.topic.trim() || null,
            time_slot: speakerForm.time_slot || null,
            duration_minutes: parseInt(speakerForm.duration_minutes) || null,
            session_id: selectedSessionId,
        }, 'We could not assign this speaker', () => {
            toast.success('Speaker assigned')
            setAddSpeakerOpen(false)
            setSpeakerForm(BLANK_SPEAKER)
        })
    }

    const handleDelete = async (table: 'program_sessions' | 'session_speakers', id: string, title: string, message: string) => {
        if (!canManage) {
            toast.error('Only Command and leadership can change a programme schedule.')
            return
        }
        if (!await confirm({ title, message, confirmText: 'Remove', variant: 'destructive' })) return
        try {
            await mustSave((supabase as any).from(table).delete().eq('id', id).select('id'))
            toast.success('Removed from the schedule')
            void loadData()
        } catch (error) {
            notifyError(error, 'We could not remove this')
        }
    }

    const getSessionsForDay = (dayId: string) => sessions.filter(s => s.day_id === dayId)
    const getSpeakersForSession = (sessionId: string) => speakers.filter(s => s.session_id === sessionId)

    if (loadedFor !== programId) {
        return loadFailed ? (
            <ErrorState title="We couldn't load the schedule" onRetry={() => { void loadData() }} retrying={loading} />
        ) : (
            <div role="status" className="space-y-3">
                <span className="sr-only">Loading the schedule</span>
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-28 w-full" />
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {loadFailed && (
                <Notice action={<Button variant="outline" pending={loading} onClick={() => { void loadData() }}>Try again</Button>}>
                    We couldn&apos;t refresh the schedule, so it may be out of date.
                </Notice>
            )}

            {days.length === 0 ? (
                <RoadMessage title="No days scheduled yet" action={canManage && <Button variant="outline" onClick={() => setAddDayOpen(true)}><Plus aria-hidden="true" />Add Day</Button>}>
                    {canManage ? 'Add its first day, then the sessions of that day.' : 'The days and sessions are shown here once they are planned.'}
                </RoadMessage>
            ) : (
                <Tabs value={selectedDayId || undefined} onValueChange={setSelectedDayId} className="w-full">
                    <HoodTabs flush label="Days" className="min-w-0 max-w-full" items={days.map(day => ({ value: day.id, label: [formatLagosDate(day.date), day.title].filter(Boolean).join(', ') }))} />

                    {days.map(day => (
                        <TabsContent key={day.id} value={day.id} className="mt-4 space-y-4">
                            {getSessionsForDay(day.id).length === 0 && (
                                <p className="py-2 text-body text-muted-foreground">No sessions on this day yet.</p>
                            )}
                            {getSessionsForDay(day.id).map(session => {
                                const assigned = getSpeakersForSession(session.id)
                                return (
                                    <section key={session.id} aria-label={session.title} className="rounded-lg bg-muted px-3.5 pb-1.5 pt-3 [--sf:var(--muted)]">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0 flex-1">
                                                <h3 className="break-words text-title-sm font-extrabold">{session.title}</h3>
                                                <p className="mt-0.5 break-words text-caption text-muted-foreground">
                                                    {[TYPES[session.session_type] !== session.title && TYPES[session.session_type], session.venue].filter(Boolean).join(', ')}
                                                </p>
                                            </div>
                                            <p className="shrink-0 text-title-sm font-extrabold tabular-nums">{session.start_time.slice(0, 5)} to {session.end_time.slice(0, 5)}</p>
                                        </div>
                                        {assigned.length > 0 && (
                                            <ul className="mt-2 divide-y divide-border border-t border-border">
                                                {assigned.map(speaker => (
                                                    <li key={speaker.id} className="flex min-h-[52px] items-center gap-2 py-1.5">
                                                        <div className="min-w-0 flex-1 break-words">
                                                            <p className="text-row">{speaker.papas ? `${speaker.papas.title ?? ''} ${speaker.papas.full_name}`.trim() : 'Papa no longer listed'}</p>
                                                            <p className="text-caption text-muted-foreground">{speakerLine(speaker)}</p>
                                                        </div>
                                                        {canManage && (
                                                            <Button aria-label={`Remove ${speaker.papas?.full_name ?? 'speaker'} from ${session.title}`} variant="ghost" size="icon" className="-mr-2 shrink-0" onClick={() => handleDelete('session_speakers', speaker.id, `Remove ${speaker.papas?.full_name ?? 'this speaker'}?`, `He is taken off ${session.title}. His own record is not changed.`)}>
                                                                <Trash2 aria-hidden="true" />
                                                            </Button>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                        {(canManage || assigned.length === 0) && <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border py-1.5">
                                            {assigned.length === 0 && <p className="text-body text-muted-foreground">No speakers assigned</p>}
                                            {canManage && (
                                                <span className="flex flex-1 items-center justify-end gap-1">
                                                    <Button variant="outline" onClick={() => {
                                                        setSelectedSessionId(session.id)
                                                        setAddSpeakerOpen(true)
                                                    }}>
                                                        <Plus aria-hidden="true" />Add Speaker
                                                    </Button>
                                                    <Button aria-label={`Delete ${session.title}`} variant="ghost" size="icon" className="-mr-2 text-destructive-text" onClick={() => handleDelete('program_sessions', session.id, `Remove ${session.title}?`, 'The session and the speakers assigned to it are removed from the schedule.')}>
                                                        <Trash2 aria-hidden="true" />
                                                    </Button>
                                                </span>
                                            )}
                                        </div>}
                                    </section>
                                )
                            })}
                            {canManage && (
                                <div className="flex flex-wrap gap-2 max-sm:[&>*]:flex-[1_1_8rem]">
                                    <Button variant="dark" onClick={() => setAddSessionOpen(true)}><Plus aria-hidden="true" />Add Session</Button>
                                    <Button variant="outline" onClick={() => setAddDayOpen(true)}><Plus aria-hidden="true" />Add Day</Button>
                                </div>
                            )}
                        </TabsContent>
                    ))}
                </Tabs>
            )}

            <Dialog open={addDayOpen} onOpenChange={open => { setAddDayOpen(open); if (!open) setDayForm(BLANK_DAY) }} dirty={changed(dayForm, BLANK_DAY)}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Add a day</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddDay} className="mt-4 space-y-5">
                        <Field label="Date" required>
                            {control => <Input {...control} type="date" required value={dayForm.date} onChange={e => setDayForm({ ...dayForm, date: e.target.value })} />}
                        </Field>
                        <Field label="Title">
                            {control => <Input {...control} placeholder="e.g. Opening Day" value={dayForm.title} onChange={e => setDayForm({ ...dayForm, title: e.target.value })} />}
                        </Field>
                        <DialogFooter>
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" pending={saving}>Save day</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog open={addSessionOpen} onOpenChange={open => { setAddSessionOpen(open); if (!open) setSessionForm(BLANK_SESSION) }} dirty={changed(sessionForm, BLANK_SESSION)}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Add a session</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddSession} className="mt-4 space-y-5">
                        <Field label="Title" required>
                            {control => <Input {...control} required placeholder="e.g. Morning Worship" value={sessionForm.title} onChange={e => setSessionForm({ ...sessionForm, title: e.target.value })} />}
                        </Field>
                        <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2">
                            <Field label="Start time" required>
                                {control => <Input {...control} type="time" required value={sessionForm.start_time} onChange={e => setSessionForm({ ...sessionForm, start_time: e.target.value })} />}
                            </Field>
                            <Field label="End time" required>
                                {control => <Input {...control} type="time" required value={sessionForm.end_time} onChange={e => setSessionForm({ ...sessionForm, end_time: e.target.value })} />}
                            </Field>
                        </div>
                        <Field label="Type">
                            {control => (
                                <NativeSelect {...control} value={sessionForm.session_type} onChange={e => setSessionForm({ ...sessionForm, session_type: e.target.value })}>
                                    <option value="morning">Morning</option>
                                    <option value="afternoon">Afternoon</option>
                                    <option value="evening">Evening</option>
                                    <option value="special">Special</option>
                                </NativeSelect>
                            )}
                        </Field>
                        <DialogFooter>
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" pending={saving}>Save session</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog open={addSpeakerOpen} onOpenChange={open => { setAddSpeakerOpen(open); if (!open) setSpeakerForm(BLANK_SPEAKER) }} dirty={changed(speakerForm, BLANK_SPEAKER)}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Add a speaker</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddSpeaker} className="mt-4 space-y-5">
                        <Field label="Papa (speaker)" required>
                            {control => (
                                <NativeSelect {...control} required value={speakerForm.papa_id} onChange={e => setSpeakerForm({ ...speakerForm, papa_id: e.target.value })}>
                                    <option value="">Choose a Papa</option>
                                    {/* A music minister does not speak, so he is not offered here. */}
                                    {papaChoices(papas.filter(p => !p.is_music_minister), { programId, selectedId: speakerForm.papa_id }).map(p => (
                                        <option key={p.id} value={p.id}>{p.label}</option>
                                    ))}
                                </NativeSelect>
                            )}
                        </Field>
                        <Field label="Topic">
                            {control => <Input {...control} placeholder="What he will speak on" value={speakerForm.topic} onChange={e => setSpeakerForm({ ...speakerForm, topic: e.target.value })} />}
                        </Field>
                        <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2">
                            <Field label="Time slot">
                                {control => <Input {...control} type="time" value={speakerForm.time_slot} onChange={e => setSpeakerForm({ ...speakerForm, time_slot: e.target.value })} />}
                            </Field>
                            <Field label="Duration (minutes)">
                                {control => <Input {...control} type="number" inputMode="numeric" min={1} value={speakerForm.duration_minutes} onChange={e => setSpeakerForm({ ...speakerForm, duration_minutes: e.target.value })} />}
                            </Field>
                        </div>
                        <DialogFooter>
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" pending={saving}>Assign speaker</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    )
}
