'use client'

import { useMemo, useState } from 'react'
import { CircleHelp, Search, X } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { bumpChatRooms, chatListFilters, chatRoomDetail, chatRoomTitle, filterChatRooms, orderChatRooms, type ChatListFilter } from '@/lib/chat-room-list'
import { unreadAcross, unreadLabel, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { cn } from '@/lib/utils'
import { ChatRoomAvatar } from './ChatRoomAvatar'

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
      <div className="shrink-0 space-y-2.5 px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input type="text" inputMode="search" enterKeyHint="search" aria-label="Search chats" placeholder="Search chats" value={search} onChange={event => setSearch(event.target.value)}
              className="h-10 w-full rounded-full bg-muted/70 pl-10 pr-10 text-base outline-none dark:bg-white/[0.07] placeholder:text-muted-foreground focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-primary/40 sm:text-sm" />
            {search && <button type="button" aria-label="Clear search" onClick={() => setSearch('')} className="absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"><X aria-hidden="true" className="h-4 w-4" /></button>}
          </div>
          <button type="button" aria-label="How chat works" title="How chat works" onClick={onHelp} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><CircleHelp aria-hidden="true" className="h-5 w-5" /></button>
        </div>
        <div role="group" aria-label="Filter chats" className="flex flex-wrap gap-1.5">
          {filters.map(value => (
            <button type="button" key={value} aria-pressed={!search && filter === value} onClick={() => { setSearch(''); setChosen(value) }}
              className={cn('inline-flex h-8 items-center gap-1 rounded-full px-3 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary', !search && filter === value ? 'bg-primary/10 text-primary' : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground dark:bg-white/[0.07] dark:hover:bg-white/10')}>
              {FILTER_LABELS[value]}
              {value === 'unread' && waiting.unread > 0 && <span className="tabular-nums">{unreadLabel(waiting.unread)}</span>}
            </button>
          ))}
        </div>
      </div>
      {shown.length > 0 ? (
        <ul aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
          {shown.map(room => {
            const count = room.id === openId ? undefined : unread[room.id]
            return (
              <li key={room.id}>
                <button type="button" onClick={() => onSelect(room)} aria-current={room.id === openId ? 'true' : undefined}
                  className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary', room.id === openId ? 'bg-primary/10' : 'hover:bg-muted/60 active:bg-muted dark:hover:bg-white/5 dark:active:bg-white/10')}>
                  <ChatRoomAvatar room={room} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-[15px] leading-5', count ? 'font-semibold' : 'font-medium')}>{chatRoomTitle(room)}</span>
                    <span className="mt-0.5 block truncate text-[13px] leading-[1.125rem] text-muted-foreground">{chatRoomDetail(room)}</span>
                  </span>
                  {count && <span className="flex shrink-0 items-center gap-1">
                    {count.mentions > 0 && <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-xs font-bold leading-none text-primary">@</span>}
                    <span aria-hidden="true" className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">{unreadLabel(count.unread)}</span>
                    <span className="sr-only">, {count.unread} unread{count.mentions > 0 ? ', you were mentioned' : ''}</span>
                  </span>}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p role="status" className="px-6 py-10 text-center text-sm text-muted-foreground">
          {search.trim() ? `No chat matches “${search.trim()}”.` : filter === 'unread' ? 'You’re all caught up.' : 'Your team, your Oscar and invited program chats will appear here.'}
        </p>
      )}
    </div>
  )
}
