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
import { ShieldCheck, Search, Plus, Edit, Trash2, User, X, RotateCw } from "lucide-react"
import { ListState } from "@/components/ui/list-state"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import Image from "next/image"

const BLANK_ACCESS = {
    full_name: '',
    title: '',
    access_level: 'standard',
    notes: '',
    organization: '',
    contact_info: '',
    photo_url: '',
}
const levelLabel = (level: string | null | undefined) => level === 'vvip' ? 'VVIP' : level === 'vip' ? 'VIP' : 'Standard'

// Defaults to false so a caller that omits it gets read-only, not an open door.
export default function VIPManagementPanel({ canManage: legacyCanManage = false, theatreId = null }: { canManage?: boolean; theatreId?: string | null }) {
    const supabase = createClient()
    const confirm = useConfirm()
    const queryClient = useQueryClient()
    const canManage = legacyCanManage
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

    const effectiveProgramId = selectedProgramId || programs.find((program: any) => program.status === 'active')?.id || programs[0]?.id || ''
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
                .select('id, full_name, title, access_level, notes, organization, contact_info, photo_url, program_id, theatre_id')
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
    const filteredVips = useMemo(() => {
        const query = searchQuery.trim().toLocaleLowerCase()
        if (!query) return vips
        return vips.filter((vip: any) =>
            vip.full_name?.toLocaleLowerCase().includes(query) ||
            vip.title?.toLocaleLowerCase().includes(query) ||
            vip.organization?.toLocaleLowerCase().includes(query)
        )
    }, [searchQuery, vips])
    const reloadVIPs = () => queryClient.invalidateQueries({ queryKey: ['victor', 'vip-access', effectiveProgramId, theatreId] })

    const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!canManage) {
            toast.error('Only the Victor head or leadership can upload VIP photos.')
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
            toast.error('Only the Victor head or leadership can create or edit senior-minister access.')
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
            toast.error('Only the Victor head or leadership can edit senior-minister access.')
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
            photo_url: vip.photo_url || ''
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
            toast.error('Only Victor Oscar and leadership can remove a senior minister.')
            return
        }
        if (!await confirm({ title: `Remove ${vip.full_name}?`, message: 'They will no longer be on the access list for this programme. This cannot be undone.', confirmText: 'Remove', variant: 'destructive' })) return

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
            toast.error('Only the Victor head or leadership can add senior ministers.')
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
            <Card>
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
            </Card>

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
                            {canManage && <Button onClick={openAddDialog}>
                                <Plus className="mr-2 h-4 w-4" />
                                Add VIP
                            </Button>}
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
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
                                        {searchQuery ? 'Nobody on this list matches your search.' : 'Nobody is on the access list for this programme and theatre yet.'}
                                    </p>
                                    {!searchQuery && canManage && (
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
                                        className="flex min-w-0 flex-col justify-between rounded-lg border bg-card p-4 transition-colors hover:border-primary/30 hover:bg-accent/40"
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
                                                <Badge variant={getAccessLevelColor(vip.access_level)} className="my-1 text-caption">
                                                    {levelLabel(vip.access_level)}
                                                </Badge>
                                                {vip.title && (
                                                    <p className="text-sm text-muted-foreground truncate">{vip.title}</p>
                                                )}
                                                {vip.organization && (
                                                    <p className="text-caption text-muted-foreground truncate mt-1">
                                                        {vip.organization}
                                                    </p>
                                                )}
                                            </div>
                                        </button>

                                        {/* Action Buttons */}
                                        {canManage && <div className="mt-3 flex gap-2 border-t pt-3">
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
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}

            {/* Detail View Dialog */}
            <Dialog open={detailDialogOpen} onOpenChange={setDetailDialogOpen}>
                <DialogContent className="sm:max-w-[600px]">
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
                                    </div>
                                </div>

                                <div className="grid gap-3">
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
                                    <p className="text-caption text-muted-foreground mt-1">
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
        </div>
    )
}
