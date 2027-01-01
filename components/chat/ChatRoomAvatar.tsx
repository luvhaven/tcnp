import { Hash, Music2, ShieldCheck, Users } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { ChatPersonAvatar } from './ChatPersonAvatar'

const initials = (name: string) => name.trim().split(/\s+/).filter(word => /^\p{L}/u.test(word)).map(word => word[0]).slice(-2).join('').toUpperCase()

/** The round picture beside a chat: the Papa's photo (or initials), or a sign for the kind of room. */
export function ChatRoomAvatar({ room }: { room: Pick<ChatRoomSummary, 'kind' | 'label' | 'photoUrl'> }) {
  if (room.kind === 'papa' && room.photoUrl) return <ChatPersonAvatar name={room.label} photo={room.photoUrl} className="h-11 w-11" />
  const Icon = room.kind === 'program' ? Hash : room.kind === 'music' ? Music2 : room.kind === 'team' ? Users : ShieldCheck
  return (
    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-body font-bold text-foreground">
      {room.kind === 'papa' ? initials(room.label) || 'P' : <Icon className="h-5 w-5" />}
    </span>
  )
}
