'use client'

import { toast } from 'sonner'
import { saveFile } from '@/lib/save-file'
import { useCallback, useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'
import { PageHood } from '@/components/route/PageHood'
import { Rows, SearchField, Toolbar } from '@/components/route/PageParts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { EmptyState } from '@/components/ui/empty-state'
import { Download, ChevronDown } from 'lucide-react'
import Link from 'next/link'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { formatLagosDateTime, todayInLagos } from '@/lib/lagos-date'
import { csvCell, hasContent, loadAllPages } from './report-text'
import { cn } from '@/lib/utils'
import { isCommandAuthority } from '@/lib/unit-access'
import { notifyError } from '@/lib/notify'
import { ErrorState } from '@/components/ui/error-state'

interface FeedbackReport {
    id: string
    submitted_at: string
    submitted_by_name: string
    overall_rating: number | null
    principal_wellbeing: string
    logistics_notes: string | null
    what_went_well: string | null
    what_didnt_go_as_plan: string | null
    team_feedback: string | null
    finance_expenses: string | null
    accommodation_notes: string | null
    incidents: string | null
    monetary_gifts: string | null
    improvements: string | null
    journey: {
        id: string
        origin: string
        destination: string
        papas: { full_name: string; title: string } | null
    } | null
}

const PAGE_SIZE = 50
const REPORT_COLUMNS = `
            id, submitted_at, submitted_by_name, overall_rating,
            principal_wellbeing, logistics_notes, accommodation_notes,
            what_went_well, what_didnt_go_as_plan, team_feedback, finance_expenses,
            incidents, monetary_gifts, improvements,
            journey:journey_id(id, origin, destination, papas:papas!papa_id(full_name, title))
          `

function papaName(report: FeedbackReport) {
    return report.journey?.papas ? `${report.journey.papas.title || ''} ${report.journey.papas.full_name}`.trim() : ''
}

/** Duty Officers write gifts under Finance: the form has no field of its own for them. */
function hasGiftOrFinance(report: FeedbackReport) {
    return hasContent(report.monetary_gifts) || hasContent(report.finance_expenses)
}

export default function AfterOpReportPage() {
    const [supabase] = useState(() => createClient())
    const { data: currentUser, isPending: userPending, isFetching: userFetching, refetch: refetchUser } = useCurrentUser()
    const userId = currentUser?.id ?? null
    const [reports, setReports] = useState<FeedbackReport[]>([])
    const [loading, setLoading] = useState(true)
    const [loadingMore, setLoadingMore] = useState(false)
    const [hasMore, setHasMore] = useState(false)
    const [loadFailed, setLoadFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
    const [search, setSearch] = useState('')
    const [notesOnly, setNotesOnly] = useState(false)
    const [giftsOnly, setGiftsOnly] = useState(false)
    const [exporting, setExporting] = useState<number | null>(null)

    // One page, newest first. The id settles reports sent in the same moment.
    const readPage = useCallback(async (from: number) => {
        const { data, error } = await (supabase as any)
            .from('do_feedback_forms')
            .select(REPORT_COLUMNS)
            .order('submitted_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, from + PAGE_SIZE - 1)
        if (error) throw error
        return (data || []) as FeedbackReport[]
    }, [supabase])

    useEffect(() => {
        if (!userId) return
        let current = true
        readPage(0).then(page => {
            if (!current) return
            setReports(page)
            setHasMore(page.length === PAGE_SIZE)
            setLoadFailed(false)
        }, err => {
            if (!current) return
            console.error('After-op reports failed to load:', err)
            setLoadFailed(true)
        }).finally(() => { if (current) setLoading(false) })
        return () => { current = false }
    }, [readPage, userId, attempt])

    const loadMore = async () => {
        setLoadingMore(true)
        try {
            const next = await readPage(reports.length)
            // A report submitted meanwhile shifts the pages by one; skip anything already shown.
            setReports(current => {
                const seen = new Set(current.map(r => r.id))
                return [...current, ...next.filter(r => !seen.has(r.id))]
            })
            setHasMore(next.length === PAGE_SIZE)
        } catch (err) {
            notifyError(err, 'Could not load more reports')
        } finally {
            setLoadingMore(false)
        }
    }

    const needle = search.trim().toLowerCase()
    const filtersActive = notesOnly || giftsOnly || needle !== ''
    const matches = useCallback((r: FeedbackReport) => {
        if (notesOnly && !hasContent(r.incidents)) return false
        if (giftsOnly && !hasGiftOrFinance(r)) return false
        if (!needle) return true
        return (r.submitted_by_name || '').toLowerCase().includes(needle) || papaName(r).toLowerCase().includes(needle)
    }, [notesOnly, giftsOnly, needle])
    const visible = useMemo(() => reports.filter(matches), [reports, matches])
    const clearFilters = () => { setSearch(''); setNotesOnly(false); setGiftsOnly(false) }

    const toggle = (id: string) => setExpanded(current => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
    })

    // Every report that matches, not only the ones scrolled to so far.
    const handleExportCSV = async () => {
        if (exporting !== null) return
        setExporting(0)
        try {
            const all = (await loadAllPages(readPage, PAGE_SIZE, setExporting)).filter(matches)
            if (all.length === 0) { toast.info('No reports match these filters, so nothing was exported.'); return }
            await saveReports(all)
            toast.success(`${all.length} report${all.length === 1 ? '' : 's'} exported${filtersActive ? ' (those matching your filters)' : ''}.`)
        } catch (err) {
            notifyError(err, 'The reports could not be exported. Check your connection and try again.')
        } finally {
            setExporting(null)
        }
    }

    const saveReports = (all: FeedbackReport[]) => {
        const headers = ['Date (Lagos)', 'DO Name', 'Papa', 'Origin', 'Destination', 'Rating', 'Wellbeing', 'What Went Well', 'What Didn\'t Go As Plan', 'Team Feedback', 'Finance, Expenses & Gifts', 'Logistics', 'Accommodation', 'Additional Notes / Incidents', 'Monetary Gifts', 'Improvements']
        const rows = all.map(r => [
            formatLagosDateTime(r.submitted_at),
            r.submitted_by_name || '',
            papaName(r),
            r.journey?.origin || '',
            r.journey?.destination || '',
            r.overall_rating?.toString() || '',
            r.principal_wellbeing || '',
            r.what_went_well || '',
            r.what_didnt_go_as_plan || '',
            r.team_feedback || '',
            r.finance_expenses || '',
            r.logistics_notes || '',
            r.accommodation_notes || '',
            r.incidents || '',
            r.monetary_gifts || '',
            r.improvements || '',
        ])
        const csv = [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\n')
        return saveFile(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), `tcnp-post-op-reports-${todayInLagos()}.csv`)
    }

    // Mirrors the do_feedback_forms SELECT policy (own reports OR is_admin():
    // platform admins and Command), so 'All reports visible' and the export
    // only show to people the database returns every report to.
    const userRole = currentUser?.has_admin_access ? 'admin' : currentUser?.role ?? null
    const isUserAdmin = isCommandAuthority(userRole)

    const listReady = Boolean(currentUser) && !loading && !loadFailed

    return (
        <>
            <PageHood
                title="After-op reports"
                description={isUserAdmin ? 'What Duty Officers said after each trip' : 'The reports you have sent'}
                actions={listReady && reports.length > 0 && isUserAdmin && (
                    <Button variant="outline" onClick={() => { void handleExportCSV() }} pending={exporting !== null}>
                        {exporting === null && <Download aria-hidden="true" />}{exporting === null ? 'Export CSV' : `Reading reports… ${exporting}`}
                    </Button>
                )}
            />

            {!currentUser && !userPending ? (
                // Signed in but no profile: it did not load, which is not "no reports".
                <ErrorState className="rounded-xl bg-card" title="We couldn't confirm your access" description="Your profile did not load. Check your connection and try again." onRetry={() => { void refetchUser() }} retrying={userFetching} />
            ) : loading ? (
                <ListSkeleton label="Loading reports" />
            ) : loadFailed ? (
                <ErrorState className="rounded-xl bg-card" title="Reports couldn't load" onRetry={() => { setLoading(true); setAttempt(n => n + 1) }} />
            ) : reports.length === 0 ? (
                <EmptyState
                    className="rounded-xl bg-card"
                    title="No reports yet"
                    description="Duty Officers send their report from My Ops once the trip is over."
                    action={<Button asChild variant="outline"><Link href="/my-operations">Open My Ops</Link></Button>}
                />
            ) : (
                <>
                    <Toolbar>
                        <SearchField label="Search by Duty Officer or Papa name" placeholder="Duty Officer or Papa" value={search} onChange={e => setSearch(e.target.value)} />
                        <label htmlFor="aor-notes-only" className="flex min-h-11 cursor-pointer items-center gap-2.5 text-body font-semibold">
                            <Switch id="aor-notes-only" checked={notesOnly} onCheckedChange={setNotesOnly} />Has notes
                        </label>
                        <label htmlFor="aor-gifts-only" className="flex min-h-11 cursor-pointer items-center gap-2.5 text-body font-semibold">
                            <Switch id="aor-gifts-only" checked={giftsOnly} onCheckedChange={setGiftsOnly} />Finance or gifts
                        </label>
                        <p className="px-2 text-body tabular-nums text-muted-foreground nav:ml-auto nav:px-0" role="status">
                            {filtersActive ? `${visible.length} of ${reports.length} loaded` : `${reports.length} loaded`}
                        </p>
                    </Toolbar>

                    {visible.length === 0 ? (
                        <EmptyState
                            className="rounded-xl bg-card"
                            title="No reports match these filters"
                            description={hasMore ? 'Only the loaded reports are searched. Load more to search older ones.' : undefined}
                            action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
                        />
                    ) : (
                        <Rows aria-label="After-op reports, newest first">
                            {visible.map(report => {
                                const papa = papaName(report) || 'Unknown Papa'
                                const hasNotes = hasContent(report.incidents)
                                const hasGifts = hasGiftOrFinance(report)
                                const isOpen = expanded.has(report.id)
                                const panelId = `aor-${report.id}`

                                return (
                                    <li key={report.id} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                                        <button
                                            type="button"
                                            onClick={() => toggle(report.id)}
                                            aria-expanded={isOpen}
                                            aria-controls={panelId}
                                            className="flex min-h-[60px] w-full items-start gap-3 px-3.5 py-3 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] active:bg-muted nav:px-4"
                                        >
                                            <span className="block min-w-0 flex-1">
                                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                    <span className="min-w-0 break-words text-row">{papa}</span>
                                                    {/* The form asks for notes and incidents in one box, so this cannot say which. */}
                                                    {hasNotes && <Badge variant="secondary">Has notes</Badge>}
                                                    {hasGifts && <Badge variant="secondary">Finance or gifts</Badge>}
                                                </span>
                                                {report.journey && <span className="block break-words text-caption">{report.journey.origin} to {report.journey.destination}</span>}
                                                <span className="block break-words text-caption text-muted-foreground">
                                                    <span className="sr-only">Duty Officer: </span>{report.submitted_by_name}, {formatLagosDateTime(report.submitted_at)}
                                                </span>
                                            </span>
                                            <span className="shrink-0 text-right">
                                                {report.overall_rating
                                                    ? <><span className="sr-only">Rated </span><b className="text-title tabular-nums">{report.overall_rating}</b><span className="text-caption text-muted-foreground"> of 5</span></>
                                                    : <span className="text-caption text-muted-foreground">No rating</span>}
                                            </span>
                                            <ChevronDown className={cn('mt-0.5 h-5 w-5 shrink-0', isOpen && 'rotate-180')} aria-hidden="true" />
                                        </button>
                                        {isOpen && (
                                            <dl id={panelId} className="mx-3.5 mb-3.5 divide-y divide-border rounded-lg bg-muted px-3.5 nav:mx-4">
                                                {[
                                                    { label: 'Papa wellbeing', value: report.principal_wellbeing },
                                                    { label: 'Notes or incidents', value: report.incidents },
                                                    { label: 'What did not go as planned', value: report.what_didnt_go_as_plan },
                                                    { label: 'What went well', value: report.what_went_well },
                                                    { label: 'Needs improving', value: report.improvements },
                                                    { label: 'Finance, expenses and gifts', value: report.finance_expenses },
                                                    { label: 'Monetary gifts', value: report.monetary_gifts },
                                                    { label: 'Team feedback', value: report.team_feedback },
                                                    { label: 'Logistics', value: report.logistics_notes },
                                                    { label: 'Accommodation', value: report.accommodation_notes },
                                                ].filter(f => !!f.value?.trim()).map(field => (
                                                    <div key={field.label} className="py-3 nav:grid nav:grid-cols-[13rem_minmax(0,1fr)] nav:gap-4">
                                                        <dt className="text-body font-bold">{field.label}</dt>
                                                        <dd className="mt-0.5 max-w-prose whitespace-pre-wrap break-words text-body nav:mt-0">{field.value}</dd>
                                                    </div>
                                                ))}
                                            </dl>
                                        )}
                                    </li>
                                )
                            })}
                        </Rows>
                    )}

                    {hasMore && (
                        <div className="flex justify-center">
                            <Button variant="outline" onClick={() => void loadMore()} pending={loadingMore}>Load more</Button>
                        </div>
                    )}
                </>
            )}
        </>
    )
}
