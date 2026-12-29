"use client"

import { saveFile, saveFileError } from '@/lib/save-file'
import { useState, useEffect, useMemo, useRef, type KeyboardEvent } from "react"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { UserCircle, Plus, Edit, Trash2, UserCheck, UserX, Award, Search, LayoutGrid, List, Download, Eye } from "lucide-react"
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
import { DeclineSignupDialog, sendSignupDecision } from "@/components/officers/DeclineSignupDialog"
import { cn, isExecutiveRole, isPlatformAdministrator, normalizeOscarLabel, oscarToRole, privilegedAccessLabel } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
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
  const getRoleLabel = officerRoleLabel
  const CATEGORIES = OFFICER_CATEGORIES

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

  // Enter or Space opens a clickable card or row, as a click would.
  const openOnKey = (open: () => void) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  }

  // On a phone the tabs are one swipeable row; keep the open one in sight.
  const tabListRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = tabListRef.current
    const active = list?.querySelector<HTMLElement>('[data-state="active"]')
    if (!list || !active || list.scrollWidth <= list.clientWidth) return
    const target = active.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft
      - (list.clientWidth - active.offsetWidth) / 2
    list.scrollLeft = Math.max(0, target)
  }, [activeTab])

  const showOnlineOfficers = () => {
    selectTab('directory', 'online')
    setFilterStatus('online')
    clearFilters()
  }
  const showByStatus = (status: 'all' | 'active') => {
    selectTab('directory', status)
    setFilterStatus(status)
    clearFilters()
  }

  // Loading / failure / empty, checked in that order so a failed or
  // still-running load never reads as "no officers".
  const renderOfficersStatus = (visibleCount: number, className?: string) => {
    if (officersPending) {
      return (
        <div className={cn("space-y-3 py-4", className)} aria-busy="true" aria-label="Loading officers">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      )
    }
    if (officersError && officers.length === 0) {
      return (
        <ErrorState
          className={className}
          title="Couldn't load officers"
          onRetry={() => refetchOfficers()}
          retrying={officersRefetching}
        />
      )
    }
    if (visibleCount === 0) {
      return officers.length === 0
        ? <EmptyState className={className} icon={UserCircle} title="No officers yet" />
        : <EmptyState className={className} icon={UserCircle} title="No officers match your filters" action={<Button variant="outline" onClick={() => { setFilterStatus('all'); clearFilters() }}>Clear filters</Button>} />
    }
    return null
  }

  const filteredOfficers = filterDirectoryOfficers(officers, { status: filterStatus, role: filterRole, team: filterTeam, search: globalSearch })
  // Manage keeps signups awaiting approval (badged Pending) so they can be bulk-selected and deleted.
  const manageOfficers = filteredOfficers
  const pendingOfficers = officers.filter(officer => officer.activation_status === 'pending')
  const visiblePending = filteredOfficers.filter(officer => officer.activation_status === 'pending')
  const visibleSelectedOfficers = selectedOfficers.filter(id => manageOfficers.some(officer => officer.id === id))
  const roleFilterOptions = Array.from(new Set([...roles.map(role => role.value), ...officers.map(officer => canonicalOfficerRole(officer.role))]))
    .map(value => ({ value, label: getRoleLabel(value) }))
  const exportToCSV = () => {
    const headers = ['Full Name', 'Email', 'Phone', 'Oscar', 'Role', 'Team', 'Status']
    const csvContent = [
      headers.join(','),
      ...filteredOfficers.filter(o => activeTab !== 'pending' || o.activation_status === 'pending')
        .filter(o => activeTab !== 'directory' || o.activation_status !== 'pending').map((o: Officer) => [
          o.full_name, o.email, o.phone, normalizeOscarLabel(o.oscar || o.unit), getRoleLabel(o.role), o.team, officerAccountStatus(o)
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
  const isToggling = (officer: Officer) => toggleActivationMutation.isPending && toggleActivationMutation.variables?.id === officer.id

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
        toast.success(`${officer?.full_name || 'The officer'} is back in the ${program?.name ? `${program.name} ` : 'programme '}chat.`)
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

  const getInitials = (name: string) => {
    if (!name) return '??'
    return name.split(" ").map((n) => n[0]).join("").toUpperCase().substring(0, 2)
  }

  const getRoleBadgeColor = (role: string) => {
    switch (role) {
      case 'dev_admin': return 'bg-foreground text-background'
      case 'admin': return 'bg-info text-info-foreground'
      case 'captain': return 'bg-success text-success-foreground'
      case 'vice_captain': return 'bg-success text-success-foreground'
      default: return 'bg-secondary text-secondary-foreground'
    }
  }

  const getTitleByUnit = (unit: string) => titles.filter(t => t.unit === unit)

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
    if (!assignForm.program_id) { toast.error('Select an open programme'); return }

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

  const renderCategorizedOfficers = (
    officersList: Officer[],
    renderCard: (officer: Officer) => React.ReactNode
  ) => {
    return (
      <div className="space-y-8 pb-8">
        {CATEGORIES.map(category => {
          const categoryOfficers = officersList
            .filter(o => officerCategoryId(o) === category.id)
            .sort(sortOfficersByHierarchy);

          if (categoryOfficers.length === 0) return null;

          return (
            <div key={category.id} className="space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-border/50">
                <h3 className="text-lg font-semibold tracking-tight">{category.label}</h3>
                <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-xs font-normal bg-secondary/50">
                  {categoryOfficers.length}
                </Badge>
              </div>
              {category.id === 'leadership' && <p className="text-sm text-muted-foreground">{leadershipSummary(categoryOfficers)}</p>}
              {category.id === ADMIN_WITHOUT_OSCAR && <p className="text-sm text-muted-foreground">Every admin must belong to an Oscar. Edit each of these officers and choose their Oscar so they appear in the right group.</p>}
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {categoryOfficers.map(renderCard)}
              </div>
            </div>
          )
        })}

        {/* Render Uncategorized at the bottom if any */}
        {(() => {
          const uncategorized = officersList
            .filter(o => officerCategoryId(o) === null)
            .sort(sortOfficersByHierarchy);

          if (uncategorized.length === 0) return null;

          return (
            <div key="uncategorized" className="space-y-3 pt-6 mt-8 border-t border-dashed border-border/50">
              <div className="flex items-center gap-2 pb-2 border-b border-border/50">
                <h3 className="text-lg font-semibold tracking-tight text-muted-foreground">Other officers</h3>
                <Badge variant="outline" className="rounded-full px-2 py-0.5 text-xs font-normal">
                  {uncategorized.length}
                </Badge>
              </div>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {uncategorized.map(renderCard)}
              </div>
            </div>
          )
        })()}
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        icon={UserCircle}
        title="Officers"
        description="Directory and management of all Protocol Officers. Online status refreshes every minute."
        actions={canManageOfficers && (
          <>
            <Button variant="outline" onClick={showOnlineOfficers} aria-pressed={activeTab === 'directory' && filterStatus === 'online'}>
              <UserCheck aria-hidden="true" /> Online officers
              <Badge variant="secondary">{officers.filter(o => o.is_online).length}</Badge>
            </Button>
            <Button onClick={() => { setEditing(null); resetForm(); setDialogOpen(true) }}>
              <Plus aria-hidden="true" />
              Add Officer
            </Button>
          </>
        )}
      />

      <StatGrid>
        <StatCard label="Total Officers" value={officers.length} icon={UserCircle} onClick={() => showByStatus('all')} />
        <StatCard label="Active accounts" value={officers.filter((o: Officer) => officerAccountStatus(o) === 'Active').length} icon={UserCheck} tone="success" onClick={() => showByStatus('active')} selected={activeTab === 'directory' && filterStatus === 'active'} />
        <StatCard label="Online Now" value={officers.filter((o: Officer) => o.is_online).length} icon={Eye} tone="info" onClick={showOnlineOfficers} selected={activeTab === 'directory' && filterStatus === 'online'} />
        <StatCard label="Officers with assigned titles" value={officers.filter((o: Officer) => o.current_title_id).length} icon={Award} tone="primary" />
      </StatGrid>

      <p className="text-xs text-muted-foreground">Account status is separate from programme assignments. The title count counts officers with a recorded current title, not distinct titles or leadership roles.</p>
      <Tabs value={activeTab} onValueChange={tab => {
        const nextStatus = tab === 'pending' || filterStatus === 'pending' ? 'all' : filterStatus
        if (nextStatus !== filterStatus) setFilterStatus(nextStatus)
        selectTab(tab, nextStatus)
      }} className="space-y-4">
        {/* The filters sit under the tabs: beside them, the last tab was cut off. */}
        <div className="flex min-w-0 flex-col items-stretch gap-4">
          {/* A phone gets one swipeable row instead of squeezed tabs. */}
          <TabsList
            ref={tabListRef}
            aria-label="Officer sections"
            className="w-full max-w-full justify-start [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <TabsTrigger value="directory">Directory</TabsTrigger>
            {canManageOfficers && <TabsTrigger value="manage">Manage</TabsTrigger>}
            {canManageOfficers && <TabsTrigger value="pending">
              Pending
              {pendingOfficers.length > 0 && (
                <Badge variant="destructive" className="ml-2 px-1 text-xs">
                  {pendingOfficers.length}
                </Badge>
              )}
            </TabsTrigger>}
            {canManageOfficers && <TabsTrigger value="resets">
              Password resets
              {pendingResetsCount > 0 && (
                <Badge variant="warning" className="ml-2 px-1 text-xs">
                  {pendingResetsCount}
                </Badge>
              )}
            </TabsTrigger>}
            {canManageOfficers && <TabsTrigger value="participation">Participation</TabsTrigger>}
          </TabsList>
          {/* These act on the officer lists only, so not on resets or participation. */}
          {['directory', 'manage', 'pending'].includes(activeTab) && <div className="flex flex-wrap items-center gap-2 w-full">
            {canManageOfficers && (
              <Button variant="outline" size="sm" onClick={exportToCSV} title="Export to CSV" aria-label="Export officers to CSV" className="h-9 px-2">
                <Download className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
            <Select value={filterStatus} onValueChange={status => {
              setFilterStatus(status)
              selectTab(status === 'pending' ? 'pending' : activeTab === 'pending' ? 'directory' : activeTab, status)
            }}>
              <SelectTrigger className="w-[7.5rem] h-9" aria-label="Filter by account status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="declined">Declined</SelectItem>
                <SelectItem value="online">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-success inline-block" />
                    Online
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
            <Select value={filterRole} onValueChange={setFilterRole}>
              <SelectTrigger className="w-[10rem] h-9" aria-label="Filter by role">
                <SelectValue placeholder="Role" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Roles</SelectItem>
                {roleFilterOptions.map(r => (
                  <SelectItem key={r.value} value={r.value}>{r.label} ({officers.filter(officer => canonicalOfficerRole(officer.role) === r.value).length})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filterTeam} onValueChange={setFilterTeam}>
              <SelectTrigger className="w-[8.75rem] h-9" aria-label="Filter by team">
                <SelectValue placeholder="Team" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Teams</SelectItem>
                <SelectItem value="strength">Team Strength</SelectItem>
                <SelectItem value="wisdom">Team Wisdom</SelectItem>
                <SelectItem value="swift">Team Swift</SelectItem>
              </SelectContent>
            </Select>
            <div className="hidden h-9 items-center rounded-md border bg-muted/50 p-0.5 md:flex">
              <Button
                type="button"
                variant={viewMode === 'grid' ? "secondary" : "ghost"}
                size="sm"
                className="h-full px-2 shadow-none"
                onClick={() => toggleViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                title="Grid view"
                aria-label="Grid view"
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant={viewMode === 'table' ? "secondary" : "ghost"}
                size="sm"
                className="h-full px-2 shadow-none"
                onClick={() => toggleViewMode('table')}
                aria-pressed={viewMode === 'table'}
                title="List / Table view"
                aria-label="List view"
              >
                <List className="h-4 w-4" />
              </Button>
            </div>
            {canManageOfficers && (
              <div className="relative order-first w-full sm:order-none sm:w-64">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  aria-label="Search officers"
                  placeholder="Search name, role, Oscar, email…"
                  className="h-11 border-primary/20 bg-background pl-8 text-base sm:h-9 sm:text-sm"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                />
              </div>
            )}
          </div>}
        </div>

        <TabsContent value="directory" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2">
                <UserCircle className="h-5 w-5" />
                <span>All Officers</span>
              </CardTitle>
              <CardDescription>Protocol staff directory</CardDescription>
            </CardHeader>
            <CardContent>
              {renderOfficersStatus(filteredOfficers.filter((o: Officer) => o.activation_status !== 'pending').length) ?? (viewMode === 'table' ? (
                <div className="rounded-md border table-scroll-wrapper">
                  <Table>
                    <TableHeader className="bg-muted/50">
                      <TableRow>
                        <TableHead>Officer</TableHead>
                        <TableHead>Oscar</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Team</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead className="text-right">Profile</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredOfficers
                        .filter((o: Officer) => o.activation_status !== 'pending')
                        .sort(sortOfficersByHierarchy)
                        .map((officer: Officer) => {
                          const category = CATEGORIES.find(c => c.id === officerCategoryId(officer))
                          return (
                            <TableRow
                              key={officer.id}
                              className="hover:bg-accent/50 transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              onClick={() => setViewingOfficer(officer)}
                              tabIndex={0}
                              aria-label={`Open profile of ${officer.full_name || officer.email}`}
                              onKeyDown={openOnKey(() => setViewingOfficer(officer))}
                            >
                              <TableCell>
                                <div className="flex items-center gap-3">
                                  <Avatar className="h-8 w-8 ring-1 ring-border group-hover:ring-primary/50 transition shrink-0">
                                    {officer.photo_url ? (
                                      <AvatarImage src={officer.photo_url} />
                                    ) : (
                                      <AvatarFallback className={getRoleBadgeColor(officer.role)}>
                                        {getInitials(officer.full_name || officer.email)}
                                      </AvatarFallback>
                                    )}
                                  </Avatar>
                                  <div className="flex flex-col min-w-0">
                                    <span className={`font-medium group-hover:text-primary transition truncate ${officerAccountStatus(officer) !== 'Active' ? 'text-muted-foreground' : ''}`}>
                                      {officer.full_name || 'No name'}
                                    </span>
                                    <span className="text-xs text-muted-foreground truncate">
                                      {officer.email}
                                    </span>
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell>
                                <span className="text-xs font-medium text-muted-foreground">
                                  {category?.label || officer.unit || '—'}
                                </span>
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <Badge className={`text-xs uppercase tracking-wide ${getRoleBadgeColor(officer.role)}`}>
                                    {getRoleLabel(officer.role)}
                                  </Badge>
                                  {officer.role !== 'admin' && privilegedAccessLabel(officer.role, officer.has_admin_access) && (
                                    <Badge variant="outline" className="ml-1 text-xs">{privilegedAccessLabel(officer.role, officer.has_admin_access)}</Badge>
                                  )}
                                  {officer.oscar && (
                                    <span className="text-xs text-muted-foreground">
                                      {officer.oscar}
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                {officer.team ? (
                                  <Badge variant="outline" className="text-xs uppercase tracking-wide border-primary/40 text-primary">
                                    {officer.is_team_head ? '★ ' : ''}{officer.team}
                                  </Badge>
                                ) : (
                                  <span className="text-xs text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <div className="flex items-center space-x-1.5">
                                    <div className={`h-2 w-2 rounded-full ${officer.is_online ? 'bg-success' : 'bg-muted-foreground/40'}`} />
                                    <span className="text-xs text-muted-foreground capitalize">
                                      {officer.is_online ? 'online' : 'offline'}
                                    </span>
                                  </div>
                                  {officerAccountStatus(officer) !== 'Active' && (
                                    <StatusBadge status={officerAccountStatus(officer).toLowerCase()} />
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <span className="text-xs text-muted-foreground">
                                  {officer.phone || '—'}
                                </span>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 hover:text-primary"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setViewingOfficer(officer)
                                  }}
                                  title="View Full Profile"
                                  aria-label={`View profile of ${officer.full_name || officer.email}`}
                                >
                                  <Eye className="h-4 w-4" aria-hidden="true" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                renderCategorizedOfficers(
                  filteredOfficers.filter((o: Officer) => o.activation_status !== 'pending'),
                  (officer: Officer) => (
                    <div
                      key={officer.id}
                      onClick={() => setViewingOfficer(officer)}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open profile of ${officer.full_name || officer.email}`}
                      onKeyDown={openOnKey(() => setViewingOfficer(officer))}
                      className="group flex min-w-0 items-center gap-3 overflow-hidden rounded-lg border bg-card p-4 transition-all hover:bg-accent hover:border-primary/40 hover:shadow-md cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Avatar className="shrink-0 group-hover:ring-2 group-hover:ring-primary/40 transition">
                        {officer.photo_url ? <AvatarImage src={officer.photo_url} /> : <AvatarFallback className={getRoleBadgeColor(officer.role)}>{getInitials(officer.full_name || officer.email)}</AvatarFallback>}
                      </Avatar>
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="flex items-center justify-between gap-1">
                          <p className="truncate font-medium group-hover:text-primary transition-colors">{officer.full_name || 'No name'}</p>
                          <Eye className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{officer.email}</p>
                        <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1">
                            <Badge className={`max-w-full truncate text-xs uppercase tracking-wide ${getRoleBadgeColor(officer.role)}`}>
                              {getRoleLabel(officer.role)}
                            </Badge>
                            {officer.team && (
                              <Badge variant="outline" className="text-xs uppercase tracking-wide border-primary/40 text-primary">
                                {officer.is_team_head ? '★ ' : ''}{officer.team}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center space-x-1 shrink-0">
                            <div className={`h-2 w-2 rounded-full ${officer.is_online ? 'bg-success' : 'bg-muted-foreground/40'}`} />
                            <span className="sr-only text-xs text-muted-foreground sm:not-sr-only">
                              {officer.is_online ? 'online' : 'offline'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                )
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        {canManageOfficers && (
          <TabsContent value="manage" className="space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
              <p className="text-sm text-muted-foreground">
                Edit officer details and assign titles and duties across programmes
              </p>
              {/* Wraps on a phone, with the long labels shortened there. */}
              <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
                {visibleSelectedOfficers.length > 0 && (
                  <>
                    <Button variant="ghost" onClick={() => setSelectedOfficers([])} className="text-muted-foreground h-9 px-3" aria-label="Cancel Selection" disabled={!!bulkDeleting}>
                      <span className="sm:hidden">Clear</span>
                      <span className="hidden sm:inline">Cancel Selection</span>
                    </Button>
                    <Button variant="outline" onClick={() => {
                      setAssignForm({ officer_ids: visibleSelectedOfficers, program_id: '' })
                      setAssignFromDirectoryOpen(true)
                    }} className="gap-2" disabled={!!bulkDeleting} aria-label={`Assign Selected (${visibleSelectedOfficers.length}) to Programme`}>
                      <UserCheck className="h-4 w-4" aria-hidden="true" />
                      <span className="sm:hidden">Assign ({visibleSelectedOfficers.length})</span>
                      <span className="hidden sm:inline">Assign Selected ({visibleSelectedOfficers.length}) to Programme</span>
                    </Button>
                    <Button variant="destructive" onClick={handleBulkDelete} className="gap-2" pending={!!bulkDeleting} aria-label={bulkDeleting ? `Deleting ${bulkDeleting.done} of ${bulkDeleting.total}` : `Delete Selected (${visibleSelectedOfficers.length})`}>
                      {bulkDeleting ? <span>Deleting {bulkDeleting.done} of {bulkDeleting.total}</span> : <>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span className="sm:hidden">Delete ({visibleSelectedOfficers.length})</span>
                        <span className="hidden sm:inline">Delete Selected ({visibleSelectedOfficers.length})</span>
                      </>}
                    </Button>
                  </>
                )}
                <Button onClick={() => {
                  setAssignForm({ officer_ids: [], program_id: '' })
                  setAssignFromDirectoryOpen(true)
                }} className="gap-2">
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Assign from Directory</span>
                </Button>
              </div>
            </div>

            {renderOfficersStatus(manageOfficers.length, "border rounded-lg bg-card") ?? (viewMode === 'table' ? (
              <div className="rounded-md border table-scroll-wrapper">
                <Table>
                  <TableHeader className="bg-muted/50">
                    <TableRow>
                      <TableHead className="w-[50px] text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all visible officers"
                          checked={manageOfficers.length > 0 && manageOfficers.every(officer => selectedOfficers.includes(officer.id))}
                          onChange={(e) => {
                            setSelectedOfficers(current => toggleVisibleOfficerSelection(current, manageOfficers.map(officer => officer.id), e.target.checked))
                          }}
                          className="h-4 w-4 rounded border-input text-primary focus:ring-primary bg-background dark:bg-background/50 accent-primary/80"
                        />
                      </TableHead>
                      <TableHead>Officer</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {manageOfficers.slice().sort(sortOfficersByHierarchy).map((officer: Officer) => (
                      <TableRow key={officer.id} className="hover:bg-accent/50 transition-colors">
                        <TableCell className="text-center">
                          <input
                            type="checkbox"
                            aria-label={`Select ${officer.full_name || officer.email}`}
                            checked={selectedOfficers.includes(officer.id)}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedOfficers(prev => [...new Set([...prev, officer.id])])
                              else setSelectedOfficers(prev => prev.filter(id => id !== officer.id))
                            }}
                            className="h-4 w-4 rounded border-input text-primary focus:ring-primary bg-background dark:bg-background/50 accent-primary/80"
                          />
                        </TableCell>
                        <TableCell className="cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                          <div className="flex items-center gap-3 group">
                            <Avatar className="h-8 w-8 ring-1 ring-border group-hover:ring-primary/50 transition">
                              {officer.photo_url ? <AvatarImage src={officer.photo_url} /> : <AvatarFallback className={getRoleBadgeColor(officer.role)}>{getInitials(officer.full_name || officer.email)}</AvatarFallback>}
                            </Avatar>
                            <div className="flex flex-col">
                              <span className={`font-medium group-hover:text-primary transition ${officerAccountStatus(officer) !== 'Active' ? 'text-muted-foreground' : ''}`}>{officer.full_name || 'No name'}</span>
                              <span className="text-xs text-muted-foreground">{officer.email}</span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={officerAccountStatus(officer).toLowerCase()} />
                        </TableCell>
                        <TableCell>
                          <Badge className={`text-xs uppercase tracking-wide ${getRoleBadgeColor(officer.role)}`}>
                            {getRoleLabel(officer.role)}
                          </Badge>
                          {officer.oscar && <span className="ml-2 text-xs text-muted-foreground">{officer.oscar}</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="ghost" className="h-9 w-9 p-0 hover:text-primary" onClick={() => setViewingOfficer(officer)} title="View Full Profile" aria-label={`View profile of ${officer.full_name || officer.email}`}>
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-9 w-9 p-0" onClick={() => handleEdit(officer)} title="Edit" aria-label={`Edit ${officer.full_name || officer.email}`}>
                              <Edit className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-9 w-9 p-0" onClick={() => handleAssignTitleClick(officer)} title="Assign Title" aria-label={`Assign title to ${officer.full_name || officer.email}`}>
                              <Award className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className={`h-9 w-9 p-0 ${officerAccountStatus(officer) === 'Active' ? 'text-warning' : 'text-success'}`}
                              onClick={() => { void toggleActivation(officer) }}
                              pending={isToggling(officer)}
                              disabled={toggleActivationMutation.isPending}
                              title={officerAccountStatus(officer) === 'Active' ? "Deactivate" : "Activate"}
                              aria-label={`${officerAccountStatus(officer) === 'Active' ? 'Deactivate' : 'Activate'} ${officer.full_name || officer.email}`}
                            >
                              {!isToggling(officer) && (officerAccountStatus(officer) === 'Active' ? <UserX className="h-4 w-4" aria-hidden="true" /> : <UserCheck className="h-4 w-4" aria-hidden="true" />)}
                            </Button>
                            {officer.role !== 'dev_admin' && officer.id !== currentUser.id && (
                              <Button size="sm" variant="ghost" className="h-9 w-9 p-0 hover:text-destructive hover:bg-destructive/10" onClick={() => handleDelete(officer)} title="Delete" aria-label={`Delete ${officer.full_name || officer.email}`}>
                                <Trash2 className="h-4 w-4 shrink-0 transition" aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              renderCategorizedOfficers(
                manageOfficers,
                (officer: Officer) => (
                  <div
                    key={officer.id}
                  >
                    <Card className="transition-all hover:-translate-y-0.5 hover:shadow-md h-full flex flex-col">
                      <CardHeader className="cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            {/* The label is the tap area; the box alone is too small for a thumb. */}
                            <label className="-m-3 flex cursor-pointer p-3" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Select ${officer.full_name || officer.email}`}
                                checked={selectedOfficers.includes(officer.id)}
                                onChange={(e) => {
                                  if (e.target.checked) setSelectedOfficers(prev => [...new Set([...prev, officer.id])])
                                  else setSelectedOfficers(prev => prev.filter(id => id !== officer.id))
                                }}
                                className="h-4 w-4 rounded border-input text-primary focus:ring-primary bg-background dark:bg-background/50 accent-primary/80"
                              />
                            </label>
                            <Avatar>
                              {officer.photo_url ? <AvatarImage src={officer.photo_url} /> : <AvatarFallback className={getRoleBadgeColor(officer.role)}>{getInitials(officer.full_name || officer.email)}</AvatarFallback>}
                            </Avatar>
                            <div className="min-w-0">
                              <CardTitle className="text-base hover:text-primary transition-colors">{officer.full_name || 'No Name'}</CardTitle>
                              <CardDescription className="break-all text-xs">{officer.email}</CardDescription>
                            </div>
                          </div>
                          <div className="flex gap-1 shrink-0">
                            <StatusBadge status={officerAccountStatus(officer).toLowerCase()} />
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
                        <div className="space-y-1 text-sm cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Role:</span>
                            <Badge className={getRoleBadgeColor(officer.role)}>
                              {getRoleLabel(officer.role)}
                            </Badge>
                          </div>
                          {officer.phone && (
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Phone:</span>
                              <span className="font-medium">{officer.phone}</span>
                            </div>
                          )}
                          {(officer.oscar || officer.unit) && (
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Oscar:</span>
                              <Badge variant="outline">{normalizeOscarLabel(officer.oscar || officer.unit)}</Badge>
                            </div>
                          )}
                          {officer.team && (
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Team:</span>
                              <Badge variant="secondary" className="capitalize">{officer.is_team_head ? '★ ' : ''}{officer.team}</Badge>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-2 border-t mt-4">
                          <Button size="sm" variant="secondary" className="flex-1 min-w-[70px]" onClick={() => setViewingOfficer(officer)}>
                            <Eye className="h-3 w-3 mr-1" />
                            Profile
                          </Button>
                          <Button size="sm" variant="outline" className="flex-1 min-w-[65px]" onClick={() => handleEdit(officer)}>
                            <Edit className="h-3 w-3 mr-1" />
                            Edit
                          </Button>
                          <Button size="sm" variant="outline" className="flex-1 min-w-[65px]" onClick={() => handleAssignTitleClick(officer)}>
                            <Award className="h-3 w-3 mr-1" />
                            Title
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => { void toggleActivation(officer) }}
                            pending={isToggling(officer)}
                            disabled={toggleActivationMutation.isPending}
                            title={officerAccountStatus(officer) === 'Active' ? "Deactivate" : "Activate"}
                            aria-label={`${officerAccountStatus(officer) === 'Active' ? 'Deactivate' : 'Activate'} ${officer.full_name || officer.email}`}
                          >
                            {!isToggling(officer) && (officerAccountStatus(officer) === 'Active' ? <UserX className="h-3 w-3" aria-hidden="true" /> : <UserCheck className="h-3 w-3" aria-hidden="true" />)}
                          </Button>
                          {officer.role !== 'dev_admin' && officer.id !== currentUser.id && (
                            <Button size="sm" variant="outline" onClick={() => handleDelete(officer)} title="Delete" aria-label={`Delete ${officer.full_name || officer.email}`}>
                              <Trash2 className="h-3 w-3 text-destructive" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                )
              )
            ))}
          </TabsContent>
        )}

        {canManageOfficers && (
          <TabsContent value="pending" className="space-y-4">
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm text-muted-foreground">
                People who signed up and are waiting for access. Approve them, or decline with a reason.
              </p>
            </div>
            {officersPending || (officersError && officers.length === 0) ? renderOfficersStatus(0) : pendingOfficers.length === 0 ? (
              <EmptyState icon={UserCheck} title="No sign-ups waiting" />
            ) : visiblePending.length === 0 ? (
              <EmptyState
                icon={UserCheck}
                title="No pending sign-ups match your filters"
                description={`${pendingOfficers.length} waiting in total.`}
                action={<Button variant="outline" onClick={() => { setFilterStatus('all'); clearFilters() }}>Clear filters</Button>}
              />
            ) : viewMode === 'table' ? (
              <div className="rounded-md border table-scroll-wrapper">
                <Table>
                  <TableHeader className="bg-muted/50">
                    <TableRow>
                      <TableHead>Officer</TableHead>
                      <TableHead>Requested role</TableHead>
                      <TableHead>Oscar</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visiblePending.map((officer: Officer) => (
                        <TableRow key={officer.id} className="hover:bg-accent/50 transition-colors">
                          <TableCell className="cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                            <div className="flex items-center gap-3 group">
                              <Avatar className="h-8 w-8 ring-1 ring-border group-hover:ring-primary/50 transition">
                                {officer.photo_url ? (
                                  <AvatarImage src={officer.photo_url} />
                                ) : (
                                  <AvatarFallback>
                                    {getInitials(officer.full_name || officer.email)}
                                  </AvatarFallback>
                                )}
                              </Avatar>
                              <div className="flex flex-col">
                                <span className="font-medium group-hover:text-primary transition">{officer.full_name || 'No name'}</span>
                                <span className="text-xs text-muted-foreground">{officer.email}</span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge className={getRoleBadgeColor(officer.role)}>
                              {getRoleLabel(officer.role)}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {officer.oscar ? <Badge variant="outline">{officer.oscar}</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell>
                            <span className="text-xs text-muted-foreground">{officer.phone || '—'}</span>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status="pending" />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="ghost" className="h-9 w-9 p-0" onClick={() => setViewingOfficer(officer)} title="View Full Profile" aria-label={`View profile of ${officer.full_name || officer.email}`}>
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <Button size="sm" className="bg-success text-success-foreground hover:bg-success/90 h-9 px-2 text-xs" onClick={() => { void toggleActivation(officer) }} pending={isToggling(officer)} disabled={toggleActivationMutation.isPending}>
                                {!isToggling(officer) && <UserCheck className="h-3.5 w-3.5 mr-1" aria-hidden="true" />}
                                Approve
                              </Button>
                              <Button size="sm" variant="outline" className="h-9 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setDeclining(officer)} aria-label={`Decline ${officer.full_name || officer.email}`}>
                                Decline
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {visiblePending.map((officer: Officer) => (
                    <div
                      key={officer.id}
                    >
                      <Card className="transition-all hover:-translate-y-0.5 hover:shadow-md h-full flex flex-col border-warning/40 bg-warning/5">
                        <CardHeader className="cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-3">
                              <Avatar>
                                {officer.photo_url ? <AvatarImage src={officer.photo_url} /> : <AvatarFallback>{getInitials(officer.full_name || officer.email)}</AvatarFallback>}
                              </Avatar>
                              <div>
                                <CardTitle className="text-base hover:text-primary transition-colors">{officer.full_name || 'No Name'}</CardTitle>
                                <CardDescription className="text-xs">{officer.email}</CardDescription>
                              </div>
                            </div>
                            <StatusBadge status="pending" />
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
                          <div className="space-y-1 text-sm cursor-pointer" onClick={() => setViewingOfficer(officer)}>
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Requested role:</span>
                              <Badge className={getRoleBadgeColor(officer.role)}>
                                {getRoleLabel(officer.role)}
                              </Badge>
                            </div>
                            {officer.phone && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Phone:</span>
                                <span className="font-medium">{officer.phone}</span>
                              </div>
                            )}
                            {officer.oscar && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Oscar:</span>
                                <Badge variant="outline">{normalizeOscarLabel(officer.oscar)}</Badge>
                              </div>
                            )}
                            {officer.team && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Team:</span>
                                <Badge variant="secondary" className="capitalize">{officer.team}</Badge>
                              </div>
                            )}
                          </div>

                          <div className="flex gap-2 pt-2 border-t mt-4">
                            <Button size="sm" variant="outline" onClick={() => setViewingOfficer(officer)} title="View Full Profile">
                              <Eye className="h-4 w-4 mr-1" />
                              Details
                            </Button>
                            <Button size="sm" className="flex-1 bg-success text-success-foreground hover:bg-success/90" onClick={() => { void toggleActivation(officer) }} pending={isToggling(officer)} disabled={toggleActivationMutation.isPending}>
                              {!isToggling(officer) && <UserCheck className="h-4 w-4 mr-2" aria-hidden="true" />}
                              Approve
                            </Button>
                            <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setDeclining(officer)} aria-label={`Decline ${officer.full_name || officer.email}`}>
                              Decline
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  ))}
              </div>
            )}
          </TabsContent>
        )}
        {canManageOfficers && (
          <TabsContent value="resets" className="space-y-4">
            <PasswordResetRequestsTab />
          </TabsContent>
        )}
        {canManageOfficers && (
          <TabsContent value="participation" className="space-y-4">
            <OfficerParticipation />
          </TabsContent>
        )}
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={open => { setDialogOpen(open); if (!open) resetForm() }} dirty={JSON.stringify(formData) !== JSON.stringify(formStart)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Officer' : 'Add Protocol Officer'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Update officer details, role and additional access.' : 'Create a new Protocol Officer account.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-4">
            {!editing && (
              <div className="space-y-2">
                <Label htmlFor="email">Email *</Label>
                <Input id="email" type="email" required value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="password">{editing ? 'New Password (leave blank to keep current)' : 'Temporary Password *'}</Label>
              <Input id="password" type="password" required={!editing} placeholder={editing ? "Enter new password" : "Enter temporary password"} value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="full_name">Full Name *</Label>
              <Input id="full_name" required value={formData.full_name} onChange={(e) => setFormData({ ...formData, full_name: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phone">Phone</Label>
              <Input id="phone" type="tel" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role">Role / Oscar *</Label>
              <Select value={formData.role} onValueChange={(value) => setFormData({ ...formData, role: value })}>
                <SelectTrigger id="role">
                  <SelectValue placeholder="Select a role..." />
                </SelectTrigger>
                <SelectContent>
                  {editing && editing.role !== 'admin' && !roles.some(role => role.value === editing.role) && (
                    <SelectItem value={editing.role}>{getRoleLabel(editing.role)}</SelectItem>
                  )}
                  {roles.map((role) => <SelectItem key={role.value} value={role.value} disabled={!canAssignElevatedAccess && isExecutiveRole(role.value)}>{role.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="additional-access">Additional access</Label>
              <Select
                value={formData.has_admin_access ? 'admin' : 'none'}
                onValueChange={(value) => setFormData({ ...formData, has_admin_access: value === 'admin' })}
                disabled={!canAssignElevatedAccess || editing?.role === 'super_admin' || editing?.role === 'dev_admin'}
              >
                <SelectTrigger id="additional-access" aria-describedby="additional-access-description"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
              <p id="additional-access-description" className="text-xs text-muted-foreground">
                {isExecutiveRole(formData.role) ? 'Executive Oscar and team are assigned automatically. Executives can participate across all teams and Oscars.' : 'Admin access can be added to any officer role by the Super Admin.'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="team">Protocol Team</Label>
                <Select disabled={isExecutiveRole(formData.role)} value={isExecutiveRole(formData.role) ? 'executive' : formData.team || 'none'} onValueChange={(value) => setFormData({ ...formData, team: value === 'none' ? '' : value, is_team_head: value === 'none' ? false : formData.is_team_head })}>
                  <SelectTrigger id="team">
                    <SelectValue placeholder="Select team..." />
                  </SelectTrigger>
                  <SelectContent>
                    {isExecutiveRole(formData.role) && <SelectItem value="executive">Executive</SelectItem>}
                    <SelectItem value="none">No team</SelectItem>
                    <SelectItem value="strength">Team Strength</SelectItem>
                    <SelectItem value="wisdom">Team Wisdom</SelectItem>
                    <SelectItem value="swift">Team Swift</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="is_team_head">Team Head</Label>
                <div className="flex items-center h-10 gap-2">
                  <input
                    id="is_team_head"
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    disabled={!formData.team || isExecutiveRole(formData.role)}
                    checked={!isExecutiveRole(formData.role) && formData.is_team_head}
                    onChange={(e) => setFormData({ ...formData, is_team_head: e.target.checked })}
                  />
                  <span className="text-sm text-muted-foreground">Moderates team chat</span>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="photo">Officer photo (optional)</Label>
              <Input id="photo" type="file" accept="image/*" onChange={handlePhotoUpload} disabled={photoUploading} className="cursor-pointer" />
              {photoUploading && <p role="status" className="mt-2 text-sm text-muted-foreground">Uploading photo…</p>}
              {formData.photo_url && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground mt-2">
                  <Avatar className="h-10 w-10">
                    <AvatarImage src={formData.photo_url} />
                    <AvatarFallback>Photo</AvatarFallback>
                  </Avatar>
                  <span>Photo uploaded</span>
                </div>
              )}
            </div>
            <div className="flex gap-2 pt-4">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button type="submit" className="flex-1" pending={officerSavePending} disabled={photoUploading}>{editing ? 'Update Officer' : 'Create Officer'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {canManageOfficers && (
        <Dialog open={titleDialogOpen} onOpenChange={open => { if (!open) closeTitleDialog() }}>
          <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Manage role and title</DialogTitle>
              <DialogDescription>For {assigningTitleFor?.full_name || assigningTitleFor?.email}</DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="program_role" className="mt-4">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="program_role">Title assignment</TabsTrigger>
                <TabsTrigger value="official_oscar">Account role</TabsTrigger>
              </TabsList>

              <TabsContent value="program_role">
                <form onSubmit={handleAssignTitle} className="space-y-4 mt-4">
                  <div className="space-y-2">
                    <Label htmlFor="title">Title</Label>
                    <Select
                      value={chosenTitleId || 'unassigned'}
                      disabled={!heldTitles.data}
                      onValueChange={(value) => setTitleFormData({ ...titleFormData, title_id: value === 'unassigned' ? '' : value })}
                    >
                      <SelectTrigger id="title">
                        <SelectValue placeholder="Select a title..." />
                      </SelectTrigger>
                      <SelectContent className="max-h-[300px]">
                        <SelectItem value="unassigned">No title</SelectItem>
                        {getTitleByUnit('leadership').length > 0 && (
                          <SelectGroup>
                            <SelectLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 py-1.5">Leadership</SelectLabel>
                            {getTitleByUnit('leadership').map((title) => (
                              <SelectItem key={title.id} value={title.id}>
                                {title.name}{title.code === 'VICE_CAPTAIN' ? ' · ' + title.max_positions + ' positions' : ''}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                        {getTitleByUnit('command').length > 0 && (
                          <SelectGroup>
                            <SelectLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 py-1.5">Command</SelectLabel>
                            {getTitleByUnit('command').map((title) => (
                              <SelectItem key={title.id} value={title.id}>
                                {title.name}{title.code === 'VICE_CAPTAIN' ? ' · ' + title.max_positions + ' positions' : ''}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                        {getTitleByUnit('oscar').filter(t => t.is_team_lead).length > 0 && (
                          <SelectGroup>
                            <SelectLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 py-1.5">Unit Team Leads</SelectLabel>
                            {getTitleByUnit('oscar')
                              .filter(t => t.is_team_lead)
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .map((title) => (
                                <SelectItem key={title.id} value={title.id}>
                                  {title.name}
                                </SelectItem>
                              ))}
                          </SelectGroup>
                        )}
                        {getTitleByUnit('oscar').filter(t => !t.is_team_lead).length > 0 && (
                          <SelectGroup>
                            <SelectLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-2 py-1.5">Oscar Units</SelectLabel>
                            {getTitleByUnit('oscar')
                              .filter(t => !t.is_team_lead)
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .map((title) => (
                                <SelectItem key={title.id} value={title.id}>
                                  {title.name}
                                </SelectItem>
                              ))}
                          </SelectGroup>
                        )}
                      </SelectContent>
                    </Select>
                    {heldTitles.isError ? (
                      <p role="alert" className="text-sm text-destructive">
                        We couldn&apos;t load the titles this officer holds.{' '}
                        <button type="button" className="font-medium underline" onClick={() => { void heldTitles.refetch() }}>Try again</button>
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground" role="status">
                        {!heldTitles.data ? 'Loading current title…' : `Now: ${titles.find(title => title.id === heldTitleId)?.name ?? (heldTitleId ? 'a title that is no longer listed' : 'no title')}${titleFormData.program_id ? ' for this programme' : ''}.`}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="program">Programme</Label>
                    <Select value={titleFormData.program_id || 'unassigned'} onValueChange={(value) => setTitleFormData({ ...titleFormData, program_id: value === 'unassigned' ? '' : value })}>
                      <SelectTrigger id="program">
                        <SelectValue placeholder="No specific programme" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">No specific programme</SelectItem>
                        {programs.filter(p => p.status === 'active').map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                        {programs.filter(p => p.status === 'planning').map(p => <SelectItem key={p.id} value={p.id}>{p.name} (in planning)</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2 pt-4">
                    <Button type="button" variant="outline" onClick={closeTitleDialog} className="flex-1">Cancel</Button>
                    <Button type="submit" className="flex-1" pending={assignTitleMutation.isPending} disabled={!heldTitles.data || chosenTitleId === heldTitleId}>{chosenTitleId || !heldTitleId ? 'Save title assignment' : 'Clear title assignment'}</Button>
                  </div>
                </form>
              </TabsContent>

              <TabsContent value="official_oscar">
                <form onSubmit={handleAssignOfficialOscar} className="space-y-4 mt-4">
                  <div className="space-y-2">
                    <Label htmlFor="base_role">Account role *</Label>
                    <Select required value={titleFormData.role || ''} onValueChange={(value) => setTitleFormData({ ...titleFormData, role: value })}>
                      <SelectTrigger id="base_role">
                        <SelectValue placeholder="Select account role…" />
                      </SelectTrigger>
                      <SelectContent>
                        {/* Same rule as the Edit form; the server refuses these too. */}
                        {roles.map((role) => <SelectItem key={role.value} value={role.value} disabled={!canAssignElevatedAccess && isExecutiveRole(role.value) && role.value !== assigningTitleFor?.role}>{role.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2 pt-4">
                    <Button type="button" variant="outline" onClick={closeTitleDialog} className="flex-1">Cancel</Button>
                    <Button type="submit" className="flex-1" pending={assignTitleMutation.isPending} disabled={!titleFormData.role || titleFormData.role === assigningTitleFor?.role}>Save account role</Button>
                  </div>
                </form>
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      )}

      {canManageOfficers && (
        <Dialog open={assignFromDirectoryOpen} onOpenChange={setAssignFromDirectoryOpen}>
          <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Assign officers to a programme</DialogTitle>
              <DialogDescription>Choose one or more existing Protocol Officers and add them to a programme that is in planning or active. This does not give them a title; use Assign Title for that.</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAssignFromDirectory} className="space-y-4 mt-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between mb-2">
                  <Label>Protocol Officers *</Label>
                  <span className="text-xs text-muted-foreground">{assignForm.officer_ids.length} selected</span>
                </div>
                <Input id="officer_search" aria-label="Search officers to assign" placeholder="Filter by name, email, Oscar or role" value={assignSearch} onChange={(e) => setAssignSearch(e.target.value)} className="text-sm mb-2" />
                <div className="max-h-[250px] overflow-y-auto space-y-1 border rounded-md p-2 bg-background/50">
                  {filteredOfficersForAssign.length === 0 ? (
                    <p className="text-xs text-center text-muted-foreground py-4">No officers found matching search.</p>
                  ) : (
                    filteredOfficersForAssign.map((officer: Officer) => (
                      <label key={officer.id} className="flex items-center space-x-3 p-2 hover:bg-muted/50 rounded-md cursor-pointer transition-colors border border-transparent hover:border-border">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-input text-primary focus:ring-primary bg-background"
                          checked={assignForm.officer_ids.includes(officer.id)}
                          onChange={(e) => {
                            if (e.target.checked) setAssignForm(prev => ({ ...prev, officer_ids: [...prev.officer_ids, officer.id] }))
                            else setAssignForm(prev => ({ ...prev, officer_ids: prev.officer_ids.filter(id => id !== officer.id) }))
                          }}
                        />
                        <div className="flex flex-col">
                          <span className="text-sm font-medium leading-none mb-1">{officer.full_name || officer.email}</span>
                          <span className="text-xs text-muted-foreground flex gap-1 items-center">
                            {getRoleLabel(officer.role)}
                            {officer.oscar && <span>• {normalizeOscarLabel(officer.oscar)}</span>}
                            {officerAccountStatus(officer) !== 'Active' && <span className="font-medium text-warning">• {officerAccountStatus(officer)}</span>}
                          </span>
                        </div>
                      </label>
                    ))
                  )}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="assign_program">Programme</Label>
                <Select value={assignForm.program_id || 'unassigned'} onValueChange={(value) => setAssignForm({ ...assignForm, program_id: value === 'unassigned' ? '' : value })}>
                  <SelectTrigger id="assign_program">
                    <SelectValue placeholder="No specific programme" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned" disabled>Select an open programme</SelectItem>
                    {programs.filter(program => isOpenProgramme(program)).map((program) => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-2 pt-4">
                <Button type="button" variant="outline" onClick={() => { setAssignFromDirectoryOpen(false); setAssignForm({ officer_ids: [], program_id: '' }) }} className="flex-1">Cancel</Button>
                <Button type="submit" className="flex-1" pending={assigningFromDirectory}>Assign to Programme</Button>
              </div>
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
    </div>
  )
}
