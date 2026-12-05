'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DutyCompletionDialog } from './DutyCompletionDialog'
import { useJourneyStatus } from '@/hooks/useJourneyStatus'
import { dutyCompletionReasons } from '@/lib/duty-workflow'

/** The same verified checkpoint flow in the journey management dialog. */
export function DutyJourneyActions({ journey, onChanged }: { journey: { id: string; origin?: string | null; destination: string; assigned_theatre_id?: string | null; journey_type?: string | null; papas: { full_name: string } | null }; onChanged: () => void }) {
  const { status, returnDestination, completeJourney, sending, loading } = useJourneyStatus(journey.id, { onChanged })
  const [open, setOpen] = useState(false)
  const reasons = dutyCompletionReasons(journey, returnDestination)
  if (!status || ['completed', 'cancelled'].includes(status)) return null
  return <section className="space-y-3 rounded-xl border p-4"><p className="text-sm text-muted-foreground">This journey is one leg of Papa&apos;s stay. The DO stays with Papa until he arrives at {journey.destination || 'the destination'}, then completes it. Papa&apos;s next move is its own journey.</p>
    <Button disabled={sending || loading || reasons.length === 0} onClick={() => setOpen(true)}>Complete journey</Button>
    <DutyCompletionDialog key={`${journey.id}:${returnDestination}`} open={open} onOpenChange={setOpen} papaName={journey.papas?.full_name || 'Papa'} hasPapa reasons={reasons} onConfirm={completeJourney} />
  </section>
}
