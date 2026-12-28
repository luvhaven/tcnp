'use client'

import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ChevronLeft, Download, Loader2, Maximize2, RefreshCw } from 'lucide-react'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { HoodTabs } from '@/components/route/HoodTabs'
import { PageHood } from '@/components/route/PageHood'
import { SearchField, Segmented } from '@/components/route/PageParts'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/error-state'
import { ListState } from '@/components/ui/list-state'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { notifyError } from '@/lib/notify'
import { saveFile, saveFileError } from '@/lib/save-file'
import { plainUnitOscar } from '@/lib/unit-access'
import { OFFICER_TEAMS, oscarToRole } from '@/lib/utils'
import {
  ATTENDANCE_CHANNEL_LABELS, NO_ORGANISE_OPTIONS, REGISTER_FILTERS,
  attendanceLabel, cancelMeeting, closeMeeting, confirmMeetingJoined, fetchMeetingRegister, filterRegister, formatClock,
  formatMeetingTime, markMeetingAttendance, meetingAudienceLabel, meetingRegisterKey, meetingWhere, noAttendanceLabel,
  registerFileName, registerFilterCounts, registerToCsv, withPendingMarks,
  type AttendanceChannel, type AttendanceMark, type AttendanceStatus, type MeetingRegister as Register, type PendingMark,
  type RegisterFilter, type RegisterOfficer,
} from '@/lib/meeting-attendance'
import { MeetingFormDialog } from '@/components/meetings/MeetingFormDialog'

const teamLabel = (team: string | null) => OFFICER_TEAMS.find(entry => entry.value === team)?.label ?? ''
const unitLabel = (oscar: string | null) => plainUnitOscar(oscar, oscarToRole) ?? ''

const STATUS_BADGE: Record<AttendanceStatus, 'success' | 'warning' | 'info' | 'secondary'> = {
  present: 'success', late: 'warning', joined: 'info', excused: 'secondary',
}

const MARKS: { mark: Exclude<AttendanceMark, 'remove'>; label: string }[] = [
  { mark: 'present', label: 'Present' },
  { mark: 'late', label: 'Late' },
  { mark: 'excused', label: 'Excused' },
]

