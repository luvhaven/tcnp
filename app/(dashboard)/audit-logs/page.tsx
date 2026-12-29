"use client"

import { useEffect, useMemo, useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { formatDistanceToNow } from "date-fns"
import { ChevronDown, FileText, Lock, Pencil, Plus, ScrollText, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canReadAuditLogs } from "@/components/layout/nav-config"
import { formatLagosDateTime, todayInLagos } from "@/lib/lagos-date"
import { officerRoleLabel } from "@/lib/officer-directory"
import { cn, normalizeOscarLabel } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { PageHeader } from "@/components/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ACTION_FILTERS, AUDIT_PAGE_SIZE, NO_AUDIT_FILTERS, TARGET_FILTERS,
  actionKind, actionLabel, auditPageQuery, changedFields, describeRow, matchingUserIds, targetLabel, technicalJson,
  type AuditCursor, type AuditFilters, type AuditRow,
} from "./audit-log-list"

const ICONS = { create: Plus, update: Pencil, delete: Trash2, other: ScrollText }
const ICON_TONE = { create: "bg-success/10 text-success", update: "bg-info/10 text-info", delete: "bg-destructive/10 text-destructive", other: "bg-muted text-muted-foreground" }
/** Long enough that a name is typed in full before the database is asked. */
const FILTER_PAUSE_MS = 500

