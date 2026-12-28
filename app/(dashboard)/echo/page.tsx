"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { Suspense, useEffect, useState } from "react"
import EchoBriefings from "@/components/echo/EchoBriefings"
import EOChecklist from "@/components/echo/EOChecklist"
import { useEchoProgrammeWork } from "@/components/echo/useEchoProgrammeWork"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import { canSeeUnitWork, useAddressTab } from "@/components/units/unit-work-tabs"
import { useQueryClient } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { cn, isPlatformAdministrator } from "@/lib/utils"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { PanelNotice, PanelRow, WarningText } from "@/components/units/panel-parts"
import { HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from "@/lib/save-check"
import { isOpenProgramme, useProgrammes } from "@/lib/use-programmes"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ErrorState } from "@/components/ui/error-state"
import { Ellipsis, Pencil, Plus, Trash2 } from "lucide-react"

const EQUIPMENT_TYPES = [
    { value: 'sound', label: 'Sound Equipment' },
    { value: 'microphone', label: 'Microphones' },
    { value: 'presentation', label: 'Presentation' },
    { value: 'camera', label: 'Cameras' },
    { value: 'lighting', label: 'Lighting' },
    { value: 'cables', label: 'Cables & Accessories' },
    { value: 'other', label: 'Other' },
]

const STATUS_CONFIG = {
    available: { label: 'Available' },
    in_use: { label: 'In use' },
    maintenance: { label: 'Maintenance' },
    damaged: { label: 'Damaged' },
    retired: { label: 'Retired' },
}
const needsRepair = (status: string) => status === 'maintenance' || status === 'damaged'
const ABOUT = 'Sound and screens for each programme'

type Equipment = {
    id: string
    program_id: string | null
    name: string
    type: string
    subtype: string | null
    quantity: number
    status: string
    assigned_to: string | null
    serial_number: string | null
    location: string | null
    additional_info: string | null
    last_checked_at: string | null
    created_at: string
    programs?: { name: string } | null
    assigned_user?: { full_name: string; oscar: string } | null
}

const EMPTY_FORM = {
    name: '',
    type: 'sound',
    subtype: '',
    quantity: 1,
    status: 'available',
    program_id: '',
    serial_number: '',
    location: '',
    additional_info: ''
}

const formOf = (item: Equipment): typeof EMPTY_FORM => ({
    name: item.name,
    type: item.type,
    subtype: item.subtype || '',
    quantity: item.quantity,
    status: item.status,
    program_id: item.program_id || '',
    serial_number: item.serial_number || '',
    location: item.location || '',
    additional_info: item.additional_info || ''
})

const NOT_YOURS = 'You cannot change this item. It may belong to a programme you do not work on for Echo.'

// Non-unit roles in equipment_manage_authorized. Echo officers come in through
// Echo membership (can_coordinate_unit('echo')), never through a role or Oscar.
const ALLOWED_ROLES = [
    'super_admin', 'dev_admin', 'admin', 'captain', 'head_of_operations', 'head_of_command',
]

export default function EchoPage() {
    // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
    return (
        <Suspense fallback={<EchoLoading />}>
            <EchoPageContent />
        </Suspense>
    )
}

function EchoLoading() {
    return (
        <>
            <PageHood title="Echo" description={ABOUT} />
            <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading Echo">
                <div className="skeleton h-6 w-44 rounded-md" />
                <div className="skeleton h-96 rounded-xl" />
            </div>
        </>
    )
}

