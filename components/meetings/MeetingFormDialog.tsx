'use client'

import { useId, useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { canUseMeetings } from '@/lib/meetings-access'
import { notifyError, UserFacingError } from '@/lib/notify'
import { OFFICER_TEAMS } from '@/lib/utils'
import {
  MEETING_MODE_LABELS, MEETING_PLATFORM_LABELS,
  createMeeting, fromLocalInputValue, meetingAudienceLabel, meetingDetailsProblem, modeHasOnline, modeHasVenue,
  platformFromLink, toLocalInputValue, updateMeeting,
  type Meeting, type MeetingAudienceKind, type MeetingDetails, type MeetingMode, type MeetingPlatform,
  type MeetingRegister, type OrganiseOptions,
} from '@/lib/meeting-attendance'

const SELECT_CLASS = 'h-11 w-full rounded-md border border-input bg-background px-3 text-base text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 sm:h-10 sm:text-sm'
const MODES: MeetingMode[] = ['in_person', 'online', 'hybrid']
const PLATFORMS: MeetingPlatform[] = ['zoom', 'google_meet', 'other']

type AudienceOption = { key: string; label: string; kind: MeetingAudienceKind; value: string | null }

/** Only the groups this officer may set up a meeting for. */
function audienceOptions(organise: OrganiseOptions): AudienceOption[] {
  return [
    ...(organise.general ? [{ key: 'general', label: 'General (every officer)', kind: 'general' as const, value: null }] : []),
    ...OFFICER_TEAMS.filter(team => organise.teams.includes(team.value))
      .map(team => ({ key: `team:${team.value}`, label: team.label, kind: 'team' as const, value: team.value as string })),
    ...organise.units.map(unit => ({ key: `oscar:${unit.slug}`, label: unit.name, kind: 'oscar' as const, value: unit.slug })),
  ]
}

/** The next full hour, as a datetime-local value. */
function nextHour(offsetHours = 0): string {
  const date = new Date()
  date.setMinutes(0, 0, 0)
  date.setHours(date.getHours() + 1 + offsetHours)
  return toLocalInputValue(date.toISOString())
}

/** New meeting, or (with `meeting`) change one that is still open. */
export function MeetingFormDialog({ organise, meeting, onClose, onSaved }: {
  organise: OrganiseOptions
  /** Present when editing. Who the meeting is for cannot be changed. */
  meeting?: Meeting
  onClose: () => void
  onSaved: (register: MeetingRegister) => void
}) {
  const id = useId()
  const options = useMemo(() => audienceOptions(organise), [organise])
  const [audience, setAudience] = useState(options[0]?.key ?? '')
  const [title, setTitle] = useState(meeting?.title ?? '')
  const [mode, setMode] = useState<MeetingMode>(meeting?.mode ?? 'in_person')
  const [platform, setPlatform] = useState<MeetingPlatform>(meeting?.platform ?? 'zoom')
  const [joinUrl, setJoinUrl] = useState(meeting?.join_url ?? '')
  const [venue, setVenue] = useState(meeting?.venue ?? '')
  const [starts, setStarts] = useState(meeting ? toLocalInputValue(meeting.starts_at) : nextHour())
  const [ends, setEnds] = useState(meeting ? toLocalInputValue(meeting.ends_at) : nextHour(1))
  const [notes, setNotes] = useState(meeting?.notes ?? '')
  const [problem, setProblem] = useState<string | null>(null)

  const details = (): MeetingDetails => ({
    title,
    mode,
    starts_at: fromLocalInputValue(starts) ?? '',
    ends_at: fromLocalInputValue(ends) ?? '',
    platform: modeHasOnline(mode) ? platform : null,
    join_url: joinUrl,
    venue,
    notes,
  })

  // What the form held when it opened, to ask before leaving changes behind.
  const current = JSON.stringify([audience, title, mode, platform, joinUrl, venue, starts, ends, notes])
  const [opened] = useState(current)

  const save = useMutation({
    mutationFn: async () => {
      const values = details()
      const wrong = meetingDetailsProblem(values)
      if (wrong) throw new UserFacingError(wrong)
      if (meeting) return updateMeeting(meeting.id, values)
      const chosen = options.find(option => option.key === audience)
      if (!chosen) throw new UserFacingError('Choose who the meeting is for.')
      return createMeeting({ ...values, audience_kind: chosen.kind, audience_value: chosen.value })
    },
    onSuccess: register => {
      toast.success(meeting ? 'Meeting updated' : 'Meeting set up', {
        description: meeting ? undefined
          : canUseMeetings(null) ? 'Officers who are expected can see it now. The check-in code is on the register.'
            : 'The check-in code is on the register. Officers cannot see it yet: only the Super Admin can open Meetings for now.',
      })
      onSaved(register)
    },
    onError: error => { setProblem(notifyError(error, meeting ? 'The meeting could not be changed. Please try again.' : 'The meeting could not be set up. Please try again.')) },
  })

  const changeLink = (value: string) => {
    setJoinUrl(value)
    const detected = platformFromLink(value)
    if (detected) setPlatform(detected)
  }

  // Moving the start keeps the meeting the same length.
  const changeStart = (value: string) => {
    const before = fromLocalInputValue(starts), end = fromLocalInputValue(ends), after = fromLocalInputValue(value)
    setStarts(value)
    if (before && end && after && Date.parse(end) > Date.parse(before)) {
      setEnds(toLocalInputValue(new Date(Date.parse(after) + (Date.parse(end) - Date.parse(before))).toISOString()))
    }
  }

  return (
    <Dialog open dirty={current !== opened} onOpenChange={open => { if (!open && !save.isPending) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{meeting ? 'Change meeting' : 'New meeting'}</DialogTitle>
          <DialogDescription>
            {meeting ? `For ${meetingAudienceLabel(meeting)}. Times are in your local time.` : 'Times are in your local time. Officers see them in theirs.'}
          </DialogDescription>
        </DialogHeader>
        <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); if (!save.isPending) { setProblem(null); save.mutate() } }}>
          <div className="space-y-2">
            <Label htmlFor={`${id}-title`}>Title</Label>
            <Input id={`${id}-title`} value={title} onChange={event => setTitle(event.target.value)} maxLength={120} placeholder="Monthly general meeting" autoComplete="off" />
          </div>

          {!meeting && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-audience`}>Who is it for?</Label>
              <select id={`${id}-audience`} value={audience} onChange={event => setAudience(event.target.value)} className={SELECT_CLASS}>
                {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor={`${id}-mode`}>How is it held?</Label>
            <select id={`${id}-mode`} value={mode} onChange={event => setMode(event.target.value as MeetingMode)} className={SELECT_CLASS}>
              {MODES.map(option => <option key={option} value={option}>{MEETING_MODE_LABELS[option]}</option>)}
            </select>
          </div>

          {modeHasVenue(mode) && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-venue`}>Venue</Label>
              <Input id={`${id}-venue`} value={venue} onChange={event => setVenue(event.target.value)} maxLength={200} placeholder="Where the meeting is held" autoComplete="off" />
            </div>
          )}

          {modeHasOnline(mode) && (
            <>
              <div className="space-y-2">
                <Label htmlFor={`${id}-link`}>Meeting link</Label>
                <Input id={`${id}-link`} type="url" inputMode="url" value={joinUrl} onChange={event => changeLink(event.target.value)} maxLength={500}
                  placeholder="https://" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-link-help`} />
                <p id={`${id}-link-help`} className="text-caption text-muted-foreground">Paste the Zoom or Google Meet link. You can add it later if you do not have it yet.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${id}-platform`}>Held on</Label>
                <select id={`${id}-platform`} value={platform} onChange={event => setPlatform(event.target.value as MeetingPlatform)} className={SELECT_CLASS}>
                  {PLATFORMS.map(option => <option key={option} value={option}>{option === 'other' ? 'Another service' : MEETING_PLATFORM_LABELS[option]}</option>)}
                </select>
              </div>
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-starts`}>Starts</Label>
              <Input id={`${id}-starts`} type="datetime-local" value={starts} onChange={event => changeStart(event.target.value)} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-ends`}>Ends</Label>
              <Input id={`${id}-ends`} type="datetime-local" value={ends} min={starts || undefined} onChange={event => setEnds(event.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-notes`}>Notes (optional)</Label>
            <Textarea id={`${id}-notes`} value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} placeholder="Anything officers should know or bring" />
          </div>

          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

          <DialogFooter>
            <DialogClose disabled={save.isPending}>Cancel</DialogClose>
            <Button type="submit" pending={save.isPending}>{meeting ? 'Save changes' : 'Set up meeting'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
