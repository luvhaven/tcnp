'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { conversationKey } from '@/lib/chat-conversation'
import { ChatRoomError, getChatRoomMembers } from '@/hooks/useChatConversation'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { privilegedAccessLabel } from '@/lib/utils'
import { HoodTabs } from '@/components/route/HoodTabs'
import { SearchField } from '@/components/route/PageParts'
import { Tabs } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

type Props = {
  room: ChatRoomSummary
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Export and archive. Shown here on phones, where the title strip has no room for them. */
  actions?: React.ReactNode
}

export function ChatMembersPanel({ room, open, onOpenChange, actions }: Props) {
  const { data: me } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [mode, setMode] = useState<'members' | 'add'>('members')
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const key = ['chat-room-members', me?.id, conversationKey(room)]
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => getChatRoomMembers(room, signal), enabled: open && Boolean(me), staleTime: 0, retry: false })
  // A failed refresh keeps the names on screen; a refusal does not.
  const unavailable = query.isError && (!query.data || (query.error instanceof ChatRoomError && [401, 403, 404, 409].includes(query.error.status)))
  const list = mode === 'add' ? query.data?.candidates ?? [] : query.data?.members ?? []
  const canRemove = (member: { accessType: string }) => Boolean(query.data?.canManageMembers) && (
    member.accessType === 'member' || (Boolean(query.data?.canRemoveAutomatic) && (member.accessType === 'program' || member.accessType === 'duty' || member.accessType === 'lead')))
  const availableCount = mode === 'add' ? list.filter(member => member.available).length : 0
  const removedCount = mode === 'add' ? list.filter(member => member.removed).length : 0
  const filtered = list.filter(member => `${member.full_name || ''} ${member.oscar || ''} ${member.role || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const change = async (userId: string, remove: boolean) => {
    if (pending) return
    if (remove) {
      const name = list.find(member => member.id === userId)?.full_name || 'this officer'
      if (!await confirm({ title: `Remove ${name}?`, message: `${name} will stop seeing the messages in ${room.label}. You can add them back from Add people.`, confirmText: 'Remove', variant: 'destructive' })) return
    }
    setPending(userId)
    try {
      const response = await fetch('/api/chat/room-members', {
        method: remove ? 'DELETE' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ programId: room.programId, papaId: room.papaId, ...(room.team ? { team: room.team } : {}), userId }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'The membership could not be changed.')
      await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: ['chat-rooms'] })])
      const target = list.find(member => member.id === userId)
      const name = target?.full_name || 'The officer'
      toast.success(remove ? `${name} was removed from this chat` : target?.removed ? `${name} is back in this chat` : `${name} was added to this chat`)
    } catch (error) { toast.error(error instanceof Error ? error.message : 'The membership could not be changed.') }
    finally { setPending(null) }
  }

  const title = mode === 'add' ? 'Add people to this chat' : room.kind === 'papa' ? 'Papa room members' : room.kind === 'music' ? 'Music Ministers members' : room.kind === 'program' ? 'Programme chat members' : room.kind === 'oscar' ? 'Oscar members' : 'Team members'
  const about = room.kind === 'team' ? 'Team membership follows officer assignments.'
    : room.kind === 'oscar' ? 'Everyone in this Oscar is here, with the executives.'
    : room.kind === 'papa' ? 'This room is created automatically for this Papa. Its duty officers join automatically; add anyone else here. Programme chat access does not include this room.'
    : room.kind === 'music' ? 'One room for all the music ministers of this programme. Their duty officers join automatically; add anyone else here. Programme chat access does not include this room.'
    : 'This main room is created automatically with the programme. Active officers assigned to the programme join automatically. Add people invites additional officers to this chat only.'
  const accessOf = (member: { role?: string | null; oscar?: string | null; accessType: string }) => {
    const privileged = privilegedAccessLabel(member.role, member.accessType === 'admin')
    if (member.accessType === 'head') return `Head of ${room.label}`
    if (privileged) return privileged
    if (member.accessType === 'program') return 'Programme assignment'
    if (member.accessType === 'lead') return ['Oscar lead', member.oscar].filter(Boolean).join(', ')
    if (member.accessType === 'duty') return room.kind === 'music' ? 'Music minister’s Duty Officer' : 'Papa Duty Officer'
    return member.oscar || (member.role || 'Officer').replaceAll('_', ' ')
  }

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{room.label}{room.kind === 'papa' || room.kind === 'music' ? `, ${room.programName}` : ''}. {about}</DialogDescription></DialogHeader>
    {query.data?.canManageMembers && <Tabs value={mode} onValueChange={value => { setMode(value as 'members' | 'add'); setSearch('') }} className="mt-2">
      <HoodTabs flush label="Member actions" items={[{ value: 'members', label: 'Members', count: query.data.members.length }, { value: 'add', label: 'Add people' }]} />
    </Tabs>}
    <SearchField label={mode === 'add' ? 'Find an officer to add' : 'Find a room member'} placeholder={mode === 'add' ? 'Find an officer to add' : 'Find a member'} value={search} onChange={event => setSearch(event.target.value)} className="mt-3 nav:w-full" />
    {mode === 'add' && removedCount > 0 && !search && <p className="mt-3 text-caption text-muted-foreground">{removedCount} officer{removedCount === 1 ? ' was' : 's were'} removed from this chat. Add them back here; assigning them to {room.kind === 'papa' ? 'this Papa as Duty Officer' : room.kind === 'music' ? 'one of the music ministers as Duty Officer' : 'this programme'} also brings them back.</p>}
    {mode === 'add' && availableCount > 0 && !search && <p className="mt-3 text-caption text-muted-foreground">{availableCount} officer{availableCount === 1 ? '' : 's'} marked available for this programme are listed first.</p>}
    <div className="mt-2 max-h-[calc(var(--app-h)*0.45)] divide-y overflow-y-auto">
      {query.isPending ? <div aria-label="Loading members" className="space-y-2.5 py-3"><div className="skeleton h-12 rounded-lg" /><div className="skeleton h-12 rounded-lg" /><div className="skeleton h-12 rounded-lg" /></div>
        : unavailable ? <div role="alert" className="space-y-3 py-7 text-center"><p className="text-body text-muted-foreground">Members could not load. The room may no longer be available.</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>
        : filtered.length === 0 ? <p className="py-10 text-center text-body text-muted-foreground">{mode === 'add' ? 'No officers match. Everyone eligible may already be added.' : 'No members match your search.'}</p>
        : filtered.map(member => {
          const name = member.full_name || 'Officer'
          return <div key={member.id} className="flex min-h-[60px] items-center gap-3 py-2.5">
            <Avatar>{member.photo_url ? <AvatarImage src={member.photo_url} /> : <AvatarFallback>{name.split(' ').map(part => part[0]).slice(0, 2).join('')}</AvatarFallback>}</Avatar>
            <div className="min-w-0 flex-1">
              <p className="break-words text-row">{name}</p>
              <p className="break-words text-caption text-muted-foreground">{accessOf(member)}{member.is_online && ', online'}</p>
              {(member.removed || member.available) && <p className="mt-1 flex flex-wrap gap-2">{member.removed && <Badge variant="secondary">Removed</Badge>}{member.available && <Badge variant="success">Available</Badge>}</p>}
            </div>
            {mode === 'add' ? <Button variant="outline" size="sm" className="shrink-0" aria-label={`Add ${name} to this chat`} pending={pending === member.id} disabled={pending !== null} onClick={() => void change(member.id, false)}><UserPlus aria-hidden="true" />Add</Button>
              : canRemove(member) ? <Button variant="ghost" size="sm" className="shrink-0" aria-label={`Remove ${name} from this chat`} pending={pending === member.id} disabled={pending !== null} onClick={() => void change(member.id, true)}>Remove</Button>
              : (member.accessType === 'program' || member.accessType === 'duty' || member.accessType === 'lead') && <span className="shrink-0 text-caption text-muted-foreground">Automatic</span>}
          </div>
        })}
    </div>
    <p className="border-t pt-3 text-caption text-muted-foreground">{room.kind === 'oscar' ? 'The Oscar’s head, executives and admins moderate this chat. Admins can open every Oscar but are listed only in their own. Oscar membership follows officer unit assignments.' : <>Executives and admins always have access and can remove anyone else. {room.kind === 'team' ? 'Team assignments are managed in officer profiles.' : room.kind === 'program' ? 'Officers assigned to the programme, and available officers on its journeys, join automatically. Removing someone here affects only this chat, not their assignment.' : room.kind === 'music' ? 'The duty officers of this programme’s music ministers join automatically. Adding or removing someone here affects only this chat, not their duties.' : 'The Papa’s duty officers join automatically. Adding or removing someone here affects only this Papa room, not their programme or team assignment.'}</>} Every Oscar’s Team Lead and Sub-Team Leads join automatically.</p>
    <div className="mt-3 flex items-center gap-2">
      <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>Back to chat</Button>
      {actions && <div className="nav:hidden">{actions}</div>}
    </div>
  </DialogContent></Dialog>
}
