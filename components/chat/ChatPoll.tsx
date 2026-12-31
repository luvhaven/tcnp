'use client'

import { memo, useEffect, useState } from 'react'
import { format, isToday, isTomorrow } from 'date-fns'
import { BarChart3, Check, EyeOff, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { pollHasClosed, pollShare, shownPoll, tapOption, type ChatPoll as Poll, type PollEntry } from '@/lib/chat-polls'
import { ChatPersonAvatar } from './ChatPersonAvatar'

/** Kept the same while the officer types, so a poll is drawn again only when its votes change. */
export type PollActions = {
  vote: (messageId: string, choices: number[]) => void
  /** Opens who voted, or for an anonymous poll how it stands. */
  open: (messageId: string) => void
  names: ReadonlyMap<string, string>
  photos: ReadonlyMap<string, string | null>
}

type Props = {
  messageId: string
  poll: Poll
  entry: PollEntry | undefined
  userId: string | undefined
  /** This officer may close it. */
  mayManage: boolean
  /** Still on its way to the server. */
  pending?: boolean
  actions: PollActions | undefined
}

export function closingLabel(closesAt: string, closed: boolean): string {
  const at = new Date(closesAt)
  const day = isToday(at) ? 'today' : isTomorrow(at) ? 'tomorrow' : format(at, 'EEE d MMM')
  return `${closed ? 'Closed' : 'Closes'} ${day} at ${format(at, 'HH:mm')}`
}

/** True once the closing time passes, without waiting for anything else to be drawn. */
export function usePollClosed(poll: Poll | null, entry: PollEntry | undefined): boolean {
  const [now, setNow] = useState(() => Date.now())
  const closesAt = poll?.closes_at
  useEffect(() => {
    const closes = closesAt ? Date.parse(closesAt) : 0
    // No closing time, or it was already past when this was last drawn.
    if (closes <= now) return
    const left = Math.max(0, closes - Date.now())
    // A timer cannot be set for longer than 24 days; a day at a time is enough.
    const timer = setTimeout(() => setNow(Date.now()), Math.min(left + 50, 86_400_000))
    return () => clearTimeout(timer)
  }, [closesAt, now])
  return poll ? pollHasClosed(poll, entry?.results, now) : false
}

/** A poll inside its message: tap an option to vote, tap another to change, tap again to take it back. */
export const ChatPoll = memo(function ChatPoll({ messageId, poll, entry, userId, mayManage, pending, actions }: Props) {
  const closed = usePollClosed(poll, entry)
  const shown = entry ? shownPoll(entry, userId) : null
  const mine = shown?.mine ?? []
  const voters = shown?.voters ?? 0
  const most = Math.max(0, ...(shown?.counts ?? []))
  const open = !closed && !pending && Boolean(actions && entry && entry.mine !== null)
  const details = !poll.anonymous || mayManage

  return (
    // Counts change under a live region; read aloud, each vote would interrupt.
    <div aria-live="off" className="w-[19rem] max-w-full whitespace-normal rounded-xl bg-card p-3 text-foreground">
      <p className="flex items-start gap-2 text-[15px] font-semibold leading-snug sm:text-sm">
        <BarChart3 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{poll.question}</span>
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>{closed ? 'Voting has ended' : poll.multiple ? 'Choose one or more' : 'Choose one'}</span>
        {poll.anonymous && <span className="inline-flex items-center gap-1"><EyeOff aria-hidden="true" className="h-3 w-3" />Anonymous</span>}
      </p>
      <div role="group" aria-label={`Options: ${poll.question}`} className="mt-2 space-y-1">
        {poll.options.map((option, index) => {
          const count = shown?.counts[index] ?? 0
          const chosen = mine.includes(index)
          const share = pollShare(count, voters)
          const leads = closed && count > 0 && count === most
          const faces = shown?.faces?.[index] ?? []
          return (
            <button key={index} type="button" aria-pressed={chosen} disabled={!open}
              aria-label={`${option}, ${count} ${count === 1 ? 'vote' : 'votes'}, ${share}%${leads ? ', most votes' : ''}`}
              // The bubble shows its action bar on a tap; a vote should only vote.
              onClick={event => { event.stopPropagation(); actions?.vote(messageId, tapOption(mine, index, poll.multiple)) }}
              className={cn('group/option flex min-h-11 w-full items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', open && 'hover:bg-muted/60 active:bg-muted')}>
              <span aria-hidden="true" className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border-2 transition-colors', poll.multiple ? 'rounded-md' : 'rounded-full', chosen ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40', !open && !chosen && 'opacity-50')}>
                {chosen && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className={cn('min-w-0 text-sm leading-6 [overflow-wrap:anywhere]', (leads || chosen) && 'font-semibold')}>{option}</span>
                  <span className="flex h-6 shrink-0 items-center gap-1.5">
                    {faces.length > 0 && <span aria-hidden="true" className="flex -space-x-1.5">{faces.map(id => <ChatPersonAvatar key={id} name={actions?.names.get(id)} photo={actions?.photos.get(id)} className="h-5 w-5 ring-2 ring-card" />)}</span>}
                    <span className={cn('min-w-4 text-right text-xs tabular-nums', leads ? 'font-semibold' : 'text-muted-foreground')}>{count}</span>
                  </span>
                </span>
                <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                  <span className={cn('block h-full origin-left rounded-full transition-transform duration-300 motion-reduce:transition-none', closed && !leads ? 'bg-muted-foreground/40' : 'bg-primary')} style={{ transform: `scaleX(${share / 100})` }} />
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 border-t pt-1.5 text-xs text-muted-foreground">
        <span className="inline-flex min-h-8 items-center gap-1">
          {closed && <Lock aria-hidden="true" className="h-3 w-3" />}
          {voters} {voters === 1 ? 'person has' : 'people have'} voted
        </span>
        {details && !pending && actions && <button type="button" onClick={event => { event.stopPropagation(); actions.open(messageId) }}
          className="hit-area relative -mr-1.5 min-h-8 rounded-md px-1.5 font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{poll.anonymous ? 'Manage' : 'View votes'}</button>}
        {poll.closes_at && !entry?.results.closed_at && <span className="w-full">{closingLabel(poll.closes_at, closed)}</span>}
      </div>
    </div>
  )
})
