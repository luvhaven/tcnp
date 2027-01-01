'use client'

import { useMemo, useState } from 'react'
import { CheckCheck, Clock, Loader2, X } from 'lucide-react'
import { cn, privilegedAccessLabel } from '@/lib/utils'
import { seenBreakdown, type SeenMember, type SeenMessage } from '@/lib/chat-seen'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChatPersonAvatar } from './ChatPersonAvatar'

type Props = {
  message: (SeenMessage & { content: string }) | null
  isOwn: boolean
  members: SeenMember[]
  /** Everyone who reacted to the post. */
  reacted: string[]
  /** Its readers are being asked for, were answered, or could not be. */
  check: 'checking' | 'done' | 'failed'
  onRetry: () => void
  onClose: () => void
}

/** Who has seen a post and who has not yet, for its author and for leaders. */
export function SeenByDialog({ message, isOwn, members, reacted, check, onRetry, onClose }: Props) {
  const [tab, setTab] = useState<'seen' | 'waiting'>('seen')
  const result = useMemo(() => message && check !== 'checking' ? seenBreakdown(message, members, reacted) : null, [message, members, reacted, check])
  const list = result ? (tab === 'seen' ? result.seen : result.waiting) : []
  const percent = result && result.audience ? Math.round((result.seenCount / result.audience) * 100) : 0
  const preview = (message?.content || '').replace(/\s+/g, ' ').trim()

  return (
    <Dialog open={Boolean(message)} onOpenChange={open => { if (!open) { onClose(); setTab('seen') } }}>
      <DialogContent showClose={false} className="max-w-md">
        <button type="button" onClick={() => { onClose(); setTab('seen') }} aria-label="Close and return to the chat" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button>
        <DialogHeader className="px-9 sm:pl-0 sm:pr-10">
          <DialogTitle>{result ? `Seen by ${result.seenCount} of ${result.audience}` : 'Seen by'}</DialogTitle>
          <DialogDescription className="truncate">{isOwn ? 'Your post' : 'Post'}{preview ? `: ${preview.slice(0, 80)}` : ''}</DialogDescription>
        </DialogHeader>
        {check === 'checking' && <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking who has seen it</p>}
        {result && check === 'failed' && <p role="status" className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-muted px-3 text-sm text-muted-foreground"><span className="py-2">This could not be checked just now, so names may be missing.</span><button type="button" onClick={onRetry} className="h-11 shrink-0 font-medium text-foreground underline underline-offset-4">Try again</button></p>}
        {result && (
          <>
            <div role="progressbar" aria-label="Share of the room that has seen this post" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
            </div>
            <div role="tablist" aria-label="Who has seen this post" className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
              {([['seen', 'Seen', result.seenCount, CheckCheck], ['waiting', 'Not yet', result.waiting.length, Clock]] as const).map(([key, label, count, Icon]) => (
                <button type="button" role="tab" key={key} aria-selected={tab === key} onClick={() => setTab(key)}
                  className={cn('flex h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors', tab === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                  <Icon aria-hidden="true" className="h-4 w-4" />{label}<span className="tabular-nums">{count}</span>
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-4 max-h-80 min-h-24 space-y-3 overflow-y-auto">
              {list.length === 0 && !(tab === 'seen' && result.others) && (
                <p className="py-6 text-center text-sm text-muted-foreground">{tab === 'seen' ? 'No one has seen this yet.' : 'Everyone in this room has seen it.'}</p>
              )}
              {list.map(member => {
                const privileged = privilegedAccessLabel(member.role, member.accessType === 'admin')
                return (
                  <div key={member.id} className="flex items-center gap-3">
                    <ChatPersonAvatar name={member.full_name} photo={member.photo_url} className="h-9 w-9" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{member.full_name || 'Officer'}</p>
                      <p className="truncate text-xs text-muted-foreground">{privileged || (member.oscar || member.role || 'Room member').replaceAll('_', ' ')}</p>
                    </div>
                    {tab === 'waiting' && member.is_online && <span className="shrink-0 text-xs font-medium text-emerald-600 dark:text-emerald-400">Online now</span>}
                  </div>
                )
              })}
              {tab === 'seen' && result.others > 0 && (
                <p className="text-xs text-muted-foreground">{list.length ? 'And ' : ''}{result.others} {result.others === 1 ? 'officer who is' : 'officers who are'} no longer in this room.</p>
              )}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Executives and admins are listed once they have seen a post.</p>
          </>
        )}
        <Button type="button" variant="outline" className="mt-3 h-11 w-full" onClick={() => { onClose(); setTab('seen') }}>Back to chat</Button>
      </DialogContent>
    </Dialog>
  )
}
