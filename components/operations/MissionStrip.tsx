"use client"

import { getCallSignLabel, getCallSignVisual, SEVERITY_SOFT, SEVERITY_SOLID } from '@/lib/constants/call-signs'
import type { OpsJourney } from '@/hooks/useMyOperations'
import { guestName } from '@/lib/music-ministers'
import { cn } from '@/lib/utils'

/**
 * Horizontal, snap-scrolling switcher for officers holding several missions at
 * once. Each chip carries the status colour (severity) and the Papa's name, so
 * a glance answers "which of mine needs me?" without opening each one. A Papa
 * with several journeys has a chip for each, so those also say where it goes.
 */
export default function MissionStrip({
  journeys, selectedId, onSelect, currentUserId,
}: {
  journeys: OpsJourney[]
  /** Marks the missions still waiting for this officer to accept. */
  currentUserId?: string | null
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const perPapa = new Map<string, number>()
  for (const j of journeys) if (j.papa_id) perPapa.set(j.papa_id, (perPapa.get(j.papa_id) ?? 0) + 1)
  return (
    <div
      role="tablist"
      aria-label="Your missions"
      className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
    >
      {journeys.map(j => {
        const selected = j.id === selectedId
        const { severity } = getCallSignVisual(j.status)
        return (
          <button
            key={j.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(j.id)}
            className={cn(
              'flex min-h-12 shrink-0 snap-start items-center gap-2 rounded-full border px-4 text-sm font-semibold',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selected ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary' : 'border-border bg-card text-muted-foreground'
            )}
          >
            <span className={cn('h-2.5 w-2.5 rounded-full', SEVERITY_SOLID[severity])} aria-hidden />
            <span className="flex min-w-0 flex-col items-start leading-tight">
              <span className="max-w-[12rem] truncate">{j.papas ? guestName({ full_name: j.papas.full_name }) : 'Journey'}</span>
              {j.papa_id && (perPapa.get(j.papa_id) ?? 0) > 1 && (
                <span className="max-w-[12rem] truncate text-xs font-medium text-muted-foreground">{j.origin} → {j.destination}</span>
              )}
            </span>
            <span className={cn('rounded-full border px-2 py-0.5 text-xs', SEVERITY_SOFT[severity])}>
              {getCallSignLabel(j.status).replace(/_/g, ' ')}
            </span>
            {currentUserId && j.duty_officers?.find(d => d.user_id === currentUserId)?.status === 'pending' && (
              <span className="rounded-full border border-amber-500/50 bg-amber-400 px-2 py-0.5 text-xs font-semibold text-amber-950">Answer needed</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
