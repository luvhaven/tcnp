'use client'

import { CalendarClock, ClipboardList, ExternalLink, MapPin, Users, Video } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  checkInOpensAt, checkInWindow, formatClock, formatMeetingTime, meetingAudienceLabel, meetingWhere, modeHasOnline,
  myAttendanceLabel, noAttendanceLabel, safeMeetingLink,
  type Meeting,
} from '@/lib/meeting-attendance'

/** One meeting on the officer's list, with Check in, Join and (for organisers) the register. */
export function MeetingCard({ meeting, now, onCheckIn, onJoin, onOpenRegister }: {
  meeting: Meeting
  /** When the list was read. What is shown is as of then; a tap checks the clock again. */
  now: number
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

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="break-words text-base font-semibold leading-snug">{meeting.title}</h3>
            <p className="flex items-center gap-1.5 text-caption text-muted-foreground"><Users className="h-3.5 w-3.5 shrink-0" aria-hidden />{meetingAudienceLabel(meeting)}</p>
          </div>
          {status && (
            <Badge
              variant={meeting.status === 'cancelled' || status === 'Absent' ? 'outline' : mine?.status === 'late' ? 'warning' : mine?.status === 'joined' ? 'info' : mine?.status === 'excused' ? 'secondary' : 'success'}
              className="max-w-[45%] shrink-0 whitespace-normal text-right"
            >
              {status}
            </Badge>
          )}
        </div>

        <div className="space-y-1.5 text-sm">
          <p className="flex items-start gap-2"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span>{formatMeetingTime(meeting.starts_at, meeting.ends_at)}</span></p>
          <p className="flex items-start gap-2">
            {meeting.mode === 'online' ? <Video className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="min-w-0 break-words">{meetingWhere(meeting)}</span>
          </p>
          {meeting.notes && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{meeting.notes}</p>}
        </div>

        {mine?.status === 'joined' && current && (
          <p className="text-caption text-muted-foreground">You tapped Join. Type the meeting code under Check in, or the organiser will confirm you.</p>
        )}

        {current && (takesPart || meeting.can_organise) && (
          <div className="flex flex-wrap gap-2">
            {!checkedIn && (
              <Button type="button" onClick={startCheckIn} className="flex-1 sm:flex-none">Check in</Button>
            )}
            {link && (
              <Button asChild variant={checkedIn ? 'default' : 'outline'} className="flex-1 sm:flex-none">
                <a href={link} target="_blank" rel="noopener noreferrer" onClick={() => onJoin(meeting)}>
                  <ExternalLink aria-hidden />Join meeting
                </a>
              </Button>
            )}
          </div>
        )}
        {current && modeHasOnline(meeting.mode) && !link && (
          <p className="text-caption text-muted-foreground">The meeting link has not been shared yet.</p>
        )}

        {meeting.can_organise && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-caption text-muted-foreground">
              {meeting.status === 'cancelled' || !counts
                ? 'You organise this meeting.'
                : `${arrived} of ${counts.expected} in${counts.joined > 0 ? ` · ${counts.joined} joined online, not confirmed` : ''}${counts.excused > 0 ? ` · ${counts.excused} excused` : ''} · ${counts.absent} ${noAttendanceLabel(meeting.status).toLowerCase()}`}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenRegister(meeting)}><ClipboardList aria-hidden />Open register</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
