'use client'

import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { ListState } from '@/components/ui/list-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { canUseMeetings } from '@/lib/meetings-access'
import { notifyError } from '@/lib/notify'
import {
  MEETING_SUMMARY_QUERY_KEY, MY_MEETINGS_QUERY_KEY,
  attendancePercentage, attendanceSummaryLine, canOrganiseAnything, fetchMyAttendanceSummary, fetchMyMeetings,
  isCurrentMeeting, meetingRegisterKey, recordMeetingJoin,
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

  const header = (
    <PageHeader
      icon={CalendarCheck}
      title="Meetings"
      description="Check in to your meetings, in the hall or online, and see your attendance."
      actions={canOrganise ? <Button type="button" onClick={() => setCreating(true)}><Plus aria-hidden />New meeting</Button> : undefined}
    />
  )

  if (list.isLoading) {
    return <>{header}<div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div></>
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
        <p className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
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
        <p className="rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">Only the Super Admin can open Meetings for now. Officers cannot see these meetings or check in yet.</p>
      )}

      {summary.data && (
        <Card>
          <CardContent className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium">Your attendance, last {summary.data.days} days</p>
              <p className="text-sm text-muted-foreground">
                {attendanceSummaryLine(summary.data)}
                {summary.data.late > 0 ? ` · ${summary.data.late} late` : ''}
                {summary.data.excused > 0 ? ` · ${summary.data.excused} excused` : ''}
                {summary.data.unconfirmed > 0 ? ` · ${summary.data.unconfirmed} joined online, not confirmed` : ''}
              </p>
            </div>
            {percentage !== null && <p className="shrink-0 text-3xl font-bold tabular-nums">{percentage}%</p>}
          </CardContent>
        </Card>
      )}

      <section className="space-y-3" aria-labelledby="meetings-current">
        <h2 id="meetings-current" className="text-sm font-semibold text-muted-foreground">Now and coming up</h2>
        {current.length === 0
          ? (
            <Card>
              <EmptyState
                icon={CalendarCheck}
                title="No meetings coming up"
                description={canOrganise ? 'Set one up with New meeting.' : 'When a meeting is set up for you it will appear here.'}
              />
            </Card>
          )
          : <div className="grid gap-3 lg:grid-cols-2">{current.map(card)}</div>}
      </section>

      {earlier.length > 0 && (
        <section className="space-y-3" aria-labelledby="meetings-earlier">
          <h2 id="meetings-earlier" className="text-sm font-semibold text-muted-foreground">Earlier (last 60 days)</h2>
          <div className="grid gap-3 lg:grid-cols-2">{earlier.map(card)}</div>
        </section>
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
