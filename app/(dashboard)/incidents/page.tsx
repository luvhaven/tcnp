'use client'

import { saveFile, saveFileError } from '@/lib/save-file'
import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState } from '@/components/ui/empty-state'
import { ListState } from '@/components/ui/list-state'
import { Skeleton } from '@/components/ui/skeleton'
import {
  AlertTriangle,
  Plus,
  Radio,
  CheckCircle2,
  Clock,
  MapPin,
  Pencil,
  Phone,
  Route,
  Trash2,
  User,
  Download
} from 'lucide-react'
import { isAdmin, cn } from '@/lib/utils'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { offlineQueue } from '@/lib/offline-queue'
import { sessionCookieUserId } from '@/lib/remembered-user'
import { formatLagosDateTime, formatLagosTime } from '@/lib/lagos-date'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useNow } from '@/hooks/useNow'
import { useCallOfficer } from '@/components/command/useCallOfficer'
import { isCommandAuthority } from '@/lib/unit-access'
import { isNetworkFailure } from '@/hooks/useJourneyStatus'
import {
  BROKEN_ARROW,
  RESOLVED_PAGE,
  awaitsCommand,
  byUrgency,
  isClosedStatus,
  openFor,
  readStatusFilter,
  severityFor,
  typeChoices,
  typeLabel,
  type IncidentStatus,
  type Severity,
  type StatusFilter,
} from './incident-list'

type IncidentForm = {
  journey_id: string
  type: string
  severity: Severity
  description: string
  status: IncidentStatus
}
const EMPTY_INCIDENT_FORM: IncidentForm = { journey_id: '', type: '', severity: 'medium', description: '', status: 'open' }

type Incident = {
  id: string
  journey_id: string | null
  reported_by: string | null
  type: string
  severity: Severity
  description: string | null
  status: IncidentStatus
  created_at: string
  resolved_at: string | null
  acknowledged_at: string | null
  acknowledger?: { full_name: string | null } | null
  journeys?: {
    origin: string | null
    destination: string | null
    papas: { full_name: string; title: string } | null
    cheetahs: {
      call_sign: string | null
      driver_name: string | null
      registration_number: string | null
    } | null
  } | null
  reporter?: {
    full_name: string
    oscar: string
  } | null
}

type JourneyChoice = {
  id: string
  origin: string | null
  destination: string | null
  papas: { full_name: string | null } | null
  cheetahs: { call_sign: string | null } | null
}

const INCIDENT_COLUMNS = `
  id, journey_id, reported_by, type, severity, description, status, created_at, resolved_at, acknowledged_at,
  journeys:journey_id (
    origin, destination,
    papas:papa_id (full_name, title),
    cheetahs:assigned_cheetah_id (call_sign, driver_name, registration_number)
  ),
  reporter:reported_by (full_name, oscar),
  acknowledger:acknowledged_by (full_name)
`
// The same list for a database that does not record who acknowledged yet
// (20261206150000_emergency_acknowledgement.sql): the incidents still show.
const INCIDENT_COLUMNS_BEFORE_ACKNOWLEDGEMENT = INCIDENT_COLUMNS
  .replace(' acknowledged_at,', '')
  .replace(/,\s*acknowledger:acknowledged_by \(full_name\)/, '')
const isUnknownColumn = (error: { code?: string } | null) => error?.code === '42703' || error?.code === 'PGRST200'

const SEVERITY_CONFIG: Record<Severity, { label: string; className: string }> = {
  low: { label: 'Low', className: 'border-border bg-muted text-muted-foreground' },
  medium: { label: 'Medium', className: 'border-warning/40 bg-warning/10 text-warning' },
  high: { label: 'High', className: 'border-destructive/40 bg-destructive/10 text-destructive' },
  critical: { label: 'Critical', className: 'border-transparent bg-destructive text-destructive-foreground' }
}

const STATUS_CONFIG: Record<IncidentStatus, { label: string; className: string; icon: typeof Clock }> = {
  open: { label: 'Open', className: 'bg-warning/10 text-warning border border-warning/40', icon: Clock },
  in_progress: { label: 'In progress', className: 'bg-info/10 text-info border border-info/30', icon: Radio },
  resolved: { label: 'Resolved', className: 'bg-muted text-muted-foreground border border-border', icon: CheckCircle2 },
  closed: { label: 'Closed', className: 'bg-success/10 text-success border border-success/30', icon: CheckCircle2 }
}

// ─── URL filters ──────────────────────────────────────────────────────────────

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
]
const isSeverity = (value: string | null): value is Severity => !!value && Object.prototype.hasOwnProperty.call(SEVERITY_CONFIG, value)

const sameForm = (a: IncidentForm, b: IncidentForm) =>
  a.journey_id === b.journey_id && a.type === b.type && a.severity === b.severity && a.description === b.description && a.status === b.status

