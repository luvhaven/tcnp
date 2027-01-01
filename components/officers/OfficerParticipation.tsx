"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { AlertTriangle, ChevronDown, Download, RefreshCw, SlidersHorizontal } from "lucide-react"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { OfficerFace } from "@/components/officers/OfficerRows"
import { Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
  // A phone keeps the filters folded away under the search.
  const [filtersOpen, setFiltersOpen] = useState(false)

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

  if (isPending) return <ListSkeleton label="Loading participation" />
  if (isError || !data) {
    return <ErrorState className="rounded-xl bg-card" title="Participation could not be loaded" onRetry={() => { void refetch() }} retrying={isFetching} />
  }

  const sinceLabel = formatDay(data.since)
  const filtersOn = [period !== ALL, programId !== ALL, unit !== ALL, sort !== "most", includeUpcoming].filter(Boolean).length
  const inNone = rows.length - tookPart
  const picker = "h-11 min-w-0 flex-[1_1_10rem] nav:max-w-[17rem]"

  return (
    <div className="space-y-4">
      {incomplete.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <p className="min-w-0 flex-[1_1_12rem]">Some records could not be read ({incomplete.join(", ")}), so these counts may be too low.</p>
          <Button variant="outline" onClick={() => { void refetch() }} pending={isFetching}>Try again</Button>
        </div>
      )}

      <Toolbar className="gap-x-2">
        <div className="flex w-full min-w-0 items-center gap-2 nav:w-[17rem]">
          <SearchField label="Search officers by name" placeholder="Officer's name" value={search} onChange={event => setSearch(event.target.value)} className="flex-1 nav:w-auto" />
          <Button
            type="button" variant="outline" className="h-12 shrink-0 px-3 nav:hidden"
            aria-label={filtersOn ? `Filters, ${filtersOn} on` : "Filters"} aria-expanded={filtersOpen} aria-controls="participation-filters"
            onClick={() => setFiltersOpen(open => !open)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {filtersOn > 0 && <span className="tabular-nums">{filtersOn}</span>}
          </Button>
        </div>
        <div id="participation-filters" className={cn("flex min-w-0 flex-[1_1_100%] flex-wrap items-center gap-2 nav:flex-1", !filtersOpen && "max-nav:hidden")}>
          <Select value={period} onValueChange={value => { setPeriod(value); setProgramId(ALL) }}>
            <SelectTrigger id="participation-period" aria-label="Period" className={picker}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All since WOFBEC 2027</SelectItem>
              {years.map(year => <SelectItem key={year} value={String(year)}>{year}</SelectItem>)}
              <SelectItem value={CUSTOM}>Between two dates</SelectItem>
            </SelectContent>
          </Select>
          <Select value={programId} onValueChange={setProgramId}>
            <SelectTrigger id="participation-program" aria-label="Programme" className={picker}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All programmes</SelectItem>
              {periodPrograms.map(program => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={unit} onValueChange={setUnit}>
            <SelectTrigger id="participation-unit" aria-label="Unit" className={picker}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All units</SelectItem>
              {units.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={value => setSort(value as typeof sort)}>
            <SelectTrigger id="participation-sort" aria-label="Order" className={picker}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="most">Most programmes first</SelectItem>
              <SelectItem value="fewest">Fewest programmes first</SelectItem>
              <SelectItem value="name">By name</SelectItem>
            </SelectContent>
          </Select>
          <label htmlFor="participation-upcoming" className="flex min-h-11 cursor-pointer items-center gap-3 text-body">
            <Switch id="participation-upcoming" checked={includeUpcoming} onCheckedChange={value => { setIncludeUpcoming(value); setProgramId(ALL) }} />
            <span className="min-w-0">Include programmes not yet opened{upcomingCount > 0 ? ` (${upcomingCount})` : ""}</span>
          </label>
          <span className="flex gap-2 nav:ml-auto">
            <Button variant="outline" size="icon" onClick={() => { void refetch() }} pending={isFetching} aria-label="Refresh participation">
              {!isFetching && <RefreshCw aria-hidden="true" />}
            </Button>
            <Button variant="outline" onClick={exportCsv} disabled={programs.length === 0 || rows.length === 0}>
              <Download aria-hidden="true" />Export CSV
            </Button>
          </span>
          {period === CUSTOM && (
            <div className="grid w-full gap-3 sm:grid-cols-2 nav:max-w-md">
              <Field id="participation-from" label="From">
                {control => <Input {...control} type="date" value={from} min={data.since} max={to || undefined} onChange={event => { setFrom(event.target.value); setProgramId(ALL) }} />}
              </Field>
              <Field id="participation-to" label="To" error={invalidRange ? "The end date is before the start date." : undefined}>
                {control => <Input {...control} type="date" value={to} min={from || data.since} onChange={event => { setTo(event.target.value); setProgramId(ALL) }} />}
              </Field>
            </div>
          )}
        </div>
      </Toolbar>

      {programs.length === 0 ? (
        <EmptyState
          className="rounded-xl bg-card"
          title={allPrograms.length === 0 || (periodPrograms.length === 0 && period === ALL && !includeUpcoming) ? "Nothing to count yet" : "No programmes in this period"}
          description={
            period === ALL && !includeUpcoming
              ? (upcomingCount > 0
                ? `Counting starts when a programme opens. ${upcomingCount === 1 ? "One programme is" : `${upcomingCount} Programmes are`} planned: include those not yet opened to see who is rostered so far.`
                : `Counting starts with WOFBEC 2027 on ${sinceLabel}. Programmes appear here once they are created.`)
              : "Try a wider period, or include programmes that have not opened yet."
          }
          action={period === ALL && !includeUpcoming && upcomingCount > 0
            ? <Button variant="outline" onClick={() => setIncludeUpcoming(true)}>Show planned programmes</Button>
            : undefined}
        />
      ) : (
        <>
          {/* Who turned out for each Programme, and a one-tap filter. */}
          {periodPrograms.length > 1 && (
            <ul role="list" className="sheet-bleed flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] nav:px-7 [&::-webkit-scrollbar]:hidden" aria-label="Programmes in this period">
              {headcounts.map(({ program, officers }) => {
                const selected = programId === program.id
                return (
                  <li key={program.id} className="max-w-[17rem] shrink-0">
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setProgramId(selected ? ALL : program.id)}
                      className={cn(
                        "h-full min-h-[60px] w-full rounded-lg px-3.5 py-2.5 text-left focus-visible:outline-offset-[-3px]",
                        selected ? "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))]" : "bg-card hover:bg-muted",
                      )}
                    >
                      <span className="block break-words text-row">{program.name}</span>
                      <span className={cn("block text-caption tabular-nums", !selected && "text-muted-foreground")}>
                        {officers} {officers === 1 ? "officer" : "officers"}, {programDates(program)}{!programHasStarted(program, today) ? ", not yet opened" : ""}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {rows.length === 0 ? (
            <EmptyState className="rounded-xl bg-card" title="No officers match" description="Clear the search or choose another unit." />
          ) : (
            <Section title={`${tookPart} of ${rows.length} took part`} actions={inNone > 0 && <span className="text-caption text-muted-foreground">{inNone} in none of {programs.length} {programs.length === 1 ? "Programme" : "Programmes"}</span>}>
              <Rows aria-label="Officers and the programmes they took part in">
                {rows.map(row => {
                  const open = openOfficer === row.officer.id
                  const panelId = `participation-${row.officer.id}`
                  return (
                    <li key={row.officer.id} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={panelId}
                        disabled={row.count === 0}
                        onClick={() => setOpenOfficer(open ? null : row.officer.id)}
                        className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left focus-visible:outline-offset-[-3px] enabled:hover:bg-muted/50 enabled:active:bg-muted disabled:cursor-default"
                      >
                        <OfficerFace officer={row.officer} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2">
                            <span className="min-w-0 break-words text-row">{row.officer.full_name}</span>
                            {!row.officer.is_active && <Badge variant="secondary">Deactivated</Badge>}
                          </span>
                          <span className="line-clamp-2 break-words text-caption text-muted-foreground">
                            {[unitOf(row.officer), ...row.entries.map(entry => entry.program.name)].join(", ")}
                          </span>
                        </span>
                        <span className={cn("shrink-0 text-right", row.count === 0 && "text-muted-foreground")}>
                          <span className="block text-title tabular-nums">{row.count}</span>
                          <span className="block text-caption text-muted-foreground">{row.count === 1 ? "Programme" : "Programmes"}</span>
                        </span>
                        <ChevronDown className={cn("h-5 w-5 shrink-0", open && "rotate-180", row.count === 0 && "invisible")} aria-hidden="true" />
                      </button>
                      {open && (
                        <ul id={panelId} className="mx-3.5 mb-3.5 divide-y divide-border rounded-lg bg-muted px-3.5">
                          {row.entries.map(({ program, record }) => (
                            <li key={program.id} className="break-words py-2.5">
                              <span className="block text-row">{program.name}</span>
                              <span className="block text-caption">{describeParticipation(record).join(" · ")}</span>
                              <span className="block text-caption tabular-nums text-muted-foreground">{programDates(program)}{!programHasStarted(program, today) ? ", not yet opened" : ""}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </Rows>
            </Section>
          )}
        </>
      )}

      <p className="max-w-prose px-2 text-caption text-muted-foreground nav:px-0">
        Counted from WOFBEC 2027 ({sinceLabel}). An officer counts for a programme when they were on its roster, served as a duty officer on one of its journeys, worked it with their unit, or took a Den shift.
      </p>
    </div>
  )
}
