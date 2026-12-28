"use client"

import { useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { uploadErrorForUser } from '@/lib/headshot-image'
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from '@/lib/photo-upload'
import { PHOTO_INPUT_ACCEPT } from '@/lib/security/upload-validation'
import { Pencil, Plus, Trash2 } from "lucide-react"
import { Fact, Facts, Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { ListState } from "@/components/ui/list-state"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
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

const initials = (name: string | null | undefined) => (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('') || '?'

function Photo({ src, name, size }: { src: string | null | undefined; name: string; size: 'row' | 'large' }) {
    return (
        <Avatar className={size === 'large' ? 'h-24 w-24' : 'h-12 w-12'}>
            {src
                ? <Image src={src} alt="" fill sizes={size === 'large' ? '96px' : '48px'} className="object-cover" />
                : <AvatarFallback className={size === 'large' ? 'text-title-lg' : undefined} aria-hidden="true">{initials(name)}</AvatarFallback>}
        </Avatar>
    )
}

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

    const countOf = (level: string) => vips.filter((vip: any) => (vip.access_level || 'standard') === level).length
    const levelCounts = (['vvip', 'vip', 'standard'] as const).filter(level => countOf(level) > 0).map(level => `${countOf(level)} ${level === 'standard' ? 'standard' : levelLabel(level)}`).join(', ')
    const change = (name: keyof typeof BLANK_ACCESS) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setFormData({ ...formData, [name]: e.target.value })

    return (
        <div className="space-y-5">
            <Toolbar className="gap-x-2">
                <Select value={effectiveProgramId} onValueChange={setSelectedProgramId}>
                    <SelectTrigger id="vip-program" aria-label="Programme" className="w-full bg-card sm:w-72">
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
                {effectiveProgramId && vips.length > 0 && (
                    <SearchField label="Search the access list" placeholder="Name, title or organisation" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                )}
                {effectiveProgramId && canManage && <Button onClick={openAddDialog} className="ml-auto"><Plus aria-hidden="true" />Add VIP</Button>}
            </Toolbar>

            {programsError && programs.length === 0 && <PanelNotice role="alert" onRetry={() => void refetchPrograms()}>The programmes could not be loaded.</PanelNotice>}
            {!programsLoading && !programsError && programs.length === 0 && <EmptyState title="No programmes yet" description="The access list is kept for each programme." />}

            {effectiveProgramId && (
                <Section
                    title="Access list"
                    count={loadedVips ? vips.length : null}
                    actions={levelCounts && <span className="text-caption tabular-nums text-muted-foreground">{levelCounts}</span>}
                >
                    <p className="-mt-1 mb-3 px-2 text-caption text-muted-foreground nav:px-0">
                        Badges, seats and arrivals are kept separately under Operations, in Guests and slides. A name added there does not appear here, so check both before turning anyone away.
                    </p>
                    <ListState
                        query={{ data: loadedVips, isError: vipsError, fetchStatus: vipsFetchStatus, refetch: refetchVIPs }}
                        isEmpty={filteredVips.length === 0}
                        errorTitle="The access list could not be loaded"
                        empty={searchQuery
                            ? <EmptyState title="Nobody matches your search" description="Check the spelling, or look under Operations, in Guests and slides." action={<Button variant="outline" onClick={() => setSearchQuery("")}>Clear search</Button>} />
                            : <EmptyState title="Nobody is on this list yet" description={canManage ? 'Add the senior ministers and guests allowed in for this programme.' : 'The Victor head adds the people allowed in for this programme.'} />}
                    >
                        <Rows aria-label="Access list">
                            {filteredVips.map((vip) => (
                                <PanelRow key={vip.id} className="flex items-center px-0">
                                    <button
                                        type="button"
                                        className="flex min-h-[68px] min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5 pr-2 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]"
                                        aria-label={`View access details for ${vip.full_name}`}
                                        onClick={() => handleViewDetails(vip)}
                                    >
                                        <Photo src={vip.photo_url} name={vip.full_name} size="row" />
                                        {/* The level goes under the name when there is no room beside it. */}
                                        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                                            <span className="min-w-0 flex-[1_1_9rem]">
                                                <span className="text-row line-clamp-2 break-words font-semibold">{vip.full_name}</span>
                                                {(vip.title || vip.organization) && <span className="mt-0.5 block break-words text-caption text-muted-foreground">{[vip.title, vip.organization].filter(Boolean).join(', ')}</span>}
                                            </span>
                                            <span className="shrink-0 text-caption font-semibold">{levelLabel(vip.access_level)}</span>
                                        </span>
                                    </button>
                                    {canManage && (
                                        <span className="flex shrink-0 pr-1.5">
                                            <Button variant="ghost" size="icon" aria-label={`Edit access for ${vip.full_name}`} onClick={() => handleEdit(vip)}><Pencil aria-hidden="true" /></Button>
                                            <Button variant="ghost" size="icon" aria-label={`Remove access for ${vip.full_name}`} onClick={() => void handleDelete(vip)}><Trash2 aria-hidden="true" /></Button>
                                        </span>
                                    )}
                                </PanelRow>
                            ))}
                        </Rows>
                    </ListState>
                </Section>
            )}

            {/* Detail View Dialog */}
            <Dialog open={detailDialogOpen} onOpenChange={setDetailDialogOpen}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{selectedVIP?.full_name ?? 'Access details'}</DialogTitle>
                        <DialogDescription>{levelLabel(selectedVIP?.access_level)} access</DialogDescription>
                    </DialogHeader>
                    {selectedVIP && (
                        <div className="mt-4 space-y-4">
                            {selectedVIP.photo_url && <Photo src={selectedVIP.photo_url} name={selectedVIP.full_name} size="large" />}
                            <Facts>
                                {selectedVIP.title && <Fact name="Title or position">{selectedVIP.title}</Fact>}
                                {selectedVIP.organization && <Fact name="Organisation">{selectedVIP.organization}</Fact>}
                                {selectedVIP.contact_info && <Fact name="Contact">{selectedVIP.contact_info}</Fact>}
                                {selectedVIP.notes && <Fact name="Notes"><span className="whitespace-pre-wrap font-normal">{selectedVIP.notes}</span></Fact>}
                            </Facts>
                            {!selectedVIP.title && !selectedVIP.organization && !selectedVIP.contact_info && !selectedVIP.notes && <p className="text-body text-muted-foreground">Nothing else is recorded.</p>}
                            <DialogFooter>
                                <DialogClose size="lg">Close</DialogClose>
                                {canManage && <Button size="lg" variant="dark" onClick={() => { setDetailDialogOpen(false); handleEdit(selectedVIP) }}>Edit</Button>}
                            </DialogFooter>
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            {/* Add/Edit Dialog */}
            <Dialog open={addDialogOpen} onOpenChange={(open) => canManage && setAddDialogOpen(open)} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
                <DialogContent className="max-w-xl">
                    <DialogHeader>
                        <DialogTitle>{editingVIP ? 'Edit access' : 'Add VIP'}</DialogTitle>
                        <DialogDescription>
                            {editingVIP ? 'Change what the access list says about this person.' : 'Add a senior minister or guest to the access list for this programme.'}
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field id="full_name" label="Full name" required>
                                {control => <Input {...control} required value={formData.full_name} onChange={change('full_name')} />}
                            </Field>
                            <Field id="title" label="Title or position">
                                {control => <Input {...control} value={formData.title} onChange={change('title')} placeholder="Bishop" />}
                            </Field>
                            <Field id="organization" label="Organisation">
                                {control => <Input {...control} value={formData.organization} onChange={change('organization')} />}
                            </Field>
                            <Field id="access_level" label="Access level" required>
                                {control => (
                                    <Select value={formData.access_level} onValueChange={(value) => setFormData({ ...formData, access_level: value })}>
                                        <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="standard">Standard</SelectItem>
                                            <SelectItem value="vip">VIP</SelectItem>
                                            <SelectItem value="vvip">VVIP</SelectItem>
                                        </SelectContent>
                                    </Select>
                                )}
                            </Field>
                        </div>
                        <Field id="contact_info" label="Contact">
                            {control => <Input {...control} value={formData.contact_info} onChange={change('contact_info')} placeholder="Phone or email" />}
                        </Field>
                        <Field id="notes" label="Notes">
                            {control => <Textarea {...control} value={formData.notes} onChange={change('notes')} placeholder="Anything the officers at the door should know" rows={3} />}
                        </Field>
                        <div className="flex items-start gap-3">
                            <Photo src={formData.photo_url} name={formData.full_name} size="row" />
                            <div className="min-w-0 flex-1 space-y-2">
                                <Field id="vip-photo" label="Photo" hint="Any phone photo works; it is resized before upload.">
                                    {control => <Input {...control} type="file" accept={PHOTO_INPUT_ACCEPT} onChange={handlePhotoUpload} disabled={uploading} />}
                                </Field>
                                {formData.photo_url && <Button type="button" variant="outline" onClick={() => setFormData({ ...formData, photo_url: '' })}>Remove photo</Button>}
                            </div>
                        </div>
                        <DialogFooter>
                            <DialogClose size="lg">Cancel</DialogClose>
                            <Button type="submit" size="lg" pending={saving || uploading}>
                                {uploading ? 'Uploading photo…' : saving ? 'Saving…' : editingVIP ? 'Save access' : 'Add VIP'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    )
}
