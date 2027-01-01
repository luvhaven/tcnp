"use client"

import { useState, useMemo } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tabs } from "@/components/ui/tabs"
import { Megaphone, MoreVertical, Plus, Trash2, Users } from "lucide-react"
import { format, isValid, parseISO, startOfDay } from "date-fns"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { isOpenProgramme } from '@/lib/use-programmes'
import ProgramExport, { canExportProgram } from "@/components/programs/ProgramExport"
import ProgramSchedule from "@/components/programs/ProgramSchedule"
import { AddProgramOfficersDialog } from "@/components/programs/AddProgramOfficersDialog"
import { RequestAvailabilityButton, AvailabilityRosterButton } from "@/components/missions/MissionAvailability"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { isAdmin, isPlatformAdministrator } from "@/lib/utils"
import { isCommandAuthority } from "@/lib/unit-access"
import { isProgrammeHead } from "@/lib/programme-head"
import { OfficerPicker } from "@/components/platform/OfficerPicker"
import { ErrorState } from "@/components/ui/error-state"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { HoodTabs } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Fact, Facts, SearchField, SidePanel, Toolbar, WithSidePanel } from "@/components/route/PageParts"
import { FormFooter, Notice } from "@/components/journeys/FormParts"
import { Cell, GroupedList, ListGroup, ListRow } from "@/components/journeys/GroupedList"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"

type Program = {
  id: string
  name: string
  description: string | null
  theatre_id: string | null
  start_date: string
  end_date: string | null
  status: string
  created_at: string
  /** The Head of Operations; absent until the database has the column. */
  hop_user_id?: string | null
  theatres: { name: string } | null
}


/** Programme dates are stored as calendar dates; parse them as local days. */
function parseProgramDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const date = parseISO(value)
  return isValid(date) ? date : null
}

/** "Mon 28 Dec 2026", then "to Thu 31 Dec 2026" when it runs longer than a day. */
function programmeDates(program: Pick<Program, 'start_date' | 'end_date'>): { from: string; until?: string } {
  const start = parseProgramDate(program.start_date), end = parseProgramDate(program.end_date)
  return {
    from: start ? format(start, 'EEE d MMM yyyy') : 'No date',
    until: end && (!start || end.getTime() !== start.getTime()) ? `to ${format(end, 'EEE d MMM yyyy')}` : undefined,
  }
}

/**
 * Soonest upcoming (or still running) first, then past programmes with the
 * most recent first. Undated programmes go last.
 */
function compareByStartDate(a: Program, b: Program, today: Date): number {
  const aStart = parseProgramDate(a.start_date)
  const bStart = parseProgramDate(b.start_date)
  if (!aStart || !bStart) return aStart ? -1 : bStart ? 1 : 0
  const aLast = parseProgramDate(a.end_date) ?? aStart
  const bLast = parseProgramDate(b.end_date) ?? bStart
  const aUpcoming = aLast >= today
  const bUpcoming = bLast >= today
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1
  return aUpcoming ? aStart.getTime() - bStart.getTime() : bStart.getTime() - aStart.getTime()
}

/** 'open' is the working list: being planned or running. */
type StatusFilter = 'open' | 'planning' | 'active' | 'completed' | 'archived' | 'all'

const getStatusLabel = (status?: string | null) => status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown'

/** What is running comes first, then what is being planned, then the past. The order inside a group is kept. */
const STATUS_ORDER = ['active', 'planning', 'completed', 'archived']
function groupByStatus(programs: Program[]): { status: string; programs: Program[] }[] {
  const others = [...new Set(programs.map(program => program.status))].filter(status => !STATUS_ORDER.includes(status))
  return [...STATUS_ORDER, ...others]
    .map(status => ({ status, programs: programs.filter(program => program.status === status) }))
    .filter(group => group.programs.length > 0)
}

/** Programme, dates, Theatre, and on a wide screen its HOP. */
const COLUMNS = "nav:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.1fr)] min-[1320px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)]"
const WIDE_ONLY = "hidden min-[1320px]:block"

