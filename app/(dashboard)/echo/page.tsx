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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from "@/lib/save-check"
import { isOpenProgramme, useProgrammes } from "@/lib/use-programmes"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ErrorState } from "@/components/ui/error-state"
import {
    Volume2,
    Plus,
    Edit,
    Trash2,
    Mic,
    Monitor,
    Camera,
    Lightbulb,
    Cable,
    Package,
    CheckCircle,
    AlertTriangle,
    Wrench,
    XCircle,
    RefreshCw,
    Search,
    ClipboardCheck,
    ClipboardList,
    UsersRound
} from "lucide-react"
import { defaultFirst } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

// Equipment types with icons
const EQUIPMENT_TYPES = [
    { value: 'sound', label: 'Sound Equipment', short: 'Sound', icon: Volume2 },
    { value: 'microphone', label: 'Microphones', short: 'Mics', icon: Mic },
    { value: 'presentation', label: 'Presentation', short: 'Screens', icon: Monitor },
    { value: 'camera', label: 'Cameras', short: 'Cameras', icon: Camera },
    { value: 'lighting', label: 'Lighting', short: 'Lights', icon: Lightbulb },
    { value: 'cables', label: 'Cables & Accessories', short: 'Cables', icon: Cable },
    { value: 'other', label: 'Other', short: 'Other', icon: Package },
]

