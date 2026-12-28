'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { AlertTriangle, ChevronRight, Clock, UserPlus } from 'lucide-react'
import { RouteLink } from '@/components/route/ActionSign'
import { CallSignGlyph, CallSignLabel } from '@/components/route/CallSignGlyph'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { NumberPlate } from '@/components/route/NumberPlate'
import { Row, Rows, Section } from '@/components/route/PageParts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { departureWords } from '@/lib/departure-words'
import { formatLagosTime } from '@/lib/lagos-date'
import type { CircuitJourney } from '@/lib/route/circuit'
import { roadFor, STOP_NAMES } from '@/lib/route/road'
import { routeSign } from '@/lib/route/signs'

type AlertJourney = {
    id: string
    status: string
    etd: string | null
    eta: string | null
    papas: {
        full_name: string
        title: string
    } | null
    cheetahs: {
        call_sign: string
    } | null
    programs?: { status: string | null } | null
    origin?: string | null
    destination?: string | null
    journey_type?: string | null
    assigned_theatre_id?: string | null
    assigned_duty_officer_id?: string | null
    assigned_do_id?: string | null
    do_return_destination?: string | null
    assigned_do?: { full_name: string | null } | null
    journey_duty_officers?: { status: string | null }[] | null
}
export type LiveJourney = AlertJourney

type JourneyAlert = { journey: AlertJourney; type: 'departure' | 'arrival'; at: number }

const NOT_LEFT_YET = ['planned', 'planning', 'scheduled']
// On the road to somewhere. Chapman is standing at the Theatre gate, and Broken
// Arrow has its own alarm. ('active' is an old status nothing sets any more.)
const ON_THE_ROAD = ['first_course', 'cocktail', 'dessert', 'active']
const SOON_MS = 60 * 60 * 1000
/** A journey still planned a day after its time was never closed; it is not leaving. */
const LATE_FOR_MS = 24 * 60 * 60 * 1000

/**
 * What Command should look at within the hour: departures due, arrivals due, and
 * first of all the journeys that should have left and have not.
 */
export function journeyAlerts(journeys: readonly AlertJourney[], now: number): JourneyAlert[] {
    const alerts: JourneyAlert[] = []
    for (const journey of journeys) {
        if (['completed', 'archived'].includes(journey.programs?.status ?? '')) continue
        if (NOT_LEFT_YET.includes(journey.status)) {
            const at = Date.parse(journey.etd ?? '')
            if (at - now < SOON_MS && now - at < LATE_FOR_MS) alerts.push({ journey, type: 'departure', at })
        } else if (ON_THE_ROAD.includes(journey.status)) {
            const at = Date.parse(journey.eta ?? '')
            if (at > now && at - now < SOON_MS) alerts.push({ journey, type: 'arrival', at })
        }
    }
    // Every late departure is earlier than anything still to come, longest late first.
    return alerts.sort((a, b) => a.at - b.at)
}

