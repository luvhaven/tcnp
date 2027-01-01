"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { Suspense, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"
import dynamic from "next/dynamic"
import { useSearchParams } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import PapaBriefingsSection from "@/components/papas/PapaBriefingsSection"
import AOArrivalTimeline from "@/components/eagles/AOArrivalTimeline"
import FlightSearch from "@/components/eagles/FlightSearch"
import PapaFlightMonitor from "@/components/aviation/PapaFlightMonitor"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { PageHood } from "@/components/route/PageHood"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { Skeleton } from "@/components/ui/skeleton"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from "@/lib/save-check"
import { useProgrammeRunning } from "@/components/units/useProgrammeRunning"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, isUnitWorkTab } from "@/components/units/unit-work-tabs"

// Leaflet needs a browser, and only the tracking tab has a map.
const CommandFlightMap = dynamic(() => import("@/components/aviation/CommandFlightMap"), {
    ssr: false,
    loading: () => <Skeleton className="h-[26.25rem] w-full rounded-xl" />,
})

type AlphaTab = 'squares' | 'tracking' | 'timeline' | 'tasks' | 'team'

/** The tab named in the address bar, when this officer can open it. */
function resolveAlphaTab(requested: string | null | undefined, canSeeTimeline: boolean, canSeeWork = false, landing: AlphaTab = 'squares'): AlphaTab {
    if (requested === 'squares') return 'squares'
    if (requested === 'tracking') return 'tracking'
    if (requested === 'timeline' && canSeeTimeline) return 'timeline'
    if (isUnitWorkTab(requested, canSeeWork)) return requested
    return landing
}

/**
 * Briefing config from the officer's Alpha level, not their role or Oscar:
 * the head and Sub-Team Leads (and platform admins) get the editable config,
 * other Alpha members the read-only one, everyone else none.
 */
function alphaBriefingRole(access: { canCoordinate: boolean; isMember: boolean }): string | null {
    if (access.canCoordinate) return 'head_alpha_oscar'
    if (access.isMember) return 'alpha_oscar'
    return null
}

/** Keeps a view setting in the address bar without a navigation. */
function writeAddress(values: Record<string, string | null>) {
    const url = new URL(window.location.href)
    for (const [name, value] of Object.entries(values)) {
        if (value) url.searchParams.set(name, value)
        else url.searchParams.delete(name)
    }
    window.history.replaceState(null, "", url)
}

export default function EaglesPage() {
    // useSearchParams needs a Suspense boundary so the page can still prerender.
    return (
        <Suspense fallback={<AlphaSkeleton />}>
            <AlphaContent />
        </Suspense>
    )
}

const ALPHA_LINE = "Airports, arrivals and flights"

function AlphaSkeleton() {
    return (
        <>
            <PageHood title="Alpha" description={ALPHA_LINE} />
            <div className="space-y-4" role="status" aria-label="Loading Alpha">
                <Skeleton className="h-11 w-full max-w-md" />
                <Skeleton className="h-40 w-full rounded-xl" />
            </div>
        </>
    )
}

