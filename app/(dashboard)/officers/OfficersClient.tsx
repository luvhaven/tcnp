"use client"

import { saveFile, saveFileError } from '@/lib/save-file'
import { memo, useState, useEffect, useMemo, useRef } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHood } from "@/components/route/PageHood"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { Rows, SearchField, Segmented, Toolbar } from "@/components/route/PageParts"
import { GroupedList, ListGroup, ListRow } from "@/components/journeys/GroupedList"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { Download, Plus, SlidersHorizontal, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { looksLikeImage, photoToBlob, uploadErrorForUser } from '@/lib/headshot-image'
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS } from '@/lib/photo-upload'
import { uploadPhotoWithThumb } from '@/lib/photo-thumb-upload'
import { mustSave } from '@/lib/save-check'
import { todayInLagos } from '@/lib/lagos-date'
import { isOpenProgramme, useProgrammes } from '@/lib/use-programmes'
import { OfficerProfileDialog } from "@/components/officers/OfficerProfileDialog"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { extraAccess, GroupNote, OFFICER_COLUMNS, OFFICER_HEADINGS, OfficerCells, OfficerFace, OfficerMenu, officerName, OfficerPickRow, OfficerPresence, teamLabel, TickBox } from "@/components/officers/OfficerRows"
import { DeclineSignupDialog, sendSignupDecision } from "@/components/officers/DeclineSignupDialog"
import { cn, isExecutiveRole, isPlatformAdministrator, normalizeOscarLabel, oscarToRole } from "@/lib/utils"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { isPermanentOwnerEmail } from "@/lib/platform-owner"
import { OFFICER_PRESENCE_REFRESH_MS } from "@/lib/presence"
import { useSearchParams } from "next/navigation"
import { PasswordResetRequestsTab } from "@/components/officers/PasswordResetRequestsTab"
import { OfficerParticipation } from "@/components/officers/OfficerParticipation"
import { bulkAssignToasts, programChatRemovedIds } from "@/lib/chat-room-restore"
import { OFFICER_ROLE_OPTIONS, OFFICER_CATEGORIES, officerRoleLabel, canonicalOfficerRole, officerAccountStatus, leadershipSummary, filterDirectoryOfficers, toggleVisibleOfficerSelection, officerCSVCell, officerCategoryId, adminNeedsOscar, ADMIN_NEEDS_OSCAR_MESSAGE, ADMIN_WITHOUT_OSCAR } from '@/lib/officer-directory'

/** The server refused to activate a declined signup without overrideDecline. */
class DeclinedSignupError extends UserFacingError {
  constructor(message: string, readonly reason: string | null) {
    super(message)
    this.name = 'DeclinedSignupError'
  }
}

