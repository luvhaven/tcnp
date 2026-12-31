'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format, isToday } from 'date-fns'
import { Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { notifyError } from '@/lib/notify'
import type { ChatRoomMember } from '@/lib/chat-access'
import { pollShare, shownPoll, type ChatPoll, type PollEntry } from '@/lib/chat-polls'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { ChatPersonAvatar } from './ChatPersonAvatar'
import { usePollClosed } from './ChatPoll'

type Voter = { user_id: string; full_name: string | null; choice: number; voted_at: string }
type Props = {
  messageId: string
  poll: ChatPoll
  entry: PollEntry | undefined
  userId: string | undefined
  members: ChatRoomMember[]
  /** Its creator, or an officer who may create polls here: may close it and sees who has not voted. */
  mayManage: boolean
  onClosePoll: (messageId: string) => Promise<void>
  onClose: () => void
}

function Person({ name, photo, detail }: { name: string | null; photo?: string | null; detail?: string }) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      <ChatPersonAvatar name={name} photo={photo} />
      <span className="min-w-0 flex-1 truncate text-sm">{name || 'Officer'}</span>
      {detail && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{detail}</span>}
    </li>
  )
}

/** Who chose what. Read only when it is opened, and again when the votes change while it is. */
export function PollVotesDialog({ messageId, poll, entry, userId, members, mayManage, onClosePoll, onClose }: Props) {
  const confirm = useConfirm()
  const [closing, setClosing] = useState(false)
  const closed = usePollClosed(poll, entry)
  const shown = entry ? shownPoll(entry, userId) : null
  const { data: votes, isPending, isError, refetch } = useQuery({
    queryKey: ['chat-poll-voters', messageId, entry?.results.version ?? 0],
    queryFn: async (): Promise<Voter[]> => {
      const { data, error } = await (createClient() as any).rpc('get_chat_poll_voters', { target_message_id: messageId })
      if (error) throw error
      return data ?? []
    },
    enabled: !poll.anonymous,
    placeholderData: previous => previous,
    gcTime: 60_000,
  })
  const photos = useMemo(() => new Map(members.map(member => [member.id, member.photo_url])), [members])
  const waiting = useMemo(() => {
    if (!votes || !mayManage) return []
    const voted = new Set(votes.map(vote => vote.user_id))
    return members.filter(member => !voted.has(member.id))
  }, [votes, members, mayManage])
  const time = (value: string) => { const at = new Date(value); return format(at, isToday(at) ? 'HH:mm' : 'd MMM, HH:mm') }

  const endPoll = async () => {
    if (!await confirm({ title: 'Close this poll?', message: 'Nobody can vote or change a vote after this. The results stay in the chat.', confirmText: 'Close poll' })) return
    setClosing(true)
    try { await onClosePoll(messageId); onClose() }
    catch (error) { notifyError(error, 'The poll could not be closed. Please retry.') }
    finally { setClosing(false) }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{poll.question}</DialogTitle>
          <DialogDescription>{shown?.voters ?? 0} {shown?.voters === 1 ? 'person has' : 'people have'} voted{closed ? '. Voting has ended.' : '.'}{poll.anonymous ? ' Votes are anonymous.' : ''}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 max-h-[50dvh] space-y-4 overflow-y-auto">
          {!poll.anonymous && isPending ? <div role="status" className="space-y-3"><span className="sr-only">Loading votes</span><div className="skeleton h-10 rounded-lg" /><div className="skeleton h-10 rounded-lg" /></div>
            : !poll.anonymous && isError ? <div role="alert" className="py-4 text-center text-sm text-muted-foreground"><p>The votes could not load.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>Retry</Button></div>
            : <>
              {poll.options.map((option, index) => {
                const people = votes?.filter(vote => vote.choice === index) ?? []
                const count = poll.anonymous ? shown?.counts[index] ?? 0 : people.length
                return (
                  <section key={index}>
                    <h3 className="flex items-start justify-between gap-3 text-sm font-semibold"><span className="min-w-0 [overflow-wrap:anywhere]">{option}</span><span className="shrink-0 text-xs font-medium leading-5 tabular-nums text-muted-foreground">{count} · {pollShare(count, shown?.voters ?? 0)}%</span></h3>
                    {people.length > 0 && <ul className="mt-1">{people.map(vote => <Person key={vote.user_id} name={vote.user_id === userId ? 'You' : vote.full_name} photo={photos.get(vote.user_id)} detail={time(vote.voted_at)} />)}</ul>}
                  </section>
                )
              })}
              {waiting.length > 0 && <section className="border-t pt-3">
                <h3 className="flex justify-between text-sm font-semibold"><span>{closed ? 'Did not vote' : 'Not voted yet'}</span><span className="text-xs font-medium leading-5 tabular-nums text-muted-foreground">{waiting.length}</span></h3>
                <ul className="mt-1">{waiting.map(member => <Person key={member.id} name={member.full_name} photo={member.photo_url} />)}</ul>
              </section>}
            </>}
        </div>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="h-11 flex-1" onClick={onClose}>Back to chat</Button>
          {mayManage && !closed && <Button type="button" variant="outline" className="h-11 flex-1" disabled={closing} onClick={() => void endPoll()}>{closing && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}Close poll</Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
