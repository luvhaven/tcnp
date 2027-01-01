'use client'

import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { PageHood } from '@/components/route/PageHood'
import { Rows, Section } from '@/components/route/PageParts'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/error-state'
import { ListState } from '@/components/ui/list-state'
import { Skeleton } from '@/components/ui/skeleton'
import { canUseMeetings } from '@/lib/meetings-access'
import { notifyError } from '@/lib/notify'
import {
  MEETING_SUMMARY_QUERY_KEY, MY_MEETINGS_QUERY_KEY,
  attendancePercentage, attendanceSummaryLine, canOrganiseAnything, fetchMyAttendanceSummary, fetchMyMeetings,
  checkInWindow, isCurrentMeeting, meetingRegisterKey, recordMeetingJoin,
  type Meeting,
} from '@/lib/meeting-attendance'
import { CheckInDialog } from '@/components/meetings/CheckInDialog'
import { MeetingCard } from '@/components/meetings/MeetingCard'
import { MeetingFormDialog } from '@/components/meetings/MeetingFormDialog'
import { MeetingRegister } from '@/components/meetings/MeetingRegister'

// Read when the page is opened and after the officer's own actions. Nothing
// here polls, subscribes or re-reads when the window regains focus.
const ON_OPEN_ONLY = { staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false } as const

// The one access rule, asked about an ordinary officer (lib/meetings-access).
const OPEN_TO_EVERYONE = canUseMeetings(null)

export function MeetingsClient() {
  // The open register is in the address, so Back returns to the list and a
  // refresh during check-in stays on the same meeting.
  const registerFor = useSearchParams().get('register')
  const openedHere = useRef(false)
  const openRegister = (meetingId: string) => {
    openedHere.current = true
    window.history.pushState(null, '', `/meetings?register=${encodeURIComponent(meetingId)}`)
  }
  const backToList = () => {
    // Opened from the list: the same step the phone's Back takes. Otherwise
    // (a refresh, a shared link) there is no list behind it to go back to.
    if (openedHere.current) window.history.back()
    else window.history.replaceState(null, '', '/meetings')
    openedHere.current = false
  }
  return (
    <div className="space-y-6">
      {registerFor
        ? <MeetingRegister key={registerFor} meetingId={registerFor} onBack={backToList} />
        : <MeetingList onOpenRegister={openRegister} />}
    </div>
  )
}

