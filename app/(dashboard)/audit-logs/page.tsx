"use client"

import { memo, useEffect, useMemo, useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { formatDistanceToNow } from "date-fns"
import { ChevronDown, SlidersHorizontal } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canReadAuditLogs } from "@/components/layout/nav-config"
import { formatLagosDate, formatLagosDateTime, formatLagosTime, todayInLagos } from "@/lib/lagos-date"
import { officerRoleLabel } from "@/lib/officer-directory"
import { cn, normalizeOscarLabel } from "@/lib/utils"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { PageHood } from "@/components/route/PageHood"
import { Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ACTION_FILTERS, AUDIT_PAGE_SIZE, NO_AUDIT_FILTERS, TARGET_FILTERS,
  actionLabel, auditPageQuery, changedFields, describeRow, matchingUserIds, targetLabel, technicalJson,
  type AuditCursor, type AuditFilters, type AuditRow,
} from "./audit-log-list"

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
  if (isPending) return <div role="status" className="space-y-2"><span className="sr-only">Loading details</span><Skeleton className="h-5 w-2/3" /><Skeleton className="h-5 w-1/2" /></div>
  if (isError) return <ErrorState title="We couldn't load what changed" onRetry={() => { void refetch() }} retrying={isFetching} />
  const lines = changedFields(data.changes)
  return (
    <div className="text-body">
      {lines.length > 0 ? (
        <ul className="space-y-1.5">{lines.map(line => <li key={line} className="break-words">{line}</li>)}</ul>
      ) : (
        <p className="text-muted-foreground">No field changes were recorded for this event.</p>
      )}
      <details className="mt-1 text-caption">
        <summary className="flex min-h-11 cursor-pointer select-none items-center font-semibold underline underline-offset-4">Technical details</summary>
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Table</dt><dd className="break-all">{row.target_type}</dd>
          {row.target_id && <><dt className="text-muted-foreground">Record</dt><dd className="break-all">{row.target_id}</dd></>}
          <dt className="text-muted-foreground">Event</dt><dd className="break-all">{row.id}</dd>
        </dl>
        {data.changes && (
          <pre tabIndex={0} aria-label="The record before and after" className="mt-2 max-h-56 overflow-auto rounded-md bg-card p-3 text-caption">{technicalJson(data.changes)}</pre>
        )}
      </details>
    </div>
  )
}

/** Kept as it is while the filters are typed: hundreds of events can be loaded. */
const EventRow = memo(function EventRow({ row }: { row: AuditRow }) {
  const [open, setOpen] = useState(false)
  const panelId = `audit-${row.id}`
  return (
    <li className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
      <button
        type="button"
        onClick={() => setOpen(current => !current)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-[60px] w-full items-start gap-3 px-3.5 py-3 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] active:bg-muted nav:px-4"
      >
        <span className="w-12 shrink-0 text-body tabular-nums text-muted-foreground" title={`${formatLagosDateTime(row.created_at)} (${formatDistanceToNow(new Date(row.created_at), { addSuffix: true })})`}>{formatLagosTime(row.created_at)}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-row">{describeRow(row)}</span>
          <span className="block break-words text-caption text-muted-foreground">
            {[actionLabel(row.action), targetLabel(row.target_type), row.user_role && `by ${normalizeOscarLabel(row.user_oscar) || officerRoleLabel(row.user_role)}`].filter(Boolean).join(", ")}
          </span>
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="mx-3.5 mb-3.5 rounded-lg bg-muted px-3.5 py-3 nav:mx-4 nav:ml-[76px]"><EventDetails row={row} /></div>}
    </li>
  )
})