const formOf = (incident: Incident): IncidentForm => ({
  journey_id: incident.journey_id || '',
  type: incident.type,
  severity: incident.severity,
  description: incident.description ?? '',
  status: incident.status,
})

export default function IncidentsPage() {
  // useSearchParams needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<IncidentsSkeleton />}>
      <IncidentsContent />
    </Suspense>
  )
}

function IncidentsSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading incidents">
      <div>
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="mt-2 h-4 w-80 max-w-full" />
      </div>

      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {[...Array(4)].map((_, index) => (
              <div
                key={index}
                className="flex items-center justify-between gap-4 py-2 border-b last:border-b-0"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-40 max-w-full" />
                  <Skeleton className="h-3 w-72 max-w-full" />
                </div>
                <Skeleton className="h-5 w-20 shrink-0" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function IncidentsContent() {
  const supabase = createClient()
  const confirm = useConfirm()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()
  // Remembered on the device, so a report made with no signal still has a name.
  const { data: currentUser } = useCurrentUser()
  // Leadership comes from the role (or the admin grant) only; the Oscar is a label.
  const canManage = Boolean(currentUser && isAdmin(currentUser.role, currentUser.has_admin_access))
  const now = useNow(30_000)
  const { call, callingId } = useCallOfficer()
  // Only the roles the phone-number route answers (not HOD or HOP). Not offered on your own report.
  const canCallOfficers = isCommandAuthority(currentUser?.role, currentUser?.has_admin_access)
  const canCallReporter = (incident: Incident) => canCallOfficers && Boolean(incident.reported_by) && incident.reported_by !== currentUser?.id
  const callReporter = (incident: Incident) => { if (incident.reported_by) void call(incident.reported_by, incident.reporter?.full_name) }
  const [dialogOpen, setDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<Incident | null>(null)
  const [viewing, setViewing] = useState<Incident | null>(null)
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [typeError, setTypeError] = useState(false)
  // Until the officer picks a severity, it follows the type.
  const [severityChosen, setSeverityChosen] = useState(false)
  const typeTriggerRef = useRef<HTMLButtonElement>(null)
  const [formData, setFormData] = useState<IncidentForm>(EMPTY_INCIDENT_FORM)
  // The unsent new report: its id is fixed when the form first opens, so a
  // retry after a lost response cannot insert a second incident, and its text
  // survives closing the dialog (a tap outside) or editing another incident.
  const newReport = useRef<{ id: string; form: IncidentForm | null }>({ id: '', form: null })

  const statusFilter = readStatusFilter(searchParams.get('status'))
  const severityParam = searchParams.get('severity')
  const severityFilter: Severity | 'all' = isSeverity(severityParam) ? severityParam : 'all'

  const setFilter = (key: 'status' | 'severity', value: string) => {
    const params = new URLSearchParams(searchParams.toString())
    // Left out of the address when it is what the page shows anyway.
    if (value === (key === 'status' ? 'open' : 'all')) params.delete(key)
    else params.set(key, value)
    const qs = params.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }

  // Every open incident, whatever its age: none may be hidden behind a page.
  const openQuery = useQuery({
    queryKey: ['incidents', 'open'],
    queryFn: async () => {
      const read = (columns: string) => supabase
        .from('incidents')
        .select(columns)
        .not('status', 'in', '(resolved,closed)')
        .order('created_at', { ascending: false })
      let { data, error } = await read(INCIDENT_COLUMNS)
      if (isUnknownColumn(error)) ({ data, error } = await read(INCIDENT_COLUMNS_BEFORE_ACKNOWLEDGEMENT))
      if (error) throw error
      return byUrgency((data ?? []) as unknown as Incident[])
    },
    // Realtime is not heard while the phone sleeps; coming back reads again.
    staleTime: 15_000,
  })

  const readResolved = async (from: number, to: number) => {
    const read = (columns: string) => {
      let request = supabase
        .from('incidents')
        .select(columns)
        .in('status', ['resolved', 'closed'])
      if (severityFilter !== 'all') request = request.eq('severity', severityFilter)
      return request
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)
    }
    let { data, error } = await read(INCIDENT_COLUMNS)
    if (isUnknownColumn(error)) ({ data, error } = await read(INCIDENT_COLUMNS_BEFORE_ACKNOWLEDGEMENT))
    if (error) throw error
    return (data ?? []) as unknown as Incident[]
  }
  const resolvedQuery = useInfiniteQuery({
    queryKey: ['incidents', 'resolved', severityFilter],
    enabled: statusFilter !== 'open',
    queryFn: ({ pageParam }) => readResolved(pageParam, pageParam + RESOLVED_PAGE - 1),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => last.length === RESOLVED_PAGE ? pages.length * RESOLVED_PAGE : undefined,
  })

  const openIncidents = useMemo(() => openQuery.data ?? [], [openQuery.data])
  const resolvedIncidents = useMemo(() => {
    // A row can move between pages when another incident is resolved.
    const seen = new Set<string>()
    return (resolvedQuery.data?.pages.flat() ?? []).filter(incident => !seen.has(incident.id) && seen.add(incident.id))
  }, [resolvedQuery.data])

  // The list on screen, as one answer for ListState.
  const shown = statusFilter === 'open' ? [openQuery] : statusFilter === 'resolved' ? [resolvedQuery] : [openQuery, resolvedQuery]
  const listQuery = {
    data: shown.every(query => query.data !== undefined) ? shown : undefined,
    isError: shown.some(query => query.isError),
    fetchStatus: shown.some(query => query.fetchStatus === 'fetching') ? 'fetching' as const
      : shown.some(query => query.fetchStatus === 'paused') ? 'paused' as const : 'idle' as const,
    refetch: () => Promise.all(shown.map(query => query.refetch())),
  }
  const updatedAt = Math.min(...shown.map(query => query.dataUpdatedAt))

  const reload = useCallback(() => queryClient.invalidateQueries({ queryKey: ['incidents'] }), [queryClient])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const channel = supabase
      // Unique channel per tab to avoid multi-tab conflicts
      .channel(`incidents-realtime-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'incidents' },
        () => {
          // Several changes together are one reload.
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => { void reload() }, 400)
        }
      )
      .subscribe()

    return () => {
      if (timer) clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [reload, supabase])

  useReloadOnDeletion(['incidents', 'journeys', 'papas', 'cheetahs', 'users'], () => { void reload() })

  // Only the form needs journeys, so they are read when it opens.
  const { data: journeys = [] } = useQuery({
    queryKey: ['incidents', 'journey-choices'],
    enabled: dialogOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('journeys')
        .select(`
          id, origin, destination,
          papas:papa_id (full_name),
          cheetahs:assigned_cheetah_id (call_sign)
        `)
        .or('is_deleted.is.null,is_deleted.eq.false')
        .order('created_at', { ascending: false })
        .limit(50)
      if (error) throw error
      return (data ?? []) as unknown as JourneyChoice[]
    },
  })
  // The journey an incident already has may be older than the 50 above.
  const journeyChoices: JourneyChoice[] = editing?.journey_id && editing.journeys && !journeys.some(journey => journey.id === editing.journey_id)
    ? [{ id: editing.journey_id, ...editing.journeys }, ...journeys]
    : journeys

  const createAuditLog = async (action: string, targetType: string, targetId: string | null, changes: Record<string, unknown>) => {
    try {
      await (supabase as any)
        .from('audit_logs')
        .insert([{ user_id: currentUser?.id ?? null, action, target_type: targetType, target_id: targetId, changes }])
    } catch (error) {
      console.error('Error creating audit log entry:', error)
    }
  }

  const handleDelete = async (incident: Incident) => {
    if (!canManage) {
      toast.error('You do not have permission to delete incidents')
      return
    }

    if (!await confirm({
      title: 'Delete this incident?',
      message: `"${typeLabel(incident.type)}", reported ${formatLagosDateTime(incident.created_at)}, is removed for everyone. To close an incident and keep the record, resolve it instead.`,
      confirmText: 'Delete incident',
      variant: 'destructive',
    })) {
      return
    }

    try {
      await mustSave<{ id: string }>(
        supabase.from('incidents').delete().eq('id', incident.id).select('id'),
        'This incident was not deleted. It may already have been removed, or you may not have permission.')
      setViewing(null)

      await createAuditLog('delete_incident', 'incident', incident.id, {
        type: incident.type,
        severity: incident.severity,
        journey_id: incident.journey_id
      })

      toast.success('Incident deleted')
    } catch (error) {
      notifyError(error, 'The incident could not be deleted')
    } finally {
      await reload()
    }
  }

  const handleQuickResolve = async (incident: Incident) => {
    if (isClosedStatus(incident.status)) return
    const confirmed = await confirm({
      title: 'Resolve this incident?',
      message: `Mark "${typeLabel(incident.type)}"${incident.journeys?.papas?.full_name ? ` for ${incident.journeys.papas.full_name}` : ''} as resolved? It moves out of the open list for everyone.`,
      confirmText: 'Resolve',
    })
    if (!confirmed) return
    setResolvingId(incident.id)
    try {
      // Row-level security refuses an update silently (no error, no rows).
      await mustSave<{ id: string }>(
        (supabase as any).from('incidents').update({ status: 'resolved', resolved_at: new Date().toISOString() }).eq('id', incident.id).select('id'),
        'This incident was not resolved. You may not have permission to change it.')
      toast.success('Incident marked as resolved')
      setViewing(null)
      await createAuditLog('resolve_incident', 'incident', incident.id, { previous_status: incident.status })
    } catch (error) {
      notifyError(error, 'The incident could not be resolved')
    } finally {
      await reload()
      setResolvingId(null)
    }
  }

  const matchesSeverity = (incident: Incident) => severityFilter === 'all' || incident.severity === severityFilter
  const visibleIncidents = [
    ...(statusFilter === 'resolved' ? [] : openIncidents.filter(matchesSeverity)),
    ...(statusFilter === 'open' ? [] : resolvedIncidents),
  ]
  const moreResolved = statusFilter !== 'open' && resolvedQuery.hasNextPage
  // What the open details show, kept in step with the list.
  const details = viewing && ([...openIncidents, ...resolvedIncidents].find(incident => incident.id === viewing.id) ?? viewing)

  const [exporting, setExporting] = useState(false)
  const handleExportCSV = async () => {
    setExporting(true)
    try {
      // The file holds every matching incident, not just the pages on screen.
      const rest: Incident[] = []
      for (let from = resolvedIncidents.length, more = moreResolved; more; from += 1000) {
        const page = await readResolved(from, from + 999)
        rest.push(...page)
        more = page.length === 1000
      }
      const known = new Set(visibleIncidents.map(incident => incident.id))
      const list = [...visibleIncidents, ...rest.filter(incident => !known.has(incident.id))]
      const headers = ['Type', 'Severity', 'Status', 'Description', 'Papa', 'Cheetah', 'Reporter', 'Created', 'Resolved']
      const rows = list.map(i => [
        i.type,
        i.severity,
        i.status,
        i.description ?? '',
        i.journeys?.papas?.full_name ?? '',
        i.journeys?.cheetahs?.call_sign ?? '',
        i.reporter?.full_name ?? '',
        formatLagosDateTime(i.created_at),
        formatLagosDateTime(i.resolved_at),
      ])
      const csv = [headers, ...rows]
        .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\n')
      await saveFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `incidents-${new Date().toISOString().slice(0, 10)}.csv`)
      toast.success(`Exported ${list.length} incident${list.length !== 1 ? 's' : ''}`)
    } catch (error) {
      toast.error(saveFileError(error))
    } finally {
      setExporting(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (saving) return
    // The Select can't use the native `required`, so enforce it here.
    if (!formData.type) {
      setTypeError(true)
      typeTriggerRef.current?.focus()
      toast.error('Choose an incident type')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        // Keep the original resolution time when an already-resolved incident
        // is edited; only a change into resolved/closed stamps "now".
        const nowClosed = isClosedStatus(formData.status)
        const resolvedAt = nowClosed
          ? (isClosedStatus(editing.status) && editing.resolved_at ? editing.resolved_at : new Date().toISOString())
          : null
        await mustSave<{ id: string }>((supabase as any)
          .from('incidents')
          .update({
            journey_id: formData.journey_id || null,
            type: formData.type,
            severity: formData.severity,
            description: formData.description,
            status: formData.status,
            resolved_at: resolvedAt
          })
          .eq('id', editing.id)
          .select('id'), 'This incident was not updated. You may not have permission to change it.')
        toast.success('Incident updated')
      } else {
        if (!newReport.current.id) newReport.current.id = crypto.randomUUID()
        // Never "nobody": with no signal the session on this phone still says who.
        const reporterId = currentUser?.id ?? sessionCookieUserId(document.cookie) ?? undefined
        const record = {
          id: newReport.current.id,
          journey_id: formData.journey_id || null,
          type: formData.type,
          severity: formData.severity,
          description: formData.description,
          status: 'open',
          reported_by: reporterId,
          created_by: reporterId
        }
        let queued = false
        try {
          const { error } = await (supabase as any).from('incidents').insert([record])
          // 23505: an earlier attempt reached the server and only the reply
          // was lost. The report is already saved under this id.
          if (error && error.code !== '23505') throw error
        } catch (insertError) {
          if (!isNetworkFailure(insertError)) throw insertError
          await offlineQueue.addToQueue('incident', record)
          queued = true
        }
        // No alert is sent for a report, so the officer is told that plainly.
        const urgent = record.severity === 'critical' || record.severity === 'high'
        if (queued) toast.warning('Saved on this phone, not sent yet', {
          description: `It will send when you are back online.${urgent ? ' If someone needs help now, call Command.' : ''}`,
        })
        else toast.success('Incident reported', {
          description: `Command can see it on this page.${urgent ? ' No alarm was sent: if someone needs help now, call Command.' : ''}`,
        })
        newReport.current = { id: '', form: null }
      }

      setDialogOpen(false)
      setEditing(null)
      // After an edit, bring back any unsent new report rather than wiping it.
      setTypeError(false)
      setFormData(newReport.current.form ?? EMPTY_INCIDENT_FORM)
      if (!newReport.current.form) setSeverityChosen(false)
      void reload()
    } catch (error) {
      notifyError(error, 'The incident could not be saved')
    } finally {
      setSaving(false)
    }
  }

  const openDialog = (incident?: Incident) => {
    setTypeError(false)
    setViewing(null)
    if (incident) {
      // Keep an unsent new report while another incident is edited.
      if (!editing) newReport.current.form = formData
      setEditing(incident)
      setFormData(formOf(incident))
    } else {
      // formData already holds the unsent report unless an edit replaced it.
      if (editing) setFormData(newReport.current.form ?? EMPTY_INCIDENT_FORM)
      setEditing(null)
      if (!newReport.current.id) newReport.current.id = crypto.randomUUID()
    }
    setDialogOpen(true)
  }

  const renderList = () => {
    if (visibleIncidents.length === 0) {
      return severityFilter !== 'all' ? (
        <EmptyState
          icon={AlertTriangle}
          title="No incidents match these filters"
          action={<Button variant="outline" onClick={() => setFilter('severity', 'all')}>Show every severity</Button>}
        />
      ) : (
        <EmptyState
          icon={statusFilter === 'open' ? CheckCircle2 : AlertTriangle}
          title={statusFilter === 'open' ? 'No open incidents' : statusFilter === 'resolved' ? 'No resolved incidents' : 'No incidents reported'}
        />
      )
    }
    return (
      <>
      {/* Phones: one card per incident. The table needs eight columns, which
          put Status, Time and Resolve off the side of a phone screen. */}
      <ul className="divide-y md:hidden">
        {visibleIncidents.map((incident) => {
          const severityConfig = SEVERITY_CONFIG[incident.severity] ?? SEVERITY_CONFIG.medium
          const statusConfig = STATUS_CONFIG[incident.status] ?? STATUS_CONFIG.open
          const StatusIcon = statusConfig.icon
          const isBrokenArrow = incident.type === BROKEN_ARROW
          const route = [incident.journeys?.origin, incident.journeys?.destination].filter(Boolean).join(' → ')
          return (
            <li key={incident.id} className={isBrokenArrow ? 'bg-destructive/5' : undefined}>
              <button type="button" onClick={() => setViewing(incident)} className="block w-full px-4 pb-4 pt-4 text-left active:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <span className="flex items-start justify-between gap-3">
                  <span className={`min-w-0 break-words text-base font-semibold ${isBrokenArrow ? 'text-destructive' : ''}`}>
                    {typeLabel(incident.type)}
                  </span>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium ${statusConfig.className}`}>
                    <StatusIcon className="h-3 w-3" aria-hidden="true" />
                    {statusConfig.label}
                  </span>
                </span>
                <span className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <Badge variant="outline" className={severityConfig.className}>{severityConfig.label}</Badge>
                  <span>{formatLagosDateTime(incident.created_at)}</span>
                  {openFor(incident, now) && <span className="font-medium tabular-nums text-foreground">{openFor(incident, now)}</span>}
                </span>
                {awaitsCommand(incident) && <span className="mt-2 block text-sm font-semibold text-destructive">Command has not acknowledged this</span>}
                {incident.description && <span className="mt-2 line-clamp-2 break-words text-sm">{incident.description}</span>}
                <span className="mt-1 block text-sm">
                  <span className="font-medium">{incident.journeys?.papas?.full_name ?? 'No Papa linked'}</span>
                  {incident.reporter?.full_name && <span className="text-muted-foreground"> · reported by {incident.reporter.full_name}</span>}
                </span>
                {route && (
                  <span className="mt-1 flex items-start gap-1 text-sm text-muted-foreground">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{route}</span>
                  </span>
                )}
              </button>
              {/* Only leadership can change an incident (the database refuses
                  everyone else), so only leadership is offered Resolve. */}
              {canManage && !isClosedStatus(incident.status) && (
                <div className="flex flex-wrap gap-2 px-4 pb-4">
                  {canCallReporter(incident) && (
                    <Button
                      variant="outline"
                      className="h-11 flex-1"
                      aria-label={`Call ${incident.reporter?.full_name ?? 'the reporter'}`}
                      pending={callingId === incident.reported_by}
                      onClick={() => callReporter(incident)}
                    >
                      {callingId !== incident.reported_by && <Phone aria-hidden="true" />}
                      Call reporter
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="h-11 flex-1"
                    aria-label={`Resolve incident ${typeLabel(incident.type)}`}
                    pending={resolvingId === incident.id}
                    onClick={() => { void handleQuickResolve(incident) }}
                  >
                    {resolvingId !== incident.id && <CheckCircle2 aria-hidden="true" />}
                    Resolve
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Papa</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Reporter</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Cheetah</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Location</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Type / Severity</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Status</th>
              <th className="text-left py-3 px-4 font-semibold text-xs uppercase tracking-wide">Time</th>
              <th className="text-right py-3 px-4 font-semibold text-xs uppercase tracking-wide">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleIncidents.map((incident) => {
              const severityConfig = SEVERITY_CONFIG[incident.severity] ?? SEVERITY_CONFIG.medium
              const statusConfig = STATUS_CONFIG[incident.status] ?? STATUS_CONFIG.open
              const StatusIcon = statusConfig.icon
              const isBrokenArrow = incident.type === BROKEN_ARROW

              return (
                <tr
                  key={incident.id}
                  className={`border-b cursor-pointer transition-colors ${isBrokenArrow
                    ? 'bg-destructive/5 hover:bg-destructive/10'
                    : 'hover:bg-muted/50'
                    }`}
                  onClick={() => setViewing(incident)}
                >
                  {/* Papa */}
                  <td className="py-4 px-4">
                    <div className="flex flex-col">
                      <span className="font-semibold">
                        {incident.journeys?.papas?.full_name ?? '—'}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {incident.journeys?.papas?.title ?? ''}
                      </span>
                    </div>
                  </td>

                  {/* DO / Reporter */}
                  <td className="py-4 px-4">
                    <div className="flex flex-col">
                      <span className="font-medium">
                        {incident.reporter?.full_name ?? '—'}
                      </span>
                      {incident.reporter?.oscar && (
                        <span className="text-xs text-muted-foreground uppercase">
                          {incident.reporter.oscar}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Cheetah & Driver */}
                  <td className="py-4 px-4">
                    <div className="flex flex-col">
                      <span className="font-medium flex items-center gap-1">
                        <Radio className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                        {incident.journeys?.cheetahs?.call_sign ?? '—'}
                      </span>
                      {incident.journeys?.cheetahs?.driver_name && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1">
                          <User className="h-3 w-3" aria-hidden="true" />
                          {incident.journeys.cheetahs.driver_name}
                        </span>
                      )}
                      {incident.journeys?.cheetahs?.registration_number && (
                        <span className="text-xs text-muted-foreground">
                          {incident.journeys.cheetahs.registration_number}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Location */}
                  <td className="py-4 px-4">
                    {incident.journeys?.origin || incident.journeys?.destination ? (
                      <div className="flex flex-col text-xs text-muted-foreground">
                        {incident.journeys?.origin && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                            From: {incident.journeys.origin}
                          </span>
                        )}
                        {incident.journeys?.destination && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3 flex-shrink-0 text-primary" aria-hidden="true" />
                            To: {incident.journeys.destination}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted-foreground text-xs">—</span>
                    )}
                  </td>

                  {/* Type / Severity */}
                  <td className="py-4 px-4">
                    <div className="flex flex-col items-start gap-1">
                      {/* A button, so the row also opens from the keyboard. */}
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setViewing(incident) }}
                        className={cn('rounded text-left text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', isBrokenArrow && 'text-destructive')}
                      >
                        {typeLabel(incident.type)}
                      </button>
                      <Badge variant="outline" className={severityConfig.className}>{severityConfig.label}</Badge>
                      {incident.description && <p className="line-clamp-2 max-w-xs break-words text-xs text-muted-foreground">{incident.description}</p>}
                    </div>
                  </td>

                  {/* Status */}
                  <td className="py-4 px-4">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-full ${statusConfig.className}`}>
                      <StatusIcon className="h-3 w-3" aria-hidden="true" />
                      {statusConfig.label}
                    </span>
                    {awaitsCommand(incident) && <div className="mt-1 text-xs font-semibold text-destructive">Not acknowledged by Command</div>}
                    {incident.resolved_at && (
                      <div className="text-xs text-muted-foreground mt-1">
                        {formatLagosDateTime(incident.resolved_at)}
                      </div>
                    )}
                  </td>

                  {/* Time */}
                  <td className="py-4 px-4 text-sm text-muted-foreground whitespace-nowrap">
                    {formatLagosDateTime(incident.created_at)}
                    {openFor(incident, now) && <div className="mt-1 text-xs font-medium tabular-nums text-foreground">{openFor(incident, now)}</div>}
                  </td>

                  {/* Actions */}
                  <td className="py-4 px-4">
                    <div className="flex justify-end gap-1.5">
                      {canCallReporter(incident) && !isClosedStatus(incident.status) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 text-xs"
                          aria-label={`Call ${incident.reporter?.full_name ?? 'the reporter'}`}
                          pending={callingId === incident.reported_by}
                          onClick={(e) => { e.stopPropagation(); callReporter(incident) }}
                        >
                          {callingId !== incident.reported_by && <Phone aria-hidden="true" />}
                          Call
                        </Button>
                      )}
                      {canManage && !isClosedStatus(incident.status) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 text-xs"
                          aria-label={`Resolve incident ${typeLabel(incident.type)}`}
                          pending={resolvingId === incident.id}
                          onClick={(e) => { e.stopPropagation(); void handleQuickResolve(incident) }}
                        >
                          {resolvingId !== incident.id && <CheckCircle2 aria-hidden="true" />}
                          Resolve
                        </Button>
                      )}
                      {canManage && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 text-xs"
                          aria-label={`Delete incident ${typeLabel(incident.type)}`}
                          onClick={(e) => { e.stopPropagation(); void handleDelete(incident) }}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {moreResolved && (
        <div className="flex justify-center px-4 py-4">
          <Button variant="outline" pending={resolvedQuery.isFetchingNextPage} onClick={() => { void resolvedQuery.fetchNextPage() }}>
            Show older incidents
          </Button>
        </div>
      )}
      </>
    )
  }

  return (
    <div className="space-y-6 page-enter">
      {/* Header */}
      <PageHeader
        icon={AlertTriangle}
        tone="destructive"
        title="Incident Management"
        badge="Safety & Distress"
        description="What has gone wrong on the road, and what has been done about it."
        actions={
          <>
            <Button variant="outline" onClick={() => { void handleExportCSV() }} disabled={visibleIncidents.length === 0} pending={exporting}>
              {!exporting && <Download aria-hidden="true" />}
              Export CSV
            </Button>
            <Button variant="destructive" onClick={() => openDialog()}>
              <Plus aria-hidden="true" />
              Report incident
            </Button>
          </>
        }
      />

      {/* Incidents Table */}
      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <CardTitle>
            {statusFilter === 'open' ? 'Open incidents' : statusFilter === 'resolved' ? 'Resolved incidents' : 'All incidents'}
          </CardTitle>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div role="group" aria-label="Filter by status" className="inline-flex w-full rounded-md border p-0.5 sm:w-auto">
              {STATUS_FILTERS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={statusFilter === option.value}
                  onClick={() => setFilter('status', option.value)}
                  className={cn(
                    'h-9 flex-1 whitespace-nowrap rounded px-3 large-text:max-sm:px-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none',
                    statusFilter === option.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
                  )}
                >
                  {option.label}{option.value === 'open' && openQuery.data ? ` (${openQuery.data.length})` : ''}
                </button>
              ))}
            </div>
            <Select value={severityFilter} onValueChange={(value) => setFilter('severity', value)}>
              <SelectTrigger className="h-9 w-full sm:w-[180px]" aria-label="Filter by severity">
                <SelectValue placeholder="All severities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All severities</SelectItem>
                {Object.entries(SEVERITY_CONFIG).map(([key, config]) => (
                  <SelectItem key={key} value={key}>
                    {config.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <ListState query={listQuery} isEmpty={false} empty={null} errorTitle="We couldn't load incidents">
            {renderList()}
          </ListState>
          {updatedAt > 0 && <p className="mt-3 text-xs text-muted-foreground">Updated {formatLagosTime(updatedAt)}</p>}
        </CardContent>
      </Card>

      {/* Read first: anyone can open an incident, only leadership can change it. */}
      <Dialog open={!!details} onOpenChange={(open) => { if (!open) setViewing(null) }}>
        <DialogContent className="max-w-xl">
          {details && (
            <>
              <DialogHeader>
                <DialogTitle className={cn(details.type === BROKEN_ARROW && 'text-destructive')}>{typeLabel(details.type)}</DialogTitle>
                <DialogDescription>
                  Reported {formatLagosDateTime(details.created_at)}{details.reporter?.full_name ? ` by ${details.reporter.full_name}` : ''}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className={(SEVERITY_CONFIG[details.severity] ?? SEVERITY_CONFIG.medium).className}>
                    {(SEVERITY_CONFIG[details.severity] ?? SEVERITY_CONFIG.medium).label}
                  </Badge>
                  <Badge variant="outline" className={(STATUS_CONFIG[details.status] ?? STATUS_CONFIG.open).className}>
                    {(STATUS_CONFIG[details.status] ?? STATUS_CONFIG.open).label}
                  </Badge>
                </div>
                <p className="whitespace-pre-line break-words">{details.description || 'No description was given.'}</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                  {([
                    ['Open for', openFor(details, now)?.replace('Open for ', '')],
                    ['Papa', details.journeys?.papas?.full_name],
                    ['Route', [details.journeys?.origin, details.journeys?.destination].filter(Boolean).join(' → ')],
                    ['Cheetah', [details.journeys?.cheetahs?.call_sign, details.journeys?.cheetahs?.registration_number].filter(Boolean).join(' · ')],
                    ['Driver', details.journeys?.cheetahs?.driver_name],
                    ['Acknowledged', awaitsCommand(details) ? 'Not by Command yet' : details.acknowledged_at && [formatLagosDateTime(details.acknowledged_at), details.acknowledger?.full_name].filter(Boolean).join(', ')],
                    ['Resolved', formatLagosDateTime(details.resolved_at)],
                  ] as const).filter(([, value]) => value).map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="min-w-0 break-words font-medium">{value}</dd>
                    </div>
                  ))}
                </dl>
                {canManage && (canCallReporter(details) || details.journey_id) && (
                  <div className="flex flex-wrap gap-2">
                    {canCallReporter(details) && (
                      <Button variant="outline" className="min-h-11 flex-1" pending={callingId === details.reported_by} onClick={() => callReporter(details)}>
                        {callingId !== details.reported_by && <Phone aria-hidden="true" />}
                        Call {details.reporter?.full_name ?? 'the reporter'}
                      </Button>
                    )}
                    {/* The driver's number and the call signs are on the journey. */}
                    {details.journey_id && (
                      <Button asChild variant="outline" className="min-h-11 flex-1">
                        <Link href={`/journeys?highlight=${details.journey_id}`}><Route aria-hidden="true" />Open journey</Link>
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {canManage && (
                <DialogFooter>
                  <Button variant="ghost" className="text-destructive sm:mr-auto" onClick={() => { void handleDelete(details) }}>
                    <Trash2 aria-hidden="true" />
                    Delete
                  </Button>
                  <Button variant="outline" onClick={() => openDialog(details)}>
                    <Pencil aria-hidden="true" />
                    Edit
                  </Button>
                  {!isClosedStatus(details.status) && (
                    <Button pending={resolvingId === details.id} onClick={() => { void handleQuickResolve(details) }}>
                      Resolve
                    </Button>
                  )}
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* A new report keeps its text when closed, so only an edit asks first. */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={Boolean(editing) && !sameForm(formData, formOf(editing!))}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit incident' : 'Report an incident'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            {!editing && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
                This form does not sound an alarm. If someone is in danger, use the Broken Arrow button on your journey in{' '}
                <Link href="/my-operations" className="font-medium underline underline-offset-2">My Operations</Link>, or call Command.
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Journey (optional)">
                {(control) => (
                  <Select
                    value={formData.journey_id || 'none'}
                    onValueChange={(value) => setFormData({ ...formData, journey_id: value === 'none' ? '' : value })}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue placeholder="Select journey" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {journeyChoices.map((journey) => (
                        <SelectItem key={journey.id} value={journey.id}>
                          {[
                            journey.papas?.full_name || 'Unknown Papa',
                            [journey.origin, journey.destination].filter(Boolean).join(' → '),
                            journey.cheetahs?.call_sign,
                          ].filter(Boolean).join(' · ')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>

              <Field label="Type" required error={typeError ? 'Choose an incident type.' : undefined}>
                {(control) => (
                  <Select
                    value={formData.type}
                    onValueChange={(value) => {
                      setTypeError(false)
                      setFormData({ ...formData, type: value, severity: editing || severityChosen ? formData.severity : severityFor(value) })
                    }}
                  >
                    <SelectTrigger {...control} ref={typeTriggerRef} aria-required="true" className={cn(typeError && 'border-destructive')}>
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      {typeChoices(formData.type).map((type) => (
                        <SelectItem key={type} value={type}>{typeLabel(type)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Severity" required>
                {(control) => (
                  <Select
                    value={formData.severity}
                    onValueChange={(value) => {
                      if (!editing) setSeverityChosen(true)
                      setFormData({ ...formData, severity: value as Severity })
                    }}
                  >
                    <SelectTrigger {...control}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(SEVERITY_CONFIG).map(([key, config]) => (
                        <SelectItem key={key} value={key}>{config.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>

              {editing && (
                <Field label="Status">
                  {(control) => (
                    <Select
                      value={formData.status}
                      onValueChange={(value) => setFormData({ ...formData, status: value as IncidentStatus })}
                    >
                      <SelectTrigger {...control}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                          <SelectItem key={key} value={key}>{config.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              )}
            </div>

            <Field label="Description" required>
              {(control) => (
                <Textarea
                  {...control}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="What happened, where, and what is needed"
                  rows={4}
                  required
                />
              )}
            </Field>

            <DialogFooter>
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={saving}>
                {editing ? 'Save changes' : 'Report incident'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