/** A refused delete with its HTTP status (429 = too many at once). */
class DeleteOfficerError extends UserFacingError {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function requestDelete(id: string) {
  const response = await fetch(`/api/admin/delete-user?id=${id}`, { method: 'DELETE' })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new DeleteOfficerError(result.error || 'Failed to delete officer', response.status)
  return result
}

/** The whole list is read again this often; who is online is a much smaller read, every minute. */
const DIRECTORY_REFRESH_MS = 5 * 60_000
// Given by the database to every Oscar lead on every open programme, never by hand.
const AUTOMATIC_TITLE_CODES = new Set(["OSCAR_TEAM_LEAD_AUTO", "OSCAR_SUB_TEAM_LEAD_AUTO"])

/** The signed-in administrator, confirmed on the server before this page opens. */
export type OfficersViewer = { id: string; email: string | null; role: string; has_admin_access: boolean }

type Officer = {
  id: string
  email: string
  full_name: string | null
  phone: string | null
  oscar: string | null
  role: string
  has_admin_access?: boolean
  unit: string | null
  current_title_id: string | null
  is_active: boolean
  is_online?: boolean
  activation_status: string
  photo_url?: string | null
  team?: string | null
  is_team_head?: boolean | null
  created_at: string
  profile_completed_at?: string | null
  last_seen?: string | null
  updated_at?: string | null
}

type OfficialTitle = {
  id: string
  code: string
  name: string
  unit: string
  is_fixed: boolean
  is_team_lead: boolean
  max_positions: number
}

const EMPTY_OFFICER_FORM = {
  email: '',
  password: '',
  full_name: '',
  phone: '',
  role: 'delta_oscar',
  has_admin_access: false,
  photo_url: '',
  team: '',
  is_team_head: false
}

const sortOfficersByHierarchy = (a: Officer, b: Officer) => {
  // 1. Captains absolutely first
  if (a.role === 'captain' && b.role !== 'captain') return -1;
  if (b.role === 'captain' && a.role !== 'captain') return 1;

  // 2. Vice Captains next
  if (a.role === 'vice_captain' && b.role !== 'vice_captain') return -1;
  if (b.role === 'vice_captain' && a.role !== 'vice_captain') return 1;

  // 3. Heads next
  const aIsHead = a.role.startsWith('head_');
  const bIsHead = b.role.startsWith('head_');

  if (aIsHead && !bIsHead) return -1;
  if (bIsHead && !aIsHead) return 1;

  // 4. Default to Alphabetical by name
  return (a.full_name || a.email).localeCompare(b.full_name || b.email);
}

function groupsOf(list: Officer[]) {
  return [
    ...OFFICER_CATEGORIES.map(category => ({ id: category.id, title: category.label, officers: list.filter(o => officerCategoryId(o) === category.id) })),
    { id: 'other', title: 'Other officers', officers: list.filter(o => officerCategoryId(o) === null) },
  ].filter(group => group.officers.length > 0)
    .map(group => ({ ...group, officers: group.officers.sort(sortOfficersByHierarchy) }))
}

function OfficersByUnit({ officers, renderRow, grid = OFFICER_COLUMNS }: { officers: Officer[]; renderRow: (officer: Officer) => React.ReactNode; grid?: string }) {
  return (
    <GroupedList grid={grid} headings={OFFICER_HEADINGS}>
      {groupsOf(officers).map(group => (
        <ListGroup key={group.id} title={group.title} count={group.officers.length}>
          {group.id === 'leadership' && <GroupNote>{leadershipSummary(group.officers)}</GroupNote>}
          {group.id === ADMIN_WITHOUT_OSCAR && <GroupNote>Every admin must belong to an Oscar. Edit each of these officers and choose their Oscar so they appear in the right group.</GroupNote>}
          {group.officers.map(renderRow)}
        </ListGroup>
      ))}
    </GroupedList>
  )
}

/** What a row can start. One object for the life of the page, so the lists below are not drawn again for a letter typed in a form. */
type RowActions = {
  open: (officer: Officer) => void
  edit: (officer: Officer) => void
  title: (officer: Officer) => void
  toggle: (officer: Officer) => void
  remove: (officer: Officer) => void
  pick: (id: string, checked: boolean) => void
  pickAll: (ids: string[], checked: boolean) => void
}

/** The name in a table opens the profile, so the keyboard has something to stop on. */
function NameCell({ officer, onOpen }: { officer: Officer; onOpen: (officer: Officer) => void }) {
  return (
    <button type="button" onClick={event => { event.stopPropagation(); onOpen(officer) }} className="flex min-h-11 min-w-[13rem] items-center gap-3 text-left">
      <OfficerFace officer={officer} />
      <span className="min-w-0">
        <span className="block break-words text-row">{officer.full_name || 'No name'}</span>
        <span className="block break-all text-caption text-muted-foreground">{officer.email}</span>
      </span>
    </button>
  )
}

function RoleCell({ officer }: { officer: Officer }) {
  const more = [extraAccess(officer), normalizeOscarLabel(officer.oscar)].filter(Boolean).join(', ')
  return (
    <>
      <span className="block text-row">{officerRoleLabel(officer.role)}</span>
      {more && <span className="block text-caption text-muted-foreground">{more}</span>}
    </>
  )
}

/** What an administrator can do with one officer. A phone keeps all of it in the menu, so the row stays one line of facts. */
function OfficerButtons({ officer, viewerId, toggling, busy, actions }: { officer: Officer; viewerId: string; toggling: boolean; busy: boolean; actions: RowActions }) {
  const name = officerName(officer)
  const active = officerAccountStatus(officer) === 'Active'
  return (
    <>
      <Button variant="outline" size="sm" className="max-nav:hidden" onClick={() => actions.edit(officer)} aria-label={`Edit ${name}`}>Edit</Button>
      <Button variant="outline" size="sm" className="max-nav:hidden" onClick={() => actions.title(officer)} aria-label={`Title of ${name}`}>Title</Button>
      <OfficerMenu
        name={name}
        pending={toggling}
        items={[
          { label: 'Open profile', run: () => actions.open(officer) },
          { label: 'Edit details', phoneOnly: true, run: () => actions.edit(officer) },
          { label: 'Role and title', phoneOnly: true, run: () => actions.title(officer) },
          { label: active ? 'Deactivate' : 'Activate', disabled: busy, run: () => actions.toggle(officer) },
          officer.role !== 'dev_admin' && officer.id !== viewerId && { label: 'Delete', danger: true, run: () => actions.remove(officer) },
        ]}
      />
    </>
  )
}

/** Everyone with an account, by unit or as a table. */
const DirectoryList = memo(function DirectoryList({ officers, viewMode, onOpen }: { officers: Officer[]; viewMode: 'grid' | 'table'; onOpen: (officer: Officer) => void }) {
  if (viewMode !== 'table') {
    return (
      <OfficersByUnit officers={officers} renderRow={officer => (
        <ListRow key={officer.id} grid={OFFICER_COLUMNS} onOpen={() => onOpen(officer)}><OfficerCells officer={officer} /></ListRow>
      )} />
    )
  }
  return (
    <div className="overflow-hidden rounded-xl bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Officer</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead>Team</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Phone</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {officers.slice().sort(sortOfficersByHierarchy).map((officer: Officer) => (
            <TableRow key={officer.id} className="cursor-pointer" onClick={() => onOpen(officer)}>
              <TableCell><NameCell officer={officer} onOpen={onOpen} /></TableCell>
              <TableCell><RoleCell officer={officer} /></TableCell>
              <TableCell className="text-muted-foreground">{OFFICER_CATEGORIES.find(c => c.id === officerCategoryId(officer))?.label || officer.unit || 'None'}</TableCell>
              <TableCell>
                {teamLabel(officer.team) ?? <span className="text-muted-foreground">No team</span>}
                {officer.is_team_head && <span className="block text-caption text-muted-foreground">Team Head</span>}
              </TableCell>
              <TableCell><OfficerPresence officer={officer} /></TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{officer.phone || <span className="text-muted-foreground">Not given</span>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
})

/** The same officers with a tick box and what can be done to each. */
const ManageList = memo(function ManageList({ officers, viewMode, selected, viewerId, togglingId, actions }: {
  officers: Officer[]
  viewMode: 'grid' | 'table'
  selected: string[]
  viewerId: string
  /** The officer being activated or deactivated. Only one at a time. */
  togglingId: string | null
  actions: RowActions
}) {
  const chosen = new Set(selected)
  const buttons = (officer: Officer) => <OfficerButtons officer={officer} viewerId={viewerId} toggling={togglingId === officer.id} busy={togglingId !== null} actions={actions} />
  if (viewMode !== 'table') {
    return (
      <OfficersByUnit officers={officers} grid={cn(OFFICER_COLUMNS, 'nav:pl-12 nav:pr-[11.5rem]')} renderRow={officer => (
        <OfficerPickRow key={officer.id} officer={officer} checked={chosen.has(officer.id)} onCheck={checked => actions.pick(officer.id, checked)} onOpen={() => actions.open(officer)}>
          {buttons(officer)}
        </OfficerPickRow>
      )} />
    )
  }
  return (
    <div className="overflow-hidden rounded-xl bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-14 !px-1.5">
              <TickBox
                label="Select all visible officers"
                checked={officers.every(officer => chosen.has(officer.id))}
                onCheck={checked => actions.pickAll(officers.map(officer => officer.id), checked)}
              />
            </TableHead>
            <TableHead>Officer</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead><span className="sr-only">Actions</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {officers.slice().sort(sortOfficersByHierarchy).map((officer: Officer) => (
            <TableRow key={officer.id} data-state={chosen.has(officer.id) ? 'selected' : undefined}>
              <TableCell className="!px-1.5"><TickBox label={`Select ${officerName(officer)}`} checked={chosen.has(officer.id)} onCheck={checked => actions.pick(officer.id, checked)} /></TableCell>
              <TableCell><NameCell officer={officer} onOpen={actions.open} /></TableCell>
              <TableCell><RoleCell officer={officer} /></TableCell>
              <TableCell><StatusBadge status={officerAccountStatus(officer).toLowerCase()} /></TableCell>
              <TableCell><div className="flex items-center justify-end gap-2">{buttons(officer)}</div></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
})

export default function OfficersClient({ viewer: currentUser, initialOfficers }: { viewer: OfficersViewer; initialOfficers?: Officer[] }) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [titleDialogOpen, setTitleDialogOpen] = useState(false)
  const [assignFromDirectoryOpen, setAssignFromDirectoryOpen] = useState(false)
  const [assigningFromDirectory, setAssigningFromDirectory] = useState(false)
  const [viewingOfficer, setViewingOfficer] = useState<Officer | null>(null)
  const [editing, setEditing] = useState<Officer | null>(null)
  const [assigningTitleFor, setAssigningTitleFor] = useState<Officer | null>(null)
  const [formData, setFormData] = useState(EMPTY_OFFICER_FORM)
  // What the form opened with, so leaving with changes asks first.
  const [formStart, setFormStart] = useState(EMPTY_OFFICER_FORM)
  const [declining, setDeclining] = useState<Officer | null>(null)
  const [bulkDeleting, setBulkDeleting] = useState<{ done: number; total: number } | null>(null)

  // title_id null means "not touched": the title held in that scope is shown.
  const [titleFormData, setTitleFormData] = useState<{ title_id: string | null; program_id: string; role: string }>({
    title_id: null,
    program_id: '',
    role: ''
  })

  const [assignForm, setAssignForm] = useState<{ officer_ids: string[], program_id: string }>({
    officer_ids: [],
    program_id: "",
  })
  const [assignSearch, setAssignSearch] = useState("")
  const [globalSearch, setGlobalSearch] = useState("")
  const [selectedOfficers, setSelectedOfficers] = useState<string[]>([])
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid')
  const [filterRole, setFilterRole] = useState('all')
  const [filterStatus, setFilterStatus] = useState(searchParams.get('status') === 'online' ? 'online' : 'all')
  const [filterTeam, setFilterTeam] = useState('all')
  // A phone keeps the filters folded away under the search.
  const [filtersOpen, setFiltersOpen] = useState(false)

  useEffect(() => {
    try {
      const saved = localStorage.getItem('officersViewMode')
      // The table needs five to seven columns; on a phone it is always cards.
      if (saved === 'table' && window.matchMedia('(min-width: 768px)').matches) setViewMode('table')
    } catch { /* Browsing preferences must not block the directory. */ }
  }, [])

  const toggleViewMode = (mode: 'grid' | 'table') => {
    setViewMode(mode)
    try { localStorage.setItem('officersViewMode', mode) } catch { /* Keep the view usable this session. */ }
  }

  const roles = OFFICER_ROLE_OPTIONS

  const canManageOfficers = isPlatformAdministrator(currentUser.role, currentUser.has_admin_access)
  const canAssignElevatedAccess = currentUser.role === 'super_admin'

  const [activeTab, setActiveTab] = useState(['directory', 'manage', 'pending', 'resets', 'participation'].includes(searchParams.get('tab') || '') ? searchParams.get('tab')! : 'directory')

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    if (tabParam && ['directory', 'manage', 'pending', 'resets', 'participation'].includes(tabParam)) {
      setActiveTab(tabParam)
    }
    if (searchParams.get('status') === 'online') setFilterStatus('online')
  }, [searchParams])

  const { data: resetRequests = [] } = useQuery<any[]>({
    queryKey: ['admin-password-resets'],
    queryFn: async () => {
      const res = await fetch('/api/admin/password-resets')
      if (!res.ok) throw new UserFacingError('Could not load password reset requests')
      const data = await res.json()
      return data.requests || []
    },
    enabled: canManageOfficers,
    staleTime: 10_000,
  })

  const pendingResetsCount = resetRequests.filter(r => r.status === 'pending').length

  const {
    data: officerRows = [],
    isPending: officersPending,
    isError: officersError,
    isRefetching: officersRefetching,
    refetch: refetchOfficers,
  } = useQuery({
    queryKey: ['officers', 'directory'],
    queryFn: async () => {
      const response = await fetch("/api/officers/list")
      if (!response.ok) throw new Error("Failed to load officers via API")
      const body = await response.json()
      return (body.officers || []) as Officer[]
    },
    initialData: initialOfficers,
    staleTime: OFFICER_PRESENCE_REFRESH_MS,
    refetchInterval: DIRECTORY_REFRESH_MS,
    refetchOnWindowFocus: true,
  })

  // Only who is online changes by the minute, so only that is asked every minute.
  const { data: onlineIds } = useQuery<string[]>({
    queryKey: ['officers-online-ids'],
    queryFn: async () => {
      const response = await fetch('/api/officers/online', { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load who is online')
      const body = await response.json()
      return ((body.officers ?? []) as { id: string }[]).map(officer => officer.id)
    },
    refetchInterval: OFFICER_PRESENCE_REFRESH_MS,
    staleTime: OFFICER_PRESENCE_REFRESH_MS / 2,
  })
  const officers = useMemo(() => {
    if (!onlineIds) return officerRows
    const online = new Set(onlineIds)
    return officerRows.map(officer => ({ ...officer, is_online: online.has(officer.id) }))
  }, [officerRows, onlineIds])

  const clearFilters = () => {
    setFilterRole('all')
    setFilterTeam('all')
    setGlobalSearch('')
  }

  // The open tab lives in the address bar so a refresh or a shared link lands
  // on it, without a navigation. A stale ?status=online is dropped once the
  // filter has moved on, or the URL effect above would put it back.
  const selectTab = (tab: string, nextStatus: string = filterStatus) => {
    // A search left over from the directory would hide sign-ups that are waiting.
    if (tab === 'pending' && activeTab !== 'pending') clearFilters()
    setActiveTab(tab)
    const url = new URL(window.location.href)
    if (tab === 'directory') url.searchParams.delete('tab')
    else url.searchParams.set('tab', tab)
    if (nextStatus === 'online') url.searchParams.set('status', 'online')
    else url.searchParams.delete('status')
    window.history.replaceState(null, '', url)
  }

  const showOnlineOfficers = () => {
    selectTab('directory', 'online')
    setFilterStatus('online')
    clearFilters()
  }
  const showEveryone = () => {
    selectTab('directory', 'all')
    setFilterStatus('all')
    clearFilters()
  }

  // Loading / failure / empty, checked in that order so a failed or
  // still-running load never reads as "no officers".
  const renderOfficersStatus = (visibleCount: number) => {
    if (officersPending) return <ListSkeleton label="Loading officers" />
    if (officersError && officers.length === 0) {
      return <ErrorState className="rounded-xl bg-card" title="Couldn't load officers" onRetry={() => refetchOfficers()} retrying={officersRefetching} />
    }
    if (visibleCount === 0) {
      return officers.length === 0
        ? <EmptyState className="rounded-xl bg-card" title="No officers yet" />
        : <EmptyState className="rounded-xl bg-card" title="No officers match your filters" action={<Button variant="outline" onClick={() => { setFilterStatus('all'); clearFilters() }}>Clear filters</Button>} />
    }
    return null
  }

  const filteredOfficers = useMemo(
    () => filterDirectoryOfficers(officers, { status: filterStatus, role: filterRole, team: filterTeam, search: globalSearch }),
    [officers, filterStatus, filterRole, filterTeam, globalSearch],
  )
  // Manage keeps signups awaiting approval (badged Pending) so they can be bulk-selected and deleted.
  const manageOfficers = filteredOfficers
  const pendingOfficers = officers.filter(officer => officer.activation_status === 'pending')
  const visiblePending = filteredOfficers.filter(officer => officer.activation_status === 'pending')
  const visibleSelectedOfficers = selectedOfficers.filter(id => manageOfficers.some(officer => officer.id === id))
  const roleFilterOptions = Array.from(new Set([...roles.map(role => role.value), ...officers.map(officer => canonicalOfficerRole(officer.role))]))
    .map(value => ({ value, label: officerRoleLabel(value) }))
  const exportToCSV = () => {
    const headers = ['Full Name', 'Email', 'Phone', 'Oscar', 'Role', 'Team', 'Status']
    const csvContent = [
      headers.join(','),
      ...filteredOfficers.filter(o => activeTab !== 'pending' || o.activation_status === 'pending')
        .filter(o => activeTab !== 'directory' || o.activation_status !== 'pending').map((o: Officer) => [
          o.full_name, o.email, o.phone, normalizeOscarLabel(o.oscar || o.unit), officerRoleLabel(o.role), o.team, officerAccountStatus(o)
        ].map(officerCSVCell).join(','))
    ].join('\n')

    saveFile(new Blob(['\uFEFF', csvContent], { type: 'text/csv;charset=utf-8;' }), `tcnp_directory_${todayInLagos()}.csv`)
      .catch(error => toast.error(saveFileError(error)))
  }

  const { data: titles = [] } = useQuery({
    queryKey: ['titles'],
    queryFn: async () => {
      const { data, error } = await supabase.from('official_titles').select('*').order('unit, name')
      if (error) throw error
        return (data as OfficialTitle[]).filter(title => title.code !== 'HEAD_NOVEMBER_OSCAR' && !AUTOMATIC_TITLE_CODES.has(title.code) && !/november.*legacy|legacy.*november/i.test(title.name))
    },
    enabled: !!canManageOfficers
  })

  const { programmes: programs } = useProgrammes()

  const createOfficerMutation = useMutation({
    mutationFn: async (payload: any) => {
      const response = await fetch("/api/admin/create-user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new UserFacingError(result.error || "Failed to create officer")
      return result
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      toast.success("Protocol Officer created successfully!")
      setDialogOpen(false)
      resetForm()
    },
    onError: (error: any) => notifyError(error, "Failed to create officer")
  })

  const updateOfficerMutation = useMutation({
    mutationFn: async (payload: any) => {
      const response = await fetch("/api/admin/update-user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new UserFacingError(result.error || "Failed to update officer")
      return result
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      toast.success('Officer updated successfully!')
      if (editing) queryClient.invalidateQueries({ queryKey: ['officer-details', editing.id] })
      setDialogOpen(false)
      resetForm()
    },
    onError: (error: any) => notifyError(error, 'Failed to update officer')
  })

  const deleteOfficerMutation = useMutation({
    mutationFn: requestDelete,
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      if (viewingOfficer?.id === id) setViewingOfficer(null)
      toast.success('Officer deleted successfully!')
    },
    onError: (error: any) => notifyError(error, 'Failed to delete officer')
  })

  const toggleActivationMutation = useMutation({
    mutationFn: async (officer: Officer & { overrideDecline?: boolean }) => {
      const response = await fetch('/api/officers/toggle-activation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          officerId: officer.id,
          active: officerAccountStatus(officer) !== 'Active',
          ...(officer.overrideDecline ? { overrideDecline: true } : {}),
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.status === 409 && result.code === 'signup_declined') {
        throw new DeclinedSignupError(result.error || 'This sign-up was declined.', typeof result.reason === 'string' ? result.reason : null)
      }
      if (!response.ok) throw new UserFacingError(result.error || 'Failed to update officer status')
      return { is_active: result.is_active, activation_status: result.activation_status }
    },
    onSuccess: (updatedData, variables) => {
      // Optimistically update BOTH statuses instantly to avoid UI bounce-back
      queryClient.setQueryData(['officers', 'directory'], (oldData: Officer[] | undefined) => {
        if (!oldData) return oldData
        return oldData.map(o => o.id === variables.id ? {
          ...o,
          is_active: updatedData.is_active,
          activation_status: updatedData.activation_status
        } : o)
      })

      setViewingOfficer((current) => current?.id === variables.id ? {
        ...current,
        is_active: updatedData.is_active,
        activation_status: updatedData.activation_status
      } : current)

      // Delay invalidation slightly to guarantee Supabase DB commit has cleared globally
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['officers'] })
      }, 500)
      // Activating a pending or declined account records a signup decision,
      // so the Approvals lists must not show it as still waiting.
      queryClient.invalidateQueries({ queryKey: ['signup-approvals'] })

      toast.success(`Officer ${updatedData.is_active ? 'activated' : 'deactivated'}!`)
    },
    // A declined signup is handled by toggleActivation, which asks first.
    onError: (error: any) => { if (!(error instanceof DeclinedSignupError)) notifyError(error, 'Failed to update officer status') }
  })

  // Deactivating signs the officer out of TCNP, so it is confirmed first.
  // Activating a declined signup overrides a unit decision: the server refuses
  // it (409 with the decline reason, nothing written) until we confirm and
  // resend with overrideDecline. Activating and approving otherwise go
  // straight through.
  const toggleActivation = async (officer: Officer) => {
    if (toggleActivationMutation.isPending) return
    if (officerAccountStatus(officer) === 'Active') {
      const ok = await confirm({
        title: 'Deactivate officer?',
        message: `${officer.full_name || officer.email} will be signed out and cannot use TCNP until their account is activated again.`,
        confirmText: 'Deactivate',
      })
      if (!ok) return
    }
    try {
      await toggleActivationMutation.mutateAsync(officer)
    } catch (error) {
      if (!(error instanceof DeclinedSignupError)) return
      const name = officer.full_name || officer.email
      const ok = await confirm({
        title: 'Activate a declined sign-up?',
        message: `The sign-up for ${name} was declined${error.reason ? ` (reason: ${error.reason})` : ''}. Activating now overrides that decision and is recorded as an approval. To review it with the unit instead, reopen it on the Approvals page.`,
        confirmText: 'Activate anyway',
        cancelText: 'Keep declined',
      })
      if (!ok) return
      toggleActivationMutation.mutate({ ...officer, overrideDecline: true })
    }
  }
  const togglingId = toggleActivationMutation.isPending ? toggleActivationMutation.variables?.id ?? null : null

  const assignTitleMutation = useMutation({
    mutationFn: async (payload: any) => {
      if (payload.roleUpdate && payload.roleUpdate.role && payload.roleUpdate.role !== payload.roleUpdate.currentRole) {
        const res = await fetch("/api/admin/update-user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: payload.roleUpdate.id, role: payload.roleUpdate.role }),
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new UserFacingError(errData.error || "Failed to update officer role")
        }
      }

      if (payload.clearTitle && payload.rpcData?.p_user_id) {
        // Explicitly clear/unassign title
        const updateQuery = supabase
          .from('title_assignments')
          .update({ is_active: false })
          .eq('user_id', payload.rpcData.p_user_id)
          .eq('is_active', true)
        await mustSave((payload.rpcData.p_program_id
          ? updateQuery.eq('program_id', payload.rpcData.p_program_id)
          : updateQuery.is('program_id', null)).select('id'), 'There was no title to clear here.')
        const { data: remaining, error: remainingError } = await supabase.from('title_assignments')
          .select('title_id').eq('user_id', payload.rpcData.p_user_id).eq('is_active', true)
          .is('program_id', null) // The directory title is never a programme title.
          .order('assigned_at', { ascending: false }).limit(1).maybeSingle()
        if (remainingError) throw remainingError
        const { error: pointerError } = await supabase.from('users')
          .update({ current_title_id: remaining?.title_id || null }).eq('id', payload.rpcData.p_user_id)
          .select('current_title_id').single()
        if (pointerError) throw pointerError
      } else if (payload.titleData?.title_id && payload.rpcData?.p_title_code) {
        // A programme title restores the officer's programme chat access even after
        // an admin removed them from it (the database lifts the removal). Read it
        // first so the admin is told; failing to read it never blocks the assignment.
        const programId = payload.rpcData.p_program_id
        const wasRemovedFromChat = programId
          ? await programChatRemovedIds(supabase, programId, [payload.rpcData.p_user_id]).then(ids => ids.size > 0, () => false)
          : false
        const { error } = await supabase.rpc('assign_title', payload.rpcData)
        if (error) throw error
        if (wasRemovedFromChat) payload.chatRestored = true

        // Approve pending accounts only; do not reactivate deactivated officers.
        if (payload.rpcData.p_program_id) {
          const prog = programs.find((p: any) => p.id === payload.rpcData.p_program_id)
          if (prog && prog.status === 'active') {
            const officer = officers.find((o: any) => o.id === payload.rpcData.p_user_id)
            if (officer && officer.activation_status === 'pending') {
              const activation = await fetch('/api/officers/toggle-activation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ officerId: officer.id, active: true })
              })
              if (!activation.ok) throw new UserFacingError('Title assigned, but account approval failed. Review the officer in Pending.')
            }
          }
        }
      }
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      queryClient.invalidateQueries({ queryKey: ['signup-approvals'] })
      queryClient.invalidateQueries({ queryKey: ['officer-active-titles'] })
      if (variables?.rpcData?.p_user_id) {
        queryClient.invalidateQueries({ queryKey: ['officer-details', variables.rpcData.p_user_id] })
      }
      toast.success(variables?.clearTitle ? 'Title unassigned successfully!' : variables?.rpcData?.p_title_code ? 'Title assigned successfully!' : 'Account role updated successfully!')
      if (variables?.chatRestored) {
        const officer = officers.find((o: any) => o.id === variables.rpcData?.p_user_id)
        const program = programs.find((p: any) => p.id === variables.rpcData?.p_program_id)
        toast.success(`${officer?.full_name || 'The officer'} is back in the ${program?.name ? `${program.name} ` : 'Programme '}chat.`)
      }
      setTitleDialogOpen(false)
      setAssignFromDirectoryOpen(false)
      setAssigningTitleFor(null)
      setTitleFormData({ title_id: null, program_id: '', role: '' })
      setAssignForm({ officer_ids: [], program_id: '' })
    },
    onError: (error: any) => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      if (assigningTitleFor) queryClient.invalidateQueries({ queryKey: ['officer-details', assigningTitleFor.id] })
      notifyError(error, 'Failed to update officer')
    }
  })

  // The titles this officer holds now, so the dialog opens on what is true.
  const heldTitles = useQuery<{ title_id: string; program_id: string | null }[]>({
    queryKey: ['officer-active-titles', assigningTitleFor?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('title_assignments')
        .select('title_id, program_id').eq('user_id', assigningTitleFor!.id).eq('is_active', true)
        .order('assigned_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: titleDialogOpen && !!assigningTitleFor,
    staleTime: 0,
  })
  const heldTitleId = heldTitles.data?.find(held => held.program_id === (titleFormData.program_id || null))?.title_id ?? ''
  const chosenTitleId = titleFormData.title_id ?? heldTitleId
  const closeTitleDialog = () => {
    setTitleDialogOpen(false)
    setAssigningTitleFor(null)
    setTitleFormData({ title_id: null, program_id: '', role: '' })
  }

  const declineMutation = useMutation({
    mutationFn: ({ officer, reason }: { officer: Officer; reason: string }) => sendSignupDecision(officer.id, 'decline', reason),
    onSuccess: (_, { officer }) => {
      queryClient.setQueryData(['officers', 'directory'], (current: Officer[] | undefined) =>
        current?.map(item => item.id === officer.id ? { ...item, activation_status: 'declined', is_active: false } : item))
      toast.success(`${officer.full_name || officer.email}'s signup was declined`)
    },
    // The dialog shows the message and keeps the typed reason.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['officers'] })
      queryClient.invalidateQueries({ queryKey: ['signup-approvals'] })
    },
  })

  const getTitleByUnit = (unit: string) => titles.filter(t => t.unit === unit)
  const byName = (a: OfficialTitle, b: OfficialTitle) => a.name.localeCompare(b.name)
  const titleGroups: [label: string, titles: OfficialTitle[]][] = [
    ['Leadership', getTitleByUnit('leadership')],
    ['Command', getTitleByUnit('command')],
    ['Unit Team Leads', getTitleByUnit('oscar').filter(t => t.is_team_lead).sort(byName)],
    ['Oscar Units', getTitleByUnit('oscar').filter(t => !t.is_team_lead).sort(byName)],
  ]

  const resetForm = () => {
    setFormData(EMPTY_OFFICER_FORM)
    setFormStart(EMPTY_OFFICER_FORM)
    setEditing(null)
  }

  const [photoUploading, setPhotoUploading] = useState(false)

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Reset so choosing the same file again still fires onChange.
    e.target.value = ''
    if (!file) return
    if (!looksLikeImage(file)) {
      toast.error('Please choose a photo (JPG or PNG).')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('This photo is over 15 MB. Choose a smaller photo.')
      return
    }
    setPhotoUploading(true)
    try {
      // Shrunk to 1024px first (a WebP, or a JPEG on Safari): the bucket
      // accepts common types up to 5 MB, and phone photos (HEIC, 8 MB+) would
      // otherwise be refused. Stored with a small copy for lists.
      const photo = await photoToBlob(file, 1024, LIGHT_PHOTO.quality, 'image/webp')
      const put = (to: string, blob: Blob) => supabase.storage.from('officer-photos').upload(to, blob, { contentType: blob.type, cacheControl: PHOTO_CACHE_SECONDS })
      const { path: fileName, error: uploadError } = await uploadPhotoWithThumb(put, crypto.randomUUID(), photo)
      if (uploadError) throw uploadErrorForUser(uploadError)
      const { data: { publicUrl } } = supabase.storage.from('officer-photos').getPublicUrl(fileName)
      setFormData(prev => ({ ...prev, photo_url: publicUrl }))
      toast.success('Photo ready. Save the officer to keep it.')
    } catch (error: any) {
      notifyError(error, "The photo couldn't be uploaded. Check your connection and try again.", { tags: { area: 'officers-photo' } })
    } finally {
      setPhotoUploading(false)
    }
  }

  const officerSavePending = createOfficerMutation.isPending || updateOfficerMutation.isPending

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (officerSavePending) return
    // Caught here so the officer manager is told which field to change; the
    // API enforces the same rule.
    if (adminNeedsOscar(formData.role, formData.has_admin_access)) {
      toast.error(ADMIN_NEEDS_OSCAR_MESSAGE)
      return
    }
    if (!editing) {
      createOfficerMutation.mutate(formData)
    } else {
      updateOfficerMutation.mutate({ id: editing.id, ...formData })
    }
  }

