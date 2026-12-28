'use client'

import { useState } from 'react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { unreadLabel, type RoomUnread, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { Row, Rows, SearchField, Section } from '@/components/route/PageParts'

type Props = {
  /** The rooms this officer may open. Nothing else is ever listed. */
  rooms: ChatRoomSummary[]
  activeId: string | null
  unread: UnreadRooms
  onSelect: (room: ChatRoomSummary) => void
}

/** From this many rooms the list has a search box. */
const SEARCH_FROM = 12

/** What a room is called when it stands away from its programme. */
const fullName = (room: ChatRoomSummary) => room.kind === 'papa' || room.kind === 'music' ? `${room.label}, ${room.programName || 'Programme'}` : room.programName || room.label
const kindOf = { program: 'Everyone on the programme', papa: 'Papa room', music: 'All the music ministers', team: 'Team', oscar: 'Oscar' } as const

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

/** Every room this officer may open: the ones waiting to be read, then programmes, teams and Oscars. */
export function ChatRoomList({ rooms, activeId, unread, onSelect }: Props) {
  const [search, setSearch] = useState('')
  const words = search.trim().toLocaleLowerCase()
  const shown = words ? rooms.filter(room => `${room.label} ${room.programName || ''}`.toLocaleLowerCase().includes(words)) : rooms

  // Rooms other than the open one that hold unread messages; mentions first.
  const waiting = shown.filter(room => room.id !== activeId && unread[room.id])
    .sort((a, b) => Number(unread[b.id].mentions > 0) - Number(unread[a.id].mentions > 0) || unread[b.id].unread - unread[a.id].unread)

  const activeProgramme = rooms.find(room => room.id === activeId)?.programId
  const inProgrammes = shown.filter(room => room.kind === 'program' || room.kind === 'papa' || room.kind === 'music')
  const programmes = [...new Map(inProgrammes.map(room => [room.programId, room.programName || room.label])).entries()]
    // The programme whose conversation is open comes first.
    .sort(([a], [b]) => Number(b === activeProgramme) - Number(a === activeProgramme))

  const row = (room: ChatRoomSummary, name: string, detail?: string) => (
    <Row key={room.id} title={name} detail={detail} selected={room.id === activeId} onOpen={() => onSelect(room)}
      trailing={room.id !== activeId && unread[room.id] ? <UnreadCount count={unread[room.id]} /> : undefined} />
  )
  const plain = (title: string, kind: 'team' | 'oscar') => {
    const group = shown.filter(room => room.kind === kind)
    return group.length > 0 && <Section title={title}><Rows>{group.map(room => row(room, room.label))}</Rows></Section>
  }

  return (
    <div className="space-y-5">
      {rooms.length >= SEARCH_FROM && <SearchField label="Find a room" placeholder="Find a room" value={search} onChange={event => setSearch(event.target.value)} className="nav:w-full" />}
      {waiting.length > 0 && <Section title="Unread"><Rows>{waiting.map(room => row(room, fullName(room), kindOf[room.kind]))}</Rows></Section>}
      {programmes.map(([id, name]) => (
        <Section key={id} title={name}>
          <Rows>{inProgrammes.filter(room => room.programId === id).map(room => room.kind === 'program' ? row(room, 'Programme chat', kindOf.program) : row(room, room.label, kindOf[room.kind]))}</Rows>
        </Section>
      ))}
      {plain('Teams', 'team')}
      {plain('Oscars', 'oscar')}
      {shown.length === 0 && <p role="status" className="px-2 py-6 text-center text-body text-muted-foreground">No room matches “{search.trim()}”.</p>}
    </div>
  )
}
