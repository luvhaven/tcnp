"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { withMusicMinisterMark } from "@/lib/music-ministers"
import { papaChoices } from "@/lib/papa-reuse"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/ui/field"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Plus, Clock, User, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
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
const SELECT = 'flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:h-10 sm:text-sm'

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
            toast.error('Only Command and leadership can change a Programme schedule.')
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
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Programme Schedule</h3>
                {canManage && (
                    <Button size="sm" onClick={() => setAddDayOpen(true)}>
                        <Plus aria-hidden="true" /> Add Day
                    </Button>
                )}
            </div>

            {loadFailed && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>We couldn&apos;t refresh the schedule, so it may be out of date.</span>
                    <Button variant="outline" size="sm" pending={loading} onClick={() => { void loadData() }}>Try again</Button>
                </div>
            )}

            {days.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">No days scheduled yet.</div>
            ) : (
                <Tabs value={selectedDayId || undefined} onValueChange={setSelectedDayId} className="w-full">
                    <TabsList className="w-full justify-start overflow-x-auto">
                        {days.map(day => (
                            <TabsTrigger key={day.id} value={day.id}>
                                {[formatLagosDate(day.date), day.title].filter(Boolean).join(' · ')}
                            </TabsTrigger>
                        ))}
                    </TabsList>

                    {days.map(day => (
                        <TabsContent key={day.id} value={day.id} className="space-y-4 mt-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4 className="font-medium">Sessions for {formatLagosDate(day.date)}</h4>
                                {canManage && (
                                    <Button variant="outline" size="sm" onClick={() => setAddSessionOpen(true)}>
                                        <Plus aria-hidden="true" /> Add Session
                                    </Button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 gap-4">
                                {getSessionsForDay(day.id).length === 0 && (
                                    <p className="py-4 text-center text-sm text-muted-foreground">No sessions on this day yet.</p>
                                )}
                                {getSessionsForDay(day.id).map(session => (
                                    <Card key={session.id}>
                                        <CardHeader className="pb-2">
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div className="min-w-0 break-words">
                                                    <CardTitle className="text-lg">{session.title}</CardTitle>
                                                    <CardDescription className="flex items-center gap-2 mt-1">
                                                        <Clock className="h-3 w-3" aria-hidden="true" /> {session.start_time.slice(0, 5)} - {session.end_time.slice(0, 5)}
                                                        <Badge variant="secondary" className="ml-2 capitalize">{session.session_type}</Badge>
                                                    </CardDescription>
                                                </div>
                                                {canManage && (
                                                    <div className="flex gap-1">
                                                        <Button variant="ghost" size="sm" onClick={() => {
                                                            setSelectedSessionId(session.id)
                                                            setAddSpeakerOpen(true)
                                                        }}>
                                                            <User aria-hidden="true" /> Add Speaker
                                                        </Button>
                                                        <Button aria-label={`Delete ${session.title}`} variant="ghost" size="icon" className="text-destructive" onClick={() => handleDelete('program_sessions', session.id, `Remove ${session.title}?`, 'The session and the speakers assigned to it are removed from the schedule.')}>
                                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        </CardHeader>
                                        <CardContent>
                                            <div className="space-y-2">
                                                {getSpeakersForSession(session.id).length === 0 ? (
                                                    <p className="text-sm text-muted-foreground italic">No speakers assigned</p>
                                                ) : (
                                                    getSpeakersForSession(session.id).map(speaker => (
                                                        <div key={speaker.id} className="flex items-center justify-between gap-2 p-2 rounded bg-muted/50 text-sm">
                                                            <div className="flex min-w-0 items-center gap-3">
                                                                <div aria-hidden="true" className="h-8 w-8 shrink-0 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                                                                    {speaker.papas?.full_name?.charAt(0)}
                                                                </div>
                                                                <div className="min-w-0 break-words">
                                                                    <p className="font-medium">{speaker.papas ? `${speaker.papas.title ?? ''} ${speaker.papas.full_name}`.trim() : 'Papa no longer listed'}</p>
                                                                    <p className="text-xs text-muted-foreground">{speakerLine(speaker)}</p>
                                                                </div>
                                                            </div>
                                                            {canManage && (
                                                                <Button aria-label={`Remove ${speaker.papas?.full_name ?? 'speaker'} from ${session.title}`} variant="ghost" size="icon" className="shrink-0 text-muted-foreground hover:text-destructive" onClick={() => handleDelete('session_speakers', speaker.id, `Remove ${speaker.papas?.full_name ?? 'this speaker'}?`, `He is taken off ${session.title}. His own record is not changed.`)}>
                                                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                                </Button>
                                                            )}
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                            </div>
                        </TabsContent>
                    ))}
                </Tabs>
            )}

            <Dialog open={addDayOpen} onOpenChange={open => { setAddDayOpen(open); if (!open) setDayForm(BLANK_DAY) }} dirty={changed(dayForm, BLANK_DAY)}>
                <DialogContent>
                    <DialogHeader><DialogTitle>Add Programme Day</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddDay} className="space-y-4">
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
                    <DialogHeader><DialogTitle>Add Session</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddSession} className="space-y-4">
                        <Field label="Title" required>
                            {control => <Input {...control} required placeholder="e.g. Morning Worship" value={sessionForm.title} onChange={e => setSessionForm({ ...sessionForm, title: e.target.value })} />}
                        </Field>
                        <div className="grid grid-cols-2 gap-4">
                            <Field label="Start time" required>
                                {control => <Input {...control} type="time" required value={sessionForm.start_time} onChange={e => setSessionForm({ ...sessionForm, start_time: e.target.value })} />}
                            </Field>
                            <Field label="End time" required>
                                {control => <Input {...control} type="time" required value={sessionForm.end_time} onChange={e => setSessionForm({ ...sessionForm, end_time: e.target.value })} />}
                            </Field>
                        </div>
                        <Field label="Type">
                            {control => (
                                <select {...control} className={SELECT} value={sessionForm.session_type} onChange={e => setSessionForm({ ...sessionForm, session_type: e.target.value })}>
                                    <option value="morning">Morning</option>
                                    <option value="afternoon">Afternoon</option>
                                    <option value="evening">Evening</option>
                                    <option value="special">Special</option>
                                </select>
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
                    <DialogHeader><DialogTitle>Assign Speaker</DialogTitle></DialogHeader>
                    <form onSubmit={handleAddSpeaker} className="space-y-4">
                        <Field label="Papa (speaker)" required>
                            {control => (
                                <select {...control} required className={SELECT} value={speakerForm.papa_id} onChange={e => setSpeakerForm({ ...speakerForm, papa_id: e.target.value })}>
                                    <option value="">Select Speaker</option>
                                    {/* A music minister does not speak, so he is not offered here. */}
                                    {papaChoices(papas.filter(p => !p.is_music_minister), { programId, selectedId: speakerForm.papa_id }).map(p => (
                                        <option key={p.id} value={p.id}>{p.label}</option>
                                    ))}
                                </select>
                            )}
                        </Field>
                        <Field label="Topic">
                            {control => <Input {...control} placeholder="Topic of speech" value={speakerForm.topic} onChange={e => setSpeakerForm({ ...speakerForm, topic: e.target.value })} />}
                        </Field>
                        <div className="grid grid-cols-2 gap-4">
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