export default function AuditLogsPage() {
  const { data: userData, isPending: userPending, isFetching: userFetching, refetch: refetchUser } = useCurrentUser()
  const [filters, setFilters] = useState<AuditFilters>(NO_AUDIT_FILTERS)
  const [applied, setApplied] = useState<AuditFilters>(NO_AUDIT_FILTERS)
  // A phone keeps the filters folded away under the search.
  const [filtersOpen, setFiltersOpen] = useState(false)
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

  // Newest first already, so one day's events stand together under its date.
  const days = useMemo(() => {
    const byDay = new Map<string, AuditRow[]>()
    for (const row of rows) {
      const day = formatLagosDate(row.created_at)
      const events = byDay.get(day)
      if (events) events.push(row)
      else byDay.set(day, [row])
    }
    return [...byDay]
  }, [rows])

  const filtersActive = JSON.stringify(applied) !== JSON.stringify(NO_AUDIT_FILTERS)
  const rangeInvalid = Boolean(filters.from && filters.to && filters.from > filters.to)
  const clearFilters = () => { setFilters(NO_AUDIT_FILTERS); setApplied(NO_AUDIT_FILTERS) }
  const filtersOn = [filters.action !== "all", filters.target !== "all", Boolean(filters.from), Boolean(filters.to)].filter(Boolean).length

  const header = <PageHood title="Audit log" description="Who changed what, newest first, in Lagos time" />

  if (!userData) {
    return (
      <>
        {header}
        {userPending ? <ListSkeleton label="Loading" /> : (
          // The officer is signed in to be here, so no profile means it did not load, not "no permission".
          <ErrorState className="rounded-xl bg-card" title="We couldn't confirm your access" description="Your profile did not load. Check your connection and try again." onRetry={() => { void refetchUser() }} retrying={userFetching} />
        )}
      </>
    )
  }

  if (!authorized) {
    return (
      <>
        {header}
        <EmptyState className="rounded-xl bg-card" title="Only Command and administrators can read the audit log" />
      </>
    )
  }

  return (
    <>
      {header}

      <Toolbar className="gap-x-2">
        <div className="flex w-full min-w-0 items-center gap-2 nav:w-[17rem]">
          <SearchField id="audit-person" label="Person" placeholder="Name or email" value={filters.person} onChange={event => set({ person: event.target.value })} className="flex-1 nav:w-auto" />
          <Button
            type="button" variant="outline" className="h-12 shrink-0 px-3 nav:hidden"
            aria-label={filtersOn ? `Filters, ${filtersOn} on` : "Filters"} aria-expanded={filtersOpen} aria-controls="audit-filters"
            onClick={() => setFiltersOpen(open => !open)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {filtersOn > 0 && <span className="tabular-nums">{filtersOn}</span>}
          </Button>
        </div>
        <div id="audit-filters" className={cn("grid min-w-0 flex-[1_1_100%] gap-2 min-[440px]:grid-cols-2 nav:flex nav:flex-1 nav:flex-wrap nav:items-center", !filtersOpen && "max-nav:hidden")}>
          <Select value={filters.action} onValueChange={action => set({ action })}>
            <SelectTrigger id="audit-action" aria-label="Action" className="h-11 min-w-0 nav:w-[12rem]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All actions</SelectItem>
              {ACTION_FILTERS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.target} onValueChange={target => set({ target })}>
            <SelectTrigger id="audit-target" aria-label="Record" className="h-11 min-w-0 nav:w-[12rem]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All records</SelectItem>
              {TARGET_FILTERS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor="audit-from" className="w-11 shrink-0 text-body text-muted-foreground nav:w-auto">From</label>
            <Input id="audit-from" type="date" className="h-11 min-w-0 flex-1 nav:w-[10.5rem]" value={filters.from} max={filters.to || todayInLagos()} onChange={event => set({ from: event.target.value })} />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor="audit-to" className="w-11 shrink-0 text-body text-muted-foreground nav:w-auto">To</label>
            <Input id="audit-to" type="date" className="h-11 min-w-0 flex-1 nav:w-[10.5rem]" value={filters.to} min={filters.from || undefined} max={todayInLagos()} aria-invalid={rangeInvalid || undefined} aria-describedby={rangeInvalid ? "audit-range-note" : undefined} onChange={event => set({ to: event.target.value })} />
          </div>
          {rangeInvalid && <p id="audit-range-note" role="alert" className="col-span-full w-full text-body font-semibold text-warning-text">The end date is before the start date.</p>}
        </div>
      </Toolbar>

      <div>
        <ListState
          // A failed older page says so under the list, not as "out of date".
          query={{ data: logs.data, isError: logs.isError && !logs.isFetchNextPageError, fetchStatus: logs.fetchStatus, refetch: logs.refetch }}
          errorTitle="We couldn't load the audit log"
          skeleton={<ListSkeleton label="Loading the audit log" />}
          isEmpty={rows.length === 0}
          empty={filtersActive
            ? <EmptyState className="rounded-xl bg-card" title="No events match these filters" action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>} />
            : <EmptyState className="rounded-xl bg-card" title="No events yet" description="Changes made in TCNP will appear here." />}
        >
          <div className="space-y-6">
            {days.map(([day, events]) => (
              <Section key={day} title={day === formatLagosDate(new Date()) ? `Today, ${day}` : day}>
                <Rows aria-label={`Audit events, ${day}`}>{events.map(row => <EventRow key={row.id} row={row} />)}</Rows>
              </Section>
            ))}
          </div>
          {logs.hasNextPage && (
            <div className="flex flex-col items-center gap-2 pt-4">
              {logs.isFetchNextPageError && <p role="alert" className="text-body font-semibold text-warning-text">Older events could not load. Try again.</p>}
              <Button variant="outline" onClick={() => { void logs.fetchNextPage() }} pending={logs.isFetchingNextPage}>Load older events</Button>
            </div>
          )}
        </ListState>
      </div>
    </>
  )
}
