"use client"

import { useState, useMemo } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { DEFAULT_PROGRAMME_KEY } from "@/lib/default-programme"
import { useDefaultProgrammeId } from "@/lib/use-default-programme"
import { isPlatformAdminAuthority } from "@/lib/unit-access"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Calendar, Plus, Edit, Trash2, Archive, CheckCircle, Building2, Search, MoreHorizontal, Megaphone, Users, UserPlus, UserMinus } from "lucide-react"
import { format, isValid, parseISO, startOfDay } from "date-fns"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { isOpenProgramme } from '@/lib/use-programmes'
import { motion, AnimatePresence } from "framer-motion"
import ProgramExport, { canExportProgram } from "@/components/programs/ProgramExport"
import ProgramSchedule from "@/components/programs/ProgramSchedule"
import { AddProgramOfficersDialog } from "@/components/programs/AddProgramOfficersDialog"
import SubTeamLeadsDialog from "@/components/programs/SubTeamLeadsDialog"
import { RequestAvailabilityButton, AvailabilityRosterButton } from "@/components/missions/MissionAvailability"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { isAdmin, isPlatformAdministrator } from "@/lib/utils"
import { isCommandAuthority } from "@/lib/unit-access"
import { isProgrammeHead } from "@/lib/programme-head"
import { OfficerPicker } from "@/components/platform/OfficerPicker"
import { ErrorState } from "@/components/ui/error-state"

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

