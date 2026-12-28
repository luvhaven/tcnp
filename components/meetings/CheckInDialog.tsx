'use client'

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/route/PageParts'
import { notifyError } from '@/lib/notify'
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
          <Field label="Meeting code" error={problem}>
            {control => (
              <Input
                {...control}
                value={code}
                onChange={event => { setCode(normaliseCheckInCode(event.target.value)); setProblem(null) }}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={CHECK_IN_CODE_LENGTH + 2}
                placeholder="ABC234"
                className="h-16 text-center text-[1.75rem] font-extrabold tabular-nums tracking-[0.12em] sm:h-16"
              />
            )}
          </Field>

          {hybrid && (
            <div className="space-y-1.5">
              <p className="text-label">Where are you?</p>
              <Segmented<AttendanceChannel | ''> label="Where are you?" value={channel ?? ''} onChange={value => { if (value) setChannel(value) }} className="flex w-full"
                options={CHANNELS.map(option => ({ value: option, label: ATTENDANCE_CHANNEL_LABELS[option] }))} />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={checkIn.isPending}>Cancel</Button>
            <Button type="submit" size="lg" disabled={!ready} pending={checkIn.isPending}>Check in</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
