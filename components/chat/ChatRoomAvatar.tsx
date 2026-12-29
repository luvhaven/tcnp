import { Hash, Music2, ShieldCheck, Users } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { cn } from '@/lib/utils'
import { ChatPersonAvatar } from './ChatPersonAvatar'

const initials = (name: string) => name.trim().split(/\s+/).filter(word => /^\p{L}/u.test(word)).map(word => word[0]).slice(-2).join('').toUpperCase()

/** The round picture beside a chat: the Papa's photo (or initials), or a sign for the kind of room. */
export function ChatRoomAvatar({ room, className }: { room: Pick<ChatRoomSummary, 'kind' | 'label' | 'photoUrl'>; className?: string }) {
  if (room.kind === 'papa' && room.photoUrl) return <ChatPersonAvatar name={room.label} photo={room.photoUrl} className={className ?? 'h-11 w-11'} />
  const Icon = room.kind === 'program' ? Hash : room.kind === 'music' ? Music2 : room.kind === 'team' ? Users : ShieldCheck
  return (
    <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-full text-sm font-semibold', room.kind === 'program' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground dark:bg-white/[0.09]', className ?? 'h-11 w-11')}>
      {room.kind === 'papa' ? initials(room.label) || 'P' : <Icon className="h-5 w-5" />}
    </span>
  )
}
