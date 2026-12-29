"use client"

import { Suspense, useState } from "react"
import ComfortChecklist from "@/components/nests/ComfortChecklist"
import { useNestETAReminder } from "@/hooks/useNestETAReminder"
import PapaBriefingsSection from "@/components/papas/PapaBriefingsSection"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Fact, Facts, Row, Rows, Section, SidePanel, Toolbar, WithSidePanel } from "@/components/route/PageParts"
import { Phone, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { isPlatformAdministrator } from "@/lib/utils"
import {
  briefingConfigKey, canDeleteAccommodations, canEditAccommodations, canLogComfortCheck, canEditGuestExperiences, canManageHotels,
  canManagePostings, programmeWorkNotice,
} from "@/lib/site-unit-permissions"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import { ListState } from "@/components/ui/list-state"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { resolveDenProgramme } from "@/lib/den"
import { showsOnProgramme } from "@/components/nests/room-state"
import { useAddressParam } from "@/components/nests/use-address-param"
import PapaAccommodations from "@/components/nests/PapaAccommodations"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useCanWorkUnitProgramme, useUnitAccess } from "@/hooks/useUnitAccess"
import { OfficerProfileDialog, type OfficerProfileData } from "@/components/officers/OfficerProfileDialog"
import { Choice, FormWindow, Notice, Pair } from "@/components/nests/parts"
import RoomOperations, { ROOM_TABS, type RoomAdding } from "@/components/nests/RoomOperations"
import GuestExperiences from "@/components/nests/GuestExperiences"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, useAddressTab } from "@/components/units/unit-work-tabs"
import { todayInLagos } from "@/lib/lagos-date"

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

