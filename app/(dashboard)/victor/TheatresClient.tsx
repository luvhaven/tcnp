"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import PapaBriefingsSection from "@/components/papas/PapaBriefingsSection"
import DenChecklist from "@/components/theatre/DenChecklist"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { PageHood } from "@/components/route/PageHood"
import { HoodTabsList } from "@/components/route/HoodTabs"
import { Rows } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { useProgrammeRunning } from '@/components/units/useProgrammeRunning'
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import VIPManagementPanel from "@/components/theatre/VIPManagementPanel"
import SeatArrangements from "@/components/theatre/SeatArrangements"
import VictorOperations from "@/components/victor/VictorOperations"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Skeleton } from "@/components/ui/skeleton"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"

export const VICTOR_TABS = ['venues', 'seating', 'vip-access', 'operations', 'routine-check', 'tasks', 'team'] as const
export type VictorTab = (typeof VICTOR_TABS)[number]

/**
 * The tab to show for a ?tab= value. None, or an unknown one, gives the tab the
 * page opens on ('venues' unless told otherwise). The
 * Routine Check is kept while membership is still loading (its trigger shows
 * as loading) and falls back to 'venues' once the viewer is known not to have it.
 * Tasks and Programme team have the same audience (Victor members and Command).
 */
export function resolveVictorTab(
  value: string | null | undefined,
  routine: { allowed: boolean; loading: boolean },
  landing: VictorTab = 'venues',
): VictorTab {
  const tab = (VICTOR_TABS as readonly string[]).includes(value ?? '') ? (value as VictorTab) : landing
  if ((tab === 'routine-check' || tab === 'tasks' || tab === 'team') && !routine.allowed && !routine.loading) return 'venues'
  return tab
}

const BLANK_VENUE = { name: '', address: '', city: '', capacity: '' as number | '', venue_type: '', facilities: '' }