function initials(name: string | null): string {
  return (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || '?'
}

function downloadCsv(register: Register) {
  // The byte-order mark makes Excel read accented names correctly.
  const blob = new Blob(['﻿', registerToCsv(register, { teamLabel, unitLabel })], { type: 'text/csv;charset=utf-8' })
  // In the phone app a browser download goes nowhere; this hands the file over.
  return saveFile(blob, registerFileName(register.meeting))
}

/** The organiser's view of one meeting: the code, the counts and the register. */
export function MeetingRegister({ meetingId, onBack }: { meetingId: string; onBack: () => void }) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<RegisterFilter>('all')
  const [markingAs, setMarkingAs] = useState<AttendanceChannel>('in_person')
  const [editing, setEditing] = useState(false)
  const [codeOnScreen, setCodeOnScreen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  // Marks on their way to the database, by officer. Shown at once.
  const [pendingMarks, setPendingMarks] = useState<Record<string, PendingMark>>({})
  // Officers marked since the filter was chosen: they keep their place.
  const [justMarked, setJustMarked] = useState<ReadonlySet<string>>(new Set())
  const markQueue = useRef<Promise<unknown>>(Promise.resolve())

  // Read when opened and when the organiser taps Refresh. No polling.
  const registerQuery = useQuery({
    queryKey: meetingRegisterKey(meetingId),
    queryFn: () => fetchMeetingRegister(meetingId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })
  const { data: saved, isLoading, isFetching, refetch } = registerQuery

  const accept = (next: Register) => queryClient.setQueryData(meetingRegisterKey(meetingId), next)

  const register = useMemo(() => saved && withPendingMarks(saved, pendingMarks), [saved, pendingMarks])

  // One tap locks one row, not the whole hall. Marks are saved one after
  // another, because each answer is the whole register: an older answer must
  // never replace a newer one.
  const mark = (officer: RegisterOfficer, as: AttendanceMark, channel: AttendanceChannel | null) => {
    if (pendingMarks[officer.user_id]) return
    setPendingMarks(marks => ({ ...marks, [officer.user_id]: { mark: as, channel, at: new Date().toISOString() } }))
    setJustMarked(held => new Set(held).add(officer.user_id))
    markQueue.current = markQueue.current.then(async () => {
      try {
        // A refresh still on its way was worked out before this mark.
        await queryClient.cancelQueries({ queryKey: meetingRegisterKey(meetingId) })
        accept(await markMeetingAttendance(meetingId, officer.user_id, as, channel))
      } catch (error) {
        notifyError(error, `${officer.full_name || 'That officer'} could not be marked. Please try again.`)
      } finally {
        setPendingMarks(({ [officer.user_id]: _done, ...rest }) => rest)
      }
    })
  }

  const refresh = async () => {
    const result = await refetch()
    if (result.isError) notifyError(result.error, 'The register could not be refreshed. This is how it was before.')
  }

  const download = async (current: Register) => {
    if (downloading) return
    setDownloading(true)
    try { await downloadCsv(current) } catch (error) { toast.error(saveFileError(error)) } finally { setDownloading(false) }
  }

  const confirmJoined = useMutation({
    mutationFn: () => confirmMeetingJoined(meetingId),
    onSuccess: next => {
      accept(next)
      const confirmed = next.confirmed ?? 0
      toast.success(confirmed === 0 ? 'Nobody was waiting to be confirmed' : `${confirmed} ${confirmed === 1 ? 'officer' : 'officers'} confirmed`)
    },
    onError: error => notifyError(error, 'The officers who joined online could not be confirmed. Please try again.'),
  })

  const close = useMutation({
    mutationFn: () => closeMeeting(meetingId),
    onSuccess: next => { accept(next); toast.success('Register closed', { description: 'Check-in has ended. You can still correct a mistake.' }) },
    onError: error => notifyError(error, 'The register could not be closed. Please try again.'),
  })

  const cancel = useMutation({
    mutationFn: () => cancelMeeting(meetingId),
    onSuccess: next => { accept(next); toast.success('Meeting cancelled') },
    onError: error => notifyError(error, 'The meeting could not be cancelled. Please try again.'),
  })

  const officers = register?.officers
  const shown = useMemo(() => filterRegister(officers ?? [], filter, search, justMarked), [officers, filter, search, justMarked])
  const filterCounts = useMemo(() => registerFilterCounts(officers ?? []), [officers])
  const channels = useMemo(() => {
    const totals = { in_person: 0, online: 0 }
    for (const officer of officers ?? []) {
      const row = officer.attendance
      if (row?.channel && (row.status === 'present' || row.status === 'late')) totals[row.channel]++
    }
    return totals
  }, [officers])

  const back = <Button type="button" variant="ghost" size="icon" onClick={onBack} aria-label="All meetings"><ChevronLeft aria-hidden /></Button>

  if (isLoading) return <><PageHood title="Register" leading={back} /><div className="space-y-4" aria-busy="true"><Skeleton className="h-40 w-full rounded-xl" /><Skeleton className="h-64 w-full rounded-xl" /></div></>
  // Only when there is nothing to show: a failed refresh keeps the register on screen.
  if (!register) {
    return <><PageHood title="Register" leading={back} /><ErrorState title="We couldn't load this register" onRetry={() => refetch()} retrying={isFetching} /></>
  }

  const { meeting, counts } = register
  const open = meeting.status === 'scheduled'
  const cancelled = meeting.status === 'cancelled'
  const hybrid = meeting.mode === 'hybrid'
  const deciding = confirmJoined.isPending || close.isPending || cancel.isPending
  const busy = deciding || Object.keys(pendingMarks).length > 0

  const closeRegister = async () => {
    if (!await confirm({
      title: 'Close the register?',
      message: `Check-in ends for everyone. ${counts.absent} ${counts.absent === 1 ? 'officer' : 'officers'} with no entry will count as absent.${counts.joined > 0 ? ` ${counts.joined} joined online and ${counts.joined === 1 ? 'has' : 'have'} not been confirmed.` : ''} You can still correct a mistake afterwards.`,
      confirmText: 'Close register',
    })) return
    close.mutate()
  }

  const cancelThisMeeting = async () => {
    if (!await confirm({
      title: 'Cancel this meeting?',
      message: 'Officers will see it as cancelled and nobody can check in. This cannot be undone.',
      confirmText: 'Cancel meeting',
      cancelText: 'Keep meeting',
      variant: 'destructive',
    })) return
    cancel.mutate()
  }

  const arrived = counts.present + counts.late

  return (
    <div className="space-y-5">
      <PageHood
        title={meeting.title}
        leading={back}
        badge={cancelled ? 'Cancelled' : meeting.status === 'closed' ? 'Register closed' : undefined}
        description={cancelled ? meetingAudienceLabel(meeting) : `${arrived} of ${counts.expected} in, ${meetingAudienceLabel(meeting)}`}
      />
      {/* Only its line "could not be refreshed and may be out of date". */}
      <ListState query={registerQuery} isEmpty={false} empty={null}>{null}</ListState>

      <p className="break-words px-2 text-body nav:px-0">
        <span className="block font-semibold">{formatMeetingTime(meeting.starts_at, meeting.ends_at)}</span>
        <span className="mt-0.5 block text-muted-foreground">{meetingWhere(meeting)}</span>
      </p>

      {open && (
        <section aria-label="Check-in code" className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl bg-card p-4 nav:px-6 nav:py-5">
          <div>
            <p className="text-label">Check-in code</p>
            <p className="mt-1 select-all text-[2.75rem] font-extrabold leading-[3.25rem] tracking-[0.08em] nav:text-[4rem] nav:leading-[4.5rem]" aria-label={`Check-in code ${meeting.check_in_code.split('').join(' ')}`}>
              {meeting.check_in_code}
            </p>
          </div>
          <p className="max-w-md flex-[1_1_14rem] text-body text-muted-foreground">
            Read it out or show it at the meeting. Officers type it under Check in, from 30 minutes before the start until an hour after the end.
          </p>
          <Button type="button" variant="outline" onClick={() => setCodeOnScreen(true)}><Maximize2 aria-hidden />Show full screen</Button>
        </section>
      )}

      {!cancelled && (
        <>
          <div className="flex flex-wrap gap-2">
            {counts.joined > 0 && (
              <Button type="button" onClick={() => confirmJoined.mutate()} pending={confirmJoined.isPending} disabled={busy} className="h-auto min-h-11 whitespace-normal py-2">
                Confirm all who joined online ({counts.joined})
              </Button>
            )}
            {open && <Button type="button" variant="dark" onClick={closeRegister} pending={close.isPending} disabled={busy}>Close register</Button>}
            {open && <Button type="button" variant="outline" onClick={() => setEditing(true)} disabled={busy}>Change details</Button>}
            <Button type="button" variant="outline" onClick={() => void download(register)} pending={downloading}>{!downloading && <Download aria-hidden />}Download CSV</Button>
            {open && <Button type="button" variant="ghost" onClick={cancelThisMeeting} pending={cancel.isPending} disabled={busy}>Cancel meeting</Button>}
          </div>

          <section className="space-y-3" aria-labelledby="register-attendance">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 nav:px-0">
              <h2 id="register-attendance" className="text-title-sm font-extrabold">Attendance</h2>
              <Button type="button" variant="outline" size="sm" onClick={() => void refresh()} pending={isFetching && !busy} disabled={busy}>
                {!(isFetching && !busy) && <RefreshCw aria-hidden />}Refresh
              </Button>
              {meeting.mode !== 'in_person' && (
                <p className="w-full text-caption text-muted-foreground">
                  {ATTENDANCE_CHANNEL_LABELS.in_person} {channels.in_person}, {ATTENDANCE_CHANNEL_LABELS.online.toLowerCase()} {channels.online}
                </p>
              )}
            </div>
            <Tabs value={filter} onValueChange={value => { setFilter(value as RegisterFilter); setJustMarked(new Set()) }}>
              <HoodTabs flush label="Show" items={REGISTER_FILTERS.map(option => ({ value: option.value, label: option.value === 'none' ? noAttendanceLabel(meeting.status) : option.label, count: filterCounts[option.value] }))} />
              <TabsContent value={filter} className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <SearchField label="Search the register by name" value={search} onChange={event => { setSearch(event.target.value); setJustMarked(new Set()) }} placeholder="A name" autoComplete="off" />
                  {hybrid && (
                    <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="text-body text-muted-foreground">Mark present or late as</span>
                      <Segmented<AttendanceChannel> label="Mark officers as attending" value={markingAs} onChange={setMarkingAs} className="[&>button]:flex-auto [&>button]:whitespace-nowrap"
                        options={(['in_person', 'online'] as const).map(option => ({ value: option, label: ATTENDANCE_CHANNEL_LABELS[option] }))} />
                    </div>
                  )}
                </div>

                {shown.length === 0 ? (
                  <RoadMessage title={register.officers.length === 0 ? 'Nobody is expected at this meeting yet' : 'Nobody matches that search or filter'} className="rounded-xl bg-card" />
                ) : (
                  <ul role="list" className="divide-y overflow-hidden rounded-xl bg-card">
                    {shown.map(officer => (
                      <RegisterRow
                        key={officer.user_id}
                        officer={officer}
                        meetingStatus={meeting.status}
                        disabled={deciding || officer.user_id in pendingMarks}
                        changing={officer.user_id in pendingMarks}
                        // Someone who tapped Join is online, whatever the switch above says.
                        onMark={as => mark(officer, as, hybrid && (as === 'present' || as === 'late')
                          ? (officer.attendance?.status === 'joined' ? 'online' : markingAs)
                          : null)}
                      />
                    ))}
                  </ul>
                )}
              </TabsContent>
            </Tabs>
          </section>
        </>
      )}

      {cancelled && <RoadMessage state="cancelled" title="This meeting was cancelled" className="rounded-xl bg-card">It has no register.</RoadMessage>}

      {editing && (
        <MeetingFormDialog
          organise={NO_ORGANISE_OPTIONS}
          meeting={meeting}
          onClose={() => setEditing(false)}
          onSaved={next => { accept(next); setEditing(false) }}
        />
      )}

      <Dialog open={codeOnScreen} onOpenChange={setCodeOnScreen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{meeting.title}</DialogTitle>
            <DialogDescription>Open Meetings in the app, tap Check in and type this code.</DialogDescription>
          </DialogHeader>
          <p className="py-8 text-center text-[17vw] font-extrabold leading-none tracking-[0.06em] sm:py-12 sm:text-[7rem]">{meeting.check_in_code}</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function RegisterRow({ officer, meetingStatus, disabled, changing, onMark }: {
  officer: RegisterOfficer
  meetingStatus: 'scheduled' | 'closed' | 'cancelled'
  disabled: boolean
  changing: boolean
  onMark: (mark: AttendanceMark) => void
}) {
  const row = officer.attendance
  const name = officer.full_name || 'Unnamed officer'
  const detail = [teamLabel(officer.team), unitLabel(officer.oscar)].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3.5 py-3">
      <div className="flex min-w-0 flex-[1_1_17rem] items-center gap-3">
        <Avatar>
          {officer.photo_url ? <AvatarImage src={officer.photo_url} loading="lazy" /> : <AvatarFallback>{initials(officer.full_name)}</AvatarFallback>}
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="break-words text-row">{name}</p>
          <p className="break-words text-caption text-muted-foreground">
            {[detail, officer.expected ? '' : 'Not on the expected list'].filter(Boolean).join(', ') || ' '}
          </p>
        </div>
        <div className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="flex items-center gap-1.5">
            {changing && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />}
            {row
              ? <Badge variant={STATUS_BADGE[row.status]} className="whitespace-normal">{row.status === 'joined' ? 'Joined online' : attendanceLabel(row)}</Badge>
              : <span className="text-caption text-muted-foreground">{noAttendanceLabel(meetingStatus)}</span>}
          </span>
          {row && row.status !== 'excused' && <span className="text-caption tabular-nums text-muted-foreground">{formatClock(row.checked_in_at)}</span>}
        </div>
      </div>
      {/* One width on desktop, with or without Clear, so the marks and the status stand in columns. */}
      <div className="flex w-full flex-wrap gap-1.5 nav:w-[19.5rem] nav:gap-2" role="group" aria-label={`Mark ${name}`}>
        {MARKS.map(({ mark, label }) => (
          <Button
            key={mark}
            type="button"
            size="sm"
            variant={row?.status === mark ? 'dark' : 'outline'}
            aria-pressed={row?.status === mark}
            disabled={disabled}
            onClick={() => onMark(mark)}
            className="flex-1 px-2 nav:flex-none nav:px-3"
          >
            {row?.status === 'joined' && mark === 'present' ? 'Confirm' : label}
          </Button>
        ))}
        {row && (
          <Button type="button" size="sm" variant="ghost" className="px-2 nav:px-3" disabled={disabled} onClick={() => onMark('remove')} aria-label={`Clear the entry for ${name}`}>
            Clear
          </Button>
        )}
      </div>
    </li>
  )
}
