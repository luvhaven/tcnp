"use client"

import { Suspense, useState } from "react"
import ComfortChecklist from "@/components/nests/ComfortChecklist"
import { useNestETAReminder } from "@/hooks/useNestETAReminder"
import PapaBriefingsSection from "@/components/papas/PapaBriefingsSection"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Hotel, Plus, Edit, Trash2, Building, Users, UserPlus, UserCheck, ChevronDown, ClipboardList, UsersRound, Phone } from "lucide-react"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { isPlatformAdministrator } from "@/lib/utils"
import {
  briefingConfigKey, canDeleteAccommodations, canEditAccommodations, canLogComfortCheck, canManageHotels,
  canManagePostings, programmeWorkNotice,
} from "@/lib/site-unit-permissions"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import { ErrorState } from "@/components/ui/error-state"
import { ListState } from "@/components/ui/list-state"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { resolveDenProgramme } from "@/lib/den"
import { showsOnProgramme } from "@/components/nests/room-state"
import { useAddressParam } from "@/components/nests/use-address-param"
import { motion, AnimatePresence } from "framer-motion"
import PapaAccommodations from "@/components/nests/PapaAccommodations"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useCanWorkUnitProgramme, useUnitAccess } from "@/hooks/useUnitAccess"
import { OfficerProfileDialog, type OfficerProfileData } from "@/components/officers/OfficerProfileDialog"
import RoomOperations from "@/components/nests/RoomOperations"
import GuestExperiences from "@/components/nests/GuestExperiences"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, useAddressTab } from "@/components/units/unit-work-tabs"
import { todayInLagos } from "@/lib/lagos-date"
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

type Officer = {
  id: string
  full_name: string
  email: string
  role: string
  oscar: string | null
}

type NoscarAssignment = {
  id: string
  user_id: string
  nest_id: string | null
  assignment_type: 'theatre' | 'nest'
  program_id: string
  is_active: boolean
  assigned_date: string
  user?: Officer
}

/**
 * Who can be posted to a hotel besides active November (Nest) members: the
 * Command and admin roles that have always been offered here, and the Nest
 * roles. The roles grant nothing (RLS judges the posting); they keep the
 * list complete for Command, who cannot read Nest memberships unless they
 * are platform admins.
 */
const POSTING_EXTRA_ROLES = [
  'super_admin', 'dev_admin', 'admin', 'head_of_operations', 'head_of_command', 'command',
  'november_oscar', 'noscar_nest', 'head_noscar_nest',
]

const SECTIONS = ['rooms', 'stays', 'experiences', 'locations'] as const
const EMPTY_HOTEL = {
  name: '', address: '', city: '', phone: '', email: '', rating: 5, amenities: '', type: 'nest', program_id: '',
}

export default function NestsClient({ initialNests, initialNestsError = false }: { initialNests: any[]; initialNestsError?: boolean }) {
  // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<NestsSkeleton />}>
      <NestsContent initialNests={initialNests} initialNestsError={initialNestsError} />
    </Suspense>
  )
}

function NestsSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading November (Nest)">
      <Skeleton className="h-8 w-56 max-w-full" />
      <Skeleton className="h-11 w-full max-w-md" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

