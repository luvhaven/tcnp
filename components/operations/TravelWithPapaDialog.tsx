'use client'

import { useRef, useState } from 'react'
import { Plane } from 'lucide-react'
import { DO_TRAVEL_CITIES, normaliseTravelCity } from '@/lib/duty-workflow'
import { guestText, isMusicMinisters } from '@/lib/music-ministers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
  const isGroup = isMusicMinisters(papaName)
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
            {guestText('Report this when you are leaving Eagle Square with him for another city. Your duty stays open until he is settled there, or has boarded his flight after the event.', isGroup)}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="mt-4 space-y-2">
          <legend className="mb-2 text-sm font-medium">{guestText('Where are you going with him?', isGroup)}</legend>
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
                    'flex min-h-12 items-center justify-center rounded-xl border px-3 text-base font-semibold',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                    selected ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary' : 'border-border bg-card text-foreground hover:bg-muted',
                  )}
                >
                  {value === OTHER ? 'Another city' : value}
                </button>
              )
            })}
          </div>
          {choice === OTHER && (
            <input
              type="text"
              value={other}
              maxLength={60}
              autoFocus
              disabled={pending}
              onChange={event => setOther(event.target.value)}
              aria-label="City you are travelling to"
              placeholder="City, e.g. Port Harcourt"
              className="mt-1 min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base"
            />
          )}
        </fieldset>

        <ul className="mt-4 space-y-1.5 rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">
          <li>Command is told straight away.</li>
          <li>SITREPs pause while you travel. Report as soon as you arrive.</li>
          <li>Broken Arrow stays available throughout.</li>
        </ul>

        <DialogFooter className="mt-5">
          <Button variant="outline" disabled={pending} onClick={() => close(false)}>Not travelling</Button>
          <Button pending={pending} disabled={!city} onClick={() => void submit()}>
            <Plane className="h-4 w-4" aria-hidden />
            {city ? `Travelling to ${city}` : 'Choose a city'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
