'use client'

import { useMemo, useState } from 'react'
import { privilegedAccessLabel } from '@/lib/utils'
import { seenBreakdown, type SeenMember, type SeenMessage } from '@/lib/chat-seen'
import { HoodTabs } from '@/components/route/HoodTabs'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

type Props = {
  message: (SeenMessage & { content: string }) | null
  isOwn: boolean
  members: SeenMember[]
  onClose: () => void
}

const initials = (name: string | null) => (name || 'Officer').split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase()

/** Who has seen a post and who has not yet, for its author and for leaders. */
export function SeenByDialog({ message, isOwn, members, onClose }: Props) {
  const [tab, setTab] = useState<'seen' | 'waiting'>('seen')
  const result = useMemo(() => message ? seenBreakdown(message, members) : null, [message, members])
  const list = result ? (tab === 'seen' ? result.seen : result.waiting) : []
  const preview = (message?.content || '').replace(/\s+/g, ' ').trim()

  return (
    <Dialog open={Boolean(message)} onOpenChange={open => { if (!open) { onClose(); setTab('seen') } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{result ? `Seen by ${result.seenCount} of ${result.audience}` : 'Seen by'}</DialogTitle>
          <DialogDescription className="line-clamp-2 [overflow-wrap:anywhere]">{isOwn ? 'Your post' : 'Post'}{preview ? `: ${preview.slice(0, 80)}` : ''}</DialogDescription>
        </DialogHeader>
        {result && (
          <Tabs value={tab} onValueChange={value => setTab(value as 'seen' | 'waiting')} className="mt-2">
            <HoodTabs flush label="Who has seen this post" items={[{ value: 'seen', label: 'Seen', count: result.seenCount }, { value: 'waiting', label: 'Not yet', count: result.waiting.length }]} />
            <TabsContent value={tab} className="mt-0 max-h-[calc(var(--app-h)*0.45)] min-h-24 divide-y overflow-y-auto">
              {list.length === 0 && !(tab === 'seen' && result.others) && (
                <p className="py-8 text-center text-body text-muted-foreground">{tab === 'seen' ? 'No one has seen this yet.' : 'Everyone in this room has seen it.'}</p>
              )}
              {list.map(member => {
                const privileged = privilegedAccessLabel(member.role, member.accessType === 'admin')
                return (
                  <div key={member.id} className="flex min-h-[60px] items-center gap-3 py-2.5">
                    <Avatar><AvatarFallback>{initials(member.full_name)}</AvatarFallback></Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-row">{member.full_name || 'Officer'}</p>
                      <p className="break-words text-caption text-muted-foreground">{privileged || (member.oscar || member.role || 'Room member').replaceAll('_', ' ')}</p>
                    </div>
                    {tab === 'waiting' && member.is_online && <span className="shrink-0 text-caption text-muted-foreground">Online now</span>}
                  </div>
                )
              })}
              {tab === 'seen' && result.others > 0 && (
                <p className="py-3 text-caption text-muted-foreground">{list.length ? 'And ' : ''}{result.others} {result.others === 1 ? 'officer who is' : 'officers who are'} no longer in this room.</p>
              )}
            </TabsContent>
            <p className="border-t pt-3 text-caption text-muted-foreground">Executives and admins are listed once they have seen a post.</p>
          </Tabs>
        )}
        <Button type="button" variant="outline" className="mt-3 w-full" onClick={() => { onClose(); setTab('seen') }}>Back to chat</Button>
      </DialogContent>
    </Dialog>
  )
}
