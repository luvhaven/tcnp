'use client'

import { useQuery } from '@tanstack/react-query'
import { Badge } from '@/components/ui/badge'
import { Plane, PlaneTakeoff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { flightBadge, flightSignalFrom, flightSignalKey, shouldAskForFlight, type FlightSignal } from '@/components/tracking/flight-badge'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@/components/ui/tooltip'

const REFRESH_MS = 3 * 60_000

const TONES = {
    live: { Icon: Plane, className: 'border-info/30 bg-info/10 text-info' },
    schedule: { Icon: PlaneTakeoff, className: 'border-border bg-muted text-muted-foreground' },
} as const

export default function FlightStatusBadge({ flightNumber, departureTime, arrivalTime, now }: {
    flightNumber: string | undefined | null
    departureTime?: string | null
    arrivalTime?: string | null
    /** The page's clock, so the wording moves on without a request. */
    now: number
}) {
    const times = { departureTime, arrivalTime }
    // Outside the flight's window an aircraft under this number is another
    // day's flight, so nothing is asked.
    const inWindow = Boolean(flightNumber) && shouldAskForFlight(times, now)

    // Shared per flight number: two badges for one flight make one request, and
    // the last answer stays up while it refreshes. Hidden tabs do not refresh.
    const { data, isFetched } = useQuery({
        queryKey: flightSignalKey(flightNumber),
        enabled: inWindow,
        queryFn: async (): Promise<FlightSignal | null> => {
            const response = await fetch(`/api/flights?callsign=${encodeURIComponent(flightNumber!)}`)
            if (!response.ok) throw new Error(`Flight lookup failed (${response.status})`)
            const body = await response.json()
            return flightSignalFrom(body.states?.[0])
        },
        staleTime: REFRESH_MS - 30_000,
        refetchInterval: REFRESH_MS,
        // A refused lookup (30 a minute) waits for the next turn.
        retry: false,
    })

    if (!flightNumber) return null

    const { tone, label, signal } = flightBadge(times, data ?? null, isFetched, now)
    const { Icon, className } = TONES[tone]

    return (
        <TooltipProvider>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Badge variant="outline" className={cn('mt-1 max-w-full cursor-default whitespace-normal px-2 py-0.5 text-left text-caption', className)}>
                        <Icon className="mr-1 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{label ? `${flightNumber} · ${label}` : flightNumber}</span>
                    </Badge>
                </TooltipTrigger>
                <TooltipContent>
                    <div className="space-y-1 text-caption">
                        {signal ? (
                            <>
                                <p className="font-semibold">Live signal from the aircraft</p>
                                {signal.speedMps !== null && <p>Speed: {Math.round(signal.speedMps * 3.6)} km/h</p>}
                                {signal.altitudeM !== null && <p>Altitude: {Math.round(signal.altitudeM)} m</p>}
                            </>
                        ) : (
                            <p>{label ? 'From the schedule. No live signal from the aircraft.' : 'No flight times on record.'}</p>
                        )}
                    </div>
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}