export default function TheatresClient({
  initialTheatres,
  initialTheatresError = false,
}: {
  initialTheatres: any[]
  initialTheatresError?: boolean
}) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [formData, setFormData] = useState(BLANK_VENUE)
  const [openedForm, setOpenedForm] = useState(BLANK_VENUE)
  const [theatreChoice, setSelectedTheatreId] = useState<string>("")
  // The tab lives in ?tab= so a reload, Back or a link (the SOP links to
  // ?tab=routine-check) lands on it. The tab the page opens on is not written.
  const searchParams = useSearchParams()
  const addressTab = searchParams.get('tab')
  const [requestedTab, setRequestedTab] = useState<string | null>(addressTab)
  // A notification tap or Back that changes ?tab= while the page stays mounted moves the tab with it.
  const [seenAddressTab, setSeenAddressTab] = useState<string | null>(addressTab)
  if (seenAddressTab !== addressTab) {
    setSeenAddressTab(addressTab)
    setRequestedTab(addressTab)
  }

  const {
    data: theatres = [],
    error: theatresError,
    isLoading: theatresLoading,
    refetch: refetchTheatres,
  } = useQuery({
    queryKey: ['theatres'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('theatres')
        .select('id, name, address, city, capacity, venue_type, facilities')
        .order('name')
      if (error) throw error
      return data || []
    },
    initialData: initialTheatresError ? undefined : initialTheatres,
    staleTime: 60_000,
    retry: 1,
  })

  const selectedTheatreId = theatres.some((t) => t.id === theatreChoice) ? theatreChoice : theatres[0]?.id || ""
  // Only a theatre someone picked. The first in the list is not a choice, and
  // passing it on took the operations desk off the running programme's venue.
  const pickedTheatreId = selectedTheatreId && selectedTheatreId === theatreChoice ? theatreChoice : null
  const selectedTheatre = theatres.find((t) => t.id === selectedTheatreId)

  const { data: currentUser } = useCurrentUser()
  // One rule: Victor access comes from the officer's active membership
  // (lib/unit-access). RLS stays the final authority for every write.
  const victorAccess = useUnitAccess('victor')
  // theatres: is_admin() OR can_manage_unit('victor').
  const canManage = victorAccess.canManage || victorAccess.isCommand
  // seat_arrangements and the Victor operations tables: can_manage_unit('victor').
  const canEditSeats = victorAccess.canManage
  // Routine checks: any Victor member, or Command/admin, logs their own round.
  const canUseRoutineCheck = victorAccess.isMember || victorAccess.isCommand
  // Briefing config from the membership level, never from the role or Oscar
  // text: coordinators edit the Victor fields, members and Command read them.
  // This matches papas/[id]/role-update exactly: it allows canCoordinate, or
  // can_work_unit_programme('victor', P), which for Victor is platform admin
  // or member AND active on P AND can_coordinate_unit (Victor has no
  // head-issued grants), so a plain member can never edit there either.
  const briefingRole = victorAccess.canCoordinate
    ? 'head_victor_oscar'
    : victorAccess.isMember || victorAccess.isCommand
      ? 'victor_oscar'
      : null

  const saveMutation = useMutation({
    mutationFn: async (data: any) => {
      if (editing) {
        await mustSave(supabase.from('theatres').update(data).eq('id', editing.id).select('id'))
      } else {
        const { error } = await supabase.from('theatres').insert([data])
        if (error) throw error
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['theatres'] })
      toast.success(editing ? 'Venue updated' : 'Venue added')
      setDialogOpen(false)
      setEditing(null)
      resetForm()
    },
    onError: (error: any) => {
      notifyError(error, 'The venue could not be saved')
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from('theatres').delete().eq('id', id).select('id'))
      return id
    },
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['theatres'] })
      const previousTheatres = queryClient.getQueryData<any[]>(['theatres'])
      if (previousTheatres) {
        queryClient.setQueryData<any[]>(['theatres'], old => old?.filter(t => t.id !== deletedId))
      }
      return { previousTheatres }
    },
    onError: (err: any, _deletedId, context) => {
      if (context?.previousTheatres) queryClient.setQueryData(['theatres'], context.previousTheatres)
      // 23503: journeys or routine-check rounds still point at the venue
      // (den_checklist_logs is ON DELETE RESTRICT, so rounds are never erased).
      notifyError(
        err?.code === '23503'
          ? new UserFacingError("This venue can't be deleted: journeys or routine-check rounds are recorded against it.")
          : err,
        'Failed to delete venue',
      )
    },
    onSuccess: (deletedId) => {
      if (theatreChoice === deletedId) setSelectedTheatreId("")
      toast.success('Venue deleted')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['theatres'] })
    }
  })

  // While membership loads the Routine Check trigger shows (disabled), so the
  // tab bar does not reflow; it disappears once the viewer is known not to have it.
  const routineTabShown = canUseRoutineCheck || victorAccess.isLoading
  // While a programme runs, Victor members open on the round that is due.
  // Everyone else, and quiet days, open on the venues.
  const running = useProgrammeRunning()
  const landing: VictorTab = victorAccess.isMember && running ? 'routine-check' : 'venues'
  const choosingLanding = !requestedTab && (victorAccess.isLoading || (victorAccess.isMember && running === null))
  const activeTab = choosingLanding ? '' : resolveVictorTab(requestedTab, { allowed: canUseRoutineCheck, loading: victorAccess.isLoading }, landing)
  const selectTab = (next: string) => {
    const tab = resolveVictorTab(next, { allowed: canUseRoutineCheck, loading: victorAccess.isLoading })
    setRequestedTab(tab)
    try {
      const url = new URL(window.location.href)
      if (tab === landing && !choosingLanding) url.searchParams.delete('tab')
      else url.searchParams.set('tab', tab)
      window.history.replaceState(window.history.state, '', url)
    } catch {
      // The address is a convenience; the tab still changes.
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saveMutation.isPending) return
    saveMutation.mutate({ ...formData, capacity: Number(formData.capacity) || 0 })
  }

  const handleEdit = (item: any) => {
    setEditing(item)
    const opened = {
      name: item.name,
      address: item.address,
      city: item.city,
      capacity: item.capacity || 0,
      venue_type: item.venue_type || '',
      facilities: item.facilities || ''
    }
    setFormData(opened)
    setOpenedForm(opened)
    setDialogOpen(true)
  }

  const handleDelete = async (theatre: { id: string; name: string }) => {
    // A logged routine-check round is a record: the database refuses to
    // delete a venue that has any (ON DELETE RESTRICT), so say so up front.
    const { count, error } = await (supabase as any)
      .from('den_checklist_logs')
      .select('id', { count: 'exact', head: true })
      .eq('theatre_id', theatre.id)
    if (!error && (count ?? 0) > 0) {
      notifyError(
        new UserFacingError(`${theatre.name} has ${count} routine-check round${count === 1 ? '' : 's'} logged, so it can't be deleted. Those rounds are the record of the operation.`),
        'Failed to delete venue',
      )
      return
    }
    if (!await confirm({
      title: `Delete ${theatre.name}?`,
      message: 'The venue is removed for everyone. This cannot be undone.',
      confirmText: 'Delete venue',
      variant: 'destructive',
    })) return
    deleteMutation.mutate(theatre.id)
  }

  const resetForm = () => {
    setFormData(BLANK_VENUE)
    setOpenedForm(BLANK_VENUE)
  }

  const openDialog = () => {
    setEditing(null)
    resetForm()
    setDialogOpen(true)
  }

  const venuesKnown = theatres.length > 0 || (!theatresLoading && !theatresError)
  const capacity = theatres.reduce((sum, t) => sum + (t.capacity || 0), 0)
  const description = !venuesKnown || theatres.length === 0
    ? 'Theatres, seating and the routine check'
    : `${theatres.length} venue${theatres.length === 1 ? '' : 's'}${capacity > 0 ? `, room for ${capacity.toLocaleString()}` : ''}`
  // Said out loud, because a round logged for the wrong theatre is a wrong record.
  const theatreHint = !pickedTheatreId && selectedTheatre && theatres.length > 1
    ? `This is ${selectedTheatre.name}, the first in the list. Change it if you are somewhere else.`
    : null
  const pickTheatre = (id: string, label: string) => (
    <div>
      <Label htmlFor={id}>Theatre</Label>
      <Select value={selectedTheatreId} onValueChange={setSelectedTheatreId}>
        <SelectTrigger id={id} aria-label={label} aria-describedby={theatreHint ? `${id}-hint` : undefined} className="mt-1.5 h-12 w-full bg-card text-row sm:max-w-md">
          <SelectValue placeholder="Choose a theatre" />
        </SelectTrigger>
        <SelectContent>
          {theatres.map((t) => (
            <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {theatreHint && <p id={`${id}-hint`} className="mt-1.5 text-caption font-semibold">{theatreHint}</p>}
    </div>
  )
  const noTheatre = (use: string) => theatresLoading
    ? <Skeleton className="h-40 w-full rounded-xl" />
    : theatresError
      ? <ErrorState title="The theatres could not be loaded" onRetry={() => void refetchTheatres()} />
      : <EmptyState title="No theatres yet" description={`Add a venue first, then ${use}.`} />
  const waitingFor = (tab: string) => canUseRoutineCheck ? undefined : `${tab} (checking your Victor membership)`
  const canAddHere = canManage && activeTab === 'venues'

  return (
    <>
      <Tabs value={activeTab} onValueChange={selectTab} className="space-y-6">
        <PageHood
          title="Victor"
          description={description}
          actions={canAddHere && <Button onClick={openDialog}><Plus aria-hidden="true" />Add venue</Button>}
          quick={canAddHere && <Button size="icon" aria-label="Add venue" onClick={openDialog}><Plus aria-hidden="true" /></Button>}
          tabs={(
            <HoodTabsList aria-label="Victor sections">
              <TabsTrigger value="venues">Venues</TabsTrigger>
              {routineTabShown && <TabsTrigger value="routine-check" disabled={!canUseRoutineCheck} aria-label={waitingFor('Routine Check')}>Routine Check</TabsTrigger>}
              <TabsTrigger value="seating">Seats</TabsTrigger>
              <TabsTrigger value="vip-access">Senior Ministers&apos; Access</TabsTrigger>
              <TabsTrigger value="operations">Operations</TabsTrigger>
              {routineTabShown && (
                <>
                  <TabsTrigger value="tasks" disabled={!canUseRoutineCheck} aria-label={waitingFor('Tasks')}>Tasks</TabsTrigger>
                  <TabsTrigger value="team" disabled={!canUseRoutineCheck} aria-label={waitingFor('Programme team')}>Programme team</TabsTrigger>
                </>
              )}
            </HoodTabsList>
          )}
        />

        {victorAccess.loadFailed && (
          <PanelNotice role="alert" onRetry={() => void queryClient.invalidateQueries({ queryKey: ['unit-access'] })}>
            Your Victor membership could not be checked. Unit tools stay hidden until it loads.
          </PanelNotice>
        )}

        {theatresError && theatres.length > 0 && (
          <PanelNotice role="alert" onRetry={() => void refetchTheatres()}>The venues could not be refreshed and may be out of date.</PanelNotice>
        )}

        {/* Not the venues first and then the round: the page would change under a thumb. */}
        {choosingLanding && <Skeleton className="h-40 w-full rounded-xl" />}

        <TabsContent value="venues" className="mt-0">
          {theatresLoading && theatres.length === 0 ? (
            <div role="status" aria-label="Loading venues"><Skeleton className="h-48 w-full rounded-xl" /></div>
          ) : theatres.length === 0 && theatresError ? (
            <ErrorState title="The venues could not be loaded" onRetry={() => void refetchTheatres()} />
          ) : theatres.length === 0 ? (
            <EmptyState title="No venues yet" description={canManage ? 'Add the first one with the button at the top.' : 'Venues added by the Victor team appear here.'} />
          ) : (
            <Rows aria-label="Venues">
              {theatres.map((theatre) => (
                <PanelRow key={theatre.id} className="flex items-start gap-2 py-3 pr-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-row">{theatre.name}</p>
                    <p className="mt-0.5 break-words text-caption tabular-nums text-muted-foreground">
                      {[theatre.venue_type, theatre.capacity ? `room for ${Number(theatre.capacity).toLocaleString()}` : 'capacity not known'].filter(Boolean).join(', ')}
                    </p>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([theatre.name, theatre.address, theatre.city].filter(Boolean).join(', '))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 max-w-full items-center gap-1.5 text-caption font-semibold underline underline-offset-4"
                    >
                      <MapPin className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
                      <span className="min-w-0 break-words">{[theatre.address, theatre.city].filter(Boolean).join(', ') || 'Find on the map'}<span className="sr-only"> (opens the map)</span></span>
                    </a>
                  </div>
                  {canManage && (
                    <div className="-my-1 flex shrink-0">
                      <Button variant="ghost" size="icon" aria-label={`Edit ${theatre.name}`} onClick={() => handleEdit(theatre)}><Pencil aria-hidden="true" /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Delete ${theatre.name}`} onClick={() => void handleDelete(theatre)}><Trash2 aria-hidden="true" /></Button>
                    </div>
                  )}
                </PanelRow>
              ))}
            </Rows>
          )}
        </TabsContent>

        <TabsContent value="seating" className="mt-0">
          <SeatArrangements canEdit={canEditSeats} currentUserId={currentUser?.id ?? null} />
        </TabsContent>

        <TabsContent value="vip-access" className="mt-0 space-y-5">
          {theatres.length > 0 && pickTheatre('victor-access-theatre', "Theatre for senior ministers' access")}
          {selectedTheatreId
            ? <VIPManagementPanel canManage={canEditSeats} theatreId={selectedTheatreId} />
            : noTheatre('keep its access list')}
        </TabsContent>

        <TabsContent value="operations" className="mt-0">
          <VictorOperations
            canManage={canEditSeats}
            currentUserId={currentUser?.id ?? null}
            selectedTheatreId={pickedTheatreId}
          />
        </TabsContent>

        {routineTabShown && (
          <TabsContent value="routine-check" className="mt-0">
            {!canUseRoutineCheck ? (
              <div className="space-y-3" role="status" aria-label="Loading the routine check">
                <Skeleton className="h-12 w-full sm:max-w-md" />
                <Skeleton className="h-40 w-full rounded-xl" />
              </div>
            ) : (
              <div className="space-y-5">
                {theatres.length > 0 && pickTheatre('victor-round-theatre', 'Theatre for the routine check')}
                {selectedTheatre ? (
                  <DenChecklist
                    key={selectedTheatre.id}
                    theatreId={selectedTheatre.id}
                    theatreName={selectedTheatre.name}
                    canSubmit={canUseRoutineCheck && !victorAccess.isLoading}
                  />
                ) : noTheatre('run the routine check')}
              </div>
            )}
          </TabsContent>
        )}

        {routineTabShown && (
          <>
            <TabsContent value="tasks" className="mt-0">
              <UnitTasks unitSlug="victor" />
            </TabsContent>
            <TabsContent value="team" className="mt-0 space-y-6">
              <UnitTeam unitSlug="victor" />
              <UnitProgrammeTeam unitSlug="victor" />
            </TabsContent>
          </>
        )}

        {/* Papa briefings (config from the Victor membership level), after what is due. */}
        {briefingRole && activeTab !== 'tasks' && activeTab !== 'team' && (
          <PapaBriefingsSection role={briefingRole} userId={currentUser?.id ?? null} />
        )}
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit venue' : 'Add a venue'}</DialogTitle>
            <DialogDescription>
              {editing ? 'What you change here shows on every programme held at it.' : 'It can then be linked to a programme as its Theatre.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <Field id="name" label="Venue name" required>
              {(control) => <Input {...control} required value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="address" label="Address" required>
                {(control) => <Input {...control} required placeholder="Three Arms Zone" value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} />}
              </Field>
              <Field id="city" label="City" required>
                {(control) => <Input {...control} required placeholder="Abuja" value={formData.city} onChange={(e) => setFormData({ ...formData, city: e.target.value })} />}
              </Field>
              <Field id="venue_type" label="Kind of venue">
                {(control) => <Input {...control} placeholder="Conference centre" value={formData.venue_type} onChange={(e) => setFormData({ ...formData, venue_type: e.target.value })} />}
              </Field>
              <Field id="capacity" label="Capacity" required>
                {(control) => <Input {...control} type="number" inputMode="numeric" required min="0" placeholder="500" value={formData.capacity} onChange={(e) => setFormData({ ...formData, capacity: e.target.value === '' ? '' : parseInt(e.target.value, 10) })} />}
              </Field>
            </div>
            <Field id="facilities" label="Facilities">
              {(control) => <Textarea {...control} placeholder="Security checkpoints, parking, sound and screens" value={formData.facilities} onChange={(e) => setFormData({ ...formData, facilities: e.target.value })} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveMutation.isPending}>{editing ? 'Save venue' : 'Add venue'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