const STATUS_CONFIG = {
    available: { label: 'Available', className: 'border-success/30 bg-success/10 text-success', icon: CheckCircle },
    in_use: { label: 'In Use', className: 'border-info/30 bg-info/10 text-info', icon: RefreshCw },
    maintenance: { label: 'Maintenance', className: 'border-warning/40 bg-warning/10 text-warning', icon: Wrench },
    damaged: { label: 'Damaged', className: 'border-destructive/30 bg-destructive/10 text-destructive', icon: AlertTriangle },
    retired: { label: 'Retired', className: 'border-border bg-muted text-muted-foreground', icon: XCircle },
}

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
        <div className="space-y-6" aria-busy="true" aria-label="Loading Echo">
            <div className="h-8 w-48 rounded-md skeleton" />
            <div className="h-96 rounded-lg skeleton" />
        </div>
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
    const appDefaultProgramme = useDefaultProgrammeId()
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
            const start = { ...EMPTY_FORM, program_id: defaultFirst(workablePrograms, appDefaultProgramme)[0].id }
            setFormData(start)
            setOpenedWith(start)
        }
        setDialogOpen(true)
    }

    const getTypeIcon = (type: string) => {
        const found = EQUIPMENT_TYPES.find(t => t.value === type)
        return found ? found.icon : Package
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
        attention: equipment.filter(e => e.status === 'maintenance' || e.status === 'damaged').length,
    }

    // Until the programmes and Echo access are known, the page cannot tell which
    // tab to open on. Only the first time: a later read must not take the page
    // away from under a half-filled check or form.
    const ready = !(loading || programmesLoading || echoUnit.isLoading || echoWork.isLoading)
    if (ready && !opened) setOpened(true)
    if (!ready && !opened) {
        return (
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <div className="h-8 w-48 rounded-md skeleton" />
                        <div className="mt-2 h-4 w-72 rounded-md skeleton" />
                    </div>
                    <div className="h-10 w-32 rounded-md skeleton" />
                </div>
                <div className="grid gap-4 md:grid-cols-4">
                    {[...Array(4)].map((_, i) => (
                        <div key={i} className="h-24 rounded-lg skeleton" />
                    ))}
                </div>
                <div className="h-96 rounded-lg skeleton" />
            </div>
        )
    }

    return (
        <div className="space-y-6 animate-fade-in">
            {/* Header */}
            <PageHeader
                icon={Volume2}
                title="Echo"
                description="Sound and multimedia for each programme: the pre-op check, Papa briefings and equipment."
                actions={canAddEquipment && (
                    <Button onClick={openCreateDialog}>
                        <Plus aria-hidden="true" />
                        Add Equipment
                    </Button>
                )}
            />

            {echoUnit.loadFailed && (
                <Card>
                    <ErrorState
                        title="Could not check your Echo access"
                        description="Echo controls stay hidden until your unit access loads."
                        onRetry={() => { void queryClient.invalidateQueries({ queryKey: ['unit-access'] }) }}
                    />
                </Card>
            )}

            <Tabs value={pageTab} onValueChange={selectPageTab} className="space-y-6">
            {pageTabs.length > 1 && (
                <TabsList className={cn("grid h-auto w-full max-w-2xl grid-cols-2 gap-1 p-1", pageTabs.length > 2 && "sm:grid-cols-4")} aria-label="Echo sections">
                    {canLogEoCheck && <TabsTrigger value="preop" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Pre-op</TabsTrigger>}
                    <TabsTrigger value="equipment" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Equipment</TabsTrigger>
                    {canSeeWork && (
                        <>
                            <TabsTrigger value="tasks" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><ClipboardList className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Tasks</TabsTrigger>
                            <TabsTrigger value="team" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><UsersRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Programme team</TabsTrigger>
                        </>
                    )}
                </TabsList>
            )}

            {canLogEoCheck && (
                // Kept while another tab is open, or a look at the inventory
                // would clear the ticks made so far.
                <TabsContent value="preop" forceMount className="space-y-6 data-[state=inactive]:hidden">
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

            <TabsContent value="equipment" className="space-y-6">
            {echoUnit.isMember && !canManage && !echoWork.isLoading && workablePrograms.length === 0 && (
                <p className="text-xs text-muted-foreground">
                    Equipment is read only for you. To update it, you need to be active on a programme and added to its Echo team by your Echo head.
                </p>
            )}

            {loadFailed && equipment.length === 0 ? (
                <Card>
                    <ErrorState
                        title="Could not load equipment"
                        onRetry={retryLoad}
                        retrying={retrying}
                    />
                </Card>
            ) : (
            <>
            {/* Stats Cards */}
            <StatGrid>
                <StatCard label="Total Equipment" value={stats.total} />
                <StatCard label="Available" value={stats.available} tone="success" />
                <StatCard label="In Use" value={stats.inUse} tone="info" />
                <StatCard label="Needs repair" value={stats.attention} tone="warning" />
            </StatGrid>

            {/* Filters */}
            <Card>
                <CardContent className="pt-6">
                    <div className="flex flex-col sm:flex-row gap-4">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Search equipment"
                                aria-label="Search equipment by name, serial number or location"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="pl-9"
                            />
                        </div>
                        <Select value={filterStatus} onValueChange={setFilterStatus}>
                            <SelectTrigger className="w-full sm:w-[180px]" aria-label="Filter by status">
                                <SelectValue placeholder="Filter by status" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Statuses</SelectItem>
                                {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                                    <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </CardContent>
            </Card>

            {/* Equipment Tabs */}
            <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="flex flex-wrap h-auto gap-1">
                    <TabsTrigger value="all">All</TabsTrigger>
                    {EQUIPMENT_TYPES.map((type) => (
                        <TabsTrigger key={type.value} value={type.value} className="gap-1" aria-label={type.label}>
                            <type.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span className="sm:hidden">{type.short}</span>
                            <span className="hidden sm:inline">{type.label}</span>
                        </TabsTrigger>
                    ))}
                </TabsList>

                <TabsContent value={activeTab} className="mt-4">
                    {filteredEquipment.length === 0 ? (
                        <Card>
                            <EmptyState
                                icon={Package}
                                title={equipment.length === 0 ? 'No equipment recorded yet' : 'No equipment matches'}
                                description={equipment.length === 0
                                    ? canAddEquipment ? 'Add the first item to start the inventory.' : 'Items appear here once Echo adds them.'
                                    : 'Try another type, status or search.'}
                            />
                        </Card>
                    ) : (
                        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                            {filteredEquipment.map((item) => {
                                const TypeIcon = getTypeIcon(item.type)
                                const statusConfig = STATUS_CONFIG[item.status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.available
                                const StatusIcon = statusConfig.icon

                                return (
                                    <Card key={item.id} className="hover:shadow-lg transition-all hover:-translate-y-0.5">
                                        <CardHeader className="pb-2">
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                                    <div className="shrink-0 p-2 rounded-md bg-primary/10">
                                                        <TypeIcon className="h-5 w-5 text-primary" aria-hidden="true" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <CardTitle className="text-base break-words">{item.name}</CardTitle>
                                                        {item.subtype && (
                                                            <CardDescription className="text-xs break-words">{item.subtype}</CardDescription>
                                                        )}
                                                    </div>
                                                </div>
                                                <Badge variant="outline" className={cn(statusConfig.className, 'shrink-0')}>
                                                    <StatusIcon className="h-3 w-3 mr-1" aria-hidden="true" />
                                                    {statusConfig.label}
                                                </Badge>
                                            </div>
                                        </CardHeader>
                                        <CardContent className="space-y-3">
                                            <div className="grid grid-cols-2 gap-2 text-sm">
                                                <div>
                                                    <span className="text-muted-foreground">Quantity:</span>
                                                    <span className="ml-1 font-medium">{item.quantity}</span>
                                                </div>
                                                {item.location && (
                                                    <div>
                                                        <span className="text-muted-foreground">Location:</span>
                                                        <span className="ml-1 font-medium">{item.location}</span>
                                                    </div>
                                                )}
                                                {item.serial_number && (
                                                    <div className="col-span-2">
                                                        <span className="text-muted-foreground">S/N:</span>
                                                        <span className="ml-1 font-mono text-xs">{item.serial_number}</span>
                                                    </div>
                                                )}
                                                {item.programs && (
                                                    <div className="col-span-2">
                                                        <Badge variant="outline" className="text-xs">
                                                            {item.programs.name}
                                                        </Badge>
                                                    </div>
                                                )}
                                            </div>

                                            {canEditItem(item) && (
                                                <div className="flex gap-2 pt-2 border-t">
                                                    <Select
                                                        value={item.status}
                                                        onValueChange={(value) => handleStatusChange(item.id, value)}
                                                    >
                                                        <SelectTrigger className="flex-1 h-11 sm:h-8 text-xs" aria-label={`Status of ${item.name}`}>
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                                                                <SelectItem key={key} value={key}>{config.label}</SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    <Button aria-label={`Edit ${item.name}`}
                                                        variant="outline"
                                                        size="icon"
                                                        className="h-11 w-11 sm:h-8 sm:w-8"
                                                        onClick={() => handleEdit(item)}
                                                    >
                                                        <Edit className="h-3 w-3" />
                                                    </Button>
                                                    <Button aria-label={`Delete ${item.name}`}
                                                        variant="outline"
                                                        size="icon"
                                                        className="h-11 w-11 sm:h-8 sm:w-8 text-destructive hover:text-destructive"
                                                        onClick={() => handleDelete(item)}
                                                    >
                                                        <Trash2 className="h-3 w-3" />
                                                    </Button>
                                                </div>
                                            )}
                                        </CardContent>
                                    </Card>
                                )
                            })}
                        </div>
                    )}
                </TabsContent>
            </Tabs>
            </>
            )}
            </TabsContent>

            {canSeeWork && (
                <>
                    <TabsContent value="tasks" className="space-y-6">
                        <UnitTasks unitSlug="echo" />
                    </TabsContent>
                    <TabsContent value="team" className="space-y-6">
                        <UnitProgrammeTeam unitSlug="echo" />
                    </TabsContent>
                </>
            )}
            </Tabs>

            {/* Create/Edit Dialog */}
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={formChanged}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{editing ? 'Edit Equipment' : 'Add Equipment'}</DialogTitle>
                        <DialogDescription>
                            {editing ? 'Update equipment details' : 'Add new equipment to the inventory'}
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="grid gap-4 md:grid-cols-2">
                            <Field label="Name" required className="md:col-span-2">
                                {(control) => (
                                    <Input
                                        {...control}
                                        required
                                        placeholder="e.g., Shure SM58 Microphone"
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
                                                <SelectItem key={type.value} value={type.value}>
                                                    <div className="flex items-center gap-2">
                                                        <type.icon className="h-4 w-4" />
                                                        {type.label}
                                                    </div>
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>

                            <Field label="Subtype">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="e.g., Wireless, Handheld"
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

                            <Field label="Serial Number">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="e.g., SN-12345"
                                        value={formData.serial_number}
                                        onChange={(e) => setFormData({ ...formData, serial_number: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="Storage Location" className="md:col-span-2">
                                {(control) => (
                                    <Input
                                        {...control}
                                        placeholder="e.g., Sound Room, Cabinet A"
                                        value={formData.location}
                                        onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                                    />
                                )}
                            </Field>

                            <Field label="Additional Information" className="md:col-span-2">
                                {(control) => (
                                    <Textarea
                                        {...control}
                                        placeholder="Any additional details, notes, or specifications..."
                                        value={formData.additional_info}
                                        onChange={(e) => setFormData({ ...formData, additional_info: e.target.value })}
                                        rows={3}
                                    />
                                )}
                            </Field>
                        </div>

                        <DialogFooter>
                            <DialogClose>Cancel</DialogClose>
                            <Button type="submit" pending={saving}>
                                {editing ? 'Update' : 'Add'} Equipment
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    )
}
