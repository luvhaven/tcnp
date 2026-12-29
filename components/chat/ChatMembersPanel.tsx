'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Search, ShieldCheck, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { conversationKey } from '@/lib/chat-conversation'
import { ChatRoomError, getChatRoomMembers } from '@/hooks/useChatConversation'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { privilegedAccessLabel } from '@/lib/utils'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function ChatMembersPanel({ room, open, onOpenChange }: { room: ChatRoomSummary; open: boolean; onOpenChange: (open: boolean) => void }) {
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

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent showClose={false} className="max-w-lg"><button type="button" onClick={() => onOpenChange(false)} aria-label="Close members and return to the chat" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button><DialogHeader className="px-9 sm:pl-0 sm:pr-10"><DialogTitle>{mode === 'add' ? 'Add people to this chat' : room.kind === 'papa' ? 'Papa room members' : room.kind === 'music' ? 'Music Ministers members' : room.kind === 'program' ? 'Program chat members' : room.kind === 'oscar' ? 'Oscar members' : 'Team members'}</DialogTitle><DialogDescription>{room.label}{room.kind === 'papa' || room.kind === 'music' ? ` · ${room.programName}` : ''}. {room.kind === 'team' ? 'Team membership follows officer assignments.' : room.kind === 'oscar' ? 'Everyone in this Oscar is here, with the executives.' : room.kind === 'papa' ? 'This room is created automatically for this Papa. Its duty officers join automatically; add anyone else here. Program chat access does not include this room.' : room.kind === 'music' ? 'One room for all the music ministers of this program. Their duty officers join automatically; add anyone else here. Program chat access does not include this room.' : 'This main room is created automatically with the program. Active officers assigned to the program join automatically. Add people invites additional officers to this chat only.'}</DialogDescription></DialogHeader>
    {query.data?.canManageMembers && <div role="group" aria-label="Member actions" className="flex gap-2"><Button variant={mode === 'members' ? 'secondary' : 'ghost'} size="sm" onClick={() => { setMode('members'); setSearch('') }}>Members ({query.data.members.length})</Button><Button variant={mode === 'add' ? 'secondary' : 'ghost'} size="sm" onClick={() => { setMode('add'); setSearch('') }}><UserPlus className="mr-2 h-3.5 w-3.5" />Add people</Button></div>}
    <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label={mode === 'add' ? 'Find an officer to add' : 'Find a room member'} placeholder={mode === 'add' ? 'Find an officer to add' : 'Find a member'} value={search} onChange={event => setSearch(event.target.value)} className="pl-9" /></div>
    {mode === 'add' && removedCount > 0 && !search && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-full bg-amber-500" />{removedCount} officer{removedCount === 1 ? ' was' : 's were'} removed from this chat. Add them back here; assigning them to {room.kind === 'papa' ? 'this Papa as Duty Officer' : room.kind === 'music' ? 'one of the music ministers as Duty Officer' : 'this programme'} also brings them back.</p>}
    {mode === 'add' && availableCount > 0 && !search && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-full bg-emerald-500" />{availableCount} officer{availableCount === 1 ? '' : 's'} marked available for this program are listed first.</p>}
    <div className="max-h-[min(55dvh,28rem)] space-y-1 overflow-y-auto py-1">
      {query.isPending ? <div className="space-y-3 py-3"><div className="skeleton h-12 rounded-lg" /><div className="skeleton h-12 rounded-lg" /></div> : unavailable ? <div role="alert" className="space-y-3 py-7 text-center"><p className="text-sm text-muted-foreground">Members could not load. The room may no longer be available.</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div> : filtered.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{mode === 'add' ? 'No officers match. Everyone eligible may already be added.' : 'No members match your search.'}</p> : filtered.map(member => <div key={member.id} className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-muted/40"><Avatar className="h-10 w-10 rounded-xl"><AvatarImage src={member.photo_url || undefined} /><AvatarFallback className="rounded-xl text-xs">{(member.full_name || 'Officer').split(' ').map(part => part[0]).slice(0, 2).join('')}</AvatarFallback></Avatar><div className="min-w-0 flex-1"><p className="flex min-w-0 items-center gap-1.5 text-sm font-medium"><span className="truncate">{member.full_name || 'Officer'}</span>{member.removed && <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Removed</span>}{member.available && <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Available</span>}</p><p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">{member.accessType === 'head' ? <><ShieldCheck className="h-3 w-3" />Head of {room.label}</> : privilegedAccessLabel(member.role, member.accessType === 'admin') ? <><ShieldCheck className="h-3 w-3" />{privilegedAccessLabel(member.role, member.accessType === 'admin')}</> : member.accessType === 'program' ? 'Program assignment' : member.accessType === 'lead' ? ['Oscar lead', member.oscar].filter(Boolean).join(' · ') : member.accessType === 'duty' ? room.kind === 'music' ? 'Music minister’s Duty Officer' : 'Papa Duty Officer' : member.oscar || (member.role || 'Officer').replaceAll('_', ' ')}</p></div>{mode === 'add' || canRemove(member) ? <Button variant={mode === 'add' ? 'outline' : 'ghost'} size="sm" aria-label={mode === 'add' ? `Add ${member.full_name || 'officer'} to this chat` : `Remove ${member.full_name || 'officer'} from this chat`} disabled={pending !== null} onClick={() => void change(member.id, mode !== 'add')} className={mode !== 'add' ? 'text-muted-foreground hover:text-destructive' : ''}>{pending === member.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : mode === 'add' ? <><UserPlus className="mr-1.5 h-3.5 w-3.5" />Add</> : 'Remove'}</Button> : member.accessType === 'program' || member.accessType === 'duty' || member.accessType === 'lead' ? <span className="text-xs text-muted-foreground">Automatic</span> : member.is_online && <span className="text-xs text-emerald-600 dark:text-emerald-400">Online</span>}</div>)}
    </div>
    <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">{room.kind === 'oscar' ? 'The Oscar’s head, executives and admins moderate this chat. Admins can open every Oscar but are listed only in their own. Oscar membership follows officer unit assignments.' : <>Executives and admins always have access and can remove anyone else. </>}Every Oscar’s Team Lead and Sub-Team Leads join automatically. {room.kind === 'oscar' ? null : room.kind === 'team' ? 'Team assignments are managed in officer profiles.' : room.kind === 'program' ? 'Officers assigned to the program, and available officers on its journeys, join automatically. Removing someone here affects only this chat, not their assignment.' : room.kind === 'music' ? 'The duty officers of this program’s music ministers join automatically. Adding or removing someone here affects only this chat, not their duties.' : 'The Papa’s duty officers join automatically. Adding or removing someone here affects only this Papa room, not their program or team assignment.'}</p>
    <Button type="button" variant="outline" className="mt-3 h-11 w-full" onClick={() => onOpenChange(false)}>Back to chat</Button>
  </DialogContent></Dialog>
}