/** The before and after of one event, read only when it is opened. */
function EventDetails({ row }: { row: AuditRow }) {
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ["audit-log-changes", row.id],
    queryFn: async () => {
      const { data: found, error } = await (createClient() as any)
        .from("audit_logs_readable").select("changes").eq("id", row.id).maybeSingle()
      if (error) throw error
      return { changes: found?.changes ?? null }
    },
    staleTime: Infinity, // An event is never edited.
  })
  if (isPending) return <div role="status"><span className="sr-only">Loading details</span><Skeleton className="h-16 w-full" /></div>
  if (isError) return <ErrorState className="py-4" title="We couldn't load what changed" onRetry={() => { void refetch() }} retrying={isFetching} />
  const lines = changedFields(data.changes)
  return (
    <div className="space-y-3 text-sm">
      {lines.length > 0 ? (
        <ul className="space-y-1">{lines.map(line => <li key={line} className="break-words">{line}</li>)}</ul>
      ) : (
        <p className="text-muted-foreground">No field changes were recorded for this event.</p>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer select-none items-center font-medium hover:text-foreground sm:min-h-0">Technical details</summary>
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt>Table</dt><dd className="break-all font-mono">{row.target_type}</dd>
          {row.target_id && <><dt>Record</dt><dd className="break-all font-mono">{row.target_id}</dd></>}
          <dt>Event</dt><dd className="break-all font-mono">{row.id}</dd>
        </dl>
        {data.changes && (
          <pre className="mt-2 max-h-56 overflow-auto rounded border bg-muted p-3 text-xs leading-relaxed">{technicalJson(data.changes)}</pre>
        )}
      </details>
    </div>
  )
}

function EventRow({ row }: { row: AuditRow }) {
  const [open, setOpen] = useState(false)
  const kind = actionKind(row.action)
  const Icon = ICONS[kind]
  const panelId = `audit-${row.id}`
  return (
    <li className="rounded-lg border bg-card/40">
      <button
        type="button"
        onClick={() => setOpen(current => !current)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-start gap-3 rounded-lg p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", ICON_TONE[kind])} aria-hidden="true">
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block break-words text-sm font-medium">{describeRow(row)}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Badge variant="outline" className="large-text:max-w-full large-text:whitespace-normal">{actionLabel(row.action)}</Badge>
            <span>{targetLabel(row.target_type)}</span>
            {row.user_role && <span>{normalizeOscarLabel(row.user_oscar) || officerRoleLabel(row.user_role)}</span>}
            <span title={formatLagosDateTime(row.created_at)}>
              {formatLagosDateTime(row.created_at)} ({formatDistanceToNow(new Date(row.created_at), { addSuffix: true })})
            </span>
          </span>
        </span>
        <ChevronDown className={cn("mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="border-t px-3 py-3 sm:pl-14"><EventDetails row={row} /></div>}
    </li>
  )
}

export default function AuditLogsPage() {
  const { data: userData, isPending: userPending, isFetching: userFetching, refetch: refetchUser } = useCurrentUser()
  const [filters, setFilters] = useState<AuditFilters>(NO_AUDIT_FILTERS)
  const [applied, setApplied] = useState<AuditFilters>(NO_AUDIT_FILTERS)
  const set = (patch: Partial<AuditFilters>) => setFilters(current => ({ ...current, ...patch }))

  useEffect(() => {
    const timer = setTimeout(() => setApplied(filters), FILTER_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [filters])

  // Leadership comes from the role (or the admin grant) only; the Oscar is a label.
  // Platform admins and Command (SQL is_admin()), matching who the
  // audit_logs SELECT policy is aligned to admit. The client-only hod/hop
  // ranks are not admitted: the database returns them nothing.
  const authorized = Boolean(userData && canReadAuditLogs(userData.role, userData.has_admin_access))

  const logs = useInfiniteQuery({
    queryKey: ["audit-logs", applied],
    initialPageParam: null as AuditCursor | null,
    queryFn: async ({ pageParam, signal }) => {
      const db = createClient() as any
      const userIds = await matchingUserIds(db, applied.person)
      if (userIds?.length === 0) return [] as AuditRow[]
      const { data, error } = await auditPageQuery(db, applied, userIds, pageParam).abortSignal(signal)
      if (error) throw error
      return (data ?? []) as AuditRow[]
    },
    getNextPageParam: (page): AuditCursor | undefined => {
      const last = page.at(-1)
      return last && page.length === AUDIT_PAGE_SIZE ? { created_at: last.created_at, id: last.id } : undefined
    },
    enabled: authorized,
    // Every page already loaded would be read again; the officer pulls new events when they want them.
    refetchOnWindowFocus: false,
  })

  const rows = useMemo(() => {
    const seen = new Set<string>()
    return (logs.data?.pages.flat() ?? []).filter(row => !seen.has(row.id) && Boolean(seen.add(row.id)))
  }, [logs.data])

  const filtersActive = JSON.stringify(applied) !== JSON.stringify(NO_AUDIT_FILTERS)
  const rangeInvalid = Boolean(filters.from && filters.to && filters.from > filters.to)
  const clearFilters = () => { setFilters(NO_AUDIT_FILTERS); setApplied(NO_AUDIT_FILTERS) }

  const header = <PageHeader icon={FileText} title="Audit log" description="Who changed what, and when, newest first. Times are Lagos time." />

  if (!userData) {
    return (
      <div className="space-y-6">
        {header}
        {userPending ? (
          <div className="space-y-3" role="status"><span className="sr-only">Loading</span>{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}</div>
        ) : (
          // The officer is signed in to be here, so no profile means it did not load, not "no permission".
          <ErrorState title="We couldn't confirm your access" description="Your profile did not load. Check your connection and try again." onRetry={() => { void refetchUser() }} retrying={userFetching} />
        )}
      </div>
    )
  }

  if (!authorized) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState icon={Lock} title="Only Command and administrators can read the audit log" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {header}

      <div className="grid gap-3 rounded-xl border bg-card p-3 sm:grid-cols-2 sm:p-4 nav:grid-cols-5">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="audit-person">Person</Label>
          <Input id="audit-person" type="search" placeholder="Name or email" value={filters.person} onChange={event => set({ person: event.target.value })} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="audit-action">Action</Label>
          <Select value={filters.action} onValueChange={action => set({ action })}>
            <SelectTrigger id="audit-action"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All actions</SelectItem>
              {ACTION_FILTERS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="audit-target">Record</Label>
          <Select value={filters.target} onValueChange={target => set({ target })}>
            <SelectTrigger id="audit-target"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All records</SelectItem>
              {TARGET_FILTERS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="audit-from">From</Label>
          <Input id="audit-from" type="date" value={filters.from} max={filters.to || todayInLagos()} onChange={event => set({ from: event.target.value })} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="audit-to">To</Label>
          <Input id="audit-to" type="date" value={filters.to} min={filters.from || undefined} max={todayInLagos()} onChange={event => set({ to: event.target.value })} />
        </div>
        {rangeInvalid && <p role="alert" className="text-sm text-destructive sm:col-span-2 nav:col-span-5">The end date is before the start date.</p>}
      </div>

      <ListState
        // A failed older page says so under the list, not as "out of date".
        query={{ data: logs.data, isError: logs.isError && !logs.isFetchNextPageError, fetchStatus: logs.fetchStatus, refetch: logs.refetch }}
        errorTitle="We couldn't load the audit log"
        isEmpty={rows.length === 0}
        empty={filtersActive
          ? <EmptyState icon={FileText} title="No events match these filters" action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>} />
          : <EmptyState icon={FileText} title="No events yet" description="Changes made in TCNP will appear here." />}
      >
        <ul className="space-y-2" aria-label="Audit events">
          {rows.map(row => <EventRow key={row.id} row={row} />)}
        </ul>
        {logs.hasNextPage && (
          <div className="flex flex-col items-center gap-2 pt-4">
            {logs.isFetchNextPageError && <p role="alert" className="text-sm text-destructive">Older events could not load. Try again.</p>}
            <Button variant="outline" onClick={() => { void logs.fetchNextPage() }} pending={logs.isFetchingNextPage}>Load older events</Button>
          </div>
        )}
      </ListState>
    </div>
  )
}
