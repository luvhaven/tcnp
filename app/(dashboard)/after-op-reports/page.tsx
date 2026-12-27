'use client'

import { toast } from 'sonner'
import { saveFile } from '@/lib/save-file'
import { useCallback, useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { ClipboardList, Star, Download, User, Calendar, MapPin, Gift, ChevronDown, Search, StickyNote } from 'lucide-react'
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

function RatingStars({ rating }: { rating: number | null }) {
    if (!rating) return <span className="text-caption text-muted-foreground">No rating</span>
    return (
        <span className="flex items-center gap-0.5" role="img" aria-label={`Rated ${rating} out of 5`}>
            {[1, 2, 3, 4, 5].map(s => (
                <Star key={s} aria-hidden="true" className={cn('h-3 w-3', s <= rating ? 'text-warning fill-warning' : 'text-muted-foreground')} />
            ))}
            <span className="text-caption ml-1 text-muted-foreground" aria-hidden="true">{rating}/5</span>
        </span>
    )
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

    return (
        <div className="space-y-6 animate-fade-in">
            <PageHeader
                icon={ClipboardList}
                title="After-Op Reports"
                description={isUserAdmin ? 'What Duty Officers reported after each trip.' : 'The post-op reports you have sent.'}
                actions={reports.length > 0 && isUserAdmin && (
                    <Button variant="outline" onClick={() => { void handleExportCSV() }} pending={exporting !== null}>
                        {exporting === null && <Download aria-hidden="true" />}{exporting === null ? 'Export CSV' : `Reading reports… ${exporting}`}
                    </Button>
                )}
            />

            {!currentUser && !userPending ? (
                // Signed in but no profile: it did not load, which is not "no reports".
                <ErrorState title="We couldn't confirm your access" description="Your profile did not load. Check your connection and try again." onRetry={() => { void refetchUser() }} retrying={userFetching} />
            ) : loading ? (
                <div className="space-y-3" role="status" aria-label="Loading reports">
                    {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
                </div>
            ) : loadFailed ? (
                <ErrorState title="Reports couldn't load" onRetry={() => { setLoading(true); setAttempt(n => n + 1) }} />
            ) : reports.length === 0 ? (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                        <ClipboardList className="h-12 w-12 text-muted-foreground/30 mb-4" aria-hidden="true" />
                        <h2 className="font-semibold mb-1">No reports yet</h2>
                        <p className="text-sm text-muted-foreground">Duty Officers send their post-op report from My Operations once the trip is over.</p>
                        <Button asChild variant="outline" className="mt-4"><Link href="/my-operations">Open My Operations</Link></Button>
                    </CardContent>
                </Card>
            ) : (
                <div className="space-y-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                        <div className="relative min-w-0 sm:w-[300px]">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                            <Input
                                type="search"
                                value={search}
                                onChange={e => setSearch(e.target.value)}
                                placeholder="Search Duty Officer or Papa"
                                aria-label="Search by Duty Officer or Papa name"
                                className="pl-9"
                            />
                        </div>
                        <div className="flex min-h-9 items-center gap-2">
                            <Switch id="aor-notes-only" checked={notesOnly} onCheckedChange={setNotesOnly} />
                            <Label htmlFor="aor-notes-only" className="cursor-pointer text-sm">Has notes</Label>
                        </div>
                        <div className="flex min-h-9 items-center gap-2">
                            <Switch id="aor-gifts-only" checked={giftsOnly} onCheckedChange={setGiftsOnly} />
                            <Label htmlFor="aor-gifts-only" className="cursor-pointer text-sm">Finance or gifts</Label>
                        </div>
                        <p className="text-sm text-muted-foreground sm:ml-auto" role="status">
                            {filtersActive ? `${visible.length} of ${reports.length} loaded` : `${reports.length} loaded`}
                        </p>
                    </div>

                    {visible.length === 0 ? (
                        <EmptyState
                            icon={Search}
                            title="No reports match these filters"
                            description={hasMore ? 'Only the loaded reports are searched. Load more to search older ones.' : undefined}
                            action={<Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button>}
                            className="rounded-xl border py-10"
                        />
                    ) : visible.map(report => {
                        const papa = papaName(report) || 'Unknown Papa'
                        const hasNotes = hasContent(report.incidents)
                        const hasGifts = hasGiftOrFinance(report)
                        const isOpen = expanded.has(report.id)
                        const panelId = `aor-${report.id}`

                        return (
                            <Card key={report.id} className="border-border/50">
                                <button
                                    type="button"
                                    onClick={() => toggle(report.id)}
                                    aria-expanded={isOpen}
                                    aria-controls={panelId}
                                    className="flex w-full items-start justify-between gap-3 rounded-xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                    <span className="block min-w-0 flex-1 space-y-1">
                                        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                                            <span className="min-w-0 break-words">{papa}</span>
                                            {/* The form asks for notes and incidents in one box, so this cannot say which. */}
                                            {hasNotes && (
                                                <Badge variant="outline" className="gap-1">
                                                    <StickyNote className="h-3 w-3" aria-hidden="true" />Has notes
                                                </Badge>
                                            )}
                                            {hasGifts && (
                                                <Badge variant="outline" className="gap-1 border-warning/30 bg-warning/10 text-warning">
                                                    <Gift className="h-3 w-3" aria-hidden="true" />Finance or gifts
                                                </Badge>
                                            )}
                                        </span>
                                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                            <span className="flex items-center gap-1 text-caption text-muted-foreground">
                                                <User className="h-3 w-3" aria-hidden="true" /><span className="sr-only">Duty Officer: </span>{report.submitted_by_name}
                                            </span>
                                            <span className="flex items-center gap-1 text-caption text-muted-foreground">
                                                <Calendar className="h-3 w-3" aria-hidden="true" />{formatLagosDateTime(report.submitted_at)}
                                            </span>
                                            {report.journey && (
                                                <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
                                                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{report.journey.origin} → {report.journey.destination}</span>
                                                </span>
                                            )}
                                            <RatingStars rating={report.overall_rating} />
                                        </span>
                                    </span>
                                    <ChevronDown className={cn('mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-180')} aria-hidden="true" />
                                </button>
                                {isOpen && (
                                    <CardContent id={panelId} className="pt-0 space-y-2">
                                        <div className="grid gap-2 text-caption">
                                            {[
                                                { label: 'Papa wellbeing', value: report.principal_wellbeing },
                                                { label: 'What Went Well', value: report.what_went_well },
                                                { label: 'What Didn\'t Go As Plan', value: report.what_didnt_go_as_plan },
                                                { label: 'Team Feedback', value: report.team_feedback },
                                                { label: 'Finance, expenses and gifts', value: report.finance_expenses, highlight: hasContent(report.finance_expenses), icon: Gift },
                                                { label: 'Logistics', value: report.logistics_notes },
                                                { label: 'Accommodation', value: report.accommodation_notes },
                                                { label: 'Additional notes or incidents', value: report.incidents, highlight: hasNotes, icon: StickyNote },
                                                { label: 'Monetary Gifts', value: report.monetary_gifts, highlight: true, icon: Gift },
                                                { label: 'Required Improvements', value: report.improvements },
                                            ].filter(f => !!f.value?.trim()).map(field => (
                                                <div key={field.label} className={cn('rounded-md px-3 py-2', field.highlight ? 'bg-warning/10 border border-warning/20' : 'bg-muted/30 border border-border/30')}>
                                                    <p className="mb-0.5 flex items-center gap-1 text-caption font-semibold uppercase tracking-wider text-muted-foreground">
                                                        {field.icon && <field.icon className="h-3 w-3" aria-hidden="true" />}
                                                        {field.label}
                                                    </p>
                                                    <p className="whitespace-pre-wrap break-words text-foreground leading-snug">{field.value}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </CardContent>
                                )}
                            </Card>
                        )
                    })}

                    {hasMore && (
                        <div className="flex justify-center pt-2">
                            <Button variant="outline" onClick={() => void loadMore()} pending={loadingMore}>
                                Load more
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
