"use client"

import { useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { uploadErrorForUser } from '@/lib/headshot-image'
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from '@/lib/photo-upload'
import { PHOTO_INPUT_ACCEPT } from '@/lib/security/upload-validation'
import { ShieldCheck, Search, Plus, Edit, Trash2, User, X, RotateCw, BookUser, LogIn, LogOut, ClipboardList, Download } from "lucide-react"
import { byDay, dayLabel, daySummary, lagosDay, lagosTime, operations, presence, presenceLabel, recordCsv, type VipOperation, type VipPresence } from '@/lib/vip-attendance'
import { isOnProgramme, matchesSavedVip, savedVips, vipRowForProgramme, type SavedVip, type VipRecord } from '@/lib/vip-reuse'
import { ListState } from "@/components/ui/list-state"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import Image from "next/image"
import { defaultFirst } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

type AccessForm = {
    full_name: string; title: string; access_level: string; notes: string
    organization: string; contact_info: string; photo_url: string
    /** Yes, No, or null while nobody has said. */
    spouse_present: boolean | null
}
const BLANK_ACCESS: AccessForm = {
    full_name: '',
    title: '',
    access_level: 'standard',
    notes: '',
    organization: '',
    contact_info: '',
    photo_url: '',
    spouse_present: null,
}
const spouseChoice = (present: boolean | null | undefined) => present === true ? 'yes' : present === false ? 'no' : 'unknown'
const spouseLabel = (present: boolean | null | undefined) => present === true ? 'Yes' : present === false ? 'No' : 'Not recorded'
const OPERATION_COLUMNS = 'id, vip_id, vip_name, action, day, done_at, done_by_name'
type TodayRecord = { day: string; rows: VipOperation[] }
type PresenceFilter = 'all' | 'in' | 'out'
const IN_STYLE = 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'

/** Checked in, checked out, or not yet today. "Unknown" while today's record has not loaded. */
function PresenceBadge({ where, known, className = '' }: { where: VipPresence | undefined; known: boolean; className?: string }) {
    if (!known) return <Badge variant="outline" className={`text-xs text-muted-foreground ${className}`}>Status not loaded</Badge>
    return (
        <Badge variant="outline" className={`text-xs ${where?.state === 'in' ? IN_STYLE : 'text-muted-foreground'} ${className}`}>
            <span aria-hidden="true" className={`mr-1.5 inline-block h-2 w-2 rounded-full ${where?.state === 'in' ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
            {presenceLabel(where)}
        </Badge>
    )
}

/** One line of the record: time, what happened, and who recorded it. */
function OperationLine({ operation, withName = false }: { operation: VipOperation; withName?: boolean }) {
    return (
        <li className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="w-12 flex-shrink-0 tabular-nums text-muted-foreground">{lagosTime(operation.done_at)}</span>
            <span className="min-w-0 flex-1">
                {withName && <span className="block break-words font-medium">{operation.vip_name}</span>}
                <span className={withName ? 'block text-xs text-muted-foreground' : 'block'}>
                    {operation.action === 'in' ? 'Checked in' : 'Checked out'}
                    {operation.done_by_name ? ` by ${operation.done_by_name}` : ''}
                </span>
            </span>
            <Badge variant="outline" className={`flex-shrink-0 text-xs ${operation.action === 'in' ? IN_STYLE : 'text-muted-foreground'}`}>
                {operation.action === 'in' ? 'In' : 'Out'}
            </Badge>
        </li>
    )
}

const levelLabel = (level: string | null | undefined) => level === 'vvip' ? 'VVIP' : level === 'vip' ? 'VIP' : 'Standard'

// Defaults to false so a caller that omits it gets read-only, not an open door.
export default function VIPManagementPanel({ canManage: legacyCanManage = false, canCheckIn: mayCheckIn = false, theatreId = null, programId: fixedProgramId = null }: {
    /** Add, edit and remove people: an admin or the head of Victor. */
    canManage?: boolean
    /** Check people in and out: every member of Victor, as well as those who manage the list. */
    canCheckIn?: boolean
    theatreId?: string | null
    /** Show this programme only, with no programme picker: the page it sits on has already chosen one (the Den). */
    programId?: string | null
}) {
    const supabase = createClient()
    const confirm = useConfirm()
    const queryClient = useQueryClient()
    const canManage = legacyCanManage
    const canCheckIn = mayCheckIn || legacyCanManage
    const [selectedProgramId, setSelectedProgramId] = useState<string>("")
    const [searchQuery, setSearchQuery] = useState("")
    const [addDialogOpen, setAddDialogOpen] = useState(false)
    const [detailDialogOpen, setDetailDialogOpen] = useState(false)
    const [selectedVIP, setSelectedVIP] = useState<any>(null)
    const [editingVIP, setEditingVIP] = useState<any>(null)
    const [uploading, setUploading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [formData, setFormData] = useState(BLANK_ACCESS)
    const [openedForm, setOpenedForm] = useState(BLANK_ACCESS)
    const [savedOpen, setSavedOpen] = useState(false)
    const [savedSearch, setSavedSearch] = useState("")
    const [savedChosen, setSavedChosen] = useState<string[]>([])
    const [addingSaved, setAddingSaved] = useState(false)
    const [presenceFilter, setPresenceFilter] = useState<PresenceFilter>('all')
    const [busyIds, setBusyIds] = useState<string[]>([])
    const [recordOpen, setRecordOpen] = useState(false)
    const [recordDay, setRecordDay] = useState("")

    const {
        data: programs = [],
        isLoading: programsLoading,
        isError: programsError,
        refetch: refetchPrograms,
    } = useQuery<any[]>({
        queryKey: ['victor', 'vip-programs'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('programs')
                .select('id, name, status, created_at')
                .order('created_at', { ascending: false })
            if (error) throw error
            return data || []
        },
        staleTime: 5 * 60_000,
        retry: 1,
    })

    const appDefaultProgramme = useDefaultProgrammeId()
    const effectiveProgramId = fixedProgramId || selectedProgramId || defaultFirst(programs, appDefaultProgramme).find((program: any) => program.status === 'active')?.id || programs[0]?.id || ''
    const {
        data: loadedVips,
        isError: vipsError,
        fetchStatus: vipsFetchStatus,
        refetch: refetchVIPs,
    } = useQuery<any[]>({
        queryKey: ['victor', 'vip-access', effectiveProgramId, theatreId],
        enabled: Boolean(effectiveProgramId),
        queryFn: async () => {
            let request = (supabase as any)
                .from('theatre_vips')
                .select('id, full_name, title, access_level, notes, organization, contact_info, photo_url, spouse_present, program_id, theatre_id')
                .eq('program_id', effectiveProgramId)
            if (theatreId) request = request.or(`theatre_id.eq.${theatreId},theatre_id.is.null`)
            const { data, error } = await request.order('full_name')
            if (error) throw error
            return data || []
        },
        staleTime: 30_000,
        retry: 1,
    })

    const vips = useMemo(() => loadedVips ?? [], [loadedVips])

    // Today's check-ins and check-outs for the programme. The day is read with
    // each fetch, so the first fetch after midnight in Lagos comes back empty
    // and everyone is out again; nothing has to be reset.
    const {
        data: today,
        isError: todayError,
        refetch: refetchToday,
    } = useQuery<TodayRecord>({
        queryKey: ['victor', 'vip-attendance', 'today', effectiveProgramId],
        enabled: Boolean(effectiveProgramId),
        queryFn: async () => {
            const day = lagosDay()
            const { data, error } = await (supabase as any)
                .from('theatre_vip_attendance')
                .select(OPERATION_COLUMNS)
                .eq('program_id', effectiveProgramId)
                .eq('day', day)
                .order('done_at', { ascending: false })
            if (error) throw error
            return { day, rows: data || [] }
        },
        staleTime: 10_000,
        // Another officer at another door may be checking people in.
        refetchInterval: 30_000,
        retry: 1,
    })
    const presenceKnown = Boolean(today && Array.isArray((today as TodayRecord).rows))
    const todayDay = presenceKnown ? (today as TodayRecord).day : lagosDay()
    const where = useMemo(() => presenceKnown ? presence((today as TodayRecord).rows, (today as TodayRecord).day) : {}, [presenceKnown, today])
    const isIn = (vip: any) => where[vip.id]?.state === 'in'
    const inCount = vips.filter(isIn).length

    const filteredVips = useMemo(() => {
        const query = searchQuery.trim().toLocaleLowerCase()
        return vips.filter((vip: any) => {
            if (presenceFilter !== 'all' && (where[vip.id]?.state === 'in') !== (presenceFilter === 'in')) return false
            if (!query) return true
            return vip.full_name?.toLocaleLowerCase().includes(query) ||
                vip.title?.toLocaleLowerCase().includes(query) ||
                vip.organization?.toLocaleLowerCase().includes(query)
        })
    }, [searchQuery, vips, presenceFilter, where])

    // One person's whole record, read while their details are open.
    const {
        data: personRecord,
        isError: personRecordError,
        fetchStatus: personRecordFetchStatus,
        refetch: refetchPersonRecord,
    } = useQuery<VipOperation[]>({
        queryKey: ['victor', 'vip-attendance', 'person', selectedVIP?.id],
        enabled: detailDialogOpen && Boolean(selectedVIP?.id),
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('theatre_vip_attendance')
                .select(OPERATION_COLUMNS)
                .eq('vip_id', selectedVIP.id)
                .order('done_at', { ascending: false })
            if (error) throw error
            return data || []
        },
        staleTime: 10_000,
        retry: 1,
    })
    const personDays = useMemo(() => byDay(personRecord), [personRecord])

    // The programme's record for one day, read while the daily record is open.
    const shownRecordDay = recordDay || todayDay
    const {
        data: dayRecord,
        isError: dayRecordError,
        fetchStatus: dayRecordFetchStatus,
        refetch: refetchDayRecord,
    } = useQuery<VipOperation[]>({
        queryKey: ['victor', 'vip-attendance', 'day', effectiveProgramId, shownRecordDay],
        enabled: recordOpen && Boolean(effectiveProgramId),
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('theatre_vip_attendance')
                .select(OPERATION_COLUMNS)
                .eq('program_id', effectiveProgramId)
                .eq('day', shownRecordDay)
                .order('done_at', { ascending: false })
            if (error) throw error
            return data || []
        },
        staleTime: 10_000,
        retry: 1,
    })
    const dayOperations = useMemo(() => operations(dayRecord).filter((row) => row.day === shownRecordDay), [dayRecord, shownRecordDay])
    const dayNumbers = useMemo(() => daySummary(dayOperations, shownRecordDay), [dayOperations, shownRecordDay])

    const recordOperation = async (vip: any, action: 'in' | 'out') => {
        if (!canCheckIn) {
            toast.error('Only members of Victor can check people in or out.')
            return
        }
        if (busyIds.includes(vip.id)) return
        setBusyIds((current) => [...current, vip.id])
        try {
            // The database fills in the time, the day and the officer.
            const { data, error } = await (supabase as any)
                .from('theatre_vip_attendance')
                .insert({ vip_id: vip.id, action })
                .select(OPERATION_COLUMNS)
            if (error) throw error
            const row = data?.[0] as VipOperation | undefined
            // Show it at once; the refetch below confirms it.
            if (row) queryClient.setQueryData(['victor', 'vip-attendance', 'today', effectiveProgramId], (current: any) =>
                current && Array.isArray(current.rows) && current.day === row.day ? { ...current, rows: [row, ...current.rows] } : current)
            toast.success(`${vip.full_name} checked ${action}`)
            void queryClient.invalidateQueries({ queryKey: ['victor', 'vip-attendance'] })
        } catch (error: any) {
            notifyError(error, `${vip.full_name} could not be checked ${action}`)
        } finally {
            setBusyIds((current) => current.filter((id) => id !== vip.id))
        }
    }

    const downloadRecord = () => {
        const file = new Blob(['\ufeff' + recordCsv(dayOperations)], { type: 'text/csv;charset=utf-8' })
        const link = document.createElement('a')
        link.href = URL.createObjectURL(file)
        link.download = `access-list-record-${shownRecordDay}.csv`
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }
    const reloadVIPs = () => queryClient.invalidateQueries({ queryKey: ['victor', 'vip-access', effectiveProgramId, theatreId] })

    // The saved list: everyone ever entered, on any programme or on none. Read
    // only while the picker is open, and read again each time it opens.
    const {
        data: savedRecords,
        isError: savedError,
        fetchStatus: savedFetchStatus,
        refetch: refetchSaved,
    } = useQuery<VipRecord[]>({
        queryKey: ['victor', 'vip-saved'],
        enabled: savedOpen && canManage,
        queryFn: async () => {
            const { data, error } = await (supabase as any)
                .from('theatre_vips')
                .select('id, full_name, title, access_level, notes, organization, contact_info, photo_url, program_id, created_at')
                .order('created_at', { ascending: false })
            if (error) throw error
            return data || []
        },
        staleTime: 0,
        retry: 1,
    })
    const savedPeople = useMemo(() => Array.isArray(savedRecords) && effectiveProgramId
        ? savedVips(savedRecords).filter((person) => !isOnProgramme(person, effectiveProgramId))
        : [], [savedRecords, effectiveProgramId])
    const shownSaved = useMemo(() => savedPeople.filter((person) => matchesSavedVip(person, savedSearch)), [savedPeople, savedSearch])
    const programName = (id: string | null | undefined) => programs.find((program: any) => program.id === id)?.name
    const lastSeen = (person: SavedVip) => {
        const names = [...new Set(person.records.map((record) => programName(record.program_id)).filter(Boolean))]
        return names.length ? names.join(', ') : 'Not on a programme yet'
    }

    const openSaved = () => {
        if (!canManage) return
        setSavedChosen([])
        setSavedSearch("")
        setSavedOpen(true)
    }

    const addSaved = async () => {
        if (!canManage || addingSaved || !effectiveProgramId) return
        const people = savedPeople.filter((person) => savedChosen.includes(person.key))
        if (people.length === 0) return
        setAddingSaved(true)
        try {
            const { error } = await (supabase as any)
                .from('theatre_vips')
                .insert(people.map((person) => vipRowForProgramme(person, effectiveProgramId, theatreId)))
            if (error) throw error
            toast.success(people.length === 1 ? `${people[0].latest.full_name} added` : `${people.length} people added`)
            setSavedOpen(false)
            reloadVIPs()
        } catch (error: any) {
            notifyError(error, "They could not be added to this programme")
        } finally {
            setAddingSaved(false)
        }
    }

    const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!canManage) {
            toast.error('Only an admin or the head of Victor can upload VIP photos.')
            return
        }
        const file = e.target.files?.[0]
        if (!file) return

        // Clear the input so picking the same photo again re-runs the upload.
        e.target.value = ''

        setUploading(true)
        try {
            // Shrink in the browser (a WebP, or a JPEG on Safari) instead of
            // refusing ordinary phone photos (5-12 MB, or HEIC from iPhones).
            const photo = await preparePhotoForUpload(file, { maxSide: 1600, maxBytes: 5 * 1024 * 1024, ...LIGHT_PHOTO })
            const filePath = `vip-photos/${crypto.randomUUID()}.${photoExtension(photo)}`

            const { error: uploadError } = await supabase.storage
                .from('vip-photos')
                .upload(filePath, photo, { contentType: photo.type, cacheControl: PHOTO_CACHE_SECONDS })

            if (uploadError) throw uploadErrorForUser(uploadError)

            const { data: { publicUrl } } = supabase.storage
                .from('vip-photos')
                .getPublicUrl(filePath)

            setFormData((current) => ({ ...current, photo_url: publicUrl }))
            toast.success("Photo added. Save to keep it.")
        } catch (error: any) {
            notifyError(error, "The photo could not be uploaded")
        } finally {
            setUploading(false)
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        if (!canManage) {
            toast.error('Only an admin or the head of Victor can add or edit people on the access list.')
            return
        }

        if (!effectiveProgramId) {
            toast.error("Choose a programme first")
            return
        }

        if (saving) return
        setSaving(true)
        try {
            if (editingVIP) {
                await mustSave((supabase as any)
                    .from('theatre_vips')
                    .update(formData)
                    .eq('id', editingVIP.id)
                    .select('id'))
                toast.success(`${formData.full_name} updated`)
            } else {
                const { error } = await (supabase as any)
                    .from('theatre_vips')
                    .insert([{ ...formData, program_id: effectiveProgramId, theatre_id: theatreId }])

                if (error) throw error
                toast.success(`${formData.full_name} added`)
            }

            setAddDialogOpen(false)
            setEditingVIP(null)
            resetForm()
            reloadVIPs()
        } catch (error: any) {
            console.error("Error saving VIP:", error)
            notifyError(error, "The access record could not be saved")
        } finally {
            setSaving(false)
        }
    }

    const handleEdit = (vip: any) => {
        if (!canManage) {
            toast.error('Only an admin or the head of Victor can edit people on the access list.')
            return
        }
        setEditingVIP(vip)
        const opened = {
            full_name: vip.full_name || '',
            title: vip.title || '',
            access_level: vip.access_level || 'standard',
            notes: vip.notes || '',
            organization: vip.organization || '',
            contact_info: vip.contact_info || '',
            photo_url: vip.photo_url || '',
            spouse_present: typeof vip.spouse_present === 'boolean' ? vip.spouse_present : null,
        }
        setFormData(opened)
        setOpenedForm(opened)
        setAddDialogOpen(true)
    }

    const handleViewDetails = (vip: any) => {
        setSelectedVIP(vip)
        setDetailDialogOpen(true)
    }

    const handleDelete = async (vip: any) => {
        if (!canManage) {
            toast.error('Only an admin or the head of Victor can remove a VIP.')
            return
        }
        if (!await confirm({ title: `Remove ${vip.full_name}?`, message: 'They will no longer be on the access list for this programme. Their check-in record is kept. This cannot be undone.', confirmText: 'Remove', variant: 'destructive' })) return

        try {
            await mustSave((supabase as any)
                .from('theatre_vips')
                .delete()
                .eq('id', vip.id)
                .select('id'))
            toast.success(`${vip.full_name} removed`)
            reloadVIPs()
        } catch (error: any) {
            console.error("Error deleting VIP:", error)
            notifyError(error, "The access record could not be removed")
        }
    }

    const resetForm = () => {
        setFormData(BLANK_ACCESS)
        setOpenedForm(BLANK_ACCESS)
    }

    const openAddDialog = () => {
        if (!canManage) {
            toast.error('Only an admin or the head of Victor can add a VIP.')
            return
        }
        setEditingVIP(null)
        resetForm()
        setAddDialogOpen(true)
    }

    const getAccessLevelColor = (level: string) => {
        switch (level) {
            case 'vvip': return 'destructive'
            case 'vip': return 'default'
            default: return 'secondary'
        }
    }

    return (
        <div className="space-y-6">
            {!fixedProgramId && <Card>
                <CardHeader>
                    <CardTitle>Senior ministers&apos; access</CardTitle>
                    <CardDescription>
                        The access list for one programme at this theatre. Badges, seats and arrivals are kept separately under Victor Operations, in Guests &amp; slides. A name added there does not appear here, so check both before turning anyone away.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Select value={effectiveProgramId} onValueChange={setSelectedProgramId}>
                        <SelectTrigger id="vip-program" aria-label="Programme" className="w-full">
                            <SelectValue placeholder={programsLoading ? "Loading programmes…" : "Choose a programme"} />
                        </SelectTrigger>
                        <SelectContent>
                            {programs.map((program: any) => (
                                <SelectItem key={program.id} value={program.id}>
                                    {program.name} ({program.status})
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {programsError && programs.length === 0 && <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-destructive"><span>The programmes could not be loaded.</span><Button type="button" variant="outline" size="sm" onClick={() => void refetchPrograms()}><RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />Retry</Button></div>}
                    {!programsLoading && !programsError && programs.length === 0 && <p className="mt-3 text-sm text-muted-foreground">There are no programmes yet.</p>}
                </CardContent>
            </Card>}

            {effectiveProgramId && (
                <Card>
                    <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <CardTitle className="flex items-center gap-2">
                                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                                    Access list
                                </CardTitle>
                                <CardDescription>
                                    Senior ministers and guests allowed in for this programme
                                </CardDescription>
                            </div>
                            {canManage && <div className="flex flex-wrap gap-2">
                                <Button variant="outline" onClick={openSaved}>
                                    <BookUser className="mr-2 h-4 w-4" aria-hidden="true" />
                                    Add from saved list
                                </Button>
                                <Button onClick={openAddDialog}>
                                    <Plus className="mr-2 h-4 w-4" />
                                    Add VIP
                                </Button>
                            </div>}
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {/* Who is in right now */}
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-4">
                            <div aria-live="polite">
                                <p className="text-sm text-muted-foreground">Checked in now</p>
                                <p className="text-3xl font-bold tabular-nums leading-tight">
                                    {presenceKnown ? inCount : '–'}
                                    <span className="ml-2 text-base font-normal text-muted-foreground">of {vips.length}</span>
                                </p>
                                <p className="text-xs text-muted-foreground">{dayLabel(todayDay)}. Everyone starts each day checked out.</p>
                            </div>
                            <Button variant="outline" onClick={() => { setRecordDay(""); setRecordOpen(true) }}>
                                <ClipboardList className="mr-2 h-4 w-4" aria-hidden="true" />
                                Daily record
                            </Button>
                        </div>
                        {todayError && !presenceKnown && (
                            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
                                <span>Who is checked in could not be loaded.</span>
                                <Button type="button" variant="outline" size="sm" onClick={() => void refetchToday()}>
                                    <RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />Retry
                                </Button>
                            </div>
                        )}
                        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
                            {([['all', `Everyone (${vips.length})`], ['in', `Checked in (${inCount})`], ['out', `Not in (${vips.length - inCount})`]] as [PresenceFilter, string][]).map(([value, label]) => (
                                <Button
                                    key={value}
                                    type="button"
                                    size="sm"
                                    variant={presenceFilter === value ? 'default' : 'outline'}
                                    aria-pressed={presenceFilter === value}
                                    disabled={!presenceKnown && value !== 'all'}
                                    onClick={() => setPresenceFilter(value)}
                                >
                                    {label}
                                </Button>
                            ))}
                        </div>

                        {/* Search Bar */}
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                aria-label="Search the access list"
                                placeholder="Search by name, title or organisation"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="pl-10"
                            />
                        </div>

                        {/* VIP List */}
                        <ListState
                            query={{ data: loadedVips, isError: vipsError, fetchStatus: vipsFetchStatus, refetch: refetchVIPs }}
                            isEmpty={filteredVips.length === 0}
                            errorTitle="The access list could not be loaded"
                            empty={(
                                <div className="text-center py-12">
                                    <User className="h-12 w-12 mx-auto mb-4 text-muted-foreground/50" aria-hidden="true" />
                                    <p className="text-muted-foreground mb-4">
                                        {searchQuery ? 'Nobody on this list matches your search.' : presenceFilter === 'in' ? 'Nobody is checked in right now.' : presenceFilter === 'out' ? 'Everyone on the list is checked in.' : 'Nobody is on the access list for this programme and theatre yet.'}
                                    </p>
                                    {!searchQuery && presenceFilter === 'all' && canManage && (
                                        <Button variant="outline" onClick={openAddDialog}>
                                            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                                            Add the first person
                                        </Button>
                                    )}
                                </div>
                            )}
                        >
                            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                                {filteredVips.map((vip) => (
                                    <div
                                        key={vip.id}
                                        className={`flex min-w-0 flex-col justify-between rounded-lg border bg-card p-4 transition-colors hover:border-primary/30 hover:bg-accent/40 ${isIn(vip) ? 'border-emerald-600/40' : ''}`}
                                    >
                                        <button
                                            type="button"
                                            className="flex w-full min-w-0 gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                            aria-label={`View access details for ${vip.full_name}`}
                                            onClick={() => handleViewDetails(vip)}
                                        >
                                            {/* Photo */}
                                            <div className="flex-shrink-0">
                                                {vip.photo_url ? (
                                                    <div className="relative w-16 h-16 rounded-full overflow-hidden border-2 border-primary/20">
                                                        <Image
                                                            src={vip.photo_url}
                                                            alt={vip.full_name}
                                                            fill
                                                            className="object-cover"
                                                        />
                                                    </div>
                                                ) : (
                                                    <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center border-2 border-muted">
                                                        <User className="h-8 w-8 text-muted-foreground" />
                                                    </div>
                                                )}
                                            </div>

                                            {/* Info */}
                                            <div className="min-w-0 flex-1">
                                                <p className="line-clamp-2 break-words font-semibold">{vip.full_name}</p>
                                                <Badge variant={getAccessLevelColor(vip.access_level)} className="my-1 text-xs">
                                                    {levelLabel(vip.access_level)}
                                                </Badge>
                                                <PresenceBadge where={where[vip.id]} known={presenceKnown} className="my-1 ml-1" />
                                                {typeof vip.spouse_present === 'boolean' && (
                                                    <Badge variant="outline" className="my-1 ml-1 text-xs">
                                                        {vip.spouse_present ? 'Spouse present' : 'Spouse not present'}
                                                    </Badge>
                                                )}
                                                {vip.title && (
                                                    <p className="text-sm text-muted-foreground truncate">{vip.title}</p>
                                                )}
                                                {vip.organization && (
                                                    <p className="text-xs text-muted-foreground truncate mt-1">
                                                        {vip.organization}
                                                    </p>
                                                )}
                                            </div>
                                        </button>

                                        {/* Action Buttons */}
                                        {canCheckIn && <div className="mt-3 space-y-2 border-t pt-3">
                                            <Button
                                                variant={isIn(vip) ? 'outline' : 'default'}
                                                className="min-h-[44px] w-full"
                                                aria-label={`Check ${isIn(vip) ? 'out' : 'in'} ${vip.full_name}`}
                                                pending={busyIds.includes(vip.id)}
                                                onClick={() => void recordOperation(vip, isIn(vip) ? 'out' : 'in')}
                                            >
                                                {isIn(vip) ? <LogOut className="h-4 w-4" aria-hidden="true" /> : <LogIn className="h-4 w-4" aria-hidden="true" />}
                                                {isIn(vip) ? 'Check out' : 'Check in'}
                                            </Button>
                                            {canManage && <div className="flex gap-2">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                aria-label={`Edit access for ${vip.full_name}`}
                                                className="flex-1"
                                                onClick={() => handleEdit(vip)}
                                            >
                                                <Edit className="h-3.5 w-3.5" aria-hidden="true" />
                                                Edit
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                aria-label={`Remove access for ${vip.full_name}`}
                                                className="flex-1 text-destructive hover:text-destructive"
                                                onClick={() => void handleDelete(vip)}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                                Remove
                                            </Button>
                                            </div>}
                                        </div>}
                                    </div>
                                ))}
                            </div>
                        </ListState>

                        {/* Stats */}
                        {vips.length > 0 && (
                            <div className="flex items-center justify-between pt-4 border-t text-sm text-muted-foreground">
                                <span>
                                    Showing {filteredVips.length} of {vips.length}
                                </span>
                                <div className="flex flex-wrap gap-x-4 gap-y-1">
                                    <span>VVIP: {vips.filter(v => v.access_level === 'vvip').length}</span>
                                    <span>VIP: {vips.filter(v => v.access_level === 'vip').length}</span>
                                    <span>Standard: {vips.filter(v => v.access_level === 'standard').length}</span>
                                    <span>Spouses present: {vips.filter(v => v.spouse_present === true).length}</span>
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}

            {/* Detail View Dialog */}
            <Dialog open={detailDialogOpen} onOpenChange={setDetailDialogOpen}>
                <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Access details</DialogTitle>
                    </DialogHeader>
                    {selectedVIP && (
                        <div className="space-y-6">
                            {/* Photo */}
                            <div className="flex justify-center">
                                {selectedVIP.photo_url ? (
                                    <div className="relative w-32 h-32 rounded-full overflow-hidden border-4 border-primary/20">
                                        <Image
                                            src={selectedVIP.photo_url}
                                            alt={selectedVIP.full_name}
                                            fill
                                            className="object-cover"
                                        />
                                    </div>
                                ) : (
                                    <div className="w-32 h-32 rounded-full bg-muted flex items-center justify-center border-4 border-muted">
                                        <User className="h-16 w-16 text-muted-foreground" />
                                    </div>
                                )}
                            </div>

                            {/* Details */}
                            <div className="space-y-4">
                                <div className="text-center">
                                    <h3 className="text-2xl font-bold">{selectedVIP.full_name}</h3>
                                    <div className="flex items-center justify-center gap-2 mt-2">
                                        <Badge variant={getAccessLevelColor(selectedVIP.access_level)}>
                                            {levelLabel(selectedVIP.access_level)}
                                        </Badge>
                                        <PresenceBadge where={where[selectedVIP.id]} known={presenceKnown} />
                                    </div>
                                </div>

                                {canCheckIn && (
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button
                                            className="min-h-[44px]"
                                            disabled={isIn(selectedVIP)}
                                            pending={busyIds.includes(selectedVIP.id) && !isIn(selectedVIP)}
                                            onClick={() => void recordOperation(selectedVIP, 'in')}
                                        >
                                            <LogIn className="h-4 w-4" aria-hidden="true" />
                                            Check in
                                        </Button>
                                        <Button
                                            variant="outline"
                                            className="min-h-[44px]"
                                            disabled={!isIn(selectedVIP)}
                                            pending={busyIds.includes(selectedVIP.id) && isIn(selectedVIP)}
                                            onClick={() => void recordOperation(selectedVIP, 'out')}
                                        >
                                            <LogOut className="h-4 w-4" aria-hidden="true" />
                                            Check out
                                        </Button>
                                    </div>
                                )}

                                <div className="grid gap-3">
                                    <div>
                                        <p className="text-sm text-muted-foreground">Is spouse present?</p>
                                        <p className="font-medium">{spouseLabel(selectedVIP.spouse_present)}</p>
                                    </div>
                                    {selectedVIP.title && (
                                        <div>
                                            <p className="text-sm text-muted-foreground">Title or position</p>
                                            <p className="font-medium">{selectedVIP.title}</p>
                                        </div>
                                    )}
                                    {selectedVIP.organization && (
                                        <div>
                                            <p className="text-sm text-muted-foreground">Organisation</p>
                                            <p className="font-medium">{selectedVIP.organization}</p>
                                        </div>
                                    )}
                                    {selectedVIP.contact_info && (
                                        <div>
                                            <p className="text-sm text-muted-foreground">Contact</p>
                                            <p className="font-medium">{selectedVIP.contact_info}</p>
                                        </div>
                                    )}
                                    {selectedVIP.notes && (
                                        <div>
                                            <p className="text-sm text-muted-foreground">Notes</p>
                                            <p className="whitespace-pre-wrap font-medium">{selectedVIP.notes}</p>
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <p className="text-sm font-semibold">Check-in record</p>
                                    <ListState
                                        query={{ data: personRecord, isError: personRecordError, fetchStatus: personRecordFetchStatus, refetch: refetchPersonRecord }}
                                        isEmpty={personDays.length === 0}
                                        errorTitle="The record could not be loaded"
                                        empty={<p className="text-sm text-muted-foreground">Never checked in on this programme.</p>}
                                    >
                                        <div className="max-h-[30vh] space-y-3 overflow-y-auto">
                                            {personDays.map((one) => (
                                                <div key={one.day}>
                                                    <p className="mb-1 text-xs font-medium text-muted-foreground">{one.day === todayDay ? 'Today' : dayLabel(one.day)}</p>
                                                    <ul className="divide-y rounded-lg border">
                                                        {one.operations.map((operation) => <OperationLine key={operation.id} operation={operation} />)}
                                                    </ul>
                                                </div>
                                            ))}
                                        </div>
                                    </ListState>
                                </div>
                            </div>

                            <div className="flex justify-end gap-2">
                                <Button variant="outline" onClick={() => setDetailDialogOpen(false)}>
                                    Close
                                </Button>
                                {canManage && <Button onClick={() => {
                                    setDetailDialogOpen(false)
                                    handleEdit(selectedVIP)
                                }}>
                                    <Edit className="mr-2 h-4 w-4" />
                                    Edit
                                </Button>}
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            {/* Add/Edit Dialog */}
            <Dialog open={addDialogOpen} onOpenChange={(open) => canManage && setAddDialogOpen(open)} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
                <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{editingVIP ? 'Edit access' : 'Add VIP'}</DialogTitle>
                        <DialogDescription>
                            {editingVIP ? 'Change what the access list says about this person.' : 'Add a senior minister or guest to the access list for this programme.'}
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="space-y-4">
                        {/* Photo Upload */}
                        <div className="space-y-2">
                            <Label htmlFor="vip-photo">Photo</Label>
                            <div className="flex items-center gap-4">
                                {formData.photo_url ? (
                                    <div className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-primary/20">
                                        <Image
                                            src={formData.photo_url}
                                            alt="VIP Photo"
                                            fill
                                            className="object-cover"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setFormData({ ...formData, photo_url: '' })}
                                            aria-label="Remove photo"
                                            className="absolute inset-0 flex items-center justify-center bg-black/50"
                                        >
                                            <X className="h-6 w-6 text-white" aria-hidden="true" />
                                        </button>
                                    </div>
                                ) : (
                                    <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center border-2 border-muted">
                                        <User className="h-10 w-10 text-muted-foreground" />
                                    </div>
                                )}
                                <div className="flex-1">
                                    <Input
                                        id="vip-photo"
                                        type="file"
                                        accept={PHOTO_INPUT_ACCEPT}
                                        onChange={handlePhotoUpload}
                                        disabled={uploading}
                                        className="cursor-pointer"
                                    />
                                    <p className="text-xs text-muted-foreground mt-1">
                                        Any phone photo works; it is resized before upload.
                                    </p>
                                </div>
                            </div>
                        </div>

                        <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="full_name">Full Name *</Label>
                                <Input
                                    id="full_name"
                                    required
                                    value={formData.full_name}
                                    onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                                    placeholder="e.g., John Doe"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="title">Title or position</Label>
                                <Input
                                    id="title"
                                    value={formData.title}
                                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                    placeholder="e.g., Minister, CEO"
                                />
                            </div>
                        </div>

                        <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="organization">Organisation</Label>
                                <Input
                                    id="organization"
                                    value={formData.organization}
                                    onChange={(e) => setFormData({ ...formData, organization: e.target.value })}
                                    placeholder="e.g., Ministry of..."
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="access_level">Access level *</Label>
                                <Select
                                    value={formData.access_level}
                                    onValueChange={(value) => setFormData({ ...formData, access_level: value })}
                                >
                                    <SelectTrigger id="access_level">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="standard">Standard</SelectItem>
                                        <SelectItem value="vip">VIP</SelectItem>
                                        <SelectItem value="vvip">VVIP</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="spouse_present">Is spouse present?</Label>
                            <Select
                                value={spouseChoice(formData.spouse_present)}
                                onValueChange={(value) => setFormData({ ...formData, spouse_present: value === 'yes' ? true : value === 'no' ? false : null })}
                            >
                                <SelectTrigger id="spouse_present">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="unknown">Not recorded</SelectItem>
                                    <SelectItem value="yes">Yes</SelectItem>
                                    <SelectItem value="no">No</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="contact_info">Contact</Label>
                            <Input
                                id="contact_info"
                                value={formData.contact_info}
                                onChange={(e) => setFormData({ ...formData, contact_info: e.target.value })}
                                placeholder="Phone or email"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="notes">Notes</Label>
                            <Textarea
                                id="notes"
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                placeholder="Anything the officers at the door should know"
                                rows={3}
                            />
                        </div>

                        <div className="flex justify-end gap-2">
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" pending={saving || uploading}>
                                {uploading ? 'Uploading photo…' : saving ? 'Saving…' : editingVIP ? 'Save access' : 'Add VIP'}
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>

            {/* Daily record: every check-in and check-out of one day */}
            <Dialog open={recordOpen} onOpenChange={setRecordOpen}>
                <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Daily record</DialogTitle>
                        <DialogDescription>
                            Every check-in and check-out for this programme, day by day. The record is kept and cannot be changed.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                            <div className="space-y-2">
                                <Label htmlFor="record-day">Day</Label>
                                <Input
                                    id="record-day"
                                    type="date"
                                    max={todayDay}
                                    value={shownRecordDay}
                                    onChange={(e) => setRecordDay(e.target.value)}
                                    className="w-auto"
                                />
                            </div>
                            <Button type="button" variant="outline" disabled={dayOperations.length === 0} onClick={downloadRecord}>
                                <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                                Download
                            </Button>
                        </div>
                        <ListState
                            query={{ data: dayRecord, isError: dayRecordError, fetchStatus: dayRecordFetchStatus, refetch: refetchDayRecord }}
                            isEmpty={dayOperations.length === 0}
                            errorTitle="The record could not be loaded"
                            empty={<p className="py-8 text-center text-sm text-muted-foreground">Nobody was checked in or out on {dayLabel(shownRecordDay)}.</p>}
                        >
                            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {([['People who came', dayNumbers.people], [shownRecordDay === todayDay ? 'In now' : 'Never checked out', dayNumbers.stillIn], ['Check-ins', dayNumbers.checkIns], ['Check-outs', dayNumbers.checkOuts]] as [string, number][]).map(([label, value]) => (
                                    <div key={label} className="rounded-lg border p-3">
                                        <dt className="text-xs text-muted-foreground">{label}</dt>
                                        <dd className="text-xl font-bold tabular-nums">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                            <ul className="divide-y rounded-lg border">
                                {dayOperations.map((operation) => <OperationLine key={operation.id} operation={operation} withName />)}
                            </ul>
                        </ListState>
                        <div className="flex justify-end">
                            <DialogClose>Close</DialogClose>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Saved list: people already on record, to put on this programme */}
            <Dialog open={savedOpen} onOpenChange={(open) => canManage && setSavedOpen(open)} dirty={savedChosen.length > 0}>
                <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Add from saved list</DialogTitle>
                        <DialogDescription>
                            Everyone entered before, on any programme or kept for later. Tick the people to put on this programme. Whether the spouse is present is asked again for each programme.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            <Input
                                aria-label="Search the saved list"
                                placeholder="Search by name, title or organisation"
                                value={savedSearch}
                                onChange={(e) => setSavedSearch(e.target.value)}
                                className="pl-10"
                            />
                        </div>
                        <ListState
                            query={{ data: savedRecords, isError: savedError, fetchStatus: savedFetchStatus, refetch: refetchSaved }}
                            isEmpty={shownSaved.length === 0}
                            errorTitle="The saved list could not be loaded"
                            empty={(
                                <p className="py-8 text-center text-sm text-muted-foreground">
                                    {savedSearch ? 'Nobody on the saved list matches your search.' : 'Everyone on the saved list is already on this programme.'}
                                </p>
                            )}
                        >
                            <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                                <span>{savedChosen.length} of {savedPeople.length} chosen</span>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setSavedChosen(shownSaved.every((person) => savedChosen.includes(person.key))
                                        ? savedChosen.filter((key) => !shownSaved.some((person) => person.key === key))
                                        : [...new Set([...savedChosen, ...shownSaved.map((person) => person.key)])])}
                                >
                                    {shownSaved.every((person) => savedChosen.includes(person.key)) ? 'Untick all shown' : 'Tick all shown'}
                                </Button>
                            </div>
                            <ul className="max-h-[45vh] divide-y overflow-y-auto rounded-lg border">
                                {shownSaved.map((person) => (
                                    <li key={person.key}>
                                        <label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/40">
                                            <input
                                                type="checkbox"
                                                className="h-4 w-4 flex-shrink-0 accent-primary"
                                                checked={savedChosen.includes(person.key)}
                                                onChange={(e) => setSavedChosen(e.target.checked ? [...savedChosen, person.key] : savedChosen.filter((key) => key !== person.key))}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="block break-words font-medium">{person.latest.full_name}</span>
                                                <span className="block truncate text-xs text-muted-foreground">
                                                    {[person.latest.title, lastSeen(person)].filter(Boolean).join(' · ')}
                                                </span>
                                            </span>
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        </ListState>
                        <div className="flex justify-end gap-2">
                            <DialogClose>Cancel</DialogClose>
                            <Button type="button" pending={addingSaved} disabled={savedChosen.length === 0} onClick={() => void addSaved()}>
                                {addingSaved ? 'Adding…' : savedChosen.length > 1 ? `Add ${savedChosen.length} people` : 'Add to this programme'}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    )
}
