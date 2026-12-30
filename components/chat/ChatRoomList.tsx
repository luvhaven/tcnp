'use client'

import { useMemo, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { bumpChatRooms, chatListFilters, chatRoomDetail, chatRoomTitle, filterChatRooms, orderChatRooms, type ChatListFilter } from '@/lib/chat-room-list'
import { unreadAcross, unreadLabel, type RoomUnread, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { cn } from '@/lib/utils'
import { Row, Rows, SearchField } from '@/components/route/PageParts'
import { ChatRoomAvatar } from '@/components/chat/ChatRoomAvatar'
import { Button } from '@/components/ui/button'

const FILTER_LABELS: Record<ChatListFilter, string> = { all: 'All', unread: 'Unread', program: 'Programmes', team: 'Teams', oscar: 'Oscars' }

type Props = {
  /** The rooms this officer may open. Nothing else is ever listed. */
  rooms: ChatRoomSummary[]
  /** The room whose conversation is on screen, if any. */
  openId: string | null
  unread: UnreadRooms
  onSelect: (room: ChatRoomSummary) => void
  onHelp: () => void
}

/** Messages waiting in a room; the sign @ when one of them names this officer. */
export function UnreadCount({ count }: { count: RoomUnread }) {
  const mentioned = count.mentions > 0
  return (
    <span className="inline-flex items-center gap-1.5">
      {mentioned && <span aria-hidden="true" className="text-[1.0625rem] font-extrabold leading-6 text-primary-text">@</span>}
      <span aria-hidden="true" className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1.5 text-caption font-bold tabular-nums text-card">{unreadLabel(count.unread)}</span>
      <span className="sr-only">{count.unread} unread{mentioned ? ', you were mentioned' : ''}</span>
    </span>
  )
}

/** Every chat this officer may open, as in a messaging app: search, filters, then the rooms. */
export function ChatRoomList({ rooms, openId, unread, onSelect, onHelp }: Props) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<ChatListFilter>('all')
  // Kept in step with the unread figures while rendering, so a room is never
  // drawn in its old place first.
  const [counted, setCounted] = useState(unread)
  const [recent, setRecent] = useState<readonly string[]>(() => bumpChatRooms([], {}, unread))
  if (counted !== unread) {
    setCounted(unread)
    // News in a room puts the list in order again. Reading one does not.
    if (Object.keys(unread).some(id => unread[id].unread > (counted[id]?.unread ?? 0))) setRecent(bumpChatRooms(recent, counted, unread))
  }
  // A phone hides the list behind the conversation: on the way back, what was
  // read there makes room for what is still waiting.
  const [wasOpen, setWasOpen] = useState(openId)
  if (wasOpen !== openId) {
    setWasOpen(openId)
    if (openId === null) setRecent(current => bumpChatRooms(current, unread, unread))
  }
  const ordered = useMemo(() => orderChatRooms(rooms, recent), [rooms, recent])
  const filters = chatListFilters(rooms)
  const filter = filters.includes(chosen) ? chosen : 'all'
  const shown = filterChatRooms(ordered, { filter, search, unread, openId })
  const waiting = unreadAcross(unread, rooms.filter(room => room.id !== openId).map(room => room.id))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2.5 border-b px-3 pb-3 pt-3">
        <div className="flex items-center gap-1">
          <SearchField label="Search chats" placeholder="Search chats" value={search} onChange={event => setSearch(event.target.value)} className="flex-1 nav:w-auto" />
          <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="How chat works" title="How chat works" onClick={onHelp}><CircleHelp aria-hidden="true" /></Button>
        </div>
        {/* Large words would wrap these to three rows and leave a small phone no room for the chats. The fade says the row goes on. */}
        <div role="group" aria-label="Filter chats" className="flex flex-wrap gap-1.5 large-text:max-nav:-mx-3 large-text:max-nav:flex-nowrap large-text:max-nav:overflow-x-auto large-text:max-nav:pl-3 large-text:max-nav:pr-10 large-text:max-nav:py-1.5 large-text:max-nav:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {filters.map(value => {
            const on = !search && filter === value
            return (
              <button type="button" key={value} aria-pressed={on} onClick={() => { setSearch(''); setChosen(value) }}
                className={cn('inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-caption font-bold nav:min-h-9 nav:px-3', on ? 'bg-foreground text-card' : 'bg-muted text-foreground hover:bg-accent')}>
                {FILTER_LABELS[value]}
                {value === 'unread' && waiting.unread > 0 && <span className="tabular-nums">{unreadLabel(waiting.unread)}</span>}
              </button>
            )
          })}
        </div>
      </div>
      {shown.length > 0 ? (
        <Rows aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-none">
          {shown.map(room => (
            <Row key={room.id} title={chatRoomTitle(room)} detail={chatRoomDetail(room)} leading={<ChatRoomAvatar room={room} />} selected={room.id === openId} onOpen={() => onSelect(room)}
              trailing={room.id !== openId && unread[room.id] ? <UnreadCount count={unread[room.id]} /> : undefined} />
          ))}
        </Rows>
      ) : (
        <p role="status" className="px-6 py-10 text-center text-body text-muted-foreground">
          {search.trim() ? `No chat matches “${search.trim()}”.` : filter === 'unread' ? 'You’re all caught up.' : 'Your team, your Oscar and invited programme chats will appear here.'}
        </p>
      )}
    </div>
  )
}
