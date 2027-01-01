import { memo } from 'react'
import { CallSignGlyph, signToneClass } from '@/components/route/CallSignGlyph'
import { NumberPlate } from '@/components/route/NumberPlate'
import { Cell, ListRow } from '@/components/journeys/GroupedList'
import { plannedTimeOf } from '@/components/journeys/journey-facts'
import type { PanelJourney } from '@/components/journeys/JourneyPanel'
import { routeSign } from '@/lib/route/signs'
import { formatLagosDate } from '@/lib/lagos-date'
import { cn } from '@/lib/utils'

/** Papa, call sign and duty officer, the planned time, and on a wide screen the Cheetah. */
export const JOURNEY_COLUMNS = 'nav:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,0.8fr)] min-[1320px]:grid-cols-[minmax(0,1.45fr)_minmax(0,1.3fr)_minmax(0,0.85fr)_7rem]'
export const JOURNEY_WIDE_ONLY = 'hidden min-[1320px]:block'

/** Drawn again only when its own journey, mark or minute changes: there can be 300 of them. */
export const JourneyListRow = memo(function JourneyListRow({ journey, finished = false, outcome, selected, now, onOpen }: {
  journey: PanelJourney
  finished?: boolean
  /** Said instead of the last call sign: the journey never ran. */
  outcome?: string
  selected: boolean
  /** The present minute, in milliseconds. */
  now: number
  onOpen: (journeyId: string) => void
}) {
  const name = [journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(' ') || 'No Papa'
  const route = `${journey.origin} to ${journey.destination}`
  const officer = journey.assigned_do?.full_name
  const missing = !officer && !finished ? 'No duty officer' : undefined
  const sign = routeSign(journey.status)
  const planned = finished ? null : plannedTimeOf(journey, new Date(now))
  const date = finished ? formatLagosDate(journey.etd ?? journey.created_at) : null
  const quiet = selected ? 'text-foreground' : 'text-muted-foreground'
  const car = journey.cheetahs

  return (
    <ListRow id={`journey-${journey.id}`} grid={JOURNEY_COLUMNS} selected={selected} onOpen={() => onOpen(journey.id)}>
      {/* A phone: the name and the time, then the drawing with its word and the plate. */}
      <span className="block min-w-0 flex-1 nav:hidden">
        <span className="flex items-start justify-between gap-3">
          <Cell selected={selected} title={name} detail={route} missing={missing} />
          <span className="max-w-[45%] shrink-0 text-right">
            {planned
              ? <><span className="block text-title tabular-nums">{planned.time}</span><Cell selected={selected} detail={planned.late ? undefined : planned.detail} missing={planned.late ? planned.detail : undefined} /></>
              : <span className={cn('block text-caption tabular-nums', quiet)}>{date ?? 'No time planned'}</span>}
          </span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <CallSignGlyph sign={journey.status} />
          <span className={cn('min-w-0 flex-1 text-row', !outcome && signToneClass(sign))}>{outcome ?? sign.word}</span>
          <NumberPlate callSign={car?.call_sign} />
        </span>
      </span>

      <Cell className="hidden nav:block" selected={selected} title={name} detail={route} />
      <span className="hidden min-w-0 items-center gap-2.5 nav:flex">
        <CallSignGlyph sign={journey.status} />
        <span className="min-w-0">
          <span className={cn('block break-words text-row', !outcome && signToneClass(sign))}>{outcome ?? sign.word}</span>
          <Cell className="block" selected={selected} detail={officer} missing={missing} />
        </span>
      </span>
      <span className="hidden min-w-0 nav:block">
        {planned
          ? <><span className="block text-title tabular-nums">{planned.time}</span><Cell className="block" selected={selected} detail={planned.late ? undefined : planned.detail} missing={planned.late ? planned.detail : undefined} /></>
          : <span className={cn('block text-caption tabular-nums', quiet)}>{date ?? 'No time planned'}</span>}
      </span>
      <span className={JOURNEY_WIDE_ONLY}>
        {car?.call_sign ? <NumberPlate callSign={car.call_sign} /> : <span className={cn('block break-words text-caption', quiet)}>{car?.registration_number || 'No Cheetah'}</span>}
      </span>
    </ListRow>
  )
})
