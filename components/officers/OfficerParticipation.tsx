"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { AlertTriangle, CalendarRange, ChevronDown, Download, RefreshCw, Search, UserCheck, UserX, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { Switch } from "@/components/ui/switch"
import { cn, normalizeOscarLabel } from "@/lib/utils"
import { officerRoleLabel } from "@/lib/officer-directory"
import { UserFacingError } from "@/lib/notify"
import { saveFile, saveFileError } from "@/lib/save-file"
import {
  describeParticipation,
  participationCsv,
  participationYears,
  programEnd,
  programHasStarted,
  programHeadcounts,
  selectPrograms,
  summariseParticipation,
  type ParticipationData,
  type ParticipationProgram,
} from "@/lib/officer-participation"

/** `incomplete` names the records that could not be read, so low counts are never taken as final. */
type ParticipationAnswer = ParticipationData & { incomplete?: string[] }

const ALL = "all"
const CUSTOM = "custom"

/** "31 Dec 2026", read as a calendar date (never shifted by the viewer's timezone). */
function formatDay(value: string | null | undefined) {
  if (!value) return ""
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

function programDates(program: ParticipationProgram) {
  const start = formatDay(program.start_date), end = formatDay(programEnd(program))
  return start === end ? start : `${start} – ${end}`
}

const unitOf = (officer: { oscar: string | null; role: string | null }) =>
  normalizeOscarLabel(officer.oscar) || officerRoleLabel(officer.role)

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join("") || "?"

/**
 * Which programmes each officer has taken part in, from WOFBEC 2027 onwards.
 * Read-only: it reports the roster, duty and shift records the app already
 * keeps. Shown to administrators, the executive and the Head of Command.
 */
export function OfficerParticipation() {
  const [period, setPeriod] = useState<string>(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [programId, setProgramId] = useState<string>(ALL)
  const [unit, setUnit] = useState<string>(ALL)
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<"most" | "fewest" | "name">("most")
  const [includeUpcoming, setIncludeUpcoming] = useState(false)
  const [openOfficer, setOpenOfficer] = useState<string | null>(null)

  const { data, isPending, isError, isFetching, refetch } = useQuery<ParticipationAnswer>({
    queryKey: ["officer-participation"],
    queryFn: async () => {
      const response = await fetch("/api/officers/participation")
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new UserFacingError(body.error || "Participation could not be loaded")
      return body as ParticipationAnswer
    },
    staleTime: 60_000,
  })

  const today = data?.today ?? ""
  const allPrograms = useMemo(() => data?.programs ?? [], [data])
  const years = useMemo(() => participationYears(allPrograms, today, includeUpcoming), [allPrograms, today, includeUpcoming])
  // Everything the period allows, before narrowing to one programme: this is
  // what the programme picker and the programme strip offer.
  const periodPrograms = useMemo(() => selectPrograms(allPrograms, today, {
    includeUpcoming,
    year: period !== ALL && period !== CUSTOM ? Number(period) : null,
    from: period === CUSTOM ? from : null,
    to: period === CUSTOM ? to : null,
  }), [allPrograms, today, includeUpcoming, period, from, to])
  const programs = useMemo(
    () => (programId === ALL ? periodPrograms : periodPrograms.filter(program => program.id === programId)),
    [periodPrograms, programId],
  )

  const units = useMemo(() => {
    const names = new Set((data?.officers ?? []).map(unitOf).filter(Boolean))
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [data])

  const allRows = useMemo(
    () => summariseParticipation(data?.officers ?? [], programs, data?.records ?? []),
    [data, programs],
  )
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    const filtered = allRows
      // A deactivated officer is listed only where they actually took part.
      .filter(row => row.officer.is_active || row.count > 0)
      .filter(row => unit === ALL || unitOf(row.officer) === unit)
      .filter(row => !term || row.officer.full_name.toLowerCase().includes(term))
    if (sort === "name") return [...filtered].sort((a, b) => a.officer.full_name.localeCompare(b.officer.full_name))
    if (sort === "fewest") return [...filtered].sort((a, b) => a.count - b.count || a.officer.full_name.localeCompare(b.officer.full_name))
    return filtered
  }, [allRows, unit, search, sort])

  // Headcounts are for the whole period, so the strip still shows every
  // programme's turnout while one of them is selected.
  const headcounts = useMemo(
    () => programHeadcounts(periodPrograms, summariseParticipation(data?.officers ?? [], periodPrograms, data?.records ?? [])),
    [periodPrograms, data],
  )

  const tookPart = rows.filter(row => row.count > 0).length
  const upcomingCount = allPrograms.filter(program => !programHasStarted(program, today)).length
  const invalidRange = period === CUSTOM && Boolean(from) && Boolean(to) && from > to

  const incomplete = data?.incomplete ?? []

  const exportCsv = () => {
    // Said in the file as well: a spreadsheet travels without this screen.
    const note = incomplete.length > 0 ? `"INCOMPLETE: ${incomplete.join(", ")} could not be read, so some counts are too low"\n` : ""
    const blob = new Blob([`\uFEFF${note}${participationCsv(programs, rows)}`], { type: "text/csv;charset=utf-8" })
    saveFile(blob, `officer-participation-${today || "export"}.csv`).catch(error => toast.error(saveFileError(error)))
  }

  if (isPending) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading participation">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    )
  }
  if (isError || !data) {
    return <ErrorState title="Participation could not be loaded" onRetry={() => { void refetch() }} retrying={isFetching} />
  }

  const sinceLabel = formatDay(data.since)

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Programmes each officer has taken part in, counted from WOFBEC 2027 ({sinceLabel}). An officer counts for a programme when they were on its roster, served as a duty officer on one of its journeys, worked it with their unit, or took a Den shift.
      </p>

      {incomplete.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="min-w-0 flex-1">Some records could not be read ({incomplete.join(", ")}), so these counts may be too low.</p>
          <Button variant="outline" size="sm" onClick={() => { void refetch() }} pending={isFetching}>Try again</Button>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-xl border bg-card p-3 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2 nav:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="participation-period">Period</Label>
            <Select value={period} onValueChange={value => { setPeriod(value); setProgramId(ALL) }}>
              <SelectTrigger id="participation-period"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All since WOFBEC 2027</SelectItem>
                {years.map(year => <SelectItem key={year} value={String(year)}>{year}</SelectItem>)}
                <SelectItem value={CUSTOM}>Between two dates</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="participation-program">Programme</Label>
            <Select value={programId} onValueChange={setProgramId}>
              <SelectTrigger id="participation-program"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All programmes in this period</SelectItem>
                {periodPrograms.map(program => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="participation-unit">Unit</Label>
            <Select value={unit} onValueChange={setUnit}>
              <SelectTrigger id="participation-unit"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All units</SelectItem>
                {units.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="participation-sort">Order</Label>
            <Select value={sort} onValueChange={value => setSort(value as typeof sort)}>
              <SelectTrigger id="participation-sort"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="most">Most programmes first</SelectItem>
                <SelectItem value="fewest">Fewest programmes first</SelectItem>
                <SelectItem value="name">Name</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {period === CUSTOM && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 nav:max-w-md">
            <div className="space-y-1.5">
              <Label htmlFor="participation-from">From</Label>
              <Input id="participation-from" type="date" value={from} min={data.since} max={to || undefined} onChange={event => { setFrom(event.target.value); setProgramId(ALL) }} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="participation-to">To</Label>
              <Input id="participation-to" type="date" value={to} min={from || data.since} onChange={event => { setTo(event.target.value); setProgramId(ALL) }} />
            </div>
            {invalidRange && <p role="alert" className="text-sm text-destructive sm:col-span-2">The end date is before the start date.</p>}
          </div>
        )}

        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input aria-label="Search officers by name" placeholder="Search officers…" value={search} onChange={event => setSearch(event.target.value)} className="pl-9" />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <Switch id="participation-upcoming" checked={includeUpcoming} onCheckedChange={value => { setIncludeUpcoming(value); setProgramId(ALL) }} />
              <Label htmlFor="participation-upcoming" className="text-sm font-normal">
                Include programmes not yet opened{upcomingCount > 0 ? ` (${upcomingCount})` : ""}
              </Label>
            </div>
            <Button variant="outline" size="sm" onClick={() => { void refetch() }} pending={isFetching} aria-label="Refresh participation">
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={programs.length === 0 || rows.length === 0}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />Export CSV
            </Button>
          </div>
        </div>
      </div>

      {programs.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title={allPrograms.length === 0 || (periodPrograms.length === 0 && period === ALL && !includeUpcoming) ? "Nothing to count yet" : "No programmes in this period"}
          description={
            period === ALL && !includeUpcoming
              ? (upcomingCount > 0
                ? `Counting starts when a programme opens. ${upcomingCount === 1 ? "One programme is" : `${upcomingCount} programmes are`} planned: switch on "Include programmes not yet opened" to see who is rostered so far.`
                : `Counting starts with WOFBEC 2027 on ${sinceLabel}. Programmes appear here once they are created.`)
              : "Try a wider period, or switch on programmes that have not opened yet."
          }
          action={period === ALL && !includeUpcoming && upcomingCount > 0
            ? <Button variant="outline" size="sm" onClick={() => setIncludeUpcoming(true)}>Show planned programmes</Button>
            : undefined}
        />
      ) : (
        <>
          <StatGrid columns={3}>
            <StatCard label="Programmes" value={programs.length} icon={CalendarRange} tone="primary" />
            <StatCard label="Took part" value={tookPart} hint={`of ${rows.length} listed`} icon={UserCheck} tone="success" />
            <StatCard label="Took part in none" value={rows.length - tookPart} icon={UserX} tone="neutral" />
          </StatGrid>

          {/* One chip per programme: who turned out, and a one-tap filter. */}
          {periodPrograms.length > 1 && (
            <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]" aria-label="Programmes in this period">
              {headcounts.map(({ program, officers }) => {
                const selected = programId === program.id
                return (
                  <li key={program.id} className="shrink-0">
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setProgramId(selected ? ALL : program.id)}
                      className={cn(
                        "min-h-11 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected ? "border-primary bg-primary/10" : "bg-card hover:bg-muted",
                      )}
                    >
                      <span className="block text-sm font-medium">{program.name}</span>
                      <span className="block text-caption text-muted-foreground">
                        {programDates(program)} · {officers} {officers === 1 ? "officer" : "officers"}
                        {!programHasStarted(program, today) ? " · not yet opened" : ""}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {rows.length === 0 ? (
            <EmptyState icon={Users} title="No officers match" description="Clear the search or choose another unit." />
          ) : (
            <ul className="divide-y rounded-xl border bg-card" aria-label="Officers and the programmes they took part in">
              {rows.map(row => {
                const open = openOfficer === row.officer.id
                const panelId = `participation-${row.officer.id}`
                return (
                  <li key={row.officer.id}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={panelId}
                      disabled={row.count === 0}
                      onClick={() => setOpenOfficer(open ? null : row.officer.id)}
                      className="flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent sm:px-4"
                    >
                      <Avatar className="h-9 w-9 shrink-0">
                        {row.officer.photo_url && <AvatarImage src={row.officer.photo_url} alt="" />}
                        <AvatarFallback className="text-caption">{initials(row.officer.full_name)}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="truncate text-sm font-medium">{row.officer.full_name}</span>
                          {!row.officer.is_active && <Badge variant="outline" className="text-caption">Deactivated</Badge>}
                        </span>
                        <span className="block truncate text-caption text-muted-foreground">
                          {unitOf(row.officer)}
                          {row.count > 0 ? ` · ${row.entries.map(entry => entry.program.name).join(", ")}` : ""}
                        </span>
                      </span>
                      <span className={cn("shrink-0 text-right", row.count === 0 && "text-muted-foreground")}>
                        <span className="block text-lg font-bold tabular-nums leading-none">{row.count}</span>
                        <span className="block text-caption text-muted-foreground">{row.count === 1 ? "programme" : "programmes"}</span>
                      </span>
                      <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180", row.count === 0 && "invisible")} aria-hidden="true" />
                    </button>
                    {open && (
                      <ul id={panelId} className="space-y-2 border-t bg-muted/30 px-3 py-3 sm:px-4 sm:pl-16">
                        {row.entries.map(({ program, record }) => (
                          <li key={program.id} className="text-sm">
                            <span className="font-medium">{program.name}</span>
                            <span className="text-muted-foreground"> · {programDates(program)}{!programHasStarted(program, today) ? " · not yet opened" : ""}</span>
                            <span className="block text-caption text-muted-foreground">{describeParticipation(record).join(" · ")}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
