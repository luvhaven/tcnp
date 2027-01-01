"use client"

import { CallSignLabel } from '@/components/route/CallSignGlyph'
import type { OpsJourney } from '@/hooks/useMyOperations'
import { cn } from '@/lib/utils'

/**
 * The switcher for officers holding several missions at once. Each one carries
 * the last call sign, drawn and said, and the Papa's name, so a glance answers
 * "which of mine needs me?" without opening each one. A Papa with several
 * journeys has a button for each, so those also say where it goes.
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
    <div role="group" aria-label="Your missions" className="flex flex-col overflow-hidden rounded-xl bg-card text-card-foreground nav:grid nav:grid-cols-2 xl:grid-cols-3">
      {journeys.map(j => {
        const selected = j.id === selectedId
        const waiting = Boolean(currentUserId && j.duty_officers?.find(d => d.user_id === currentUserId)?.status === 'pending')
        return (
          <button
            key={j.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(j.id)}
            className={cn(
              'relative flex min-h-[56px] min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3.5 py-2 text-left',
              'before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden hover:bg-muted/50 focus-visible:outline-offset-[-3px] active:bg-muted',
              selected ? 'bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)] hover:bg-primary-wash' : '[--sf:var(--card)]',
            )}
          >
            <span className="flex min-w-0 flex-[1_1_9rem] flex-col">
              <span className="break-words text-row">{j.papas?.full_name ?? 'Journey'}</span>
              {j.papa_id && (perPapa.get(j.papa_id) ?? 0) > 1 && (
                <span className="break-words text-caption text-muted-foreground">{j.origin} → {j.destination}</span>
              )}
              {waiting && <span className="text-caption font-bold text-warning-text">Answer needed</span>}
            </span>
            <CallSignLabel sign={j.status} width={36} />
          </button>
        )
      })}
    </div>
  )
}