const SECTIONS = ['rooms', 'stays', 'briefings', 'experiences', 'locations'] as const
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
    <>
      <PageHood title="Nest" />
      <div className="space-y-4" role="status" aria-label="Loading the Nest">
        <Skeleton className="h-11 w-64 max-w-full" />
        <Skeleton className="h-36 w-full rounded-xl" />
        <Skeleton className="h-36 w-full rounded-xl" />
      </div>
    </>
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
  const [openHotel, setOpenHotel] = useState<string | null>(null)
  const [checkingComfort, setCheckingComfort] = useState<{ id: string; name: string } | null>(null)
  const [comfortTicked, setComfortTicked] = useState(false)
  // One window at a time: the hood's button says which.
  const [adding, setAdding] = useState<Exclude<RoomAdding, null> | 'papa-stay' | 'place' | null>(null)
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
  const [askedSection, selectSection] = useAddressParam('section', SECTIONS)
  const [roomTab, selectRoomTab] = useAddressParam('room', ROOM_TABS)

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
  const selectedProgram = resolveDenProgramme(chosenProgram, programs, programmes.data !== undefined)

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
  const section = askedSection === 'briefings' && !briefingKey ? 'rooms' : askedSection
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
      toast.success(variables.isEdit ? 'Hotel updated' : 'Hotel added')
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
      toast.success('Hotel deleted')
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
      toast.success('Officer posted')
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
      toast.success('Officer removed from the hotel')
    },
    onError: (error: any) => {
      notifyError(error, 'Failed to remove')
    }
  })

  const handleSubmit = () => {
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

  const handleAssignOfficer = () => {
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

  const programName = programmeId ? programs.find(program => program.id === programmeId)?.name ?? null : null
  const programNameOf = (nest: any) => programs.find(program => program.id === nest.program_id)?.name ?? nest.programs?.name ?? null
  const hotel = openHotel ? filteredNests.find((nest: any) => nest.id === openHotel) : null

  // The hood holds one row of tabs. Its first two are the same rooms: who is coming, then everything about the rooms.
  const roomsOpen = pageTab === 'nests' && section === 'rooms'
  const hoodTab = pageTab !== 'nests' ? pageTab : section !== 'rooms' ? section : roomTab === 'arrivals' ? 'arrivals' : 'rooms'
  const selectHoodTab = (next: string) => {
    setAdding(null)
    if (next === 'tasks' || next === 'team') { selectPageTab(next); return }
    selectPageTab('nests')
    selectSection(next === 'arrivals' ? 'rooms' : next)
    if (next === 'arrivals' || next === 'rooms') selectRoomTab(next)
  }

  const openHotelForm = () => { setEditing(null); resetForm(); setDialogOpen(true) }
  // One orange button: the next thing to do on the open tab.
  const canContribute = nestAccess.canManage || nestAccess.isMember
  const next = hoodTab === 'locations' ? canManage && { label: 'Add hotel', open: openHotelForm }
    : hoodTab === 'stays' ? canEditAccommodation && { label: 'Add Papa stay', open: () => setAdding('papa-stay') }
    : hoodTab === 'experiences' ? canEditGuestExperiences(nestAccess) && { label: 'Add place', open: () => setAdding('place') }
    : hoodTab !== 'rooms' ? false
    : roomTab === 'rooms' ? nestAccess.canManage && { label: 'Add room', open: () => setAdding('room') }
    : roomTab === 'stays' ? nestAccess.canManage && { label: 'Assign room', open: () => setAdding('stay') }
    : roomTab === 'inspections' ? nestAccess.canManage && { label: 'Assign inspection', open: () => setAdding('inspection') }
    : roomTab === 'contents' ? canContribute && { label: 'Add item', open: () => setAdding('item') }
    : roomTab === 'issues' ? canContribute && { label: 'Report issue', open: () => setAdding('issue') }
    : false

  const programmeFilter = (
    <Select value={selectedProgram} onValueChange={setSelectedProgram}>
      <SelectTrigger aria-label="Programme" className="h-11 w-full nav:w-[19rem]"><SelectValue placeholder="All programmes" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All programmes</SelectItem>
        {programs.map(program => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
      </SelectContent>
    </Select>
  )

  const postedLine = (nest: any) => {
    const posted = getOfficersForNest(nest.id)
    if (!assignmentsRead && posted.length === 0) return assignmentsFailed ? 'Officers could not be checked' : 'Checking who is posted here'
    if (posted.length === 0) return <span className="font-semibold text-warning-text">No officer posted</span>
    return `${posted.length} ${posted.length === 1 ? 'officer' : 'officers'} posted`
  }

  const openOfficer = (assignment: NoscarAssignment) => {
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
  }

  const hotelPanel = hotel && (() => {
    const posted = getOfficersForNest(hotel.id)
    const mayPost = canPostOfficersFor(hotel.program_id ?? null)
    return (
      <SidePanel
        title={hotel.name}
        detail={hotel.city}
        onClose={() => setOpenHotel(null)}
        actions={(
          <>
            <Button type="button" variant="dark" onClick={() => { setComfortTicked(false); setCheckingComfort({ id: hotel.id, name: hotel.name }) }}>Comfort check</Button>
            {canManage && <Button type="button" variant="outline" onClick={() => handleEdit(hotel)}>Edit</Button>}
            {canManage && <Button type="button" variant="destructive" onClick={() => handleDelete(hotel)}>Delete</Button>}
          </>
        )}
      >
        <Facts>
          <Fact name="Programme">{programNameOf(hotel) ?? 'Any programme'}</Fact>
          <Fact name="Address">{hotel.address}</Fact>
          {hotel.phone && (
            <Fact name="Phone">
              <a href={`tel:${hotel.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${hotel.name} on ${hotel.phone}`} className="-my-2 inline-flex min-h-11 items-center gap-2 tabular-nums underline underline-offset-4"><Phone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{hotel.phone}</a>
            </Fact>
          )}
        </Facts>
        <div className="mt-3 border-t border-border pt-3">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
            <h3 className="text-title-sm">Officers{assignmentsRead && <span className="font-semibold tabular-nums text-muted-foreground"> {posted.length}</span>}</h3>
            {mayPost && (
              <Button type="button" variant="outline" size="sm" aria-label={`Post an officer to ${hotel.name}`} onClick={() => {
                setSelectedNest(hotel)
                setOfficerFormData({ ...officerFormData, assignment_type: 'nest' })
                setOfficerDialogOpen(true)
              }}>
                <Plus aria-hidden="true" />Post officer
              </Button>
            )}
          </div>
          {assignmentsFailed && !assignmentsRead && posted.length === 0 ? (
            <Notice className="mt-1" onRetry={() => { void refetchAssignments() }}>Could not check who is posted here.</Notice>
          ) : posted.length === 0 ? (
            <p className="text-caption text-muted-foreground">{assignmentsRead ? 'No officer is posted here yet.' : 'Checking who is posted here'}</p>
          ) : (
            <ul className="divide-y divide-border">
              {posted.map(assignment => {
                const name = assignment.user?.full_name || 'Officer'
                return (
                  <li key={assignment.id} className="flex items-center gap-1 py-1">
                    <button
                      type="button" aria-label={`View profile of ${name}`} onClick={() => openOfficer(assignment)}
                      className="flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-offset-[-3px]"
                    >
                      <Avatar><AvatarFallback>{getInitials(name)}</AvatarFallback></Avatar>
                      <span className="min-w-0">
                        <span className="block break-words text-row">{name}</span>
                        <span className="block break-words text-caption text-muted-foreground">{[assignment.user?.oscar, !assignment.is_active && 'off duty'].filter(Boolean).join(', ')}</span>
                      </span>
                    </button>
                    {canPostOfficersFor(assignment.program_id ?? null) && (
                      <>
                        <Switch checked={assignment.is_active} onCheckedChange={() => toggleOfficerActive(assignment)} aria-label={`${name} on duty`} />
                        <Button type="button" variant="ghost" size="icon" className="text-destructive-text" aria-label={`Remove ${name} from ${hotel.name}`} onClick={() => removeAssignment(assignment, hotel.name)}><Trash2 aria-hidden="true" /></Button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </SidePanel>
    )
  })()

  const setField = (change: Partial<typeof EMPTY_HOTEL>) => setFormData(current => ({ ...current, ...change }))

  return (
    <Tabs value={hoodTab} onValueChange={selectHoodTab} className="space-y-4">
      <PageHood
        title="Nest"
        description={[programName ?? 'All programmes', nestsQuery.data !== undefined && `${filteredNests.length} ${filteredNests.length === 1 ? 'hotel' : 'hotels'}`].filter(Boolean).join(', ')}
        actions={next && <Button type="button" onClick={next.open}><Plus aria-hidden="true" />{next.label}</Button>}
        quick={next && <Button type="button" size="icon" aria-label={next.label} onClick={next.open}><Plus aria-hidden="true" /></Button>}
        tabs={(
          <HoodTabsList aria-label="Nest sections">
            <HoodTab value="arrivals">Arrivals</HoodTab>
            <HoodTab value="rooms">Rooms</HoodTab>
            <HoodTab value="stays">Papa stays</HoodTab>
            {briefingKey && <HoodTab value="briefings">Briefings</HoodTab>}
            <HoodTab value="locations" count={nestsQuery.data === undefined ? undefined : filteredNests.length}>Hotels</HoodTab>
            <HoodTab value="experiences">Places to go</HoodTab>
            {canSeeWork && (
              <>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="team">Programme team</TabsTrigger>
              </>
            )}
          </HoodTabsList>
        )}
      />

      {nestAccess.loadFailed && (
        <Notice onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}>
          Your unit access could not be checked. Nest controls stay hidden until it loads.
        </Notice>
      )}

      {/* On every tab: the officer may be reading another one when a reminder is missed. */}
      {myNestIds.length > 0 && reminderFailed && <Notice>Arrival times could not be checked just now, so a reminder may be late. The next check is in two minutes.</Notice>}

      {pageTab === 'nests' && section !== 'experiences' && section !== 'briefings' && (
        <div className="space-y-3">
          <Toolbar>{programmeFilter}</Toolbar>
          {programmes.isError && programmes.data === undefined && <Notice onRetry={() => { void programmes.refetch() }}>The programmes could not be loaded.</Notice>}
          {programmeNotice && <Notice>{programmeNotice}</Notice>}
          {myNestIds.length > 0 && hoodTab === 'arrivals' && !reminderFailed && (
            <p role="status" className="px-2 text-caption text-muted-foreground nav:px-0">Keep this page open to be reminded 30 minutes before a Papa reaches your hotel.</p>
          )}
        </div>
      )}

      {/* One panel for Arrivals and Rooms: they share what they have read, and stay subscribed when the tab changes. */}
      <TabsContent value={hoodTab === 'rooms' ? 'rooms' : 'arrivals'}>
        {roomsOpen && (
          // Without the hotels every room would read as "no rooms".
          <ListState query={nestsQuery} isEmpty={false} empty={null} errorTitle="The hotels did not load">
            <RoomOperations
              nests={filteredNests}
              selectedProgram={selectedProgram}
              programmeReady={programmeReady}
              tab={roomTab}
              onTab={selectRoomTab}
              adding={adding === 'papa-stay' || adding === 'place' ? null : adding}
              onAdding={setAdding}
            />
          </ListState>
        )}
      </TabsContent>

      <TabsContent value="stays">
        <PapaAccommodations
          canEdit={canEditAccommodation}
          canDelete={canRemoveAccommodation}
          selectedProgram={selectedProgram}
          currentUserId={currentUser?.id ?? null}
          adding={adding === 'papa-stay'}
          onAdding={open => setAdding(open ? 'papa-stay' : null)}
        />
      </TabsContent>

      {/* Papa briefings, by level in the Nest (coordinators may edit). */}
      {briefingKey && <TabsContent value="briefings"><PapaBriefingsSection role={briefingKey} /></TabsContent>}

      <TabsContent value="experiences">
        <GuestExperiences adding={adding === 'place'} onAdding={open => setAdding(open ? 'place' : null)} />
      </TabsContent>

      <TabsContent value="locations">
        <ListState
          query={nestsQuery}
          isEmpty={filteredNests.length === 0}
          errorTitle="The hotels did not load"
          empty={<EmptyState title={selectedProgram === 'all' ? 'No hotels yet' : 'No hotels for this programme'} description={canManage ? 'Add each hotel, then its rooms and officers.' : 'The Nest head adds the hotels.'} />}
        >
          <WithSidePanel panel={hotelPanel || undefined}>
            <Section title="Hotels" count={filteredNests.length}>
              <Rows>
                {filteredNests.map((nest: any) => (
                  <Row
                    key={nest.id}
                    title={nest.name}
                    detail={<>
                      <span className="block">{[nest.city, programNameOf(nest)].filter(Boolean).join(', ')}</span>
                      <span className="mt-0.5 block">{postedLine(nest)}</span>
                    </>}
                    selected={openHotel === nest.id}
                    onOpen={() => setOpenHotel(nest.id)}
                  />
                ))}
              </Rows>
            </Section>
          </WithSidePanel>
        </ListState>
      </TabsContent>

      {canSeeWork && (
        <>
          <TabsContent value="tasks">
            <UnitTasks unitSlug="november_nest" />
          </TabsContent>
          <TabsContent value="team" className="space-y-6">
            <UnitTeam unitSlug="november_nest" />
            <UnitProgrammeTeam unitSlug="november_nest" />
          </TabsContent>
        </>
      )}

      <Dialog open={checkingComfort !== null} dirty={comfortTicked} onOpenChange={open => { if (!open) { setCheckingComfort(null); setComfortTicked(false) } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Comfort check</DialogTitle>
            <DialogDescription>{checkingComfort?.name}, TCNP.01.07</DialogDescription>
          </DialogHeader>
          {checkingComfort && (
            <div className="mt-3">
              <ComfortChecklist key={checkingComfort.id} nestId={checkingComfort.id} nestName={checkingComfort.name} canLog={canLogComfort} onTouched={setComfortTicked} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <FormWindow
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        className="max-w-2xl"
        title={editing ? 'Edit hotel' : 'Add a hotel'}
        dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}
        onSubmit={handleSubmit}
        pending={saveNestMutation.isPending}
        submitLabel={editing ? 'Save changes' : 'Add hotel'}
      >
        <Pair>
          <Field label="Name" required>{control => <Input {...control} required placeholder="Transcorp Hilton" value={formData.name} onChange={event => setField({ name: event.target.value })} />}</Field>
          <Choice label="Programme" value={formData.program_id} onChange={program_id => setField({ program_id })} options={programs.map(program => ({ value: program.id, label: program.name }))} none="Any programme" />
        </Pair>
        <Pair>
          <Field label="Address" required>{control => <Input {...control} required placeholder="1 Aguiyi Ironsi Street" value={formData.address} onChange={event => setField({ address: event.target.value })} />}</Field>
          <Field label="City" required>{control => <Input {...control} required placeholder="Abuja" value={formData.city} onChange={event => setField({ city: event.target.value })} />}</Field>
        </Pair>
        <Pair>
          <Field label="Phone">{control => <Input {...control} type="tel" placeholder="+234 800 000 0000" value={formData.phone} onChange={event => setField({ phone: event.target.value })} />}</Field>
          <Field label="Email">{control => <Input {...control} type="email" placeholder="info@hotel.com" value={formData.email} onChange={event => setField({ email: event.target.value })} />}</Field>
        </Pair>
        <Field label="Rating, 1 to 5">{control => <Input {...control} type="number" inputMode="numeric" min="1" max="5" value={formData.rating} onChange={event => setField({ rating: parseInt(event.target.value) })} />}</Field>
        <Field label="Amenities" hint="Put a comma between them.">{control => <Textarea {...control} placeholder="Pool, gym, restaurant" value={formData.amenities} onChange={event => setField({ amenities: event.target.value })} />}</Field>
      </FormWindow>

      <FormWindow
        open={officerDialogOpen}
        onClose={() => setOfficerDialogOpen(false)}
        title={`Post an officer to ${selectedNest?.name ?? 'the hotel'}`}
        onSubmit={handleAssignOfficer}
        pending={assignOfficerMutation.isPending}
        submitLabel="Post officer"
      >
        {officersFailed && officers.length === 0 && <Notice onRetry={() => { void refetchOfficers() }}>The officers could not be loaded.</Notice>}
        <Choice
          label="Officer" required value={officerFormData.user_id} onChange={user_id => setOfficerFormData({ ...officerFormData, user_id })}
          placeholder={officersPending ? 'Loading officers' : 'Choose an officer'}
          options={officers.map(officer => ({ value: officer.id, label: officer.oscar ? `${officer.full_name}, ${officer.oscar}` : officer.full_name }))}
        />
      </FormWindow>

      <OfficerProfileDialog
        officer={selectedOfficer}
        open={!!selectedOfficer}
        onOpenChange={(open) => {
          if (!open) setSelectedOfficer(null)
        }}
        canManage={Boolean(currentUser && isPlatformAdministrator(currentUser.role, currentUser.has_admin_access))}
      />
    </Tabs>
  )
}