function formatProgramDate(value: string | null | undefined): string {
  const date = parseProgramDate(value)
  return date ? format(date, 'dd MMM yyyy') : '—'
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
  // The programme every picker in the app opens on. Only an admin chooses it
  // (set_default_programme checks again).
  const defaultProgrammeId = useDefaultProgrammeId()
  const canChooseDefault = isPlatformAdminAuthority(currentUser?.role, currentUser?.has_admin_access)
  const [choosingDefault, setChoosingDefault] = useState(false)
  const makeDefault = async (program: Program) => {
    if (!canChooseDefault || choosingDefault) return
    setChoosingDefault(true)
    try {
      const { error } = await (supabase as any).rpc('set_default_programme', { target_program: program.id })
      if (error) throw error
      queryClient.setQueryData(DEFAULT_PROGRAMME_KEY, program.id)
      toast.success(`${program.name} is now the default programme`)
    } catch (error) {
      notifyError(error, 'The default programme could not be changed')
    } finally {
      setChoosingDefault(false)
    }
  }
  // The same check app/api/missions/request-availability/route.ts applies
  // (isCommandAuthority mirrors SQL is_admin()). It is deliberately not
  // isAdmin(): that also admits `hod` and `hop`, whom the API refuses.
  const canRequestAvailability = !!currentUser && isCommandAuthority(currentUser.role, currentUser.has_admin_access)
  // Deleting goes by the same rule: the server and the database refuse the
  // two extra roles isAdmin() admits.
  const canDeletePrograms = canRequestAvailability
  const canExport = canExportProgram(currentUser)
  // One availability dialog per programme row; the phone overflow menu opens
  // the same dialog the desktop button does.
  const [availabilityDialog, setAvailabilityDialog] = useState<{ programId: string; kind: 'request' | 'roster' } | null>(null)
  // Adding named officers without an availability request. Platform
  // administrators only: /api/admin/bulk-assign-program refuses anyone else.
  const canAddOfficers = isPlatformAdministrator(currentUser?.role, currentUser?.has_admin_access)
  // Choosing the HOP hands out administrator rights over a programme, so it
  // stays with platform administrators (guard_programme_hop() enforces it).
  const canChooseHop = canAddOfficers
  const isHop = (program: Program | null) => isProgrammeHead(program, currentUser?.id)
  const [addOfficersTo, setAddOfficersTo] = useState<{ id: string; name: string } | null>(null)
  // Removing a Sub-Team Lead: leadership, and the HOP of an open Programme.
  const canRemoveSubLeads = canAddOfficers || currentUser?.role === 'head_of_command'
  const [subLeadsFor, setSubLeadsFor] = useState<{ id: string; name: string } | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Program | null>(null)
  const [search, setSearch] = useState('')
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
  const { data: programs = [], isError: programsFailed, isFetching: programsFetching, refetch: refetchPrograms } = useQuery({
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
        await mustSave(supabase.from('programs').update(data).eq('id', editing.id).select('id'), 'You can no longer edit this Programme.')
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
      notifyError(error, 'We could not save this Programme')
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
        throw new UserFacingError(body?.error || 'The Programme could not be deleted.')
      }
      return id
    },
    onSuccess: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['programs', 'full'] })
      queryClient.setQueryData<Program[]>(['programs', 'full'], old => old?.filter(p => p.id !== deletedId))
      toast.success('Programme deleted')
    },
    onError: (error) => {
      notifyError(error, 'We could not delete this Programme')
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
      toast.error('Only Command and leadership can create or edit a Programme.')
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
      toast.error('Only Command and leadership can delete a Programme.')
      return
    }
    if (!await confirm({
      title: `Delete ${program.name}?`,
      message: `Its schedule goes with it, and its officers lose the titles they hold on it. This cannot be undone. To keep the record, archive it instead.`,
      confirmText: 'Delete Programme',
      requireInput: program.name.trim(),
      variant: 'destructive',
    })) return
    deleteMutation.mutate(program.id)
  }

  const handleStatusChange = async (id: string, newStatus: string, name?: string) => {
    const ownProgramme = newStatus !== 'archived' && isHop(programs.find(p => p.id === id) ?? null)
    if (!canManagePrograms && !ownProgramme) {
      toast.error('Only Command and leadership can change a Programme’s status.')
      return
    }
    if (newStatus === 'completed' && !await confirm({
      title: 'Complete Programme',
      message: `Mark ${name ? `"${name}"` : 'this Programme'} as completed? It will no longer be treated as a live Programme.`,
      confirmText: 'Mark completed',
    })) return
    if (newStatus === 'archived' && !await confirm({
      title: 'Archive Programme',
      message: `Archive ${name ? `"${name}"` : 'this Programme'}? It moves out of the working list into the archive.`,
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

  const getStatusColor = (status?: string | null) => {
    if (!status) return 'bg-gray-500'
    const colors: Record<string, string> = {
      planning: 'bg-blue-500',
      active: 'bg-green-500',
      completed: 'bg-success',
      archived: 'bg-gray-500'
    }
    return colors[status.toLowerCase()] || 'bg-gray-500'
  }

  const getStatusLabel = (status?: string | null) => {
    if (!status) return 'Unknown'
    return status.charAt(0).toUpperCase() + status.slice(1)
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

  return (
    <div className="space-y-6 page-enter">
      <PageHeader
        icon={Calendar}
        title="Programmes & Events"
        description="Central registry of ministry Programmes, Theatre venues, schedules, and rosters."
        actions={canManagePrograms && (
          <Button onClick={openDialog}>
            <Plus aria-hidden="true" />
            Add Programme
          </Button>
        )}
      />

      {/* Stats */}
      {/* Each card doubles as a status filter, so they are real buttons:
          reachable by keyboard and announced as pressed when active. */}
      <StatGrid>
        {([
          { status: 'planning', label: 'Planning', Icon: Calendar, tone: 'info' },
          { status: 'active', label: 'Active', Icon: CheckCircle, tone: 'success' },
          { status: 'completed', label: 'Completed', Icon: CheckCircle, tone: 'primary' },
          { status: 'archived', label: 'Archived', Icon: Archive, tone: 'neutral' },
        ] as const).map(({ status, label, Icon, tone }) => (
          <StatCard
            key={status}
            label={label}
            icon={Icon}
            tone={tone}
            value={programs.filter(p => p.status === status).length}
            selected={statusFilter === status}
            onClick={() => setStatusFilter(prev => prev === status ? 'open' : status)}
          />
        ))}
      </StatGrid>

      <Card className="border-border/60 overflow-hidden">
        <CardHeader className="pb-3 border-b bg-muted/20">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Calendar className="h-4 w-4 text-primary" />
                <span>{statusFilter === 'all' ? 'All Programmes' : statusFilter === 'open' ? 'Planning and active' : `${getStatusLabel(statusFilter)} Programmes`}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Operational lifecycle from initial planning to completion & archiving
              </CardDescription>
            </div>
            {/* The cards above are the status filter; this only widens it. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={statusFilter === 'all'}
              onClick={() => setStatusFilter(prev => prev === 'all' ? 'open' : 'all')}
              className="h-11 self-start bg-background text-xs sm:h-9 sm:self-auto"
            >
              {statusFilter === 'all' ? 'Show planning and active only' : 'Show all Programmes'}
            </Button>
          </div>

          {/* Search bar */}
          <div className="mt-3 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search every Programme by name, Theatre or description…"
                aria-label="Search Programmes"
                className="pl-9 bg-background text-base sm:h-9 sm:text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {search && (
              <Button variant="ghost" size="sm" onClick={() => setSearch('')} className="h-11 text-xs sm:h-9">
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-6">
          {programsFailed && programs.length === 0 ? (
            <ErrorState
              title="Couldn't load Programmes"
              onRetry={() => { void refetchPrograms() }}
              retrying={programsFetching}
            />
          ) : programs.length > 0 && filteredPrograms.length === 0 && statusFilter === 'open' ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <p className="text-sm font-semibold">{search ? 'No matching Programmes found' : 'Nothing is being planned or running'}</p>
              {!search && <Button variant="outline" size="sm" onClick={() => setStatusFilter('all')}>Show all Programmes</Button>}
            </div>
          ) : filteredPrograms.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="h-12 w-12 rounded-2xl bg-muted/60 flex items-center justify-center text-muted-foreground/60 mb-3">
                <Calendar className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">{programs.length > 0 ? 'No matching Programmes found' : 'No Programmes registered'}</p>
              <p className="text-xs text-muted-foreground max-w-sm mt-1">
                {programs.length > 0 ? 'Try adjusting your search terms or status filter.' : 'Create your first Programme to start scheduling Papas, venues, and duties.'}
              </p>
              {canManagePrograms && programs.length === 0 && (
                <Button className="mt-4 gap-1.5 text-xs font-semibold" size="sm" onClick={openDialog}>
                  <Plus className="h-3.5 w-3.5" />
                  Add First Programme
                </Button>
              )}
            </div>
          ) : (
            <motion.div layout className="space-y-3">
              <AnimatePresence>
                {filteredPrograms.map((program) => {
                  const statusBadges: Record<string, { label: string; className: string }> = {
                    active: { label: 'Active', className: 'bg-success/10 text-success border-success/20' },
                    planning: { label: 'Planning', className: 'bg-info/10 text-info border-info/20' },
                    completed: { label: 'Completed', className: 'bg-muted text-muted-foreground border-border' },
                    archived: { label: 'Archived', className: 'bg-muted text-muted-foreground border-border' },
                  }
                  const badgeInfo = statusBadges[program.status] || { label: program.status, className: 'bg-muted' }
                  // The programme's own HOP runs it, except deleting and archiving.
                  const heads = isHop(program)
                  const canEditProgram = canManagePrograms || heads
                  const showAvailability = (canRequestAvailability || heads) && ['planning', 'active'].includes(program.status)
                  const showAddOfficers = (canAddOfficers || heads) && ['planning', 'active'].includes(program.status)
                  const showSubLeads = (canRemoveSubLeads || heads) && ['planning', 'active'].includes(program.status)
                  const hasOverflowActions = canExport || showAvailability || showAddOfficers || canEditProgram || showSubLeads

                  return (
                    <motion.div
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      key={program.id}
                      className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-xl border border-border/70 p-4 transition-all hover:bg-card hover:border-primary/40 hover:shadow-xs sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${getStatusColor(program.status)}`} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="min-w-0 break-words font-semibold text-base text-foreground">{program.name}</h3>
                              <Badge variant="outline" className={`text-xs font-semibold uppercase tracking-wider ${badgeInfo.className}`}>
                                {badgeInfo.label}
                              </Badge>
                              {program.id === defaultProgrammeId ? (
                                <Badge variant="outline" className="text-xs" title="Every programme picker in the app opens on this programme while it is running">
                                  Default
                                </Badge>
                              ) : canChooseDefault && (program.status === 'active' || program.status === 'planning') && (
                                <button
                                  type="button"
                                  className="rounded text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                                  disabled={choosingDefault}
                                  aria-label={`Make ${program.name} the default programme`}
                                  onClick={() => void makeDefault(program)}
                                >
                                  Make default
                                </button>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground break-words flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              {program.theatres?.name ? (
                                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                                  <Building2 className="h-3 w-3 text-muted-foreground" />
                                  {program.theatres.name}
                                </span>
                              ) : (
                                <span>No venue assigned</span>
                              )}
                              <span>•</span>
                              <span>
                                Starts {formatProgramDate(program.start_date)}
                              </span>
                              {program.end_date && (
                                <>
                                  <span aria-hidden="true">•</span>
                                  <span>Ends {formatProgramDate(program.end_date)}</span>
                                </>
                              )}
                            </p>
                            {program.hop_user_id && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                HOP: <span className="font-medium text-foreground">{hopNames[program.hop_user_id] ?? '…'}</span>
                                {heads && ' (you)'}
                              </p>
                            )}
                            {program.description && (
                              <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{program.description}</p>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:justify-end pt-2 sm:pt-0 border-t sm:border-t-0 border-border/40">
                        {showAvailability && (
                          <>
                            <RequestAvailabilityButton
                              programId={program.id}
                              programName={program.name}
                              triggerClassName="hidden sm:inline-flex"
                              open={availabilityDialog?.programId === program.id && availabilityDialog.kind === 'request'}
                              onOpenChange={open => setAvailabilityDialog(open ? { programId: program.id, kind: 'request' } : null)}
                            />
                            <AvailabilityRosterButton
                              programId={program.id}
                              programName={program.name}
                              canAssign={canAddOfficers || heads}
                              triggerClassName="hidden sm:inline-flex"
                              open={availabilityDialog?.programId === program.id && availabilityDialog.kind === 'roster'}
                              onOpenChange={open => setAvailabilityDialog(open ? { programId: program.id, kind: 'roster' } : null)}
                            />
                          </>
                        )}

                        {showAddOfficers && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="hidden h-9 text-xs font-medium sm:inline-flex"
                            onClick={() => setAddOfficersTo({ id: program.id, name: program.name })}
                          >
                            <UserPlus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Add officers
                          </Button>
                        )}

                        {/* The next lifecycle step stays visible on phones, for whoever may take it. */}
                        {canEditProgram && program.status === 'planning' && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-11 text-xs font-semibold text-info hover:bg-info/10 sm:h-9"
                            onClick={() => handleStatusChange(program.id, 'active', program.name)}
                          >
                            Activate
                          </Button>
                        )}

                        {canEditProgram && program.status === 'active' && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-11 text-xs font-semibold text-success hover:bg-success/10 sm:h-9"
                            onClick={() => handleStatusChange(program.id, 'completed', program.name)}
                          >
                            <CheckCircle className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                            Complete
                          </Button>
                        )}

                        {canManagePrograms && program.status === 'completed' && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-11 text-xs font-semibold text-primary hover:bg-primary/10 sm:h-9"
                            onClick={() => handleStatusChange(program.id, 'archived', program.name)}
                          >
                            <Archive className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                            Archive
                          </Button>
                        )}
                        {/* What most officers come for, so it is never inside the menu. */}
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-11 text-xs font-medium sm:h-9"
                          onClick={() => openSchedule(program)}
                        >
                          <Calendar className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          Schedule
                        </Button>
                        {canEditProgram && (
                          <>
                            <Button variant="ghost" size="icon" onClick={() => handleEdit(program)} className="hidden h-9 w-9 hover:bg-primary/10 sm:inline-flex" aria-label={`Edit ${program.name}`}>
                              <Edit className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" aria-hidden="true" />
                            </Button>
                            {canDeletePrograms && (
                              <Button variant="ghost" size="icon" onClick={() => handleDelete(program)} className="hidden h-9 w-9 hover:bg-destructive/10 text-destructive sm:inline-flex" aria-label={`Delete ${program.name}`}>
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                            )}
                          </>
                        )}

                        {/* Phones: the remaining actions live in one menu. On wider screens it holds only the export. */}
                        {hasOverflowActions && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" size="icon" className={`h-11 w-11 shrink-0 sm:h-9 sm:w-9 ${canExport || showSubLeads ? '' : 'sm:hidden'}`} aria-label={`More actions for ${program.name}`}>
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {showAvailability && (
                                <>
                                  <DropdownMenuItem className="sm:hidden" onSelect={() => setAvailabilityDialog({ programId: program.id, kind: 'request' })}>
                                    <Megaphone className="mr-2 h-4 w-4" aria-hidden="true" />
                                    Request availability
                                  </DropdownMenuItem>
                                  <DropdownMenuItem className="sm:hidden" onSelect={() => setAvailabilityDialog({ programId: program.id, kind: 'roster' })}>
                                    <Users className="mr-2 h-4 w-4" aria-hidden="true" />
                                    Availability roster
                                  </DropdownMenuItem>
                                </>
                              )}
                              {showAddOfficers && (
                                <DropdownMenuItem className="sm:hidden" onSelect={() => setAddOfficersTo({ id: program.id, name: program.name })}>
                                  <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                                  Add officers
                                </DropdownMenuItem>
                              )}
                              {showSubLeads && (
                                <DropdownMenuItem onSelect={() => setSubLeadsFor({ id: program.id, name: program.name })}>
                                  <UserMinus className="mr-2 h-4 w-4" aria-hidden="true" />
                                  Sub-Team Leads
                                </DropdownMenuItem>
                              )}
                              {canEditProgram && (
                                <DropdownMenuItem className="sm:hidden" onSelect={() => handleEdit(program)}>
                                  <Edit className="mr-2 h-4 w-4" aria-hidden="true" />
                                  Edit Programme
                                </DropdownMenuItem>
                              )}
                              {canExport && <ProgramExport programId={program.id} programName={program.name} />}
                              {canDeletePrograms && (
                                <>
                                  <DropdownMenuSeparator className="sm:hidden" />
                                  <DropdownMenuItem className="sm:hidden text-destructive focus:text-destructive" onSelect={() => handleDelete(program)}>
                                    <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                                    Delete Programme
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </motion.div>
          )}
        </CardContent>
      </Card>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen && (!editing || programs.some(program => program.id === editing.id))} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(savedForm) || (hop?.id ?? null) !== (editing?.hop_user_id ?? null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Programme' : 'Add New Programme'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Update Programme information' : 'Create a new Programme or event'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="name">Programme Name *</Label>
              <Input
                id="name"
                required
                placeholder="e.g., WOFBEC 2026"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                placeholder="Programme details and objectives..."
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="theatre_id">Theatre</Label>
                  <button
                    type="button"
                    onClick={() => setTheatreDialogOpen(true)}
                    className="-my-2 inline-flex min-h-11 items-center gap-1 px-2 text-xs text-primary hover:underline sm:my-0 sm:min-h-0 sm:px-0"
                  >
                    <Building2 className="h-3 w-3" />
                    New Theatre
                  </button>
                </div>
                <Select
                  value={formData.theatre_id || 'unassigned'}
                  onValueChange={(value) => setFormData({ ...formData, theatre_id: value === 'unassigned' ? '' : value })}
                >
                  <SelectTrigger id="theatre_id">
                    <SelectValue placeholder="Select theatre" />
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
              </div>

              <div className="space-y-2">
                <Label htmlFor="status">Status *</Label>
                <Select
                  value={formData.status}
                  onValueChange={(value) => setFormData({ ...formData, status: value })}
                >
                  <SelectTrigger id="status">
                    <SelectValue placeholder="Select status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="planning">Planning</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    {canManagePrograms && <SelectItem value="archived">Archived</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="start_date">Start Date *</Label>
                <Input
                  id="start_date"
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
              </div>

              <div className="space-y-2">
                <Label htmlFor="end_date">End Date</Label>
                <Input
                  id="end_date"
                  type="date"
                  min={formData.start_date || undefined}
                  value={formData.end_date}
                  onChange={(e) => setFormData({ ...formData, end_date: e.target.value })}
                />
              </div>
            </div>

            {canChooseHop && (
              <div className="space-y-2 rounded-lg border border-border/70 p-3">
                <p className="text-sm font-medium">Head of Operations (HOP)</p>
                <p className="text-xs text-muted-foreground">
                  Runs this Programme with administrator rights over it only: its details, schedule, officers, journeys and duty teams. The rights end when the Programme is completed.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{hop ? hop.name : 'No HOP chosen'}</span>
                  {hop && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setHop(null)}>Remove HOP</Button>
                  )}
                  <Button type="button" variant="outline" size="sm" aria-expanded={choosingHop} onClick={() => setChoosingHop(open => !open)}>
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

            <div className="flex justify-end gap-2">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={saveMutation.isPending}>
                {editing ? 'Update Programme' : 'Create Programme'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Quick-Create Theatre Dialog ─────────────────────────────────── */}
      <AddProgramOfficersDialog
        program={addOfficersTo && programs.some(program => program.id === addOfficersTo.id) ? addOfficersTo : null}
        onClose={() => setAddOfficersTo(null)}
      />
      <SubTeamLeadsDialog
        program={subLeadsFor && programs.some(program => program.id === subLeadsFor.id) ? subLeadsFor : null}
        onClose={() => setSubLeadsFor(null)}
      />

      <Dialog open={theatreDialogOpen} onOpenChange={setTheatreDialogOpen} dirty={Boolean(newTheatreName || newTheatreLocation)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              Create New Theatre
            </DialogTitle>
            <DialogDescription>Add a theatre directly without leaving the Programme form.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTheatre} className="space-y-4 mt-2">
            <div className="space-y-2">
              <Label htmlFor="new_theatre_name">Theatre Name *</Label>
              <Input
                id="new_theatre_name"
                required
                autoFocus
                placeholder="e.g., Covenant Place Arena"
                value={newTheatreName}
                onChange={(e) => setNewTheatreName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new_theatre_location">Address / Location (optional)</Label>
              <Input
                id="new_theatre_location"
                placeholder="e.g., 45 Shehu Shagari Way, Abuja"
                value={newTheatreLocation}
                onChange={(e) => setNewTheatreLocation(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={creatingTheatre}>
                Create & Select
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={scheduleOpen && programs.some(program => program.id === scheduleProgram?.id)} onOpenChange={setScheduleOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Schedule: {scheduleProgram?.name}</DialogTitle>
            <DialogDescription>
              Days, sessions and speakers for this Programme.
            </DialogDescription>
          </DialogHeader>
          {scheduleProgram && <ProgramSchedule programId={scheduleProgram.id} canManage={canManagePrograms || isHop(scheduleProgram)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}
