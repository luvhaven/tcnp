'use client'

import { useId, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Ban, CheckCheck, Download, Loader2, Lock, Maximize2, Pencil, RefreshCw, Search } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErrorState } from '@/components/ui/error-state'
import { Input } from '@/components/ui/input'
import { ListState } from '@/components/ui/list-state'
import { Skeleton } from '@/components/ui/skeleton'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { notifyError } from '@/lib/notify'
import { saveFile, saveFileError } from '@/lib/save-file'
import { plainUnitOscar } from '@/lib/unit-access'
import { cn, OFFICER_TEAMS, oscarToRole } from '@/lib/utils'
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
  const searchId = useId()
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

  const back = (
    <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
      <ArrowLeft aria-hidden />All meetings
    </Button>
  )

  if (isLoading) return <div className="space-y-4">{back}<Skeleton className="h-40 w-full" /><Skeleton className="h-64 w-full" /></div>
  // Only when there is nothing to show: a failed refresh keeps the register on screen.
  if (!register) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState title="We couldn't load this register" onRetry={() => refetch()} retrying={isFetching} />
      </div>
    )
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

  const tiles: { label: string; value: number }[] = [
    { label: 'Expected', value: counts.expected },
    { label: 'Present', value: counts.present },
    { label: 'Late', value: counts.late },
    { label: 'Joined online', value: counts.joined },
    { label: 'Excused', value: counts.excused },
    { label: noAttendanceLabel(meeting.status), value: counts.absent },
  ]

  return (
    <div className="space-y-4">
      {back}
      {/* Only its line "could not be refreshed and may be out of date". */}
      <ListState query={registerQuery} isEmpty={false} empty={null}>{null}</ListState>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 break-words text-xl font-bold tracking-tight">{meeting.title}</h2>
          {meeting.status === 'closed' && <Badge variant="secondary">Register closed</Badge>}
          {cancelled && <Badge variant="destructive">Cancelled</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">{meetingAudienceLabel(meeting)} · {formatMeetingTime(meeting.starts_at, meeting.ends_at)}</p>
        <p className="break-words text-sm text-muted-foreground">{meetingWhere(meeting)}</p>
      </div>

      {open && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 p-4 text-center sm:p-6">
            <p className="text-sm font-medium text-muted-foreground">Check-in code</p>
            <p className="select-all font-mono text-5xl font-bold tracking-[0.2em] sm:text-7xl" aria-label={`Check-in code ${meeting.check_in_code.split('').join(' ')}`}>
              {meeting.check_in_code}
            </p>
            <p className="max-w-md text-caption text-muted-foreground">
              Read it out or show it at the meeting. Officers type it under Check in, from 30 minutes before the start until an hour after the end.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => setCodeOnScreen(true)}><Maximize2 aria-hidden />Show full screen</Button>
          </CardContent>
        </Card>
      )}

      {!cancelled && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Attendance</h3>
              <Button type="button" variant="outline" size="sm" onClick={() => void refresh()} pending={isFetching && !busy} disabled={busy}>
                {!(isFetching && !busy) && <RefreshCw aria-hidden />}Refresh
              </Button>
            </div>
            <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {tiles.map(tile => (
                <div key={tile.label} className="rounded-lg border bg-card p-2 text-center">
                  <dd className="text-xl font-bold tabular-nums">{tile.value}</dd>
                  <dt className="text-caption leading-tight text-muted-foreground">{tile.label}</dt>
                </div>
              ))}
            </dl>
            {meeting.mode !== 'in_person' && (
              <p className="text-caption text-muted-foreground">
                {ATTENDANCE_CHANNEL_LABELS.in_person}: {channels.in_person} · {ATTENDANCE_CHANNEL_LABELS.online}: {channels.online}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {counts.joined > 0 && (
              <Button type="button" onClick={() => confirmJoined.mutate()} pending={confirmJoined.isPending} disabled={busy}>
                {!confirmJoined.isPending && <CheckCheck aria-hidden />}Confirm all who joined online ({counts.joined})
              </Button>
            )}
            {open && (
              <Button type="button" variant="outline" onClick={closeRegister} pending={close.isPending} disabled={busy}>
                {!close.isPending && <Lock aria-hidden />}Close register
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => void download(register)} pending={downloading}>{!downloading && <Download aria-hidden />}Download CSV</Button>
            {open && <Button type="button" variant="outline" onClick={() => setEditing(true)} disabled={busy}><Pencil aria-hidden />Change details</Button>}
            {open && (
              <Button type="button" variant="ghost" onClick={cancelThisMeeting} pending={cancel.isPending} disabled={busy} className="text-destructive">
                {!cancel.isPending && <Ban aria-hidden />}Cancel meeting
              </Button>
            )}
          </div>

          <div className="space-y-3">
            <div className="relative">
              <label htmlFor={searchId} className="sr-only">Search the register by name</label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id={searchId} value={search} onChange={event => { setSearch(event.target.value); setJustMarked(new Set()) }} placeholder="Search by name" className="pl-9" autoComplete="off" />
            </div>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Show">
              {REGISTER_FILTERS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={filter === option.value}
                  onClick={() => { setFilter(option.value); setJustMarked(new Set()) }}
                  className={cn(
                    'min-h-10 shrink-0 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8',
                    filter === option.value ? 'border-primary bg-primary/10 text-primary' : 'border-input bg-background text-muted-foreground hover:bg-accent',
                  )}
                >
                  {option.value === 'none' ? noAttendanceLabel(meeting.status) : option.label} {filterCounts[option.value]}
                </button>
              ))}
            </div>
            {hybrid && (
              <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Mark officers as attending">
                <span className="text-muted-foreground">Mark present or late as</span>
                {(['in_person', 'online'] as const).map(option => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={markingAs === option}
                    onClick={() => setMarkingAs(option)}
                    className={cn(
                      'min-h-10 rounded-md border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8',
                      markingAs === option ? 'border-primary bg-primary/10 text-primary' : 'border-input bg-background hover:bg-accent',
                    )}
                  >
                    {ATTENDANCE_CHANNEL_LABELS[option]}
                  </button>
                ))}
              </div>
            )}

            {shown.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                {register.officers.length === 0 ? 'Nobody is expected at this meeting yet.' : 'Nobody matches that search or filter.'}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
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
          </div>
        </>
      )}

      {cancelled && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">This meeting was cancelled, so it has no register.</p>}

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
          <p className="py-8 text-center font-mono text-[16vw] font-bold leading-none tracking-[0.12em] sm:py-12 sm:text-[7rem]">{meeting.check_in_code}</p>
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
    <li className="space-y-2 p-3">
      <div className="flex items-center gap-3">
        <Avatar className="h-9 w-9">
          {officer.photo_url ? <AvatarImage src={officer.photo_url} loading="lazy" /> : <AvatarFallback className="text-caption font-semibold text-muted-foreground">{initials(officer.full_name)}</AvatarFallback>}
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-caption text-muted-foreground">
            {[detail, officer.expected ? '' : 'Not on the expected list'].filter(Boolean).join(' · ') || ' '}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="flex items-center gap-1.5">
            {changing && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Saving" />}
            {row
              ? <Badge variant={STATUS_BADGE[row.status]} className="max-w-[9.5rem] truncate">{row.status === 'joined' ? 'Joined online' : attendanceLabel(row)}</Badge>
              : <Badge variant="outline" className="text-muted-foreground">{noAttendanceLabel(meetingStatus)}</Badge>}
          </span>
          {row && row.status !== 'excused' && <span className="text-caption tabular-nums text-muted-foreground">{formatClock(row.checked_in_at)}</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={`Mark ${name}`}>
        {MARKS.map(({ mark, label }) => (
          <Button
            key={mark}
            type="button"
            size="sm"
            variant={row?.status === mark ? 'secondary' : 'outline'}
            aria-pressed={row?.status === mark}
            disabled={disabled}
            onClick={() => onMark(mark)}
            className="flex-1 sm:flex-none"
          >
            {row?.status === 'joined' && mark === 'present' ? 'Confirm' : label}
          </Button>
        ))}
        {row && (
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => onMark('remove')} aria-label={`Clear the entry for ${name}`}>
            Clear
          </Button>
        )}
      </div>
    </li>
  )
}
