'use client'

import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { notifyError } from '@/lib/notify'
import { cn } from '@/lib/utils'
import {
  ATTENDANCE_CHANNEL_LABELS, CHECK_IN_CODE_LENGTH,
  checkInToMeeting, isCompleteCheckInCode, normaliseCheckInCode, wrongCodeMessage,
  type AttendanceChannel, type Meeting,
} from '@/lib/meeting-attendance'

const CHANNELS: AttendanceChannel[] = ['in_person', 'online']

/** The officer types the code the organiser reads out. Hybrid meetings also ask where they are. */
export function CheckInDialog({ meeting, onClose, onCheckedIn }: {
  meeting: Meeting
  onClose: () => void
  /** Called after a successful check-in, so the list can be read again. */
  onCheckedIn: () => void
}) {
  const codeId = useId()
  const errorId = useId()
  const [code, setCode] = useState('')
  const [channel, setChannel] = useState<AttendanceChannel | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const hybrid = meeting.mode === 'hybrid'

  const checkIn = useMutation({
    mutationFn: () => checkInToMeeting(meeting.id, code, hybrid ? channel : null),
    onSuccess: result => {
      if (!result.ok) {
        setProblem(wrongCodeMessage(result.attempts_left))
        setCode('')
        return
      }
      toast.success(result.already ? 'You were already checked in' : 'You are checked in', {
        description: result.status === 'late' ? 'You are marked late because the meeting had already started.' : meeting.title,
      })
      onCheckedIn()
      onClose()
    },
    onError: error => { setProblem(notifyError(error, 'You could not be checked in. Please try again.')) },
  })

  const ready = isCompleteCheckInCode(code) && (!hybrid || channel !== null)

  return (
    <Dialog open onOpenChange={open => { if (!open && !checkIn.isPending) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Check in</DialogTitle>
          <DialogDescription>{meeting.title}. Type the {CHECK_IN_CODE_LENGTH}-character code the organiser gives out at the meeting.</DialogDescription>
        </DialogHeader>
        <form
          className="mt-4 space-y-4"
          onSubmit={event => { event.preventDefault(); if (ready && !checkIn.isPending) { setProblem(null); checkIn.mutate() } }}
        >
          <div className="space-y-2">
            <Label htmlFor={codeId}>Meeting code</Label>
            <Input
              id={codeId}
              value={code}
              onChange={event => { setCode(normaliseCheckInCode(event.target.value)); setProblem(null) }}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={CHECK_IN_CODE_LENGTH + 2}
              placeholder="ABC234"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? errorId : undefined}
              className="h-14 text-center font-mono text-2xl tracking-[0.3em] sm:h-14 sm:text-2xl"
            />
          </div>

          {hybrid && (
            <fieldset className="space-y-2">
              <legend className="text-label">Where are you?</legend>
              <div className="grid grid-cols-2 gap-2">
                {CHANNELS.map(option => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={channel === option}
                    onClick={() => setChannel(option)}
                    className={cn(
                      'min-h-11 rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      channel === option ? 'border-primary bg-primary/10 text-primary' : 'border-input bg-background hover:bg-accent',
                    )}
                  >
                    {ATTENDANCE_CHANNEL_LABELS[option]}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {problem && <p id={errorId} role="alert" className="text-sm text-destructive dark:text-red-400">{problem}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={checkIn.isPending}>Cancel</Button>
            <Button type="submit" disabled={!ready} pending={checkIn.isPending}>Check in</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