  const handleEdit = (officer: Officer) => {
    setEditing(officer)
    const start = {
      email: officer.email,
      password: '',
      full_name: officer.full_name || '',
      phone: officer.phone || '',
      role: officer.role === 'admin' ? oscarToRole(officer.oscar) ?? 'viewer' : officer.role,
      has_admin_access: officer.has_admin_access === true || officer.role === 'admin',
      photo_url: officer.photo_url || '',
      team: officer.team === 'executive' ? '' : officer.team || '',
      is_team_head: officer.is_team_head === true
    }
    setFormData(start)
    setFormStart(start)
    setDialogOpen(true)
  }

  const handleAssignTitleClick = (officer: Officer) => {
    setAssigningTitleFor(officer)
    setTitleFormData({
      title_id: null,
      program_id: '',
      role: officer.role
    })
    setTitleDialogOpen(true)
  }

  const handleAssignTitle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!assigningTitleFor || assignTitleMutation.isPending || chosenTitleId === heldTitleId) return
    const isUnassigning = !chosenTitleId
    const selectedTitle = titles.find(t => t.id === chosenTitleId)

    if (!isUnassigning && !selectedTitle) {
      toast.error('Please select a valid title')
      return
    }

    if (isUnassigning) {
      const programme = programs.find(p => p.id === titleFormData.program_id)?.name
      const ok = await confirm({
        title: 'Clear this title?',
        message: `${assigningTitleFor.full_name || assigningTitleFor.email} will no longer be ${titles.find(t => t.id === heldTitleId)?.name ?? 'holding this title'}${programme ? ` for ${programme}` : ''}.`,
        confirmText: 'Clear title',
      })
      if (!ok) return
    }

    assignTitleMutation.mutate({
      titleData: { title_id: chosenTitleId, program_id: titleFormData.program_id },
      clearTitle: isUnassigning,
      rpcData: {
        p_user_id: assigningTitleFor.id,
        p_title_code: selectedTitle?.code,
        p_program_id: titleFormData.program_id || null,
        p_assigned_by: currentUser.id
      }
    })
  }

  const handleAssignOfficialOscar = (e: React.FormEvent) => {
    e.preventDefault()
    if (!assigningTitleFor || assignTitleMutation.isPending) return
    assignTitleMutation.mutate({
      roleUpdate: { id: assigningTitleFor.id, role: titleFormData.role, currentRole: assigningTitleFor.role },
      titleData: { title_id: '', program_id: '' },
      clearTitle: false,
      rpcData: {}
    })
  }

  const handleAssignFromDirectory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (assignForm.officer_ids.length === 0) {
      toast.error('Select at least one officer')
      return
    }
    if (!assignForm.program_id) { toast.error('Choose an open programme'); return }

    if (assigningFromDirectory) return
    setAssigningFromDirectory(true)
    try {
      const response = await fetch("/api/admin/bulk-assign-program", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          officer_ids: assignForm.officer_ids,
          program_id: assignForm.program_id || null
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new UserFacingError(result.error || "Failed to batch assign officers")

      queryClient.invalidateQueries({ queryKey: ['officers'] })
      const programName = programs.find((p: any) => p.id === assignForm.program_id)?.name
      for (const notice of bulkAssignToasts(result, programName)) toast[notice.kind](notice.message)
      if (result.inactive_count > 0) {
        toast.warning(`${result.inactive_count} deactivated officer(s) were skipped. Reactivate them first.`)
      }
      if (result.failed_count > 0) {
        toast.warning(`${result.failed_count} assignment${result.failed_count === 1 ? '' : 's'} failed. Check each officer's title and retry.`)
        setAssignForm(current => ({ ...current, officer_ids: result.failed_ids || [] }))
        return
      }
      setAssignFromDirectoryOpen(false)
      setAssignForm({ officer_ids: [], program_id: '' })
      setSelectedOfficers([])
    } catch (error: any) {
      notifyError(error, 'Failed to batch assign officers')
    } finally {
      setAssigningFromDirectory(false)
    }
  }

  const handleDelete = async (officer: Officer) => {
    const isPermanentOwner = isPermanentOwnerEmail(officer.email) || officer.role === 'super_admin'
    if (isPermanentOwner) {
      if (officer.id !== currentUser.id || !isPermanentOwnerEmail(currentUser.email ?? undefined)) {
        return toast.error('Only the permanent owner can remove this officer profile')
      }

      const confirmed = await confirm({
        title: 'Remove Your Officer Profile',
        message: 'This removes your profile from the Officers directory. Your login, Super Admin authority, ownership, and access to the app will remain active. You will disappear from other users’ directories.',
        confirmText: 'Remove My Profile',
        cancelText: 'Keep My Profile',
        variant: 'destructive',
        requireInput: 'REMOVE'
      })
      if (!confirmed) return

      try {
        const response = await fetch('/api/officers/remove-my-profile', { method: 'POST' })
        const result = await response.json()
        if (!response.ok) throw new UserFacingError(result.error || 'Failed to remove officer profile')
        queryClient.setQueryData(['officers', 'directory'], (current: Officer[] | undefined) =>
          current?.filter((item) => item.id !== officer.id)
        )
        setViewingOfficer(null)
        toast.success('Your officer profile was removed. Your Super Admin account remains active.')
      } catch (error) {
        notifyError(error, 'Failed to remove officer profile')
      }
      return
    }
    if (officer.id === currentUser.id) return toast.error('You cannot delete your own account')
    const name = officer.full_name || officer.email
    const oscar = officer.oscar ? ` (${normalizeOscarLabel(officer.oscar)})` : ''
    const confirmed = await confirm({
      title: 'Delete officer',
      message: `This permanently deletes ${name}${oscar}, with their duty assignments, titles and chat messages. Journeys and incidents they recorded stay, without their name. It cannot be undone. To only stop them signing in, choose Deactivate instead.`,
      confirmText: 'Delete permanently',
      cancelText: 'Cancel',
      variant: 'destructive',
      requireInput: 'DELETE'
    })
    if (!confirmed) return
    deleteOfficerMutation.mutate(officer.id)
  }

  const handleBulkDelete = async () => {
    if (bulkDeleting) return
    const officersToDelete = officers.filter((o: Officer) =>
      visibleSelectedOfficers.includes(o.id) && o.role !== 'dev_admin' && o.role !== 'super_admin' &&
      !isPermanentOwnerEmail(o.email) && o.id !== currentUser.id)
    if (officersToDelete.length === 0) { toast.error('Selected officers cannot be deleted (protected accounts or self)'); return }
    const confirmed = await confirm({
      title: `Delete ${officersToDelete.length} officer${officersToDelete.length === 1 ? '' : 's'}`,
      message: `This permanently deletes the selected officers, with their duty assignments, titles and chat messages. Protected accounts are left out. It cannot be undone. To only stop them signing in, deactivate them instead.`,
      confirmText: 'Delete selected',
      cancelText: 'Cancel',
      variant: 'destructive',
      requireInput: 'DELETE'
    })
    if (!confirmed) return

    // One at a time: together they ran into the delete limit and into each
    // other, and every officer brought its own message and list reload.
    const deleted: string[] = []
    const failed: { officer: Officer; why: string }[] = []
    let stopped = false
    setBulkDeleting({ done: 0, total: officersToDelete.length })
    try {
      for (const officer of officersToDelete) {
        try {
          await requestDelete(officer.id)
          deleted.push(officer.id)
        } catch (error) {
          failed.push({ officer, why: error instanceof DeleteOfficerError ? error.message : 'No answer from the server.' })
          if (error instanceof DeleteOfficerError && error.status === 429) {
            stopped = true
            break
          }
        }
        setBulkDeleting({ done: deleted.length + failed.length, total: officersToDelete.length })
      }
    } finally {
      setBulkDeleting(null)
    }

    // What is left stays selected, so trying again is one tap.
    setSelectedOfficers(current => current.filter(id => !deleted.includes(id)))
    if (viewingOfficer && deleted.includes(viewingOfficer.id)) setViewingOfficer(null)
    queryClient.invalidateQueries({ queryKey: ['officers'] })
    const people = (count: number) => `${count} officer${count === 1 ? '' : 's'}`
    if (deleted.length > 0) toast.success(`${people(deleted.length)} deleted.`)
    if (stopped) {
      toast.warning(`${people(officersToDelete.length - deleted.length)} not deleted yet: too many at once. They are still selected. Wait a minute, then delete again.`)
    } else if (failed.length > 0) {
      // The reason decides what to do next: some refusals will never pass on a second try.
      const names = failed.slice(0, 5).map(({ officer }) => officer.full_name || officer.email).join(', ')
      const reasons = [...new Set(failed.map(({ why }) => why))].slice(0, 3).join(' ')
      toast.error(`Not deleted: ${names}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.`, { description: `${reasons} They are still selected.` })
    }
  }

  const filteredOfficersForAssign = officers
    .slice()
    .sort((a: Officer, b: Officer) => Number(b.is_active) - Number(a.is_active))
    .filter((officer: Officer) => {
      if (!assignSearch.trim()) return true
      const query = assignSearch.toLowerCase()
      const name = (officer.full_name || "").toLowerCase()
      const email = (officer.email || "").toLowerCase()
      const oscar = (officer.oscar || "").toLowerCase()
      const role = (officer.role || "").toLowerCase()
      return name.includes(query) || email.includes(query) || oscar.includes(query) || role.includes(query)
    })

  const directoryOfficers = useMemo(() => filteredOfficers.filter(officer => officer.activation_status !== 'pending'), [filteredOfficers])
  const activeCount = officers.filter(officer => officerAccountStatus(officer) === 'Active').length
  const onlineCount = officers.filter(officer => officer.is_online).length
  const titledCount = officers.filter(officer => officer.current_title_id).length
  const filtersOn = [filterStatus, filterRole, filterTeam].filter(value => value !== 'all').length
  const onlineOnly = activeTab === 'directory' && filterStatus === 'online'
  const listTab = ['directory', 'manage', 'pending'].includes(activeTab)
  const addOfficer = () => { resetForm(); setDialogOpen(true) }
  const openAssign = (ids: string[]) => {
    setAssignForm({ officer_ids: ids, program_id: '' })
    setAssignFromDirectoryOpen(true)
  }

  // The rows keep one set of actions; each looks up the newest function when it is used.
  const latestActions = useRef<RowActions | null>(null)
  useEffect(() => {
    latestActions.current = {
      open: officer => setViewingOfficer(officer),
      edit: handleEdit,
      title: handleAssignTitleClick,
      toggle: officer => { void toggleActivation(officer) },
      remove: officer => { void handleDelete(officer) },
      pick: (id, checked) => setSelectedOfficers(prev => checked ? [...new Set([...prev, id])] : prev.filter(other => other !== id)),
      pickAll: (ids, checked) => setSelectedOfficers(current => toggleVisibleOfficerSelection(current, ids, checked)),
    }
  })
  const [rowActions] = useState<RowActions>(() => ({
    open: officer => latestActions.current?.open(officer),
    edit: officer => latestActions.current?.edit(officer),
    title: officer => latestActions.current?.title(officer),
    toggle: officer => latestActions.current?.toggle(officer),
    remove: officer => latestActions.current?.remove(officer),
    pick: (id, checked) => latestActions.current?.pick(id, checked),
    pickAll: (ids, checked) => latestActions.current?.pickAll(ids, checked),
  }))

  return (
    <Tabs value={activeTab} onValueChange={tab => {
      const nextStatus = tab === 'pending' || filterStatus === 'pending' ? 'all' : filterStatus
      if (nextStatus !== filterStatus) setFilterStatus(nextStatus)
      selectTab(tab, nextStatus)
    }}>
      <PageHood
        title="Officers"
        description={officers.length === 0 ? undefined : `${officers.length} ${officers.length === 1 ? 'officer' : 'officers'}, ${activeCount} active, ${onlineCount} online now`}
        actions={canManageOfficers && (
          <Button onClick={addOfficer}>
            <Plus aria-hidden="true" />
            Add officer
          </Button>
        )}
        quick={canManageOfficers && <Button size="icon" aria-label="Add officer" onClick={addOfficer}><Plus aria-hidden="true" /></Button>}
        tabs={(
          <HoodTabsList aria-label="Officer sections">
            <TabsTrigger value="directory">Directory</TabsTrigger>
            {canManageOfficers && <TabsTrigger value="manage">Manage</TabsTrigger>}
            {canManageOfficers && <HoodTab value="pending" count={pendingOfficers.length || null}>Pending</HoodTab>}
            {canManageOfficers && <HoodTab value="resets" count={pendingResetsCount || null}>Password resets</HoodTab>}
            {canManageOfficers && <TabsTrigger value="participation">Participation</TabsTrigger>}
          </HoodTabsList>
        )}
      />

      <div className="space-y-4">
        {/* These act on the officer lists only, so not on resets or participation. */}
        {listTab && (
          <Toolbar className="gap-x-2">
            {canManageOfficers && (
              <div className="flex w-full min-w-0 items-center gap-2 nav:w-[17rem]">
                <SearchField
                  label="Search officers"
                  placeholder="Name, role, Oscar or email"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  className="flex-1 nav:w-auto"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 shrink-0 px-3 nav:hidden"
                  aria-label={filtersOn ? `Filters, ${filtersOn} on` : 'Filters'}
                  aria-expanded={filtersOpen}
                  aria-controls="officer-filters"
                  onClick={() => setFiltersOpen(open => !open)}
                >
                  <SlidersHorizontal aria-hidden="true" />
                  {filtersOn > 0 && <span className="tabular-nums">{filtersOn}</span>}
                </Button>
              </div>
            )}
            <div id="officer-filters" className={cn('flex min-w-0 flex-[1_1_100%] flex-wrap items-center gap-2 nav:flex-1', canManageOfficers && !filtersOpen && 'max-nav:hidden')}>
              <Select value={filterStatus} onValueChange={status => {
                setFilterStatus(status)
                selectTab(status === 'pending' ? 'pending' : activeTab === 'pending' ? 'directory' : activeTab, status)
              }}>
                <SelectTrigger className="h-11 min-w-0 flex-[1_1_8.5rem] nav:max-w-[10rem]" aria-label="Filter by account status">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="declined">Declined</SelectItem>
                  <SelectItem value="online">Online</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterRole} onValueChange={setFilterRole}>
                <SelectTrigger className="h-11 min-w-0 flex-[1_1_8.5rem] nav:max-w-[14rem]" aria-label="Filter by role">
                  <SelectValue placeholder="Role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {roleFilterOptions.map(r => (
                    <SelectItem key={r.value} value={r.value}>{r.label} ({officers.filter(officer => canonicalOfficerRole(officer.role) === r.value).length})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterTeam} onValueChange={setFilterTeam}>
                <SelectTrigger className="h-11 min-w-0 flex-[1_1_8.5rem] nav:max-w-[10rem]" aria-label="Filter by team">
                  <SelectValue placeholder="Team" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All teams</SelectItem>
                  <SelectItem value="strength">Team Strength</SelectItem>
                  <SelectItem value="wisdom">Team Wisdom</SelectItem>
                  <SelectItem value="swift">Team Swift</SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant={onlineOnly ? 'dark' : 'outline'}
                aria-pressed={onlineOnly}
                onClick={() => (onlineOnly ? showEveryone() : showOnlineOfficers())}
              >
                Online {onlineCount}
              </Button>
              <span className="flex min-w-0 items-center gap-2 nav:ml-auto">
                {activeTab !== 'pending' && (
                  <Segmented
                    label="Show officers"
                    value={viewMode}
                    onChange={toggleViewMode}
                    className="hidden md:inline-flex"
                    options={[
                      { value: 'grid', label: <>By unit<span className="sr-only"> view</span></> },
                      { value: 'table', label: <>List<span className="sr-only"> view</span></> },
                    ]}
                  />
                )}
                {canManageOfficers && (
                  <Button type="button" variant="outline" onClick={exportToCSV} aria-label="Export officers to CSV">
                    <Download aria-hidden="true" />
                    Export
                  </Button>
                )}
              </span>
            </div>
          </Toolbar>
        )}

        {listTab && officersError && officers.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
            <span className="min-w-0 flex-[1_1_14rem]"><b className="font-bold">The list could not be refreshed.</b> This is the last one we loaded.</span>
            <Button variant="outline" onClick={() => { void refetchOfficers() }} pending={officersRefetching}>Try again</Button>
          </div>
        )}

        <TabsContent value="directory" className="mt-0 space-y-4">
          {renderOfficersStatus(directoryOfficers.length) ?? (
            <>
              <DirectoryList officers={directoryOfficers} viewMode={viewMode} onOpen={rowActions.open} />
              <p className="max-w-prose px-2 text-caption text-muted-foreground nav:px-0">
                {titledCount} {titledCount === 1 ? 'officer has' : 'officers have'} a current title on record. Account status is separate from programme assignments. Who is online refreshes every minute.
              </p>
            </>
          )}
        </TabsContent>

        {canManageOfficers && (
          <TabsContent value="manage" className="mt-0 space-y-4">
            {visibleSelectedOfficers.length > 0 ? (
              // Stays in sight: the officers ticked can be a long way down the list.
              <div className="sticky top-[calc(var(--strip-h)+0.5rem)] z-20 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 pl-3.5 shadow-elevation-md">
                <p role="status" className="mr-auto min-w-0 text-row tabular-nums">{visibleSelectedOfficers.length} selected</p>
                <Button variant="ghost" onClick={() => setSelectedOfficers([])} aria-label="Cancel Selection" disabled={!!bulkDeleting}>Clear</Button>
                <Button variant="dark" onClick={() => openAssign(visibleSelectedOfficers)} disabled={!!bulkDeleting} aria-label={`Assign Selected (${visibleSelectedOfficers.length}) to programme`}>
                  Assign<span className="hidden sm:inline"> Selected</span>
                </Button>
                <Button variant="destructive" onClick={handleBulkDelete} pending={!!bulkDeleting} aria-label={bulkDeleting ? `Deleting ${bulkDeleting.done} of ${bulkDeleting.total}` : `Delete Selected (${visibleSelectedOfficers.length})`}>
                  {bulkDeleting ? `Deleting ${bulkDeleting.done} of ${bulkDeleting.total}` : <><Trash2 aria-hidden="true" />Delete</>}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2 nav:px-0">
                <p className="min-w-0 flex-[1_1_16rem] text-body text-muted-foreground">Tick officers to act on several at once, or open one to see everything.</p>
                <Button variant="outline" onClick={() => openAssign([])}>Assign from Directory</Button>
              </div>
            )}

            {renderOfficersStatus(manageOfficers.length) ?? (
              <ManageList officers={manageOfficers} viewMode={viewMode} selected={selectedOfficers} viewerId={currentUser.id} togglingId={togglingId} actions={rowActions} />
            )}
          </TabsContent>
        )}

        {canManageOfficers && (
          <TabsContent value="pending" className="mt-0 space-y-3">
            {officersPending || (officersError && officers.length === 0) ? renderOfficersStatus(0) : pendingOfficers.length === 0 ? (
              <EmptyState className="rounded-xl bg-card" road="finished" title="No sign-ups waiting" />
            ) : visiblePending.length === 0 ? (
              <EmptyState
                className="rounded-xl bg-card"
                title="No pending sign-ups match your filters"
                description={`${pendingOfficers.length} waiting in total.`}
                action={<Button variant="outline" onClick={() => { setFilterStatus('all'); clearFilters() }}>Clear filters</Button>}
              />
            ) : (
              <>
                <p className="px-2 text-body text-muted-foreground nav:px-0">People who signed up and are waiting for access. Approve them, or decline with a reason.</p>
                <Rows aria-label="Pending sign-ups">
                  {visiblePending.map((officer: Officer) => (
                    <li key={officer.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-3.5 py-2.5 first:border-t-0 nav:px-4">
                      <button type="button" onClick={() => setViewingOfficer(officer)} className="-my-1 flex min-h-11 min-w-0 flex-[1_1_16rem] items-center gap-3 rounded-md py-1 text-left">
                        <OfficerFace officer={officer} className="self-start" />
                        <span className="min-w-0">
                          <span className="block break-words text-row">{officer.full_name || 'No name'}</span>
                          <span className="block break-words text-caption text-foreground">
                            Asks to be {officerRoleLabel(officer.role)}{[normalizeOscarLabel(officer.oscar), teamLabel(officer.team)].filter(Boolean).map(fact => `, ${fact}`)}
                          </span>
                          <span className="block break-words text-caption text-muted-foreground">
                            <span className="break-all">{officer.email}</span>{officer.phone && <span className="tabular-nums">, {officer.phone}</span>}
                          </span>
                        </span>
                      </button>
                      <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
                        <Button variant="outline" onClick={() => setDeclining(officer)} aria-label={`Decline ${officerName(officer)}`}>Decline</Button>
                        <Button variant="dark" onClick={() => { void toggleActivation(officer) }} pending={togglingId === officer.id} disabled={toggleActivationMutation.isPending} aria-label={`Approve ${officerName(officer)}`}>Approve</Button>
                      </div>
                    </li>
                  ))}
                </Rows>
              </>
            )}
          </TabsContent>
        )}
        {canManageOfficers && (
          <TabsContent value="resets" className="mt-0">
            <PasswordResetRequestsTab />
          </TabsContent>
        )}
        {canManageOfficers && (
          <TabsContent value="participation" className="mt-0">
            <OfficerParticipation />
          </TabsContent>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={open => { setDialogOpen(open); if (!open) resetForm() }} dirty={JSON.stringify(formData) !== JSON.stringify(formStart)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit officer' : 'Add an officer'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Their details, role and access.' : 'They sign in with this email and the temporary password.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <Field id="full_name" label="Full name" required>
              {control => <Input {...control} required autoComplete="off" value={formData.full_name} onChange={(e) => setFormData({ ...formData, full_name: e.target.value })} />}
            </Field>
            {!editing && (
              <Field id="email" label="Email" required>
                {control => <Input {...control} type="email" required autoComplete="off" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />}
              </Field>
            )}
            <Field id="phone" label="Phone">
              {control => <Input {...control} type="tel" autoComplete="off" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />}
            </Field>
            <Field id="role" label="Role or Oscar" required>
              {control => (
                <Select value={formData.role} onValueChange={(value) => setFormData({ ...formData, role: value })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose a role" /></SelectTrigger>
                  <SelectContent>
                    {editing && editing.role !== 'admin' && !roles.some(role => role.value === editing.role) && (
                      <SelectItem value={editing.role}>{officerRoleLabel(editing.role)}</SelectItem>
                    )}
                    {roles.map((role) => <SelectItem key={role.value} value={role.value} disabled={!canAssignElevatedAccess && isExecutiveRole(role.value)}>{role.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field
              id="additional-access"
              label="Additional access"
              hint={isExecutiveRole(formData.role) ? 'Executive Oscar and team are assigned automatically. Executives can take part across all teams and Oscars.' : 'The Super Admin can add Admin access to any officer role.'}
            >
              {control => (
                <Select
                  value={formData.has_admin_access ? 'admin' : 'none'}
                  onValueChange={(value) => setFormData({ ...formData, has_admin_access: value === 'admin' })}
                  disabled={!canAssignElevatedAccess || editing?.role === 'super_admin' || editing?.role === 'dev_admin'}
                >
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            <div>
              <Field id="team" label="Protocol Team">
                {control => (
                  <Select disabled={isExecutiveRole(formData.role)} value={isExecutiveRole(formData.role) ? 'executive' : formData.team || 'none'} onValueChange={(value) => setFormData({ ...formData, team: value === 'none' ? '' : value, is_team_head: value === 'none' ? false : formData.is_team_head })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose a team" /></SelectTrigger>
                    <SelectContent>
                      {isExecutiveRole(formData.role) && <SelectItem value="executive">Executive</SelectItem>}
                      <SelectItem value="none">No team</SelectItem>
                      <SelectItem value="strength">Team Strength</SelectItem>
                      <SelectItem value="wisdom">Team Wisdom</SelectItem>
                      <SelectItem value="swift">Team Swift</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <label className="mt-1.5 flex min-h-11 cursor-pointer items-center gap-3 text-body">
                <input
                  id="is_team_head"
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-foreground"
                  disabled={!formData.team || isExecutiveRole(formData.role)}
                  checked={!isExecutiveRole(formData.role) && formData.is_team_head}
                  onChange={(e) => setFormData({ ...formData, is_team_head: e.target.checked })}
                />
                <span className="min-w-0"><b className="font-bold">Team Head</b><span className="text-muted-foreground">, moderates the team chat</span></span>
              </label>
            </div>
            <Field id="password" label={editing ? 'New password' : 'Temporary password'} required={!editing} hint={editing ? 'Leave it blank to keep the current one.' : undefined}>
              {control => <Input {...control} type="password" autoComplete="new-password" required={!editing} value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} />}
            </Field>
            <Field id="photo" label="Photo">
              {control => (
                <div className="flex items-center gap-3">
                  {formData.photo_url && <OfficerFace officer={formData} className="h-14 w-14" />}
                  <Input {...control} type="file" accept="image/*" onChange={handlePhotoUpload} disabled={photoUploading} className="min-w-0 cursor-pointer" />
                </div>
              )}
            </Field>
            {photoUploading && <p role="status" className="text-caption text-muted-foreground">Uploading photo…</p>}
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={officerSavePending} disabled={photoUploading}>{editing ? 'Save officer' : 'Create officer'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {canManageOfficers && (
        <Dialog open={titleDialogOpen} onOpenChange={open => { if (!open) closeTitleDialog() }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Role and title</DialogTitle>
              <DialogDescription>For {assigningTitleFor?.full_name || assigningTitleFor?.email}</DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="program_role" className="mt-2">
              <TabsList aria-label="What to change">
                <TabsTrigger value="program_role">Title assignment</TabsTrigger>
                <TabsTrigger value="official_oscar">Account role</TabsTrigger>
              </TabsList>

              <TabsContent value="program_role">
                <form onSubmit={handleAssignTitle} className="space-y-4">
                  <Field
                    id="title"
                    label="Title"
                    hint={heldTitles.isError ? undefined : <span role="status">{!heldTitles.data ? 'Loading current title…' : `Now: ${titles.find(title => title.id === heldTitleId)?.name ?? (heldTitleId ? 'a title that is no longer listed' : 'no title')}${titleFormData.program_id ? ' for this programme' : ''}.`}</span>}
                    error={heldTitles.isError ? (
                      <>
                        We couldn&apos;t load the titles this officer holds.{' '}
                        <button type="button" className="hit-area underline underline-offset-4" onClick={() => { void heldTitles.refetch() }}>Try again</button>
                      </>
                    ) : undefined}
                  >
                    {control => (
                      <Select
                        value={chosenTitleId || 'unassigned'}
                        disabled={!heldTitles.data}
                        onValueChange={(value) => setTitleFormData({ ...titleFormData, title_id: value === 'unassigned' ? '' : value })}
                      >
                        <SelectTrigger {...control}><SelectValue placeholder="Choose a title" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unassigned">No title</SelectItem>
                          {titleGroups.map(([label, group]) => group.length > 0 && (
                            <SelectGroup key={label}>
                              <SelectLabel>{label}</SelectLabel>
                              {group.map((title) => (
                                <SelectItem key={title.id} value={title.id}>
                                  {title.name}{title.code === 'VICE_CAPTAIN' ? ' · ' + title.max_positions + ' positions' : ''}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  <Field id="program" label="Programme">
                    {control => (
                      <Select value={titleFormData.program_id || 'unassigned'} onValueChange={(value) => setTitleFormData({ ...titleFormData, program_id: value === 'unassigned' ? '' : value })}>
                        <SelectTrigger {...control}><SelectValue placeholder="No specific programme" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unassigned">No specific programme</SelectItem>
                          {programs.filter(p => p.status === 'active').map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                          {programs.filter(p => p.status === 'planning').map(p => <SelectItem key={p.id} value={p.id}>{p.name} (in planning)</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  <DialogFooter>
                    <Button type="button" variant="outline" size="lg" onClick={closeTitleDialog}>Cancel</Button>
                    <Button type="submit" size="lg" pending={assignTitleMutation.isPending} disabled={!heldTitles.data || chosenTitleId === heldTitleId}>{chosenTitleId || !heldTitleId ? 'Save title assignment' : 'Clear title assignment'}</Button>
                  </DialogFooter>
                </form>
              </TabsContent>

              <TabsContent value="official_oscar">
                <form onSubmit={handleAssignOfficialOscar} className="space-y-4">
                  <Field id="base_role" label="Account role" required>
                    {control => (
                      <Select required value={titleFormData.role || ''} onValueChange={(value) => setTitleFormData({ ...titleFormData, role: value })}>
                        <SelectTrigger {...control}><SelectValue placeholder="Choose a role" /></SelectTrigger>
                        <SelectContent>
                          {/* Same rule as the Edit form; the server refuses these too. */}
                          {roles.map((role) => <SelectItem key={role.value} value={role.value} disabled={!canAssignElevatedAccess && isExecutiveRole(role.value) && role.value !== assigningTitleFor?.role}>{role.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  <DialogFooter>
                    <Button type="button" variant="outline" size="lg" onClick={closeTitleDialog}>Cancel</Button>
                    <Button type="submit" size="lg" pending={assignTitleMutation.isPending} disabled={!titleFormData.role || titleFormData.role === assigningTitleFor?.role}>Save account role</Button>
                  </DialogFooter>
                </form>
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      )}

      {canManageOfficers && (
        <Dialog open={assignFromDirectoryOpen} onOpenChange={setAssignFromDirectoryOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Assign officers to a programme</DialogTitle>
              <DialogDescription>Adds them to a programme that is in planning or active. It does not give them a title.</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAssignFromDirectory} className="mt-4 space-y-4">
              <Field id="assign_program" label="Programme" required>
                {control => (
                  <Select value={assignForm.program_id || 'unassigned'} onValueChange={(value) => setAssignForm({ ...assignForm, program_id: value === 'unassigned' ? '' : value })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose a programme" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned" disabled>Choose an open programme</SelectItem>
                      {programs.filter(program => isOpenProgramme(program)).map((program) => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <fieldset className="min-w-0">
                <legend className="flex w-full items-center justify-between gap-3 text-label">
                  <span>Officers<span className="font-normal text-muted-foreground"> (required)</span></span>
                  <span role="status" className="font-normal tabular-nums text-muted-foreground">{assignForm.officer_ids.length} selected</span>
                </legend>
                <SearchField id="officer_search" label="Search officers to assign" placeholder="Name, email, Oscar or role" value={assignSearch} onChange={(e) => setAssignSearch(e.target.value)} className="mt-1.5 nav:w-full" />
                <div className="mt-2 max-h-[17rem] overflow-y-auto overscroll-contain rounded-lg bg-muted px-3 py-1">
                  {filteredOfficersForAssign.length === 0 ? (
                    <p className="py-4 text-center text-body text-muted-foreground">No officer matches that search.</p>
                  ) : filteredOfficersForAssign.map((officer: Officer) => (
                    <label key={officer.id} className="flex min-h-[52px] cursor-pointer items-center gap-3 border-t border-border py-1.5 first:border-t-0">
                      <input
                        type="checkbox"
                        className="h-5 w-5 shrink-0 accent-foreground"
                        checked={assignForm.officer_ids.includes(officer.id)}
                        onChange={(e) => {
                          if (e.target.checked) setAssignForm(prev => ({ ...prev, officer_ids: [...prev.officer_ids, officer.id] }))
                          else setAssignForm(prev => ({ ...prev, officer_ids: prev.officer_ids.filter(id => id !== officer.id) }))
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block break-words text-row">{officerName(officer)}</span>
                        <span className="block break-words text-caption text-muted-foreground">
                          {[officerRoleLabel(officer.role), normalizeOscarLabel(officer.oscar), officerAccountStatus(officer) !== 'Active' && officerAccountStatus(officer)].filter(Boolean).join(', ')}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <DialogFooter>
                <Button type="button" variant="outline" size="lg" onClick={() => { setAssignFromDirectoryOpen(false); setAssignForm({ officer_ids: [], program_id: '' }) }}>Cancel</Button>
                <Button type="submit" size="lg" pending={assigningFromDirectory}>Assign to programme</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      <DeclineSignupDialog
        applicant={declining}
        pending={declineMutation.isPending}
        onClose={() => setDeclining(null)}
        onDecline={async reason => { if (declining) await declineMutation.mutateAsync({ officer: declining, reason }) }}
      />

      {/* Full Officer Profile Dialog */}
      <OfficerProfileDialog
        officer={officers.find(officer => officer.id === viewingOfficer?.id) || viewingOfficer}
        open={!!viewingOfficer}
        onOpenChange={(open) => {
          if (!open) setViewingOfficer(null)
        }}
        canManage={!!canManageOfficers}
        onEdit={(officer) => handleEdit(officer as Officer)}
        onAssignTitle={(officer) => handleAssignTitleClick(officer as Officer)}
        onToggleActivation={(officer) => { void toggleActivation(officer as Officer) }}
        onDelete={(officer) => handleDelete(officer as Officer)}
        onAssignmentUpdated={(officerId, assignment) => {
          setViewingOfficer((current) => current?.id === officerId ? { ...current, ...assignment } : current)
          queryClient.setQueryData(['officers', 'directory'], (current: Officer[] | undefined) =>
            current?.map((officer) => officer.id === officerId ? { ...officer, ...assignment } : officer)
          )
          queryClient.invalidateQueries({ queryKey: ['officer-details', officerId] })
        }}
      />
    </Tabs>
  )
}