const BLANK_FORM = { name: '', description: '', theatre_id: '', start_date: '', end_date: '', status: 'planning' }

export default function ProgramsClient({
  initialPrograms,
  initialProgramsError = false,
  initialTheatres,
  initialTheatresError = false,
}: {
  initialPrograms: Program[]
  initialProgramsError?: boolean
  initialTheatres: any[]
  initialTheatresError?: boolean
}) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  // Programs are owned by leadership. This page previously rendered Create /
  // Edit / Delete to every authenticated officer, so a Delta Oscar saw the same
  // destructive controls a Captain did. RLS is the real boundary, but shipping
  // buttons that either silently no-op or genuinely destroy a program is not a
  // choice we get to leave to the database.
  const { data: currentUser } = useCurrentUser()
  const canManagePrograms = isAdmin(currentUser?.role, currentUser?.has_admin_access)
  // The same check app/api/missions/request-availability/route.ts applies
  // (isCommandAuthority mirrors SQL is_admin()). It is deliberately not
  // isAdmin(): that also admits `hod` and `hop`, whom the API refuses.
  const canRequestAvailability = !!currentUser && isCommandAuthority(currentUser.role, currentUser.has_admin_access)
  // Deleting goes by the same rule: the server and the database refuse the
  // two extra roles isAdmin() admits.
  const canDeletePrograms = canRequestAvailability
  const canExport = canExportProgram(currentUser)
  // The panel's menu opens one of the two availability dialogs.
  const [availabilityDialog, setAvailabilityDialog] = useState<{ programId: string; kind: 'request' | 'roster' } | null>(null)
  // Adding named officers without an availability request. Platform
  // administrators only: /api/admin/bulk-assign-program refuses anyone else.
  const canAddOfficers = isPlatformAdministrator(currentUser?.role, currentUser?.has_admin_access)
  // Choosing the HOP hands out administrator rights over a programme, so it
  // stays with platform administrators (guard_programme_hop() enforces it).
  const canChooseHop = canAddOfficers
  const isHop = (program: Program | null) => isProgrammeHead(program, currentUser?.id)
  const [addOfficersTo, setAddOfficersTo] = useState<{ id: string; name: string } | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Program | null>(null)
  const [search, setSearch] = useState('')
  /** The Programme whose panel is open. */
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [formData, setFormData] = useState(BLANK_FORM)
  // What the form opened with, to know when closing it would lose something.
  const [savedForm, setSavedForm] = useState(BLANK_FORM)
  // Kept apart from the form fields: it is sent only when it was changed.
  const [hop, setHop] = useState<{ id: string; name: string } | null>(null)
  const [choosingHop, setChoosingHop] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleProgram, setScheduleProgram] = useState<Program | null>(null)

  // ── Inline Theatre Creation ────────────────────────────────────────────────
  const [theatreDialogOpen, setTheatreDialogOpen] = useState(false)
  const [newTheatreName, setNewTheatreName] = useState('')
  const [newTheatreLocation, setNewTheatreLocation] = useState('')
  const [creatingTheatre, setCreatingTheatre] = useState(false)

  const handleCreateTheatre = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTheatreName.trim()) return
    setCreatingTheatre(true)
    try {
      const { data, error } = await supabase
        .from('theatres')
        .insert([{ name: newTheatreName.trim(), address: newTheatreLocation.trim() || '', city: null }])
        .select()
        .single()
      if (error) throw error
      // Invalidate theatres query so dropdown refreshes
      queryClient.invalidateQueries({ queryKey: ['theatres'] })
      // Immediately select the new theatre
      setFormData(prev => ({ ...prev, theatre_id: data.id }))
      toast.success(`Theatre "${data.name}" added and selected`)
      setTheatreDialogOpen(false)
      setNewTheatreName('')
      setNewTheatreLocation('')
    } catch (err) {
      notifyError(err, 'We could not add this Theatre')
    } finally {
      setCreatingTheatre(false)
    }
  }

  // React Query: Fetch Programs
  // NOTE: several other pages (Papas, Cheetahs, Officers, Nests) also query
  // `programs` under the plain `['programs']` key but with different
  // `select()` shapes (some omitting `status`/`theatres` entirely). Since
  // React Query treats the key as one shared cache slot, whichever query
  // resolved LAST used to overwrite this page's data with its own narrower
  // shape — causing the flicker and "Unknown" status you'd see here. Each
  // page now uses a shape-specific key (`['programs', 'full']` here) so they
  // no longer collide; `invalidateQueries({queryKey:['programs']})` below
  // still refreshes all of them via React Query's key-prefix matching.
  // A failed server read seeds nothing (it is not a fresh empty list), so the
  // client fetches and an error shows instead of "No programs registered".
  const { data: programs = [], isPending: programsPending, isError: programsFailed, isFetching: programsFetching, refetch: refetchPrograms } = useQuery({
    queryKey: ['programs', 'full'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('programs')
        .select(`*, theatres(name)`)
        .order('start_date', { ascending: true })
      if (error) throw error
      return data as Program[]
    },
    initialData: initialProgramsError ? undefined : initialPrograms,
    initialDataUpdatedAt: 0,
  })

  // HOP names are read on their own, so the list never depends on them.
  const hopIds = useMemo(() => [...new Set(programs.map(p => p.hop_user_id).filter((id): id is string => Boolean(id)))].sort(), [programs])
  const { data: hopNames = {} } = useQuery({
    queryKey: ['programme-hop-names', hopIds],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from('users').select('id, full_name').in('id', hopIds)
      if (error) throw error
      return Object.fromEntries(((data ?? []) as Array<{ id: string; full_name: string | null }>).map(row => [row.id, row.full_name || 'Unnamed officer'])) as Record<string, string>
    },
    enabled: hopIds.length > 0,
    staleTime: 5 * 60_000,
  })

  // React Query: Fetch Theatres
  const { data: theatres = [] } = useQuery({
    queryKey: ['theatres'],
    queryFn: async () => {
      const { data, error } = await supabase.from('theatres').select('*').order('name')
      if (error) throw error
      return data
    },
    initialData: initialTheatresError ? undefined : initialTheatres,
  })

  // React Query: Mutations
  const saveMutation = useMutation({
    mutationFn: async (data: any) => {
      if (editing) {
        await mustSave(supabase.from('programs').update(data).eq('id', editing.id).select('id'), 'You can no longer edit this programme.')
      } else {
        const { error } = await supabase.from('programs').insert([data])
        if (error) throw error
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] })
      toast.success(editing ? 'Programme updated' : 'Programme created')
      setDialogOpen(false)
      setEditing(null)
      resetForm()
    },
    onError: (error: any) => {
      notifyError(error, 'We could not save this programme')
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      // The server removes the programme's own title assignments first; a
      // direct delete turned them into permanent titles and clashed with
      // titles officers already held ("That already exists").
      const response = await fetch(`/api/programs/${id}`, { method: 'DELETE' })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new UserFacingError(body?.error || 'The programme could not be deleted.')
      }
      return id
    },
    onSuccess: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['programs', 'full'] })
      queryClient.setQueryData<Program[]>(['programs', 'full'], old => old?.filter(p => p.id !== deletedId))
      toast.success('Programme deleted')
    },
    onError: (error) => {
      notifyError(error, 'We could not delete this programme')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] })
    }
  })

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string, status: string }) => {
      await mustSave(supabase.from('programs').update({ status }).eq('id', id).select('id'))
      return { id, status }
    },
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey: ['programs', 'full'] })
      const previousPrograms = queryClient.getQueryData<Program[]>(['programs', 'full'])
      if (previousPrograms) {
        queryClient.setQueryData<Program[]>(['programs', 'full'], old =>
          old?.map(p => p.id === id ? { ...p, status } : p)
        )
      }
      return { previousPrograms }
    },
    onError: (err, variables, context) => {
      queryClient.setQueryData(['programs', 'full'], context?.previousPrograms)
      notifyError(err, 'We could not change the status')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] })
    }
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManagePrograms && !isHop(editing)) {
      toast.error('Only Command and leadership can create or edit a programme.')
      return
    }
    const hopId = hop?.id ?? null
    const data = {
      ...formData,
      theatre_id: formData.theatre_id || null,
      // The end date is optional; an empty text is refused by the date column.
      end_date: formData.end_date || null,
      ...(canChooseHop && hopId !== (editing?.hop_user_id ?? null) ? { hop_user_id: hopId } : {}),
    }
    saveMutation.mutate(data)
  }

  const handleEdit = (program: Program) => {
    setEditing(program)
    const loaded = {
      name: program.name,
      description: program.description || '',
      theatre_id: program.theatre_id || '',
      start_date: program.start_date.split('T')[0],
      end_date: program.end_date ? program.end_date.split('T')[0] : '',
      status: program.status
    }
    setFormData(loaded)
    setSavedForm(loaded)
    setHop(program.hop_user_id ? { id: program.hop_user_id, name: hopNames[program.hop_user_id] ?? 'Current HOP' } : null)
    setChoosingHop(false)
    setDialogOpen(true)
  }

  // Hiding a button is presentation, not authorisation — re-check at the point
  // of action so a stale render or a console call still can't get through.
  const handleDelete = async (program: Program) => {
    if (!canDeletePrograms) {
      toast.error('Only Command and leadership can delete a programme.')
      return
    }
    if (!await confirm({
      title: `Delete ${program.name}?`,
      message: `Its schedule goes with it, and its officers lose the titles they hold on it. This cannot be undone. To keep the record, archive it instead.`,
      confirmText: 'Delete programme',
      requireInput: program.name.trim(),
      variant: 'destructive',
    })) return
    deleteMutation.mutate(program.id)
  }

  const handleStatusChange = async (id: string, newStatus: string, name?: string) => {
    const ownProgramme = newStatus !== 'archived' && isHop(programs.find(p => p.id === id) ?? null)
    if (!canManagePrograms && !ownProgramme) {
      toast.error('Only Command and leadership can change a programme’s status.')
      return
    }
    if (newStatus === 'completed' && !await confirm({
      title: 'Complete programme',
      message: `Mark ${name ? `"${name}"` : 'this programme'} as completed? It will no longer be treated as a live programme.`,
      confirmText: 'Mark completed',
    })) return
    if (newStatus === 'archived' && !await confirm({
      title: 'Archive programme',
      message: `Archive ${name ? `"${name}"` : 'this programme'}? It moves out of the working list into the archive.`,
      confirmText: 'Archive',
    })) return
    statusMutation.mutate({ id, status: newStatus })
  }

  const resetForm = () => {
    setFormData(BLANK_FORM)
    setSavedForm(BLANK_FORM)
    setHop(null)
    setChoosingHop(false)
  }

  const openSchedule = (program: Program) => {
    setScheduleProgram(program)
    setScheduleOpen(true)
  }

  const openDialog = () => {
    setEditing(null)
    resetForm()
    setDialogOpen(true)
  }

  const filteredPrograms = useMemo(() => {
    const today = startOfDay(new Date())
    return programs.filter((program) => {
      const matchesSearch = search.trim() === '' || 
        program.name.toLowerCase().includes(search.toLowerCase()) ||
        (program.theatres?.name && program.theatres.name.toLowerCase().includes(search.toLowerCase())) ||
        (program.description && program.description.toLowerCase().includes(search.toLowerCase()))

      // Finished and archived ones used to stay in the list they had "moved out
      // of". A search still looks through every one of them.
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'open' ? search.trim() !== '' || isOpenProgramme(program) : program.status === statusFilter)
      return matchesSearch && matchesStatus
    }).sort((a, b) => compareByStartDate(a, b, today))
  }, [programs, search, statusFilter])

  const counts = (status: StatusFilter) => status === 'all' ? programs.length : programs.filter(program => status === 'open' ? isOpenProgramme(program) : program.status === status).length
  const nothingRead = programsFailed && programs.length === 0
  const hiddenByList = statusFilter === 'open' && !search.trim() ? programs.length - filteredPrograms.length : 0
  const chosen = chosenId ? filteredPrograms.find(program => program.id === chosenId) ?? null : null
  const availabilityFor = availabilityDialog ? programs.find(program => program.id === availabilityDialog.programId) ?? null : null

  /** The Programme chosen in the list: its facts, its schedule, and whatever this officer may do with it. */
  const panelOf = (program: Program) => {
    // The programme's own HOP runs it, except deleting and archiving.
    const heads = isHop(program)
    const canEditProgram = canManagePrograms || heads
    const showAvailability = (canRequestAvailability || heads) && ['planning', 'active'].includes(program.status)
    const showAddOfficers = (canAddOfficers || heads) && ['planning', 'active'].includes(program.status)
    const hasOverflowActions = canExport || showAvailability || canDeletePrograms
    const dates = programmeDates(program)

    return (
      <SidePanel
        title={program.name}
        detail={getStatusLabel(program.status)}
        onClose={() => setChosenId(null)}
        actions={(
          <>
            {/* What most officers come for, so it is never inside the menu. */}
            <Button variant="dark" className="!basis-full" onClick={() => openSchedule(program)}>Schedule</Button>
            {/* The next step of its life, for whoever may take it. */}
            {canEditProgram && program.status === 'planning' && (
              <Button variant="outline" className="!basis-full" onClick={() => handleStatusChange(program.id, 'active', program.name)}>Activate</Button>
            )}
            {canEditProgram && program.status === 'active' && (
              <Button variant="outline" className="!basis-full" onClick={() => handleStatusChange(program.id, 'completed', program.name)}>Complete</Button>
            )}
            {canManagePrograms && program.status === 'completed' && (
              <Button variant="outline" className="!basis-full" onClick={() => handleStatusChange(program.id, 'archived', program.name)}>Archive</Button>
            )}
            {showAddOfficers && (
              <Button variant="outline" className="!basis-28" onClick={() => setAddOfficersTo({ id: program.id, name: program.name })}>Add officers</Button>
            )}
            {canEditProgram && (
              <Button variant="outline" className="!basis-16" onClick={() => handleEdit(program)} aria-label={`Edit ${program.name}`}>Edit</Button>
            )}
            {hasOverflowActions && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" className="!flex-none" aria-label={`More actions for ${program.name}`}><MoreVertical aria-hidden="true" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {showAvailability && (
                    <>
                      <DropdownMenuItem onSelect={() => setAvailabilityDialog({ programId: program.id, kind: 'request' })}>
                        <Megaphone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Request availability
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setAvailabilityDialog({ programId: program.id, kind: 'roster' })}>
                        <Users className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Availability roster
                      </DropdownMenuItem>
                    </>
                  )}
                  {canExport && <ProgramExport programId={program.id} programName={program.name} />}
                  {canDeletePrograms && (
                    <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" aria-label={`Delete ${program.name}`} onSelect={() => handleDelete(program)}>
                      <Trash2 className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Delete programme
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        )}
      >
        <Facts className="border-y border-border">
          <Fact name="Dates" detail={dates.until}>{dates.from}</Fact>
          <Fact name="Theatre">{program.theatres?.name ?? <span className={isOpenProgramme(program) ? 'text-warning-text' : 'font-normal text-muted-foreground'}>No Theatre chosen</span>}</Fact>
          <Fact name="HOP" detail={heads ? 'This is you' : undefined}>
            {program.hop_user_id ? hopNames[program.hop_user_id] ?? '…' : <span className="font-normal text-muted-foreground">No HOP chosen</span>}
          </Fact>
          {program.description && <Fact name="About"><span className="whitespace-pre-line font-normal">{program.description}</span></Fact>}
        </Facts>
      </SidePanel>
    )
  }

  return (
    <>
      <PageHood
        title="Programmes"
        description={programs.length === 0 ? undefined : `${counts('active')} active, ${counts('planning')} being planned`}
        actions={canManagePrograms && (
          <Button onClick={openDialog}>
            <Plus aria-hidden="true" />
            Add programme
          </Button>
        )}
        quick={canManagePrograms ? (
          <Button size="icon" aria-label="Add programme" onClick={openDialog}>
            <Plus aria-hidden="true" />
          </Button>
        ) : undefined}
      />

      <div className="space-y-4">
        <Toolbar>
          <SearchField
            label="Search programmes"
            placeholder="Name, Theatre or description"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Tabs value={statusFilter} onValueChange={next => setStatusFilter(next as StatusFilter)} className="min-w-0 max-w-full">
            <HoodTabs
              flush
              label="Show programmes"
              items={([
                ['open', 'Current'], ['planning', 'Planning'], ['active', 'Active'], ['completed', 'Completed'], ['archived', 'Archived'], ['all', 'All'],
              ] as const).map(([value, label]) => ({ value, label, count: nothingRead ? null : counts(value) }))}
            />
          </Tabs>
        </Toolbar>

        {programsFailed && programs.length > 0 && (
          <Notice role="alert" action={<Button variant="outline" pending={programsFetching} onClick={() => { void refetchPrograms() }}>Try again</Button>}>
            <b className="font-bold">The list could not be refreshed.</b> This is the last one we loaded.
          </Notice>
        )}

        <WithSidePanel panel={chosen && panelOf(chosen)}>
          {nothingRead ? (
            <div className="rounded-xl bg-card">
              <ErrorState
                title="Programmes did not load"
                onRetry={() => { void refetchPrograms() }}
                retrying={programsFetching}
              />
            </div>
          ) : programsPending ? <ListSkeleton label="Loading programmes" rows={4} />
          : filteredPrograms.length === 0 ? (
            <div className="rounded-xl bg-card">
              {programs.length === 0 ? (
                <RoadMessage
                  title="No programmes yet"
                  action={canManagePrograms && (
                    <Button variant="outline" onClick={openDialog}>
                      <Plus aria-hidden="true" />
                      Add first programme
                    </Button>
                  )}
                >
                  {canManagePrograms ? 'Papas, journeys and duty teams all belong to a programme, so start with one.' : 'They are listed here once Command adds them.'}
                </RoadMessage>
              ) : search.trim() ? (
                <RoadMessage title="No programmes found" action={<Button variant="outline" onClick={() => setSearch('')}>Clear search</Button>}>
                  Nothing matched &ldquo;{search.trim()}&rdquo;. Check the spelling, or clear the search.
                </RoadMessage>
              ) : statusFilter === 'open' ? (
                <RoadMessage title="Nothing is being planned or running" action={<Button variant="outline" onClick={() => setStatusFilter('all')}>Show all programmes</Button>}>
                  Completed and archived programmes are still here.
                </RoadMessage>
              ) : (
                <RoadMessage title={`No ${getStatusLabel(statusFilter).toLowerCase()} Programmes`} action={<Button variant="outline" onClick={() => setStatusFilter('open')}>Show current programmes</Button>} />
              )}
            </div>
          ) : (
            <GroupedList grid={COLUMNS} headings={[{ label: 'Programme' }, { label: 'Dates' }, { label: 'Theatre' }, { label: 'HOP', className: WIDE_ONLY }]}>
              {groupByStatus(filteredPrograms).map(group => (
                <ListGroup key={group.status} title={getStatusLabel(group.status)} count={group.programs.length}>
                  {group.programs.map(program => {
                    const selected = program.id === chosen?.id
                    const dates = programmeDates(program)
                    const hopName = program.hop_user_id ? `${hopNames[program.hop_user_id] ?? '…'}${isHop(program) ? ' (you)' : ''}` : null
                    const noTheatre = !program.theatres?.name && isOpenProgramme(program)
                    return (
                      <ListRow key={program.id} grid={COLUMNS} selected={selected} onOpen={() => setChosenId(program.id)}>
                        {/* A phone: the name with its dates and Theatre under it. */}
                        <span className="block min-w-0 flex-1 nav:hidden">
                          <Cell selected={selected} title={program.name} detail={[dates.from, dates.until].filter(Boolean).join(' ')} />
                          <Cell selected={selected} detail={program.theatres?.name} missing={noTheatre ? 'No Theatre chosen' : undefined} />
                          {hopName && <Cell selected={selected} detail={`HOP: ${hopName}`} />}
                        </span>
                        <Cell className="hidden nav:block" selected={selected} title={program.name} detail={program.description ? <span className="line-clamp-1">{program.description}</span> : undefined} />
                        <Cell className="hidden nav:block" selected={selected} title={dates.from} detail={dates.until} />
                        <Cell className="hidden nav:block" selected={selected} title={program.theatres?.name} detail={!program.theatres?.name && !noTheatre ? 'None' : undefined} missing={noTheatre ? 'No Theatre chosen' : undefined} />
                        <Cell className={WIDE_ONLY} selected={selected} title={hopName ?? undefined} detail={hopName ? undefined : 'No HOP chosen'} />
                      </ListRow>
                    )
                  })}
                </ListGroup>
              ))}
            </GroupedList>
          )}
          {hiddenByList > 0 && filteredPrograms.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2 text-body text-muted-foreground nav:px-0">
              <span>{hiddenByList} more {hiddenByList === 1 ? 'is' : 'are'} completed or archived.</span>
              <Button variant="outline" onClick={() => setStatusFilter('all')}>Show all programmes</Button>
            </div>
          )}
        </WithSidePanel>
      </div>

      {/* Opened from the panel's menu; only the dialog is wanted here, not its button. */}
      {availabilityFor && (
        <>
          <RequestAvailabilityButton
            programId={availabilityFor.id}
            programName={availabilityFor.name}
            triggerClassName="hidden"
            open={availabilityDialog?.kind === 'request'}
            onOpenChange={open => setAvailabilityDialog(open ? { programId: availabilityFor.id, kind: 'request' } : null)}
          />
          <AvailabilityRosterButton
            programId={availabilityFor.id}
            programName={availabilityFor.name}
            canAssign={canAddOfficers || isHop(availabilityFor)}
            triggerClassName="hidden"
            open={availabilityDialog?.kind === 'roster'}
            onOpenChange={open => setAvailabilityDialog(open ? { programId: availabilityFor.id, kind: 'roster' } : null)}
          />
        </>
      )}

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen && (!editing || programs.some(program => program.id === editing.id))} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(savedForm) || (hop?.id ?? null) !== (editing?.hop_user_id ?? null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add a programme'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="mt-4 space-y-5">
            <Field id="name" label="Name" required>
              {(control) => <Input {...control} required placeholder="e.g. WOFBEC 2026" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />}
            </Field>

            <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
              <Field id="start_date" label="Starts" required>
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    required
                    value={formData.start_date}
                    onChange={(e) => {
                      const start = e.target.value
                      // Keep a valid end date (dates are yyyy-MM-dd, so they compare as strings);
                      // clear it only when the new start falls after it.
                      setFormData(prev => ({
                        ...prev,
                        start_date: start,
                        end_date: prev.end_date && start && prev.end_date < start ? '' : prev.end_date,
                      }))
                    }}
                  />
                )}
              </Field>
              <Field id="end_date" label="Ends">
                {(control) => <Input {...control} type="date" min={formData.start_date || undefined} value={formData.end_date} onChange={(e) => setFormData({ ...formData, end_date: e.target.value })} />}
              </Field>

              <div>
                <Field id="theatre_id" label="Theatre">
                  {(control) => (
                    <Select
                      value={formData.theatre_id || 'unassigned'}
                      onValueChange={(value) => setFormData({ ...formData, theatre_id: value === 'unassigned' ? '' : value })}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue placeholder="Choose a Theatre" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">No Theatre</SelectItem>
                        {theatres.map((theatre: any) => (
                          <SelectItem key={theatre.id} value={theatre.id}>
                            {theatre.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Button type="button" variant="ghost" className="-ml-2 mt-1 px-2" onClick={() => setTheatreDialogOpen(true)}>
                  <Plus aria-hidden="true" />
                  Add a new Theatre
                </Button>
              </div>
              <Field id="status" label="Status" required>
                {(control) => (
                  <Select value={formData.status} onValueChange={(value) => setFormData({ ...formData, status: value })}>
                    <SelectTrigger {...control}>
                      <SelectValue placeholder="Choose a status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="planning">Planning</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                      {canManagePrograms && <SelectItem value="archived">Archived</SelectItem>}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>

            <Field id="description" label="Description">
              {(control) => <Textarea {...control} placeholder="What it is for, in a line or two" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} />}
            </Field>

            {canChooseHop && (
              <div role="group" aria-labelledby="hop-label" className="space-y-2.5 rounded-lg bg-muted px-3.5 py-3 [--sf:var(--muted)]">
                <p id="hop-label" className="text-body font-semibold">Head of Operations (HOP)</p>
                <p className="text-caption text-muted-foreground">
                  Runs this programme with administrator rights over it only: its details, schedule, officers, journeys and duty teams. The rights end when the programme is completed.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-[1_1_10rem] break-words text-row">{hop ? hop.name : 'No HOP chosen'}</span>
                  {hop && (
                    <Button type="button" variant="ghost" onClick={() => setHop(null)}>Remove HOP</Button>
                  )}
                  <Button type="button" variant="outline" aria-expanded={choosingHop} onClick={() => setChoosingHop(open => !open)}>
                    {choosingHop ? 'Close list' : hop ? 'Change HOP' : 'Choose HOP'}
                  </Button>
                </div>
                {choosingHop && (
                  <OfficerPicker
                    label="Find the HOP"
                    selected={hop ? [hop.id] : []}
                    onToggle={officer => {
                      setHop(hop?.id === officer.id ? null : { id: officer.id, name: officer.full_name || 'Unnamed officer' })
                      setChoosingHop(false)
                    }}
                  />
                )}
              </div>
            )}

            <FormFooter>
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={saveMutation.isPending}>
                {editing ? 'Save changes' : 'Create programme'}
              </Button>
            </FormFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AddProgramOfficersDialog
        program={addOfficersTo && programs.some(program => program.id === addOfficersTo.id) ? addOfficersTo : null}
        onClose={() => setAddOfficersTo(null)}
      />

      {/* ── Quick-Create Theatre Dialog ─────────────────────────────────── */}
      <Dialog open={theatreDialogOpen} onOpenChange={setTheatreDialogOpen} dirty={Boolean(newTheatreName || newTheatreLocation)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a Theatre</DialogTitle>
            <DialogDescription>It is chosen for this programme as soon as it is added.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTheatre} className="mt-4 space-y-5">
            <Field id="new_theatre_name" label="Name" required>
              {(control) => <Input {...control} required autoFocus placeholder="e.g. Covenant Place Arena" value={newTheatreName} onChange={(e) => setNewTheatreName(e.target.value)} />}
            </Field>
            <Field id="new_theatre_location" label="Address">
              {(control) => <Input {...control} placeholder="e.g. 45 Shehu Shagari Way, Abuja" value={newTheatreLocation} onChange={(e) => setNewTheatreLocation(e.target.value)} />}
            </Field>
            <div className="flex justify-end gap-2 max-sm:[&>*]:flex-1">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={creatingTheatre}>
                Add Theatre
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={scheduleOpen && programs.some(program => program.id === scheduleProgram?.id)} onOpenChange={setScheduleOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Schedule</DialogTitle>
            <DialogDescription>{scheduleProgram?.name}</DialogDescription>
          </DialogHeader>
          {scheduleProgram && <div className="mt-4"><ProgramSchedule programId={scheduleProgram.id} canManage={canManagePrograms || isHop(scheduleProgram)} /></div>}
        </DialogContent>
      </Dialog>
    </>
  )
}
