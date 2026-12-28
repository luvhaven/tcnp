'use client'

import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  checkInOpensAt, checkInWindow, formatClock, formatMeetingTime, meetingAudienceLabel, meetingWhere, modeHasOnline,
  myAttendanceLabel, noAttendanceLabel, safeMeetingLink,
  type Meeting,
} from '@/lib/meeting-attendance'

/** One meeting on the officer's list, with Check in, Join and (for organisers) the register. */
export function MeetingCard({ meeting, now, first = false, onCheckIn, onJoin, onOpenRegister }: {
  meeting: Meeting
  /** When the list was read. What is shown is as of then; a tap checks the clock again. */
  now: number
  /** The first meeting open for check-in: its button is the orange one. */
  first?: boolean
  onCheckIn: (meeting: Meeting) => void
  /** Records the Join tap. The link itself is opened by the button. */
  onJoin: (meeting: Meeting) => void
  onOpenRegister: (meeting: Meeting) => void
}) {
  const state = checkInWindow(meeting, now)
  const current = state === 'not_open' || state === 'open'
  const mine = meeting.my_attendance
  const checkedIn = mine?.status === 'present' || mine?.status === 'late'
  const status = myAttendanceLabel(meeting, now)
  const link = modeHasOnline(meeting.mode) ? safeMeetingLink(meeting.join_url) : null
  const counts = meeting.counts
  const arrived = counts ? counts.present + counts.late : 0
  const takesPart = meeting.expected || mine !== null

  // Decided at the moment of the tap, so a page left open does not go stale.
  const startCheckIn = () => {
    const atTap = checkInWindow(meeting)
    if (atTap === 'not_open') {
      toast.info(`Check-in opens at ${formatClock(checkInOpensAt(meeting))}`, { description: '30 minutes before the meeting starts.' })
      return
    }
    if (atTap === 'ended') {
      toast.info('Check-in has ended', { description: 'Ask the organiser to mark you present.' })
      return
    }
    onCheckIn(meeting)
  }

  const register = counts && meeting.status !== 'cancelled'
    ? [`${arrived} of ${counts.expected} in`, counts.joined > 0 && `${counts.joined} joined online, not confirmed`, counts.excused > 0 && `${counts.excused} excused`, `${counts.absent} ${noAttendanceLabel(meeting.status).toLowerCase()}`].filter(Boolean).join(', ')
    : 'You organise this meeting.'

  return (
    <li className="relative p-4 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border first:before:hidden">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 flex-[1_1_12rem] break-words text-title-sm font-extrabold">{meeting.title}</h3>
        {status && (
          <Badge
            variant={meeting.status === 'cancelled' || status === 'Absent' ? 'outline' : mine?.status === 'late' ? 'warning' : mine?.status === 'joined' ? 'info' : mine?.status === 'excused' ? 'secondary' : 'success'}
            className="whitespace-normal"
          >
            {status}
          </Badge>
        )}
      </div>
      <p className="mt-1 text-body font-semibold">{formatMeetingTime(meeting.starts_at, meeting.ends_at)}</p>
      <p className="mt-0.5 break-words text-body">{meetingWhere(meeting)}</p>
      <p className="mt-0.5 break-words text-caption text-muted-foreground">{meetingAudienceLabel(meeting)}</p>
      {meeting.notes && <p className="mt-2 max-w-prose whitespace-pre-line break-words text-body text-muted-foreground">{meeting.notes}</p>}

      {mine?.status === 'joined' && current && (
        <p className="mt-2 text-caption text-muted-foreground">You tapped Join. Type the meeting code under Check in, or the organiser will confirm you.</p>
      )}
      {current && modeHasOnline(meeting.mode) && !link && (
        <p className="mt-2 text-caption text-muted-foreground">The meeting link has not been shared yet.</p>
      )}

      {current && (takesPart || meeting.can_organise) && (!checkedIn || link) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!checkedIn && (
            <Button type="button" variant={first ? 'default' : state === 'open' ? 'dark' : 'outline'} size={first ? 'lg' : 'default'} onClick={startCheckIn} className="flex-1 sm:flex-none">Check in</Button>
          )}
          {link && (
            <Button asChild variant={checkedIn ? 'dark' : 'outline'} size={first ? 'lg' : 'default'} className="flex-1 sm:flex-none">
              <a href={link} target="_blank" rel="noopener noreferrer" onClick={() => onJoin(meeting)}>
                <ExternalLink aria-hidden />Join meeting
              </a>
            </Button>
          )}
        </div>
      )}

      {meeting.can_organise && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="min-w-0 flex-[1_1_12rem] text-caption text-muted-foreground">{register}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenRegister(meeting)} aria-label={`Open register for ${meeting.title}`}>Open register</Button>
        </div>
      )}
    </li>
  )
}