function NestsContent({ initialNests, initialNestsError }: { initialNests: any[]; initialNestsError: boolean }) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [officerDialogOpen, setOfficerDialogOpen] = useState(false)
  const [selectedOfficer, setSelectedOfficer] = useState<OfficerProfileData | null>(null)
  const [editing, setEditing] = useState<any>(null)
  const [selectedNest, setSelectedNest] = useState<any>(null)
  // null = nobody has chosen: the only open programme is then picked, as in the Den.
  const [chosenProgram, setSelectedProgram] = useState<string | null>(null)
  const [expandedComfort, setExpandedComfort] = useState<string | null>(null)
  const [formData, setFormData] = useState(EMPTY_HOTEL)
  // What the form opened with, to tell whether closing it would lose anything.
  const [openedForm, setOpenedForm] = useState(EMPTY_HOTEL)
  const [officerFormData, setOfficerFormData] = useState({
    user_id: '',
    assignment_type: 'nest' as 'theatre' | 'nest'
  })

  const nestAccess = useUnitAccess('november_nest')
  // Tasks and Programme team: Nest members and Command (the components decide who edits).
  const canSeeWork = canSeeUnitWork(nestAccess)
  const [pageTab, selectPageTab] = useAddressTab(canSeeWork ? ['nests', 'tasks', 'team'] as const : ['nests'] as const)
  const [section, selectSection] = useAddressParam('section', SECTIONS)

  // A failed server read is not a fresh empty list: it seeds nothing, so
  // the client fetches and an error shows instead of "No nests".
  const nestsQuery = useQuery({
    queryKey: ['nests'],
    queryFn: async () => {
      const { data, error } = await supabase.from('nests').select(`*, programs(name)`).order('name')
      if (error) throw error
      return data
    },
    initialData: initialNestsError ? undefined : initialNests,
  })
  const nests = nestsQuery.data ?? []

  const programmes = useProgrammes()
  const programs = programmes.programmes
  // Settled one way or another: loaded, failed, or waiting for a connection.
  const programmeReady = programmes.data !== undefined || programmes.isError || programmes.fetchStatus === 'paused'
  const appDefaultProgramme = useDefaultProgrammeId()
  const selectedProgram = resolveDenProgramme(chosenProgram, programs, programmes.data !== undefined, appDefaultProgramme)

  // Officers who can be posted to a hotel: active November (Nest) members
  // (membership, not role: most members keep a legacy 'viewer' role) plus
  // Command and admin. Under 'unit-access' so membership changes refresh it.
  const { data: officers = [], isPending: officersPending, isError: officersFailed, refetch: refetchOfficers } = useQuery({
    queryKey: ['unit-access', 'nest', 'posting-officers'],
    queryFn: async () => {
      const { data: memberRows, error: memberError } = await (supabase as any)
        .from('unit_memberships')
        .select('user_id, units!inner(slug)')
        .eq('units.slug', 'november_nest')
        .eq('status', 'active')
      if (memberError) throw memberError
      const memberIds = Array.from(new Set(((memberRows ?? []) as { user_id: string }[]).map(row => row.user_id)))
      const filter = [`role.in.(${POSTING_EXTRA_ROLES.join(',')})`]
      if (memberIds.length > 0) filter.push(`id.in.(${memberIds.join(',')})`)
      const { data, error } = await supabase
        .from('users')
        .select('id, full_name, email, role, oscar')
        .or(filter.join(','))
        .eq('is_active', true)
        .order('full_name')
      if (error) throw error
      return data as Officer[]
    }
  })

  const { data: assignments = [], isSuccess: assignmentsRead, isError: assignmentsFailed, refetch: refetchAssignments } = useQuery({
    queryKey: ['noscar_assignments'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('noscar_assignments')
        .select(`*, user:users!noscar_assignments_user_id_fkey(id, full_name, email, role, oscar)`)
        .eq('assignment_type', 'nest')
        .order('assigned_date', { ascending: false })
      if (error) throw error
      return data as any as NoscarAssignment[]
    }
  })

  const { data: currentUser } = useCurrentUser()

  // The 30-minute reminder watches every hotel this officer is posted to. The
  // postings are already on the page, so no extra request.
  const myNestIds = assignments
    .filter(posting => posting.user_id === currentUser?.id && posting.is_active && posting.nest_id)
    .map(posting => posting.nest_id as string)
  const { failed: reminderFailed } = useNestETAReminder(myNestIds)

  // One rule: unit access comes from membership only, and each flag mirrors
  // the RLS policy that judges the write. Admin and Command keep everything
  // those policies give them.
  const programmeId = selectedProgram === 'all' ? null : selectedProgram
  const nestWork = useCanWorkUnitProgramme('november_nest', nestAccess.isMember ? programmeId : null)
  const work = { nest: nestWork.canWork }
  const { activeOnProgramme } = useProgrammeStanding(programmeId, nestAccess.isMember && !nestAccess.canCoordinate && !nestAccess.isCommand)
  const canManage = canManageHotels(nestAccess)
  const canEditAccommodation = canEditAccommodations(nestAccess, work)
  const canRemoveAccommodation = canDeleteAccommodations(nestAccess)
  const canLogComfort = canLogComfortCheck(nestAccess)
  // Postings are stored with the hotel's programme, so programme work only
  // counts for hotels of the programme chosen in the filter. Hotels are
  // staffed by Nest coordinators and Nest programme workers only; Den access
  // never reaches them.
  const canPostOfficersFor = (programId: string | null) =>
    canManagePostings(currentUser?.role, nestAccess, Boolean(programId) && programId === programmeId && work.nest)
  const briefingKey = briefingConfigKey('november_nest', nestAccess)
  const programmeNotice = programmeWorkNotice({
    access: nestAccess,
    programmeSelected: Boolean(programmeId),
    activeOnProgramme,
    workLoading: nestWork.isLoading,
    workFailed: nestWork.loadFailed,
    canWork: work.nest,
    work: 'assign accommodation or post officers',
    granter: 'the Nest head',
  })

  const saveNestMutation = useMutation({
    mutationFn: async (payload: { isEdit: boolean, data: any }) => {
      if (payload.isEdit) {
        await mustSave(supabase.from('nests').update(payload.data).eq('id', editing.id).select('id'))
      } else {
        const { error } = await supabase.from('nests').insert([payload.data])
        if (error) throw error
      }
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['nests'] })
      toast.success(variables.isEdit ? 'Nest location updated!' : 'Nest location added!')
      setDialogOpen(false)
      setEditing(null)
      resetForm()
    },
    onError: (error: any) => {
      notifyError(error, 'Failed to save')
    }
  })

  const deleteNestMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from('nests').delete().eq('id', id).select('id'))
      return id
    },
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['nests'] })
      const previous = queryClient.getQueryData<any[]>(['nests'])
      if (previous) {
        queryClient.setQueryData<any[]>(['nests'], old => old?.filter(n => n.id !== deletedId))
      }
      return { previous }
    },
    onError: (err, _deletedId, context) => {
      queryClient.setQueryData(['nests'], context?.previous)
      notifyError(err, 'Failed to delete')
    },
    onSuccess: () => {
      toast.success('Location deleted!')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['nests'] })
    }
  })

  const assignOfficerMutation = useMutation({
    mutationFn: async (payload: any) => {
      const { error } = await supabase.from('noscar_assignments').insert([payload])
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['noscar_assignments'] })
      toast.success('Officer assigned!')
      setOfficerDialogOpen(false)
      setOfficerFormData({ user_id: '', assignment_type: 'nest' })
    },
    onError: (error: any) => {
      notifyError(error, 'Failed to assign officer')
    }
  })

  const toggleOfficerMutation = useMutation({
    mutationFn: async (assignment: NoscarAssignment) => {
      await mustSave(supabase.from('noscar_assignments').update({ is_active: !assignment.is_active }).eq('id', assignment.id).select('id'))
      return !assignment.is_active
    },
    onSuccess: (isActive) => {
      queryClient.invalidateQueries({ queryKey: ['noscar_assignments'] })
      toast.success(isActive ? 'Officer marked active' : 'Officer marked inactive')
    },
    onError: (error: any) => {
      notifyError(error, 'Failed to update status')
    }
  })

  const removeAssignmentMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from('noscar_assignments').delete().eq('id', id).select('id'))
      return id
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['noscar_assignments'] })
      toast.success('Officer removed from location')
    },
    onError: (error: any) => {
      notifyError(error, 'Failed to remove')
    }
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManage) {
      toast.error('You are not authorized to manage hotels')
      return
    }
    const submitData = {
      ...formData,
      type: 'nest',
      program_id: formData.program_id || null
    }
    if (saveNestMutation.isPending) return
    saveNestMutation.mutate({ isEdit: !!editing, data: submitData })
  }

  const handleEdit = (item: any) => {
    setEditing(item)
    const values = {
      name: item.name,
      address: item.address,
      city: item.city,
      phone: item.phone || '',
      email: item.email || '',
      rating: item.rating || 5,
      amenities: item.amenities || '',
      type: 'nest',
      program_id: item.program_id || ''
    }
    setFormData(values)
    setOpenedForm(values)
    setDialogOpen(true)
  }

  const handleDelete = async (nest: any) => {
    if (!canManage) {
      toast.error('You are not authorized to manage locations')
      return
    }
    if (!await confirm({
      title: `Delete ${nest.name}?`,
      message: 'Its rooms, inspections, room issues, room contents and comfort checks are deleted with it. This cannot be undone. A hotel with a guest stay on record cannot be deleted.',
      confirmText: 'Delete hotel',
      variant: 'destructive',
    })) return
    deleteNestMutation.mutate(nest.id)
  }

  const resetForm = () => {
    setFormData(EMPTY_HOTEL)
    setOpenedForm(EMPTY_HOTEL)
  }

  const handleAssignOfficer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!officerFormData.user_id || !selectedNest) {
      toast.error('Please select an officer')
      return
    }
    if (!canPostOfficersFor(selectedNest.program_id ?? null)) {
      toast.error('You cannot post officers to this hotel')
      return
    }
    if (assignOfficerMutation.isPending) return
    assignOfficerMutation.mutate({
      user_id: officerFormData.user_id,
      nest_id: selectedNest.id,
      assignment_type: 'nest',
      program_id: selectedNest.program_id,
      is_active: true,
      assigned_date: todayInLagos()
    })
  }

  const toggleOfficerActive = async (assignment: NoscarAssignment) => {
    toggleOfficerMutation.mutate(assignment)
  }

  const removeAssignment = async (assignment: NoscarAssignment, hotel: string) => {
    if (!await confirm({ title: 'Remove officer?', message: `${assignment.user?.full_name || 'This officer'} will no longer be posted to ${hotel}.`, confirmText: 'Remove', variant: 'destructive' })) return
    removeAssignmentMutation.mutate(assignment.id)
  }

  const getOfficersForNest = (nestId: string) => {
    return assignments.filter(a => a.nest_id === nestId)
  }

  const getInitials = (name: string) => {
    if (!name) return '??'
    return name.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2)
  }

  const nestLocations = nests.filter((n: any) => n.type === 'nest' || !n.type)
  const filteredNests = nestLocations.filter((n: any) => showsOnProgramme(n, selectedProgram))

  return (
    <div className="space-y-6 page-enter">
      <PageHeader
        icon={Hotel}
        title="November (Nest)"
        badge="Hotel & Accommodations"
        description="Papa accommodation, room readiness, guest experiences, and assigned Nest officers."
        actions={canManage && (
          <Button onClick={() => {
            setEditing(null)
            resetForm()
            setDialogOpen(true)
          }}>
            <Plus aria-hidden="true" />
            Add Nest
          </Button>
        )}
      />

      <Tabs value={pageTab} onValueChange={selectPageTab} className="space-y-6">
        {canSeeWork && (
          <TabsList className="grid h-auto w-full max-w-xl grid-cols-3 large-text:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-1 p-1">
            <TabsTrigger value="nests" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><Hotel className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Nests</TabsTrigger>
            <TabsTrigger value="tasks" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><ClipboardList className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Tasks</TabsTrigger>
            <TabsTrigger value="team" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-xs sm:text-sm"><UsersRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Programme team</TabsTrigger>
          </TabsList>
        )}

        <TabsContent value="nests" className="space-y-6">
      {/* Programme filter */}
      <motion.div layout className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <Label htmlFor="nests-program-filter">Programme</Label>
        <Select value={selectedProgram} onValueChange={setSelectedProgram}>
          <SelectTrigger id="nests-program-filter" className="w-full sm:w-[250px]">
            <SelectValue placeholder="All programmes" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All programmes</SelectItem>
            {programs.map(program => (
              <SelectItem key={program.id} value={program.id}>
                {program.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {programmes.isError && programmes.data === undefined && (
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            The programmes could not be loaded.
            <Button type="button" variant="outline" size="sm" onClick={() => { void programmes.refetch() }}>Retry</Button>
          </p>
        )}
      </motion.div>

      {myNestIds.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {reminderFailed
            ? 'Arrival times could not be checked just now, so a reminder may be late. The next check is in two minutes.'
            : 'Keep this page open to be reminded 30 minutes before a Papa reaches your hotel.'}
        </p>
      )}

      {nestAccess.loadFailed && (
        <ErrorState
          title="Could not check your unit access"
          description="Nest controls stay hidden until your membership loads."
          onRetry={() => { void queryClient.invalidateQueries({ queryKey: ['unit-access'] }) }}
          className="rounded-2xl border"
        />
      )}

      {programmeNotice && (
        <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          {programmeNotice}
        </p>
      )}

      {/* ── Papa Briefings, by level in the Nest (coordinators may edit) ── */}
      {briefingKey && (
        <div className="border rounded-xl p-4 bg-muted/30">
          <PapaBriefingsSection role={briefingKey} />
        </div>
      )}

      {/* Four long sections used to be stacked on one page, which put the
          Nest locations many screens down on a phone. One at a time now. */}
      <Tabs value={section} onValueChange={selectSection} className="space-y-4">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 sm:inline-flex sm:w-auto">
          <TabsTrigger value="rooms" className="min-h-11 sm:min-h-0">Rooms</TabsTrigger>
          <TabsTrigger value="stays" className="min-h-11 sm:min-h-0">Papa stays</TabsTrigger>
          <TabsTrigger value="experiences" className="min-h-11 sm:min-h-0">Experiences</TabsTrigger>
          <TabsTrigger value="locations" className="min-h-11 sm:min-h-0">Locations</TabsTrigger>
        </TabsList>
        <TabsContent value="rooms">
      {/* Without the hotels every room would read as "no rooms". */}
      <ListState query={nestsQuery} isEmpty={false} empty={null} errorTitle="Could not load the hotels" skeleton={<Skeleton className="h-64 w-full" />}>
        <RoomOperations
          nests={filteredNests}
          selectedProgram={selectedProgram}
          programmeReady={programmeReady}
        />
      </ListState>
        </TabsContent>
        <TabsContent value="stays">
      <PapaAccommodations
        canEdit={canEditAccommodation}
        canDelete={canRemoveAccommodation}
        selectedProgram={selectedProgram}
        currentUserId={currentUser?.id ?? null}
      />
        </TabsContent>
        <TabsContent value="experiences">
      <GuestExperiences />
        </TabsContent>
        <TabsContent value="locations">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <Building className="h-5 w-5" />
            <span>Nest Locations</span>
          </CardTitle>
          <CardDescription>Hotels and public accommodation</CardDescription>
        </CardHeader>
        <CardContent>
          <ListState
            query={nestsQuery}
            isEmpty={filteredNests.length === 0}
            errorTitle="Could not load the hotels"
            empty={
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Hotel className="h-12 w-12 text-muted-foreground/50" aria-hidden="true" />
                <p className="mt-4 text-sm font-medium">No hotels for this view</p>
              </div>
            }
          >
            <motion.div layout className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence>
                {filteredNests.map((nest: any) => {
                  const nestOfficers = getOfficersForNest(nest.id)
                  const programName = programs.find(p => p.id === nest.program_id)?.name

                  return (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      key={nest.id}
                    >
                      <Card className="overflow-hidden hover:shadow-lg transition-shadow h-full flex flex-col">
                        <CardHeader className="pb-2">
                          <div className="flex justify-between items-start">
                            <div className="min-w-0 flex-1">
                              <CardTitle className="break-words text-lg">{nest.name}</CardTitle>
                              {programName && (
                                <Badge variant="outline" className="mt-1 max-w-full truncate">{programName}</Badge>
                              )}
                            </div>
                            {(canManage || canPostOfficersFor(nest.program_id ?? null)) && (
                              <div className="flex gap-1 shrink-0">
                                {canPostOfficersFor(nest.program_id ?? null) && (
                                  <Button aria-label={`Assign an officer to ${nest.name}`} variant="ghost" size="icon" className="h-11 w-11 hover:bg-primary/10 sm:h-8 sm:w-8" onClick={() => {
                                    setSelectedNest(nest)
                                    setOfficerFormData({ ...officerFormData, assignment_type: 'nest' })
                                    setOfficerDialogOpen(true)
                                  }}>
                                    <UserPlus className="h-4 w-4" />
                                  </Button>
                                )}
                                {canManage && (
                                  <>
                                    <Button aria-label={`Edit ${nest.name}`} variant="ghost" size="icon" className="h-11 w-11 hover:bg-primary/10 sm:h-8 sm:w-8" onClick={() => handleEdit(nest)}>
                                      <Edit className="h-4 w-4" />
                                    </Button>
                                    <Button aria-label={`Delete ${nest.name}`} variant="ghost" size="icon" className="h-11 w-11 text-destructive hover:bg-destructive/10 sm:h-8 sm:w-8" onClick={() => handleDelete(nest)}>
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                          <CardDescription>{nest.city}</CardDescription>
                        </CardHeader>
                        <CardContent className="flex-1 flex flex-col">
                          <div className="space-y-3 text-sm flex-1">
                            <p className="text-muted-foreground">{nest.address}</p>
                            {nest.phone && <p><a href={`tel:${nest.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${nest.name} on ${nest.phone}`} className="inline-flex min-h-11 items-center gap-2 text-primary hover:underline sm:min-h-0"><Phone className="h-4 w-4" aria-hidden="true" />{nest.phone}</a></p>}

                            {/* Officers Section */}
                            <div className="border-t pt-3 mt-3">
                              <div className="flex items-center gap-2 mb-2">
                                <Users className="h-4 w-4 text-muted-foreground" />
                                <span className="font-medium text-xs">Assigned officers{assignmentsRead ? ` (${nestOfficers.length})` : ''}</span>
                              </div>
                              {assignmentsFailed && !assignmentsRead && nestOfficers.length === 0 ? (
                                <p className="flex flex-wrap items-center gap-2 text-xs text-destructive">
                                  Could not check who is posted here.
                                  <Button type="button" variant="outline" size="sm" onClick={() => { void refetchAssignments() }}>Retry</Button>
                                </p>
                              ) : !assignmentsRead && nestOfficers.length === 0 ? (
                                <p className="text-xs text-muted-foreground">Checking who is posted here</p>
                              ) : nestOfficers.length === 0 ? (
                                <p className="text-xs text-muted-foreground">No officers assigned</p>
                              ) : (
                                <div className="space-y-2">
                                  {nestOfficers.map(assignment => (
                                    <div key={assignment.id} className="flex items-center justify-between gap-2 p-2 rounded-md bg-muted/50 transition-colors hover:bg-muted group">
                                      <button
                                        type="button"
                                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left cursor-pointer hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                                        aria-label={`View profile of ${assignment.user?.full_name || 'officer'}`}
                                        onClick={() => {
                                          if (!assignment.user) return
                                          setSelectedOfficer({
                                            id: assignment.user.id,
                                            email: assignment.user.email || '',
                                            full_name: assignment.user.full_name || null,
                                            phone: null,
                                            oscar: assignment.user.oscar || null,
                                            role: assignment.user.role || 'officer',
                                            unit: null,
                                            current_title_id: null,
                                            is_active: assignment.is_active,
                                            activation_status: assignment.is_active ? 'active' : 'inactive',
                                            created_at: new Date().toISOString()
                                          })
                                        }}
                                        title="View Full Profile"
                                      >
                                        <Avatar className="h-6 w-6 group-hover:ring-1 group-hover:ring-primary/40 transition">
                                          <AvatarFallback className="text-xs">
                                            {getInitials(assignment.user?.full_name || '')}
                                          </AvatarFallback>
                                        </Avatar>
                                        <div className="min-w-0">
                                          <p className="truncate text-xs font-medium group-hover:underline">{assignment.user?.full_name}</p>
                                          <p className="truncate text-xs text-muted-foreground">{assignment.user?.oscar}</p>
                                        </div>
                                      </button>
                                      {canPostOfficersFor(assignment.program_id ?? null) && (
                                        <div className="flex shrink-0 items-center gap-1">
                                          <Switch
                                            checked={assignment.is_active}
                                            onCheckedChange={() => toggleOfficerActive(assignment)}
                                            aria-label={`${assignment.user?.full_name || 'Officer'} on duty`}
                                          />
                                          <Button aria-label={`Remove ${assignment.user?.full_name || 'officer'} from ${nest.name}`}
                                            variant="ghost"
                                            size="icon"
                                            className="h-8 w-8"
                                            onClick={() => removeAssignment(assignment, nest.name)}
                                          >
                                            <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
                                          </Button>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </CardContent>
                        {/* Comfort Checklist Toggle */}
                        <div className="border-t px-4 pb-3 pt-2">
                          <button
                            type="button"
                            onClick={() => setExpandedComfort(expandedComfort === nest.id ? null : nest.id)}
                            aria-expanded={expandedComfort === nest.id}
                            className="w-full min-h-11 flex items-center justify-between text-xs text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <span className="flex items-center gap-1.5">
                              <ChevronDown className={`h-3 w-3 transition-transform ${expandedComfort === nest.id ? 'rotate-180' : ''}`} />
                              Comfort Checklist
                            </span>
                            <span className="text-xs font-mono text-muted-foreground">TCNP.01.07</span>
                          </button>
                          {expandedComfort === nest.id && (
                            <div className="mt-2">
                              <ComfortChecklist nestId={nest.id} nestName={nest.name} canLog={canLogComfort} />
                            </div>
                          )}
                        </div>
                      </Card>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </motion.div>
          </ListState>
        </CardContent>
      </Card>
        </TabsContent>
      </Tabs>
        </TabsContent>

        {canSeeWork && (
          <>
            <TabsContent value="tasks" className="space-y-6">
              <UnitTasks unitSlug="november_nest" />
            </TabsContent>
            <TabsContent value="team" className="space-y-6">
              <UnitTeam unitSlug="november_nest" />
              <UnitProgrammeTeam unitSlug="november_nest" />
            </TabsContent>
          </>
        )}
      </Tabs>

      {/* Add/Edit Location Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Nest Location' : 'Add Nest Location'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Update location information' : 'Add a new hotel/Nest location'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="name">Name *</Label>
                <Input
                  id="name"
                  required
                  placeholder="e.g., Transcorp Hilton"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="program_id">Programme</Label>
                <Select
                  value={formData.program_id || 'unassigned'}
                  onValueChange={(value) => setFormData({ ...formData, program_id: value === 'unassigned' ? '' : value })}
                >
                  <SelectTrigger id="program_id">
                    <SelectValue placeholder="Choose a programme (optional)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">No programme</SelectItem>
                    {programs.map(program => (
                      <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="address">Address *</Label>
                <Input
                  id="address"
                  required
                  placeholder="e.g., 1 Aguiyi Ironsi Street"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="city">City *</Label>
                <Input
                  id="city"
                  required
                  placeholder="e.g., Abuja"
                  value={formData.city}
                  onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  type="tel"
                  placeholder="+234 xxx xxx xxxx"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="info@hotel.com"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rating">Rating</Label>
                <Input
                  id="rating"
                  type="number"
                  min="1"
                  max="5"
                  value={formData.rating}
                  onChange={(e) => setFormData({ ...formData, rating: parseInt(e.target.value) })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="amenities">Amenities (comma separated)</Label>
              <Textarea
                id="amenities"
                placeholder="e.g., Pool, Gym, Spa, Restaurant..."
                value={formData.amenities}
                onChange={(e) => setFormData({ ...formData, amenities: e.target.value })}
              />
            </div>

            <div className="flex justify-end space-x-2">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={saveNestMutation.isPending}>
                {editing ? 'Update' : 'Add'} Nest
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign Officer Dialog */}
      <Dialog open={officerDialogOpen} onOpenChange={setOfficerDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Officer to {selectedNest?.name}</DialogTitle>
            <DialogDescription>
              Select an officer to assign to this nest
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAssignOfficer} className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="nest-officer">Officer</Label>
              <Select value={officerFormData.user_id} onValueChange={(value) => setOfficerFormData({ ...officerFormData, user_id: value })}>
                <SelectTrigger id="nest-officer">
                  <SelectValue placeholder={officersPending ? "Loading officers" : "Choose an officer"} />
                </SelectTrigger>
                <SelectContent>
                  {officers.map(officer => (
                    <SelectItem key={officer.id} value={officer.id}>
                      <div className="flex items-center gap-2">
                        <span>{officer.full_name}</span>
                        {officer.oscar && <span className="text-muted-foreground text-xs">({officer.oscar})</span>}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {officersFailed && officers.length === 0 && (
                <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                  The officers could not be loaded.
                  <Button type="button" variant="outline" size="sm" onClick={() => { void refetchOfficers() }}>Retry</Button>
                </p>
              )}
            </div>

            <div className="flex justify-end space-x-2">
              <Button type="button" variant="outline" onClick={() => setOfficerDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" pending={assignOfficerMutation.isPending}>
                {!assignOfficerMutation.isPending && <UserCheck className="mr-2 h-4 w-4" />}
                Assign Officer
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Full Officer Profile Dialog */}
      <OfficerProfileDialog
        officer={selectedOfficer}
        open={!!selectedOfficer}
        onOpenChange={(open) => {
          if (!open) setSelectedOfficer(null)
        }}
        canManage={Boolean(currentUser && isPlatformAdministrator(currentUser.role, currentUser.has_admin_access))}
      />
    </div>
  )
}
