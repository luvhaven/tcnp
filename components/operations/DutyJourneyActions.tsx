'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DutyCompletionDialog } from './DutyCompletionDialog'
import { useJourneyStatus } from '@/hooks/useJourneyStatus'
import { dutyCompletionReasons, isSelfArrival, needsReturnEscort } from '@/lib/duty-workflow'
import { useConfirm } from '@/components/providers/ConfirmProvider'

/** The same verified checkpoint flow in the journey management dialog. */
export function DutyJourneyActions({ journey, onChanged }: { journey: { id: string; origin?: string | null; destination: string; assigned_theatre_id?: string | null; journey_type?: string | null; papas: { full_name: string } | null }; onChanged: () => void }) {
  const { status, returnDestination, travel, startReturn, completeJourney, sending, loading } = useJourneyStatus(journey.id, { onChanged })
  const [open, setOpen] = useState(false)
  const confirm = useConfirm()
  // A DO who travelled with the Papa to another city finishes the duty there.
  const reasons = dutyCompletionReasons(journey, returnDestination, travel)
  if (!status || ['completed', 'cancelled'].includes(status)) return null
  return <section className="space-y-3 rounded-lg bg-muted p-4 [--sf:var(--muted)]"><p className="text-body">{isSelfArrival(journey) ? 'Papa is travelling in his own transport. The DO stays with Papa at the Theatre. Duty ends after Papa has left in his own transport.' : 'The DO stays with Papa at the Theatre and through the return escort. This journey ends once Papa is settled at the Nest or has boarded his flight.'}</p>
    {!isSelfArrival(journey) && (needsReturnEscort(journey) && ['chapman', 'dessert'].includes(status) || returnDestination) && <div className="flex flex-wrap gap-2">{(['nest', 'eagle_square'] as const).map(destination => <Button key={destination} variant="outline" disabled={sending || loading || returnDestination === destination} onClick={async () => { if (await confirm({ title: 'Start the return escort?', message: `Confirm Papa has finished on stage and you are staying with him to ${destination === 'nest' ? 'the Nest' : 'Eagle Square'}.`, confirmText: 'Record escort' })) await startReturn(destination) }}>Escort to {destination === 'nest' ? 'Nest' : 'Eagle Square'}</Button>)}</div>}
    <Button variant="dark" disabled={sending || loading || reasons.length === 0} onClick={() => setOpen(true)}>Confirm final duty checkpoint</Button>
    <DutyCompletionDialog key={`${journey.id}:${returnDestination}:${travel?.city ?? ''}`} open={open} onOpenChange={setOpen} papaName={journey.papas?.full_name || 'Papa'} hasPapa reasons={reasons} travel={travel} onConfirm={completeJourney} />
  </section>
}
