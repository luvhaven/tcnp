'use client'

import { useRef, useState } from 'react'
import { completionLabel, completionOutcome, type DOCompletionReason, type DOTravel } from '@/lib/duty-workflow'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/**
 * The final checkpoint. A duty with a Papa ends only on one of the verified
 * checkpoints the journey allows, confirmed by the officer in person. It closes
 * this journey; whether it also ends the Papa's whole operation depends on the
 * checkpoint, so each choice says what follows.
 */
export function DutyCompletionDialog({ open, onOpenChange, papaName, hasPapa, reasons, travel, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  papaName: string
  hasPapa: boolean
  reasons: DOCompletionReason[]
  /** Set when the DO travelled with the Papa to another city. */
  travel?: DOTravel | null
  onConfirm: (reason: DOCompletionReason | null) => Promise<boolean>
}) {
  const [reason, setReason] = useState<DOCompletionReason | ''>('')
  const [verified, setVerified] = useState(false)
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  // One possible checkpoint needs no choosing.
  const chosen = reasons.length === 1 ? reasons[0] : reasons.includes(reason as DOCompletionReason) ? reason as DOCompletionReason : null
  const ready = verified && (!hasPapa || Boolean(chosen))

  const close = (value: boolean) => {
    if (pending) return
    onOpenChange(value)
    if (!value) { setReason(''); setVerified(false) }
  }

  const submit = async () => {
    if (submitting.current || !ready) return
    submitting.current = true
    setPending(true)
    try {
      if (await onConfirm(chosen)) { onOpenChange(false); setReason(''); setVerified(false) }
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Finish this duty?</DialogTitle>
          <DialogDescription>
            {hasPapa
              ? `This closes this journey with ${papaName}. Confirm the final checkpoint you have seen yourself.`
              : 'Confirm that this journey and its assigned work are finished.'}
          </DialogDescription>
        </DialogHeader>

        {hasPapa && (
          <fieldset className="mt-4 space-y-2">
            <legend className="mb-2 text-row">Final checkpoint</legend>
            {reasons.map(value => {
              const selected = chosen === value
              return (
                <label
                  key={value}
                  className={cn(
                    'flex min-h-14 cursor-pointer items-center gap-3 rounded-lg px-3.5 py-2.5 text-body-lg',
                    selected ? 'bg-primary-wash font-bold shadow-[inset_0_0_0_2px_hsl(var(--foreground))] [--sf:var(--primary-wash)]' : 'bg-muted [--sf:var(--muted)]',
                  )}
                >
                  <input
                    type="radio"
                    name="do-completion-reason"
                    value={value}
                    disabled={pending}
                    checked={selected}
                    onChange={() => { setReason(value); setVerified(false) }}
                    className="h-5 w-5 shrink-0 accent-[hsl(var(--foreground))]"
                  />
                  <span>{completionLabel(value, travel)}</span>
                </label>
              )
            })}
            {reasons.length === 0 && (
              <p className="rounded-lg bg-muted p-3.5 text-body">
                After Papa finishes on stage, record the escort to the Nest or Eagle Square first.
              </p>
            )}
            {chosen && (
              <p className="text-body text-muted-foreground" role="status">{completionOutcome(chosen)}</p>
            )}
          </fieldset>
        )}

        <label className={cn('mt-4 flex min-h-14 cursor-pointer items-center gap-3 rounded-lg bg-muted px-3.5 py-2.5 text-body [--sf:var(--muted)]', hasPapa && !chosen && 'text-muted-foreground')}>
          <input
            type="checkbox"
            checked={verified}
            disabled={pending || (hasPapa && !chosen)}
            onChange={event => setVerified(event.target.checked)}
            className="h-5 w-5 shrink-0 accent-[hsl(var(--foreground))]"
          />
          <span>
            {hasPapa
              ? 'I have confirmed this in person and my duty on this journey is complete.'
              : 'I confirm that this journey is complete.'}
          </span>
        </label>

        <DialogFooter className="mt-5">
          <Button variant="outline" disabled={pending} onClick={() => close(false)}>Keep duty active</Button>
          <Button variant="dark" pending={pending} disabled={!ready} onClick={() => void submit()}>Complete duty</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