function MeetingList({ onOpenRegister }: { onOpenRegister: (meetingId: string) => void }) {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [checkingIn, setCheckingIn] = useState<Meeting | null>(null)

  const list = useQuery({ queryKey: MY_MEETINGS_QUERY_KEY, queryFn: fetchMyMeetings, ...ON_OPEN_ONLY })
  const summary = useQuery({ queryKey: MEETING_SUMMARY_QUERY_KEY, queryFn: fetchMyAttendanceSummary, ...ON_OPEN_ONLY })

  const refreshList = async () => {
    const result = await list.refetch()
    if (result.isError) notifyError(result.error, 'Your meetings could not be refreshed. This is how they were before.')
  }

  const join = useMutation({
    mutationFn: (meeting: Meeting) => recordMeetingJoin(meeting.id),
    // The officer's status may have changed to "joined": read the list once.
    onSuccess: result => { if (result.recorded) void refreshList() },
    onError: error => notifyError(error, 'The meeting link was opened, but your attendance was not recorded. Check in with the meeting code.'),
  })

  const meetings = list.data?.meetings
  // "Now" is the moment the list was read: the page keeps no clock running.
  const now = list.dataUpdatedAt
  const { current, earlier } = useMemo(() => {
    const all = meetings ?? []
    return {
      current: all.filter(meeting => isCurrentMeeting(meeting, now)),
      // Newest first.
      earlier: all.filter(meeting => !isCurrentMeeting(meeting, now)).reverse(),
    }
  }, [meetings, now])

  const organise = list.data?.organise
  const canOrganise = !!organise && canOrganiseAnything(organise)
  const percentage = summary.data ? attendancePercentage(summary.data.attended, summary.data.expected) : null

  // The one orange button: check in to the first meeting that is open for it.
  const checkInFirst = current.find(meeting => checkInWindow(meeting, now) === 'open' && (meeting.expected || meeting.my_attendance !== null)
    && meeting.my_attendance?.status !== 'present' && meeting.my_attendance?.status !== 'late')?.id

  const header = (
    <PageHood
      title="Meetings"
      description={summary.data && percentage !== null ? `${percentage}% attended in the last ${summary.data.days} days` : undefined}
      quick={canOrganise ? <Button type="button" variant="ghost" size="icon" aria-label="New meeting" onClick={() => setCreating(true)}><Plus aria-hidden /></Button> : undefined}
      actions={canOrganise ? <Button type="button" variant="outline" onClick={() => setCreating(true)}><Plus aria-hidden />New meeting</Button> : undefined}
    />
  )

  if (list.isLoading) {
    return <>{header}<div className="space-y-3" aria-busy="true"><Skeleton className="h-6 w-44" /><Skeleton className="h-40 w-full rounded-xl" /><Skeleton className="h-40 w-full rounded-xl" /></div></>
  }
  // Only when nothing was ever read: a failed refresh keeps the list on screen.
  if (list.isError && list.data === undefined) {
    return <>{header}<ErrorState title="We couldn't load your meetings" onRetry={() => list.refetch()} retrying={list.isFetching} /></>
  }
  // The database does not have meetings yet: a calm notice, not an error.
  if (list.data === null || list.data === undefined) {
    return (
      <>
        {header}
        <p className="rounded-lg bg-card p-4 text-body">
          Meetings are not available yet. This page will start working as soon as it is switched on. Nothing else in the app is affected.
        </p>
      </>
    )
  }

  const card = (meeting: Meeting) => (
    <MeetingCard
      key={meeting.id}
      meeting={meeting}
      now={now}
      first={meeting.id === checkInFirst}
      onCheckIn={setCheckingIn}
      onJoin={target => join.mutate(target)}
      onOpenRegister={target => onOpenRegister(target.id)}
    />
  )

  return (
    <>
      {header}
      {/* Only its line "could not be refreshed and may be out of date". */}
      <ListState query={list} isEmpty={false} empty={null}>{null}</ListState>

      {!OPEN_TO_EVERYONE && (
        <p className="px-2 text-body text-muted-foreground nav:px-0">Only the Super Admin can open Meetings for now. Officers cannot see these meetings or check in yet.</p>
      )}

      <Section title="Now and coming up" count={current.length || null}>
        {current.length === 0
          ? <RoadMessage title="No meetings coming up" className="rounded-xl bg-card">{canOrganise ? 'Set one up with New meeting.' : 'When a meeting is set up for you it will appear here.'}</RoadMessage>
          : <Rows>{current.map(card)}</Rows>}
      </Section>

      {summary.data && (
        <Section title="Your attendance">
          <p className="rounded-xl bg-card px-4 py-3.5 text-body">
            <span className="block text-row">Last {summary.data.days} days</span>
            <span className="mt-0.5 block text-muted-foreground">
              {[
                attendanceSummaryLine(summary.data),
                summary.data.late > 0 && `${summary.data.late} late`,
                summary.data.excused > 0 && `${summary.data.excused} excused`,
                summary.data.unconfirmed > 0 && `${summary.data.unconfirmed} joined online, not confirmed`,
              ].filter(Boolean).join(', ')}
            </span>
          </p>
        </Section>
      )}

      {earlier.length > 0 && (
        <Section title="Earlier (last 60 days)">
          <Rows>{earlier.map(card)}</Rows>
        </Section>
      )}

      {creating && organise && (
        <MeetingFormDialog
          organise={organise}
          onClose={() => setCreating(false)}
          onSaved={register => {
            // Straight to the new register, where the code is. No second read.
            queryClient.setQueryData(meetingRegisterKey(register.meeting.id), register)
            setCreating(false)
            onOpenRegister(register.meeting.id)
          }}
        />
      )}

      {checkingIn && (
        <CheckInDialog
          meeting={checkingIn}
          onClose={() => setCheckingIn(null)}
          onCheckedIn={() => { void refreshList(); void summary.refetch() }}
        />
      )}
    </>
  )
}