function EchoPageContent() {
    const supabase = createClient()
    const confirm = useConfirm()
    const [equipment, setEquipment] = useState<Equipment[]>([])
    const { programmes: programs, isLoading: programmesLoading, isError: programmesFailed, refetch: retryProgrammes } = useProgrammes()
    const [loading, setLoading] = useState(true)
    const [loadFailed, setLoadFailed] = useState(false)
    const [retrying, setRetrying] = useState(false)
    const [opened, setOpened] = useState(false)
    const [dialogOpen, setDialogOpen] = useState(false)
    const [saving, setSaving] = useState(false)
    const [editing, setEditing] = useState<Equipment | null>(null)
    const queryClient = useQueryClient()
    const echoUnit = useUnitAccess('echo')
    const me = echoUnit.currentUser
    const roleCanManage = Boolean(me && (isPlatformAdministrator(me.role, me.has_admin_access) || ALLOWED_ROLES.includes(me.role ?? '')))
    // Equipment writes on every row (equipment_manage_authorized): the policy's
    // non-unit roles, or an Echo head/sub-lead. Admin and Command are never reduced.
    const canManage = roleCanManage || echoUnit.canCoordinate
    // Echo programme work (the ONE RULE, level 3): a member active on the
    // programme with a head-issued grant may work that programme's equipment
    // rows and AV briefings. The database decides (can_work_unit_programme).
    const echoWork = useEchoProgrammeWork({
        userId: echoUnit.currentUser?.id,
        isMember: echoUnit.isMember,
        canCoordinate: echoUnit.canCoordinate,
    })
    const canEditItem = (item: Pick<Equipment, 'program_id'>) => canManage || echoWork.canWork(item.program_id)
    // Programmes a programme worker may file equipment under (managers may use any, or none).
    const workablePrograms = programs.filter(program => echoWork.workable.has(program.id))
    const canAddEquipment = canManage || workablePrograms.length > 0
    // eo_logs_echo_insert: own row, Echo member or admin/Command (is_admin()).
    const canLogEoCheck = echoUnit.isMember || echoUnit.isCommand || echoUnit.isPlatformAdmin
    // Tasks and Programme team: Echo members and Command (the components decide
    // who adds, assigns or grants). The Echo head gives programme work here.
    const canSeeWork = canSeeUnitWork(echoUnit)
    // On duty the check and the briefings are the work, so an Echo officer with
    // an open programme starts there. Anyone else came for the inventory.
    const onOpenProgramme = echoUnit.isMember && programs.some(program =>
        isOpenProgramme(program) && (echoUnit.canCoordinate || echoWork.isActiveOn(program.id)))
    const pageTabs = [
        ...(canLogEoCheck && onOpenProgramme ? ["preop"] : []),
        "equipment",
        ...(canLogEoCheck && !onOpenProgramme ? ["preop"] : []),
        ...(canSeeWork ? ["tasks", "team"] : []),
    ]
    const [pageTab, selectPageTab] = useAddressTab(pageTabs)
    const [searchQuery, setSearchQuery] = useState('')
    const [filterStatus, setFilterStatus] = useState('all')
    const [activeTab, setActiveTab] = useState('all')

    const [formData, setFormData] = useState(EMPTY_FORM)
    // What the form opened with, so closing asks only when something changed.
    const [openedWith, setOpenedWith] = useState(EMPTY_FORM)
    const formChanged = JSON.stringify(formData) !== JSON.stringify(openedWith)

    useEffect(() => {
        loadData()

        // Subscribe to realtime updates
        const channel = supabase
            .channel('equipment-changes')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'equipment' }, () => {
                loadData()
            })
            .subscribe()

        return () => {
            supabase.removeChannel(channel)
        }
    }, [])

    const loadData = async () => {
        try {
            // Load equipment
            const { data: equipmentData, error: equipmentError } = await (supabase as any)
                .from('equipment')
                .select(`
          *,
          programs(name),
          assigned_user:users!equipment_assigned_to_fkey(full_name, oscar)
        `)
                .order('created_at', { ascending: false })

            if (equipmentError) throw equipmentError
            setEquipment(equipmentData || [])
            setLoadFailed(false)
        } catch (error) {
            console.error('Error loading data:', error)
            setLoadFailed(true)
            // With items on screen, a failed refresh keeps them and says so.
            toast.error('Equipment could not be refreshed', { id: 'echo-equipment-load' })
        } finally {
            setLoading(false)
        }
    }

    const retryLoad = async () => {
        setRetrying(true)
        try {
            await loadData()
        } finally {
            setRetrying(false)
        }
    }

    useReloadOnDeletion(['equipment', 'programs', 'users'], () => { void loadData() })

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        if (saving) return
        setSaving(true)
        try {
            if (!canManage && !(formData.program_id && echoWork.canWork(formData.program_id))) {
                throw new UserFacingError('Choose a programme you work on for Echo.')
            }

            const payload = {
                name: formData.name,
                type: formData.type,
                subtype: formData.subtype || null,
                quantity: formData.quantity,
                status: formData.status,
                program_id: formData.program_id || null,
                serial_number: formData.serial_number || null,
                location: formData.location || null,
                additional_info: formData.additional_info || null,
                updated_at: new Date().toISOString()
            }

            if (editing) {
                // RLS hides rows the officer may not change, so an update can match nothing.
                await mustSave<{ id: string }>((supabase as any)
                    .from('equipment')
                    .update(payload)
                    .eq('id', editing.id)
                    .select('id'), NOT_YOURS)
                toast.success('Equipment updated')
            } else {
                const { error } = await (supabase as any)
                    .from('equipment')
                    .insert([{ ...payload, created_by: me?.id }])

                if (error) throw error
                toast.success('Equipment added')
            }

            setDialogOpen(false)
            resetForm()
            loadData()
        } catch (error) {
            notifyError(error, 'The equipment could not be saved')
        } finally {
            setSaving(false)
        }
    }

    const handleEdit = (item: Equipment) => {
        setEditing(item)
        setFormData(formOf(item))
        setOpenedWith(formOf(item))
        setDialogOpen(true)
    }

    const handleDelete = async (item: Equipment) => {
        if (!await confirm({
            title: 'Delete this equipment?',
            message: `${item.name} is removed from the inventory. To keep its record, set it to Retired instead.`,
            confirmText: 'Delete equipment',
            variant: 'destructive',
        })) return

        try {
            await mustSave<{ id: string }>((supabase as any).from('equipment').delete().eq('id', item.id).select('id'), NOT_YOURS)
            toast.success('Equipment deleted')
            loadData()
        } catch (error) {
            notifyError(error, 'The equipment could not be deleted')
        }
    }

    const handleStatusChange = async (id: string, newStatus: string) => {
        try {
            await mustSave<{ id: string }>((supabase as any)
                .from('equipment')
                .update({
                    status: newStatus,
                    last_checked_at: new Date().toISOString(),
                    last_checked_by: me?.id,
                    updated_at: new Date().toISOString()
                })
                .eq('id', id)
                .select('id'), NOT_YOURS)

            // Log the action
            await (supabase as any).from('equipment_logs').insert([{
                equipment_id: id,
                action: 'status_change',
                new_status: newStatus,
                performed_by: me?.id
            }])

            toast.success(`Status updated to ${STATUS_CONFIG[newStatus as keyof typeof STATUS_CONFIG]?.label}`)
            loadData()
        } catch (error) {
            notifyError(error, 'The status could not be changed')
        }
    }

    const resetForm = () => {
        setFormData(EMPTY_FORM)
        setOpenedWith(EMPTY_FORM)
        setEditing(null)
    }

    const openCreateDialog = () => {
        resetForm()
        // A programme worker files equipment under a programme they work on.
        if (!canManage && workablePrograms.length > 0) {
            const start = { ...EMPTY_FORM, program_id: workablePrograms[0].id }
            setFormData(start)
            setOpenedWith(start)
        }
        setDialogOpen(true)
    }

    // Filter equipment
    const filteredEquipment = equipment.filter(item => {
        const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            item.serial_number?.toLowerCase().includes(searchQuery.toLowerCase()) ||
            item.location?.toLowerCase().includes(searchQuery.toLowerCase())
        const matchesStatus = filterStatus === 'all' || item.status === filterStatus
        const matchesTab = activeTab === 'all' || item.type === activeTab
        return matchesSearch && matchesStatus && matchesTab
    })

    // Stats
    const stats = {
        total: equipment.length,
        available: equipment.filter(e => e.status === 'available').length,
        inUse: equipment.filter(e => e.status === 'in_use').length,
        attention: equipment.filter(e => needsRepair(e.status)).length,
    }

    // Until the programmes and Echo access are known, the page cannot tell which
    // tab to open on. Only the first time: a later read must not take the page
    // away from under a half-filled check or form.
    const ready = !(loading || programmesLoading || echoUnit.isLoading || echoWork.isLoading)
    if (ready && !opened) setOpened(true)
    if (!ready && !opened) {
        return <EchoLoading />
    }

    return (
        <Tabs value={pageTab} onValueChange={selectPageTab}>
            <PageHood
                title="Echo"
                description={ABOUT}
                actions={pageTab === 'equipment' && canAddEquipment && (
                    <Button onClick={openCreateDialog}>
                        <Plus aria-hidden="true" />
                        Add equipment
                    </Button>
                )}
                quick={pageTab === 'equipment' && canAddEquipment && (
                    <Button size="icon" aria-label="Add equipment" onClick={openCreateDialog}><Plus aria-hidden="true" /></Button>
                )}
                tabs={pageTabs.length > 1 && (
                    <HoodTabsList aria-label="Echo sections">
                        {canLogEoCheck && <TabsTrigger value="preop">Pre-op</TabsTrigger>}
                        <TabsTrigger value="equipment">Equipment</TabsTrigger>
                        {canSeeWork && (
                            <>
                                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                                <TabsTrigger value="team">Programme team</TabsTrigger>
                            </>
                        )}
                    </HoodTabsList>
                )}
            />

            {echoUnit.loadFailed && (
                <PanelNotice
                    role="alert"
                    className="mb-5"
                    retryLabel="Try again"
                    onRetry={() => { void queryClient.invalidateQueries({ queryKey: ['unit-access'] }) }}
                >
                    We could not check your Echo access. Echo controls stay hidden until it loads.
                </PanelNotice>
            )}

            {canLogEoCheck && (
                // Kept while another tab is open, or a look at the inventory
                // would clear the ticks made so far.
                <TabsContent value="preop" forceMount className="mt-0 space-y-6 data-[state=inactive]:hidden">
                    <EOChecklist programs={programs} programsFailed={programmesFailed} onRetryPrograms={() => { void retryProgrammes() }} />
                    {echoUnit.isMember && (
                        <EchoBriefings
                            userId={echoUnit.currentUser?.id}
                            canCoordinate={echoUnit.canCoordinate}
                            work={echoWork}
                        />
                    )}
                </TabsContent>
            )}

            <TabsContent value="equipment" className="mt-0 space-y-4">
            {echoUnit.isMember && !canManage && !echoWork.isLoading && workablePrograms.length === 0 && (
                <p className="px-2 text-caption text-muted-foreground nav:px-0">
                    Equipment is read only for you. To update it, you need to be active on a programme and added to its Echo team by your Echo head.
                </p>
            )}

            {loadFailed && equipment.length === 0 ? (
                <ErrorState title="Could not load equipment" onRetry={retryLoad} retrying={retrying} />
            ) : (
            <>
            {loadFailed && (
                <PanelNotice onRetry={() => { void retryLoad() }} retrying={retrying}>This list could not be refreshed. It shows what was read last.</PanelNotice>
            )}
            {equipment.length > 0 && (
                <Toolbar>
                    <SearchField
                        label="Search equipment by name, serial number or location"
                        placeholder="Name, serial number or place"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <div className="flex w-full min-w-0 flex-wrap gap-2.5 sm:w-auto">
                        <Select value={activeTab} onValueChange={setActiveTab}>
                            <SelectTrigger className="w-auto min-w-0 flex-[1_1_9rem] sm:w-[13rem] sm:flex-none" aria-label="Filter by type">
                                <SelectValue placeholder="All types" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All types</SelectItem>
                                {EQUIPMENT_TYPES.map(type => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}
                            </SelectContent>
                        </Select>
                        <Select value={filterStatus} onValueChange={setFilterStatus}>
                            <SelectTrigger className="w-auto min-w-0 flex-[1_1_9rem] sm:w-[11rem] sm:flex-none" aria-label="Filter by status">
                                <SelectValue placeholder="All statuses" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All statuses</SelectItem>
                                {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                                    <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </Toolbar>
            )}

            <Section
                title="Equipment"
                count={equipment.length > 0 ? filteredEquipment.length : undefined}
                actions={equipment.length > 0 && (
                    <p className="text-caption tabular-nums text-muted-foreground">
                        {stats.available} available, {stats.inUse} in use
                        {stats.attention > 0 && <>, <span className="font-semibold text-warning-text">{stats.attention} to repair</span></>}
                    </p>
                )}
            >
                {filteredEquipment.length === 0 ? (
                    <EmptyState
                        title={equipment.length === 0 ? 'No equipment recorded yet' : 'No equipment matches'}
                        description={equipment.length === 0
                            ? canAddEquipment ? 'Add the first item to start the inventory.' : 'Items appear here once Echo adds them.'
                            : 'Try another type, status or search.'}
                        action={equipment.length > 0 && (
                            <Button variant="outline" onClick={() => { setSearchQuery(''); setFilterStatus('all'); setActiveTab('all') }}>Show everything</Button>
                        )}
                    />
                ) : (
                    <Rows>
                        {filteredEquipment.map((item) => {
                            const status = STATUS_CONFIG[item.status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.available
                            const type = EQUIPMENT_TYPES.find(option => option.value === item.type)?.label ?? 'Other'
                            const where = [item.location, item.programs?.name].filter(Boolean).join(', ')
                            const editable = canEditItem(item)
                            return (
                                <PanelRow key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                                    <div className="min-w-0 flex-[1_1_15rem]">
                                        <h3 className="break-words text-row">
                                            {item.name}
                                            <span className="font-normal tabular-nums text-muted-foreground"> × {item.quantity}</span>
                                        </h3>
                                        <p className="mt-0.5 break-words text-[0.875rem] leading-[1.25rem] text-muted-foreground">
                                            {type}{item.subtype && `, ${item.subtype}`}{item.serial_number && `. Serial ${item.serial_number}`}
                                        </p>
                                        {where && <p className="break-words text-[0.875rem] leading-[1.25rem] text-muted-foreground">{where}</p>}
                                        {editable && needsRepair(item.status) && <WarningText className="mt-1">Needs repair</WarningText>}
                                    </div>
                                    {editable ? (
                                        <div className="flex w-full items-center gap-1.5 sm:w-auto">
                                            <Select value={item.status} onValueChange={(value) => handleStatusChange(item.id, value)}>
                                                <SelectTrigger className="min-w-0 flex-1 sm:w-[10rem] sm:flex-none" aria-label={`Status of ${item.name}`}>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                                                        <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <DropdownMenu>
                                                <DropdownMenuTrigger asChild>
                                                    <Button type="button" variant="ghost" size="icon" aria-label={`More for ${item.name}`}><Ellipsis aria-hidden="true" /></Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem aria-label={`Edit ${item.name}`} onSelect={() => handleEdit(item)}>
                                                        <Pencil aria-hidden="true" />Edit
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem aria-label={`Delete ${item.name}`} className="text-destructive-text" onSelect={() => { void handleDelete(item) }}>
                                                        <Trash2 aria-hidden="true" />Delete
                                                    </DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </div>
                                    ) : needsRepair(item.status)
                                        ? <WarningText>{status.label}</WarningText>
                                        : <Badge variant={item.status === 'available' ? 'success' : 'secondary'}>{status.label}</Badge>}
                                </PanelRow>
                            )
                        })}
                    </Rows>
                )}
            </Section>
            </>
            )}
            </TabsContent>

            {canSeeWork && (
                <>
                    <TabsContent value="tasks" className="mt-0">
                        <UnitTasks unitSlug="echo" />
                    </TabsContent>
                    <TabsContent value="team" className="mt-0">
                        <UnitProgrammeTeam unitSlug="echo" />
                    </TabsContent>
                </>
            )}

            {/* Create/Edit Dialog */}
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={formChanged}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{editing ? 'Edit equipment' : 'Add equipment'}</DialogTitle>
                        <DialogDescription>
                            {editing ? 'The change shows for everyone in the inventory.' : 'It joins the Echo inventory.'}
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                        <div className="grid gap-4 md:grid-cols-2">
                            <Field label="Name" required className="md:col-span-2">
                                {(control) => (
                                    <Input
                                        {...control}
                                        required
                                        placeholder="For example Shure SM58 Microphone"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="Type" required>
                                {(control) => (
                                    <Select value={formData.type} onValueChange={(value) => setFormData({ ...formData, type: value })}>
                                        <SelectTrigger {...control}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {EQUIPMENT_TYPES.map((type) => (
                                                <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>

                            <Field label="Subtype">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="For example Wireless, Handheld"
                                        value={formData.subtype}
                                        onChange={(e) => setFormData({ ...formData, subtype: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="Quantity">
                                {(control) => (
                                    <Input
                                        {...control}
                                        type="number"
                                        min="1"
                                        value={formData.quantity}
                                        onChange={(e) => setFormData({ ...formData, quantity: parseInt(e.target.value) || 1 })}
                                    />
                                )}
                            </Field>

                            <Field label="Status">
                                {(control) => (
                                    <Select value={formData.status} onValueChange={(value) => setFormData({ ...formData, status: value })}>
                                        <SelectTrigger {...control}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                                                <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>

                            <Field label="Programme">
                                {(control) => (
                                    <Select
                                        value={formData.program_id || (canManage ? 'unassigned' : '')}
                                        onValueChange={(value) => setFormData({ ...formData, program_id: value === 'unassigned' ? '' : value })}
                                    >
                                        <SelectTrigger {...control}>
                                            <SelectValue placeholder="Choose a programme" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {canManage && <SelectItem value="unassigned">No programme</SelectItem>}
                                            {(canManage ? programs : workablePrograms).map((program) => (
                                                <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>

                            <Field label="Serial number">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="For example SN-12345"
                                        value={formData.serial_number}
                                        onChange={(e) => setFormData({ ...formData, serial_number: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="Storage location" className="md:col-span-2">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="For example Sound Room, Cabinet A"
                                        value={formData.location}
                                        onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="More information" className="md:col-span-2">
                                {(control) => (
                                    <Textarea
                                        {...control}
                                        placeholder="Anything the next officer should know"
                                        value={formData.additional_info}
                                        onChange={(e) => setFormData({ ...formData, additional_info: e.target.value })}
                                        rows={3}
                                    />
                                )}
                            </Field>
                        </div>

                        <DialogFooter>
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" size="lg" pending={saving}>
                                {editing ? 'Save equipment' : 'Add equipment'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </Tabs>
    )
}
