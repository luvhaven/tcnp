'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import Link from 'next/link'
import { Plane, MapPin, Clock, AlertCircle, ArrowRight } from 'lucide-react'
import { formatLagosTime } from '@/lib/lagos-date'
import { motion, AnimatePresence } from 'framer-motion'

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
}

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

/** `refreshKey` changes when the officer taps Refresh. */
export function JourneyAlerts({ refreshKey = 0 }: { refreshKey?: number }) {
    const [journeys, setJourneys] = useState<AlertJourney[]>([])
    const [failed, setFailed] = useState(false)
    const [now, setNow] = useState(() => Date.now())
    const supabase = createClient()

    useEffect(() => {
        let cancelled = false
        const fetchJourneys = async () => {
            // Nobody is looking: the next check is when the page is.
            if (document.visibilityState !== 'visible') return
            const { data, error } = await supabase
                .from('journeys')
                .select(`
                    id, status, 
                    etd, eta,
                    papas!journeys_papa_id_fkey(full_name, title),
                    cheetahs(call_sign),
                    programs:programs!program_id(status)
                `)
                .in('status', ['planned', 'planning', 'scheduled', 'first_course', 'cocktail', 'dessert', 'active'])
                // A deleted journey must never raise a departure/arrival alert.
                .or('is_deleted.is.null,is_deleted.eq.false')
            if (cancelled) return
            // The last answer stays, with a line that says it could not be checked.
            setFailed(Boolean(error))
            if (!error) setJourneys((data ?? []) as unknown as AlertJourney[])
            setNow(Date.now())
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
    }, [supabase, refreshKey])

    const alerts = journeyAlerts(journeys, now)

    // Local countdown timer
    useEffect(() => {
        if (alerts.length === 0) return
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
    }, [alerts.length])

    const notChecked = failed && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
            Departures and arrivals due could not be checked. Trying again every minute.
        </p>
    )
    if (alerts.length === 0) return notChecked || null

    return (
        <div className="mb-8 space-y-4">
            {notChecked}
            <AnimatePresence>
                {alerts.map((alert) => {
                    const late = alert.at <= now
                    const what = alert.type === 'arrival' ? 'Arrival due' : late ? 'Departure late' : 'Departure due'
                    return (
                    <motion.div
                        key={`${alert.journey.id}-${alert.type}`}
                        initial={{ opacity: 0, y: -20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{ duration: 0.4, type: 'spring' }}
                    >
                        {/* There is no per-journey page: the Journeys list scrolls
                            to and highlights the journey named in ?highlight=. */}
                        <Link
                            href={`/journeys?highlight=${alert.journey.id}`}
                            aria-label={`${what}: ${[alert.journey.papas?.title, alert.journey.papas?.full_name].filter(Boolean).join(' ') || 'journey'}. Open in Journeys`}
                            className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                        <Card className={`
                            border-l-4 overflow-hidden relative shadow-md hover:shadow-lg transition-shadow
                            ${alert.type === 'departure' ? 'border-l-warning bg-warning/5' : 'border-l-success bg-success/5'}
                        `}
                        >
                            <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
                                <div className="flex items-center gap-4">
                                    <div className={`
                                        p-3 rounded-full flex items-center justify-center
                                        ${alert.type === 'departure' ? 'bg-warning/10 text-warning' : 'bg-success/10 text-success'}
                                    `}>
                                        {alert.type === 'departure' ? <Plane className="h-6 w-6 transform -rotate-45" aria-hidden="true" /> : <MapPin className="h-6 w-6" aria-hidden="true" />}
                                    </div>

                                    <div>
                                        <div className="flex items-center gap-2 mb-1">
                                            <Badge variant="outline" className="font-bold bg-background/80 backdrop-blur-sm">
                                                {what}
                                            </Badge>
                                            <span className="text-caption font-medium text-muted-foreground">
                                                {alert.journey.cheetahs?.call_sign || 'No Cheetah yet'}
                                            </span>
                                        </div>
                                        <h3 className="text-lg font-bold text-foreground">
                                            {alert.journey.papas?.title} {alert.journey.papas?.full_name}
                                        </h3>
                                        <p className="text-sm text-muted-foreground flex items-center gap-1">
                                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                            {late ? 'Should have left at' : 'Expected at'} {formatLagosTime(alert.at)}
                                        </p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-6">
                                    <div className="text-right">
                                        <p className="text-caption font-semibold text-muted-foreground uppercase tracking-wider mb-0.5">{late ? 'Not left yet' : 'Time remaining'}</p>
                                        <div className={`font-black tabular-nums tracking-tight ${late ? 'text-2xl' : 'text-4xl'}
                                            ${alert.at - now < 300_000 ? 'text-destructive' : 'text-primary'}
                                        `}>
                                            {alertCountdown(alert.at, now)}
                                        </div>
                                    </div>
                                    {/* Decorative: the whole card is the link. */}
                                    <span className="hidden h-9 w-9 items-center justify-center md:flex" aria-hidden="true">
                                        <ArrowRight className="h-5 w-5 text-muted-foreground" />
                                    </span>
                                </div>
                            </CardContent>
                        </Card>
                        </Link>
                    </motion.div>
                    )
                })}
            </AnimatePresence>
        </div>
    )
}
