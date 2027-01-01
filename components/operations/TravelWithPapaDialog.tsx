'use client'

import { useRef, useState } from 'react'
import { DO_TRAVEL_CITIES, normaliseTravelCity } from '@/lib/duty-workflow'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const OTHER = '__other__'

/**
 * A duty officer leaving Eagle Square with the Papa for another city reports
 * it here. The duty stays open: it ends in that city, when the Papa is settled
 * or has boarded his flight after the event.
 */
export function TravelWithPapaDialog({ open, onOpenChange, papaName, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  papaName: string
  /** Resolves true when the travel was recorded. */
  onConfirm: (city: string) => Promise<boolean>
}) {
  const [choice, setChoice] = useState<string>('')
  const [other, setOther] = useState('')
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  const city = choice === OTHER ? normaliseTravelCity(other) : choice || null

  const close = (value: boolean) => {
    if (pending) return
    onOpenChange(value)
    if (!value) { setChoice(''); setOther('') }
  }

  const submit = async () => {
    if (submitting.current || !city) return
    submitting.current = true
    setPending(true)
    try {
      if (await onConfirm(city)) { onOpenChange(false); setChoice(''); setOther('') }
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Travelling with {papaName}?</DialogTitle>
          <DialogDescription>
            Report this when you are leaving Eagle Square with him for another city. Your duty stays open until he is settled there, or has boarded his flight after the event.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="mt-4 space-y-2">
          <legend className="mb-2 text-row">Where are you going with him?</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[...DO_TRAVEL_CITIES, OTHER].map(value => {
              const selected = choice === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={pending}
                  onClick={() => setChoice(value)}
                  className={cn(
                    'flex min-h-14 min-w-0 items-center justify-center rounded-lg px-3 py-2 text-center text-body-lg font-bold disabled:cursor-not-allowed',
                    selected ? 'bg-primary-wash shadow-[inset_0_0_0_2px_hsl(var(--foreground))] [--sf:var(--primary-wash)]' : 'bg-muted hover:bg-accent [--sf:var(--muted)]',
                  )}
                >
                  {value === OTHER ? 'Another city' : value}
                </button>
              )
            })}
          </div>
          {choice === OTHER && (
            <Input
              type="text"
              value={other}
              maxLength={60}
              autoFocus
              disabled={pending}
              onChange={event => setOther(event.target.value)}
              aria-label="City you are travelling to"
              placeholder="City, e.g. Port Harcourt"
              className="mt-1"
            />
          )}
        </fieldset>

        <ul className="mt-4 space-y-1.5 text-body text-muted-foreground">
          <li>Command is told straight away.</li>
          <li>SITREPs pause while you travel. Report as soon as you arrive.</li>
          <li>Broken Arrow stays available throughout.</li>
        </ul>

        <DialogFooter className="mt-5">
          <Button variant="outline" disabled={pending} onClick={() => close(false)}>Not travelling</Button>
          <Button variant="dark" pending={pending} disabled={!city} onClick={() => void submit()}>
            {city ? `Travelling to ${city}` : 'Choose a city'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
