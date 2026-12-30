'use client'

import { Clock } from 'lucide-react'
import { useNow } from '@/hooks/useNow'
import { isPreDeparture } from '@/lib/duty-workflow'
import { journeyTime } from '@/lib/journey-time'
import { cn } from '@/lib/utils'

/**
 * A live journey's ETD and ETA. The countdown is on the one still to come: the
 * departure until it leaves, then the arrival. A planned journey past its time
 * says "late by". The clock is read here, so only this line is drawn again.
 */
export function JourneyTimes({ journey }: { journey: { status: string; etd: string | null; eta: string | null } }) {
  const now = useNow(30_000)
  const waiting = isPreDeparture(journey.status)
  const etd = journeyTime(journey.etd, now, waiting)
  const eta = journeyTime(journey.eta, now, false)
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground">
      <Clock className="mt-1 h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-wrap gap-x-3 tabular-nums">
        {etd ? (
          <span>
            ETD <span className="font-semibold text-foreground">{etd.when}</span>
            {waiting && etd.countdown && <span className={cn(etd.late && 'font-semibold text-warning')}> {etd.countdown}</span>}
          </span>
        ) : <span>No ETD</span>}
        {eta && (
          <span>
            ETA <span className="font-semibold text-foreground">{eta.when}</span>
            {!waiting && eta.countdown && ` ${eta.countdown}`}
          </span>
        )}
      </span>
    </span>
  )
}