function AlphaContent() {
    const params = useSearchParams()
    const queryClient = useQueryClient()
    const alpha = useUnitAccess('alpha')
    const command = useUnitAccess('command')
    // Matches the timeline read policy: admin/Command, Alpha or Command members.
    const canSeeTimeline = alpha.isMember || alpha.isCommand || command.isMember
    // Eagle Squares RLS: is_admin() OR can_manage_unit('alpha').
    const canManageSquares = alpha.canManage || alpha.isCommand
    // Tasks and Programme team: Alpha members and Command (the components decide who edits).
    const canSeeWork = canSeeUnitWork(alpha)
    const briefingRole = alphaBriefingRole(alpha)

    // The address bar leads: a notification tap or back/forward that changes
    // ?tab= while the page stays mounted moves the tab with it. A tab click
    // is shown at once and written back with replaceState.
    const addressTab = params.get('tab')
    const [requestedTab, setRequestedTab] = useState<string | null>(addressTab)
    const [seenAddressTab, setSeenAddressTab] = useState<string | null>(addressTab)
    if (seenAddressTab !== addressTab) {
        setSeenAddressTab(addressTab)
        setRequestedTab(addressTab)
    }
    // While a programme runs, Alpha members open on the arrivals and what is
    // overdue on them. Everyone else, and quiet days, open on the airports.
    const running = useProgrammeRunning()
    const landing: AlphaTab = alpha.isMember && running ? 'timeline' : 'squares'
    const choosingLanding = !requestedTab && (alpha.isLoading || (alpha.isMember && running === null))
    const tab = resolveAlphaTab(requestedTab, canSeeTimeline, canSeeWork, landing)
    const selectTab = (next: string) => {
        setRequestedTab(next)
        // The tab the page opens on needs no address, once it is known.
        writeAddress({ tab: next === landing && !choosingLanding ? null : next })
    }

    const squares = useRef<SquaresHandle>(null)
    const canAddHere = canManageSquares && !choosingLanding && tab === 'squares'
    const addAirport = () => squares.current?.add()

    return (
        <Tabs value={choosingLanding ? '' : tab} onValueChange={selectTab} className="space-y-6">
            <PageHood
                title="Alpha"
                description={ALPHA_LINE}
                actions={canAddHere && <Button onClick={addAirport}><Plus aria-hidden="true" />Add airport</Button>}
                quick={canAddHere && <Button size="icon" aria-label="Add airport" onClick={addAirport}><Plus aria-hidden="true" /></Button>}
                tabs={(
                    <HoodTabsList aria-label="Alpha sections">
                        <HoodTab value="squares">Eagle Squares</HoodTab>
                        <HoodTab value="tracking">Flight Tracking</HoodTab>
                        {canSeeTimeline && <HoodTab value="timeline">Arrival Timeline</HoodTab>}
                        {canSeeWork && (
                            <>
                                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                                <TabsTrigger value="team">Programme team</TabsTrigger>
                            </>
                        )}
                    </HoodTabsList>
                )}
            />

            {(alpha.loadFailed || command.loadFailed) && (
                <PanelNotice role="alert" onRetry={() => { void queryClient.invalidateQueries({ queryKey: ['unit-access'] }) }}>
                    Your unit access could not be checked. Alpha controls stay hidden until it loads.
                </PanelNotice>
            )}

            {choosingLanding && <Skeleton className="h-40 w-full rounded-xl" />}

            <TabsContent value="squares" className="mt-0">
                <ManageSquares ref={squares} canManage={canManageSquares} />
            </TabsContent>

            <TabsContent value="tracking" className="mt-0 space-y-6">
                <CommandFlightMap />
                <FlightSearch />
                <PapaFlightMonitor
                    title="Alpha Papa flight watch"
                    description="Live tracking for Papa arrivals, matched by flight number. Schedule estimates are never presented as confirmed live positions."
                />
            </TabsContent>

            {canSeeTimeline && (
                <TabsContent value="timeline" className="mt-0">
                    <AOArrivalTimeline
                        access={{
                            loadFailed: alpha.loadFailed,
                            isMember: alpha.isMember,
                            isCommand: alpha.isCommand,
                            isCommandMember: command.isMember,
                            canCoordinate: alpha.canCoordinate,
                        }}
                        initialProgrammeId={params.get('programme')}
                        initialPapaId={params.get('papa')}
                        onSelectionChange={({ programme, papa }) => writeAddress({ programme, papa })}
                    />
                </TabsContent>
            )}

            {canSeeWork && (
                <>
                    <TabsContent value="tasks" className="mt-0">
                        <UnitTasks unitSlug="alpha" />
                    </TabsContent>
                    <TabsContent value="team" className="mt-0 space-y-6">
                        <UnitTeam unitSlug="alpha" />
                        <UnitProgrammeTeam unitSlug="alpha" />
                    </TabsContent>
                </>
            )}

            {/* Papa arrival briefings: read-only for Alpha members, editable for the head.
                They come after what is due, on every tab about the Papas and airports. */}
            {briefingRole && (choosingLanding || !isUnitWorkTab(tab, canSeeWork)) && <PapaBriefingsSection role={briefingRole} />}
        </Tabs>
    )
}

const BLANK_AIRPORT = { name: '', code: '', city: '', country: '', latitude: '', longitude: '', contact: '', notes: '' }

/** The phone number in "Mr Bello 0803 123 4567", if the contact has one. */
const phoneIn = (contact: string) => contact.match(/\+?\d[\d\s()-]{6,}\d/)?.[0].replace(/[^\d+]/g, '') ?? null

type SquaresHandle = { add: () => void }