/** "12m 05s", "Late by 12 min", "Late by 2 h 05 min". */
export function alertCountdown(at: number, now: number): string {
    if (at > now) {
        const seconds = Math.floor((at - now) / 1000)
        return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
    }
    const minutes = Math.floor((now - at) / 60_000)
    if (minutes < 1) return 'Now'
    return minutes < 60 ? `Late by ${minutes} min` : `Late by ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

const inOpenProgramme = (journey: AlertJourney) => !['completed', 'archived'].includes(journey.programs?.status ?? '')
const isBroken = (journey: AlertJourney) => journey.status === 'broken_arrow'
/** How far ahead a journey that has not started is worth a place on the picture. */
const TODAY_MS = 12 * 60 * 60 * 1000

/** What the picture of the operation shows: everything under way, and what leaves in the next hours. */
export function journeysOnTheRoad(journeys: readonly AlertJourney[], now: number): AlertJourney[] {
    return journeys.filter(journey => {
        if (!inOpenProgramme(journey)) return false
        if (!NOT_LEFT_YET.includes(journey.status)) return true
        const at = Date.parse(journey.etd ?? '')
        return at - now < TODAY_MS && now - at < LATE_FOR_MS
    })
}

/** The rule of the Ops Monitor: an officer who declined does not count. */
const hasDutyOfficer = (journey: AlertJourney) => {
    const team = journey.journey_duty_officers ?? []
    return team.length > 0
        ? team.some(officer => officer.status !== 'rejected')
        : Boolean(journey.assigned_duty_officer_id || journey.assigned_do_id)
}

/** Journeys under way, or leaving within the next hours, with nobody to escort them, the earliest first. */
export function withoutDutyOfficer(journeys: readonly AlertJourney[], now: number): AlertJourney[] {
    return journeysOnTheRoad(journeys, now)
        .filter(journey => !hasDutyOfficer(journey) && !isBroken(journey))
        // Only a journey already under way can be here without a time, and it cannot wait.
        .sort((a, b) => (Date.parse(a.etd ?? '') || 0) - (Date.parse(b.etd ?? '') || 0))
}

const sentence = (words: string) => words.replace(/^(is|has) /, '').replace(/^./, letter => letter.toUpperCase())

/** Who is due within the hour, and who is on the road past his planned time. */
export function plannedArrivals(journeys: readonly AlertJourney[], now: number): { journey: AlertJourney; at: number }[] {
    return journeys.flatMap(journey => {
        const at = Date.parse(journey.eta ?? '')
        if (Number.isNaN(at) || !inOpenProgramme(journey) || at - now >= SOON_MS || now - at >= LATE_FOR_MS) return []
        if (ON_THE_ROAD.includes(journey.status)) return [{ journey, at }]
        // Not started and already past his arrival: that is a late departure, not an arrival.
        return NOT_LEFT_YET.includes(journey.status) && at > now ? [{ journey, at }] : []
    }).sort((a, b) => a.at - b.at)
}

const papaOf = (journey: AlertJourney) => [journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(' ') || 'A Papa'
// There is no per-journey page: the Journeys list scrolls to and highlights the journey named in ?highlight=.
export const journeyHref = (journey: AlertJourney) => `/journeys?highlight=${journey.id}`
const roadOf = (journey: AlertJourney) => roadFor(journey)

/** The live journeys as the Circuit draws them. */
export function circuitJourneys(journeys: readonly AlertJourney[], now: number): CircuitJourney[] {
    return journeysOnTheRoad(journeys, now).map(journey => {
        const names = (journey.papas?.full_name ?? '').trim().split(/\s+/).filter(Boolean)
        const last = names[names.length - 1] ?? 'Papa'
        return {
            id: journey.id,
            papa: papaOf(journey),
            shortName: last,
            initials: ((names.length > 1 ? names[0][0] + last[0] : last.slice(0, 2)) || '?').toUpperCase(),
            // An old status nothing sets any more: he is on the road, that is all it says.
            status: journey.status === 'active' ? 'cocktail' : journey.status,
            road: roadOf(journey),
            href: journeyHref(journey),
        }
    })
}

/** "5 moving, 1 at the Theatre, 2 not started". */
export function roadCounts(journeys: readonly AlertJourney[], now: number) {
    const shown = journeysOnTheRoad(journeys, now)
    return {
        moving: shown.filter(journey => ON_THE_ROAD.includes(journey.status)).length,
        theatre: shown.filter(journey => journey.status === 'chapman').length,
        planned: shown.filter(journey => NOT_LEFT_YET.includes(journey.status)).length,
        broken: shown.filter(isBroken).length,
    }
}

/**
 * Every journey under way or still to start, for Command's home page: one read
 * when the page opens, then one a minute while it is on screen. Null until the
 * first answer. `refreshKey` changes when the officer taps Refresh.
 */
export function useLiveJourneys({ enabled, refreshKey = 0 }: { enabled: boolean; refreshKey?: number }) {
    const [journeys, setJourneys] = useState<AlertJourney[] | null>(null)
    const [failed, setFailed] = useState(false)
    const [checkedAt, setCheckedAt] = useState(() => Date.now())
    const supabase = createClient()

    useEffect(() => {
        if (!enabled) return
        let cancelled = false
        const fetchJourneys = async () => {
            // Nobody is looking: the next check is when the page is.
            if (document.visibilityState !== 'visible') return
            const { data, error } = await supabase
                .from('journeys')
                .select(`
                    id, status, 
                    etd, eta,
                    origin, destination, journey_type, assigned_theatre_id, do_return_destination,
                    assigned_duty_officer_id, assigned_do_id,
                    papas!journeys_papa_id_fkey(full_name, title),
                    cheetahs(call_sign),
                    assigned_do:users!journeys_assigned_duty_officer_id_fkey(full_name),
                    journey_duty_officers(status),
                    programs:programs!program_id(status)
                `)
                .in('status', ['planned', 'planning', 'scheduled', 'first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow', 'active'])
                // A deleted journey must never raise a departure/arrival alert.
                .or('is_deleted.is.null,is_deleted.eq.false')
            if (cancelled) return
            // The last answer stays, with a line that says it could not be checked.
            setFailed(Boolean(error))
            if (!error) setJourneys((data ?? []) as unknown as AlertJourney[])
            setCheckedAt(Date.now())
        }

        void fetchJourneys()
        const interval = setInterval(() => void fetchJourneys(), 60000) // Re-check every minute
        const onVisible = () => { void fetchJourneys() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            cancelled = true
            clearInterval(interval)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [supabase, refreshKey, enabled])

    return { journeys, failed, checkedAt }
}

/** The clock of one list, so a countdown draws that list again and not the page. */
function useClock(checkedAt: number, everyMs: number | null) {
    const [now, setNow] = useState(checkedAt)
    useEffect(() => {
        if (everyMs === null) return
        const tick = () => setNow(Date.now())
        tick()
        const timer = setInterval(tick, everyMs)
        return () => clearInterval(timer)
    }, [everyMs, checkedAt])
    return Math.max(now, checkedAt)
}

export function JourneysNotChecked() {
    return (
        <p role="status" className="flex items-start gap-2.5 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
            <Clock className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
            Departures and arrivals due could not be checked. Trying again every minute.
        </p>
    )
}

const ICON = 'h-6 w-6 shrink-0'
const END = <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" />
/** On a busy morning the list is longer than the rest of the page: the first ones, then a button for all. */
const FIRST_ROWS = 6

/** A journey that leaves within the hour, or should have left. */
function DepartureRow({ journey, at, now }: { journey: AlertJourney; at: number; now: number }) {
    const late = at <= now
    return (
        <Row
            href={journeyHref(journey)}
            leading={<Clock className={late ? `${ICON} text-warning-text` : ICON} aria-hidden="true" />}
            title={late ? `${papaOf(journey)} has not left yet` : `${papaOf(journey)} leaves soon`}
            detail={<span className="tabular-nums">
                {late ? 'Should have left at' : 'Leaves at'} {formatLagosTime(at)}, {late ? <span className="font-bold text-warning-text">{alertCountdown(at, now).toLowerCase()}</span> : `in ${alertCountdown(at, now)}`}
                <span className="block">{journey.cheetahs?.call_sign || 'No Cheetah yet'}</span>
            </span>}
            trailing={END}
        />
    )
}

/**
 * What waits for Command, the longest late first: journeys that should have
 * left, journeys that leave with no duty officer, open incidents, and what
 * leaves within the hour. `inHood` is already asked for in the hood; `orange`
 * gives the first journey without an officer the screen's one orange button.
 */
export function AlsoNeedsYou({ journeys, checkedAt, incidents, inHood, orange, children }: {
    journeys: readonly LiveJourney[]
    checkedAt: number
    incidents: number
    inHood?: string | null
    orange?: boolean
    /** Rows of the page's own, first in the list. */
    children?: React.ReactNode
}) {
    const due = useMemo(() => journeyAlerts(journeys, checkedAt).filter(alert => alert.type === 'departure'), [journeys, checkedAt])
    const now = useClock(checkedAt, due.length > 0 ? 1000 : null)
    const [all, setAll] = useState(false)
    const missing = withoutDutyOfficer(journeys, checkedAt)
    const listed = new Set(missing.map(journey => journey.id))
    const departures = due.filter(alert => !listed.has(alert.journey.id) || alert.at <= now)
    const waiting = [
        ...missing.filter(journey => journey.id !== inHood).map(journey => ({ kind: 'officer' as const, journey, at: Date.parse(journey.etd ?? '') || 0 })),
        ...departures.map(({ journey, at }) => ({ kind: 'departure' as const, journey, at })),
    ].sort((a, b) => a.at - b.at)
    if (!children && waiting.length === 0 && incidents === 0) return null
    const shown = all ? waiting : waiting.slice(0, FIRST_ROWS)
    const orangeId = orange ? shown.find(row => row.kind === 'officer')?.journey.id : undefined

    return (
        <Section
            title="Also needs you"
            actions={waiting.length > FIRST_ROWS && (
                <Button variant="ghost" className="-my-1.5 px-2" aria-expanded={all} onClick={() => setAll(open => !open)}>{all ? 'Show fewer' : `Show all ${waiting.length}`}</Button>
            )}
        >
            <Rows>
                {children}
                {shown.map(({ kind, journey, at }) => kind === 'officer' ? (
                    <li key={`officer-${journey.id}`} className="relative flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                        <UserPlus className={ICON} aria-hidden="true" />
                        <span className="min-w-0 flex-[1_1_9rem]">
                            <span className="block break-words text-row">{papaOf(journey)} has no duty officer</span>
                            <span className="block text-caption tabular-nums text-muted-foreground">{sentence(departureWords(journey, now))}, {journey.origin} to {journey.destination}</span>
                        </span>
                        <Button asChild variant={journey.id === orangeId ? 'default' : 'outline'}>
                            <RouteLink href={journeyHref(journey)} aria-label={`Assign a duty officer to ${papaOf(journey)}`}>Assign</RouteLink>
                        </Button>
                    </li>
                ) : <DepartureRow key={`leaves-${journey.id}`} journey={journey} at={at} now={now} />)}
                {incidents > 0 && (
                    <Row
                        href="/incidents"
                        leading={<AlertTriangle className={ICON} aria-hidden="true" />}
                        title={incidents === 1 ? '1 open incident' : `${incidents} open incidents`}
                        detail="Not resolved or closed yet"
                        trailing={END}
                    />
                )}
            </Rows>
        </Section>
    )
}

/** "the Nest", "Eagle Square", "Harbour Hall". */
const inWords = (place: { stop: string | null; name: string } | null | undefined) =>
    !place ? null : place.name === STOP_NAMES.nest ? 'the Nest' : place.name === STOP_NAMES.theatre ? 'the Theatre' : place.name

/** Who arrives within the hour: a list on a phone, a table where there is room. */
export function PlannedArrivals({ journeys, checkedAt, canOpenMonitor }: { journeys: readonly LiveJourney[] | null; checkedAt: number; canOpenMonitor: boolean }) {
    const now = useClock(checkedAt, journeys?.length ? 30_000 : null)
    const arrivals = plannedArrivals(journeys ?? [], now)
    const when = (at: number) => (at < now - 60_000 ? alertCountdown(at, now) : null)
    const HEAD = 'px-2.5 py-2.5 text-left text-caption font-normal text-muted-foreground first:pl-4 last:pr-4'
    const CELL = 'px-2.5 py-3 align-middle first:pl-4 last:pr-4'

    return (
        <Section
            title={<>Planned arrivals<span className="hidden nav:inline">, next hour</span></>}
            actions={canOpenMonitor && <RouteLink href="/operations-monitor" className="-my-1.5 inline-flex min-h-11 items-center text-row text-primary-text">Open Ops Monitor</RouteLink>}
        >
            {!journeys ? (
                <div role="status" className="space-y-2"><Skeleton className="h-[60px] w-full rounded-xl" /><Skeleton className="h-[60px] w-full rounded-xl" /><span className="sr-only">Loading arrivals</span></div>
            ) : arrivals.length === 0 ? (
                <Card className="p-0"><RoadMessage title="Nobody is due in the next hour">Arrivals show here once their planned time is near.</RoadMessage></Card>
            ) : (
                <>
                    <Rows className="nav:hidden">
                        {arrivals.map(({ journey, at }) => (
                            <Row
                                key={journey.id}
                                href={journeyHref(journey)}
                                leading={<span className="w-[3.75rem] shrink-0 text-title tabular-nums tracking-[-0.02em]">{formatLagosTime(at)}</span>}
                                title={papaOf(journey)}
                                detail={<>
                                    {routeSign(journey.status).word}, to {inWords(roadOf(journey).to) ?? journey.destination}
                                    {when(at) && <span className="block font-bold text-warning-text">{when(at)}</span>}
                                    {!hasDutyOfficer(journey) && <span className="block font-bold text-warning-text">No duty officer</span>}
                                </>}
                                trailing={<CallSignGlyph sign={journey.status} />}
                            />
                        ))}
                    </Rows>
                    <div className="hidden overflow-x-auto rounded-xl bg-card text-card-foreground [--sf:var(--card)] nav:block">
                        <table className="w-full border-collapse text-body">
                            <thead>
                                <tr><th scope="col" className={HEAD}>Arrives</th><th scope="col" className={HEAD}>Papa and duty officer</th><th scope="col" className={HEAD}>Going to</th><th scope="col" className={HEAD}>Last call sign</th><th scope="col" className={HEAD}>Cheetah</th></tr>
                            </thead>
                            <tbody>
                                {arrivals.map(({ journey, at }) => {
                                    const road = roadOf(journey)
                                    return (
                                        <tr key={journey.id} className="border-t border-border hover:bg-muted/50">
                                            <td className={CELL}>
                                                <span className="block text-title tabular-nums tracking-[-0.02em]">{formatLagosTime(at)}</span>
                                                {when(at) && <span className="block text-caption font-bold text-warning-text">{when(at)}</span>}
                                            </td>
                                            <td className={`${CELL} relative`}>
                                                <RouteLink href={journeyHref(journey)} className="block break-words text-row after:absolute after:inset-0">{papaOf(journey)}</RouteLink>
                                                {!hasDutyOfficer(journey)
                                                    ? <span className="block text-caption font-bold text-warning-text">No duty officer</span>
                                                    : journey.assigned_do?.full_name && <span className="block break-words text-caption text-muted-foreground">{journey.assigned_do.full_name}</span>}
                                            </td>
                                            <td className={CELL}>
                                                <span className="block break-words text-row">{road.to?.name ?? journey.destination}</span>
                                                {road.from && <span className="block break-words text-caption text-muted-foreground">from {inWords(road.from)}</span>}
                                            </td>
                                            <td className={CELL}><CallSignLabel sign={journey.status} meaning /></td>
                                            <td className={CELL}>{journey.cheetahs?.call_sign ? <NumberPlate callSign={journey.cheetahs.call_sign} /> : <span className="text-caption text-muted-foreground">No Cheetah yet</span>}</td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </Section>
    )
}