function ManageSquares({ canManage, ref }: { canManage: boolean; ref?: Ref<SquaresHandle> }) {
    const supabase = createClient()
    const confirm = useConfirm()
    const [airports, setAirports] = useState<any[]>([])
    const [loading, setLoading] = useState(true)
    const [loadFailed, setLoadFailed] = useState(false)
    const [retrying, setRetrying] = useState(false)
    const [dialogOpen, setDialogOpen] = useState(false)
    const [saving, setSaving] = useState(false)
    const [editing, setEditing] = useState<any>(null)
    const [formData, setFormData] = useState(BLANK_AIRPORT)
    const [openedForm, setOpenedForm] = useState(BLANK_AIRPORT)

    useEffect(() => {
        loadAirports()
    }, [])

    useReloadOnDeletion(['eagle_squares'], () => { void loadAirports() })

    const loadAirports = async () => {
        try {
            const { data, error } = await supabase
                .from('eagle_squares')
                .select('*')
                .order('name')

            if (error) throw error
            setAirports(data || [])
            setLoadFailed(false)
        } catch (error) {
            console.error('Error loading airports:', error)
            setLoadFailed(true)
            // The list keeps any airports already shown; only say so then,
            // since an empty list is replaced by the error panel below.
            if (airports.length > 0) toast.error('The airports could not be refreshed')
        } finally {
            setLoading(false)
        }
    }

    const retryLoad = async () => {
        setRetrying(true)
        await loadAirports()
        setRetrying(false)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        if (saving) return
        setSaving(true)
        try {
            const data = {
                ...formData,
                latitude: formData.latitude ? parseFloat(formData.latitude) : null,
                longitude: formData.longitude ? parseFloat(formData.longitude) : null,
            }

            if (editing) {
                await mustSave(supabase
                    .from('eagle_squares')
                    .update(data)
                    .eq('id', editing.id)
                    .select('id'))
                toast.success('Airport updated')
            } else {
                const { error } = await supabase
                    .from('eagle_squares')
                    .insert([data])

                if (error) throw error
                toast.success('Airport added')
            }

            setDialogOpen(false)
            setEditing(null)
            resetForm()
            loadAirports()
        } catch (error: any) {
            console.error('Error saving airport:', error)
            notifyError(error, 'The airport could not be saved')
        } finally {
            setSaving(false)
        }
    }

    const handleDelete = async (airport: any) => {
        if (!await confirm({ title: `Delete ${airport.name || 'this airport'}?`, message: 'It is removed for everyone. This cannot be undone.', confirmText: 'Delete airport', variant: 'destructive' })) return

        try {
            await mustSave(supabase
                .from('eagle_squares')
                .delete()
                .eq('id', airport.id)
                .select('id'))
            toast.success('Airport deleted')
            loadAirports()
        } catch (error: any) {
            console.error('Error deleting airport:', error)
            notifyError(error, 'The airport could not be deleted')
        }
    }

    const handleEdit = (airport: any) => {
        setEditing(airport)
        const opened = {
            name: airport.name || '',
            code: airport.code || '',
            city: airport.city || '',
            country: airport.country || '',
            latitude: airport.latitude?.toString() || '',
            longitude: airport.longitude?.toString() || '',
            contact: airport.contact || '',
            notes: airport.notes || ''
        }
        setFormData(opened)
        setOpenedForm(opened)
        setDialogOpen(true)
    }

    const resetForm = () => {
        setFormData(BLANK_AIRPORT)
        setOpenedForm(BLANK_AIRPORT)
    }

    // The button that adds an airport is in the hood, above this list.
    useImperativeHandle(ref, () => ({
        add() { resetForm(); setEditing(null); setDialogOpen(true) },
    }), [])

    const set = (name: keyof typeof BLANK_AIRPORT) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setFormData({ ...formData, [name]: event.target.value })

    return (
        <Section title="Eagle Squares" count={loading || (loadFailed && airports.length === 0) ? null : airports.length}>
            {loading ? (
                <div role="status" aria-label="Loading airports"><Skeleton className="h-48 w-full rounded-xl" /></div>
            ) : loadFailed && airports.length === 0 ? (
                <ErrorState
                    title="We couldn't load the airports"
                    onRetry={() => { void retryLoad() }}
                    retrying={retrying}
                />
            ) : airports.length === 0 ? (
                <EmptyState
                    title="No airports yet"
                    description={canManage ? 'Add the first one with the button at the top.' : 'Airports added by the Alpha team will appear here.'}
                />
            ) : (
                <Rows>
                    {airports.map((airport) => {
                        const phone = airport.contact ? phoneIn(airport.contact) : null
                        return (
                            <PanelRow key={airport.id} className="flex items-start gap-2 py-3 pr-1.5">
                                <div className="min-w-0 flex-1">
                                    <p className="break-words text-row">{airport.name}</p>
                                    <p className="mt-0.5 break-words text-caption text-muted-foreground">
                                        {[airport.code, airport.city, airport.country].filter(Boolean).join(', ')}
                                    </p>
                                    {airport.notes && <p className="mt-1 whitespace-pre-line break-words text-body">{airport.notes}</p>}
                                    <div className="flex flex-wrap items-center gap-x-5">
                                        {airport.contact && (phone ? (
                                            <a href={`tel:${phone}`} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 text-caption font-semibold underline underline-offset-4">
                                                <Phone className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
                                                <span className="min-w-0 break-words"><span className="sr-only">Call </span>{airport.contact}</span>
                                            </a>
                                        ) : <p className="py-1.5 text-caption text-muted-foreground">Contact: {airport.contact}</p>)}
                                        {airport.latitude != null && airport.longitude != null && (
                                            <a
                                                href={`https://www.google.com/maps/search/?api=1&query=${airport.latitude},${airport.longitude}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex min-h-11 items-center gap-1.5 text-caption font-semibold underline underline-offset-4"
                                            >
                                                <MapPin className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
                                                Open in Maps<span className="sr-only">: {airport.name}</span>
                                            </a>
                                        )}
                                    </div>
                                </div>
                                {canManage && (
                                    <div className="-my-1 flex shrink-0">
                                        <Button variant="ghost" size="icon" onClick={() => handleEdit(airport)} aria-label={`Edit ${airport.name || 'airport'}`}><Pencil aria-hidden="true" /></Button>
                                        <Button variant="ghost" size="icon" onClick={() => void handleDelete(airport)} aria-label={`Delete ${airport.name || 'airport'}`}><Trash2 aria-hidden="true" /></Button>
                                    </div>
                                )}
                            </PanelRow>
                        )
                    })}
                </Rows>
            )}

            <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
                <DialogContent className="max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{editing ? 'Edit airport' : 'Add an airport'}</DialogTitle>
                        <DialogDescription>
                            {editing ? 'What you change here shows on every arrival at it.' : 'It becomes an Eagle Square that arrivals can use.'}
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field id="name" label="Airport name" required>
                                {control => <Input {...control} required placeholder="Nnamdi Azikiwe International" value={formData.name} onChange={set('name')} />}
                            </Field>
                            <Field id="code" label="Airport code" required>
                                {control => <Input {...control} required placeholder="ABV" autoCapitalize="characters" value={formData.code} onChange={set('code')} />}
                            </Field>
                            <Field id="city" label="City" required>
                                {control => <Input {...control} required placeholder="Abuja" value={formData.city} onChange={set('city')} />}
                            </Field>
                            <Field id="country" label="Country" required>
                                {control => <Input {...control} required placeholder="Nigeria" value={formData.country} onChange={set('country')} />}
                            </Field>
                            <Field id="latitude" label="Latitude">
                                {control => <Input {...control} type="number" step="any" placeholder="9.0065" value={formData.latitude} onChange={set('latitude')} />}
                            </Field>
                            <Field id="longitude" label="Longitude">
                                {control => <Input {...control} type="number" step="any" placeholder="7.2631" value={formData.longitude} onChange={set('longitude')} />}
                            </Field>
                        </div>
                        <Field id="contact" label="Contact" hint="A name and a phone number. The number can be tapped to call.">
                            {control => <Input {...control} value={formData.contact} onChange={set('contact')} />}
                        </Field>
                        <Field id="notes" label="Notes">
                            {control => <Textarea {...control} placeholder="Parking, entrances, who to ask for" value={formData.notes} onChange={set('notes')} />}
                        </Field>
                        <DialogFooter>
                            <DialogClose size="lg">Cancel</DialogClose>
                            <Button type="submit" size="lg" pending={saving}>{editing ? 'Save airport' : 'Add airport'}</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </Section>
    )
}
