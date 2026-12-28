'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, CircleHelp, Search, Users } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { NO_UNREAD_ROOMS, unreadAcross, unreadLabel, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { PageHood } from '@/components/route/PageHood'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { useNavWide } from '@/components/route/shell'
import { ChatRoomList } from '@/components/chat/ChatRoomList'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

type Props = {
  rooms: ChatRoomSummary[]
  selectedRoomId: string | null
  loading?: boolean
  error?: string | null
  canManageMembers?: boolean
  showConversationInitially?: boolean
  /** Unread messages per room id; rooms with none are absent. */
  unread?: UnreadRooms
  /** How many are in the open room, and whether it is connected. */
  facts?: { members: number; online: number; state: 'connected' | 'connecting' | 'updating' | 'offline' } | null
  searchOpen?: boolean
  onSearch?: () => void
  onSelectRoom: (room: ChatRoomSummary) => void
  onRetry: () => void
  onOpenMembers?: () => void
  /** Export and archive, for administrators. On a phone they are in the members sheet. */
  actions?: React.ReactNode
  children: React.ReactNode
}

const STATE_WORDS = { connecting: 'Connecting', updating: 'Updating', offline: 'Offline' } as const

/** The title strip with the open room's name, and one conversation under it. Every other room is one tap away. */
export function ChatWorkspace({ rooms, selectedRoomId, loading, error, canManageMembers, unread = NO_UNREAD_ROOMS, facts, searchOpen = false, onSearch, onSelectRoom, onRetry, onOpenMembers, actions, children }: Props) {
  const frameRef = useRef<HTMLElement>(null)
  const wide = useNavWide()
  const [roomsOpen, setRoomsOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const active = loading || error ? undefined : rooms.find(room => room.id === selectedRoomId)
  const waiting = unreadAcross(unread, rooms.filter(room => room.id !== selectedRoomId).map(room => room.id))
  const waitingWords = waiting.unread > 0 ? `, ${waiting.unread} unread in other rooms${waiting.mentions > 0 ? ', you were mentioned' : ''}` : ''
  const waitingCount = waiting.unread > 0 && <span aria-hidden="true" className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-hood-foreground px-1.5 text-caption font-bold tabular-nums text-hood">{waiting.mentions > 0 && '@ '}{unreadLabel(waiting.unread)}</span>
  const select = (room: ChatRoomSummary) => {
    setRoomsOpen(false)
    // The open room needs nothing done to it; choosing it again would only lose its place.
    if (room.id !== active?.id) onSelectRoom(room)
  }
  const manages = canManageMembers && active?.kind !== 'team' && active?.kind !== 'oscar'
  const membersLabel = active && `${manages ? 'Manage members' : 'Members'} of ${active.label}`
  // One line, cut at its end: a lost connection comes first, so it is never what is cut.
  const about = active && [
    facts && facts.state !== 'connected' ? STATE_WORDS[facts.state] : null,
    active.kind === 'papa' || active.kind === 'music' ? active.programName : null,
    facts?.state === 'connected' && facts.members > 0 ? `${facts.members} ${facts.members === 1 ? 'member' : 'members'}, ${facts.online} online` : null,
  ].filter(Boolean).join(', ')

  // Closing the search takes its field away; the keyboard goes back to the button that opened it.
  const searchButton = useRef<HTMLButtonElement>(null)
  const wasSearching = useRef(false)
  useEffect(() => {
    if (wasSearching.current && !searchOpen && document.activeElement === document.body) searchButton.current?.focus()
    wasSearching.current = searchOpen
  }, [searchOpen])

  const tallest = useRef(0)
  useEffect(() => {
    const update = () => {
      const frame = frameRef.current
      if (!frame) return
      const height = window.visualViewport?.height ?? window.innerHeight
      // Compare with the tallest the window has been. In a browser only the
      // visual viewport shrinks for the keyboard; in the phone app the whole
      // window does, so comparing the two against each other never fired and
      // the tab bar stayed up over the message box.
      tallest.current = Math.max(tallest.current, window.innerHeight, height)
      document.documentElement.classList.toggle('chat-keyboard-open', height < tallest.current * 0.78)
      frame.style.setProperty('--chat-available-height', `${Math.max(220, height - frame.getBoundingClientRect().top)}px`)
    }
    update()
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    const observer = new ResizeObserver(update)
    if (frameRef.current?.parentElement) observer.observe(frameRef.current.parentElement)
    // The title strip grows when Broken Arrow opens under it, and pushes the
    // conversation down without changing the size of anything around it.
    const strip = new MutationObserver(update)
    strip.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
      observer.disconnect()
      strip.disconnect()
      document.documentElement.classList.remove('chat-keyboard-open')
    }
  }, [])

  return <>
    <PageHood
      title={active?.label ?? 'Chat'}
      description={about || undefined}
      leading={!wide && active && <button type="button" onClick={() => setRoomsOpen(true)} aria-haspopup="dialog" aria-label={`All chats${waitingWords}`} className="flex h-[44px] min-w-[44px] items-center justify-center rounded-md">
        <ChevronLeft aria-hidden="true" className="h-[24px] w-[24px] shrink-0" />
        {/* Beside the arrow and clear of the room's name, which an @ would otherwise seem to belong to. The exact count is in the list and the label. */}
        {waiting.unread > 0 && <span aria-hidden="true" className="-ml-1 mr-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-hood-foreground px-1 text-caption font-bold tabular-nums text-hood">{waiting.mentions > 0 ? '@' : waiting.unread > 9 ? '9+' : waiting.unread}</span>}
      </button>}
      // In px, so that with enlarged text the room goes to the name.
      quick={active && <>
        <Button ref={wide ? undefined : searchButton} variant="ghost" size="icon" className="size-[44px] [&_svg]:size-[24px]" aria-label="Search this conversation" aria-pressed={searchOpen} onClick={onSearch}><Search aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" className="size-[44px] [&_svg]:size-[24px]" aria-label={membersLabel} onClick={onOpenMembers}><Users aria-hidden="true" /></Button>
      </>}
      actions={active && <>
        <Button variant="outline" aria-haspopup="dialog" aria-label={`All chats${waitingWords}`} onClick={() => setRoomsOpen(true)}>All chats{waitingCount}</Button>
        <Button variant="outline" aria-label={membersLabel} onClick={onOpenMembers}><Users aria-hidden="true" />{manages ? 'Manage members' : 'Members'}</Button>
        <Button ref={wide ? searchButton : undefined} variant="ghost" size="icon" aria-label="Search this conversation" title="Search this conversation" aria-pressed={searchOpen} onClick={onSearch}><Search aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" aria-label="How chat works" title="How chat works" onClick={() => setHelpOpen(true)}><CircleHelp aria-hidden="true" /></Button>
        {actions}
      </>}
    />
    <section ref={frameRef} aria-label="Chat workspace" className="chat-workspace flex min-h-0 min-w-0 flex-col overflow-hidden nav:!h-[calc(var(--chat-available-height,calc(var(--app-h)-11rem))-var(--bottom-nav-h)-var(--safe-bottom)-1.5rem)]">
      {loading ? (
        <div aria-label="Loading chat" className="space-y-2.5 p-3"><div className="skeleton ml-11 h-16 w-3/5 rounded-2xl" /><div className="skeleton ml-auto h-14 w-1/2 rounded-2xl" /><div className="skeleton ml-11 h-20 w-2/3 rounded-2xl" /></div>
      ) : error ? (
        <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto"><RoadMessage state="failed" title="Chat did not load" action={<Button variant="outline" onClick={onRetry}>Retry</Button>}>{error}</RoadMessage></div>
      ) : active ? children : rooms.length > 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 nav:p-0 nav:pr-1"><div className="max-w-2xl"><ChatRoomList rooms={rooms} activeId={null} unread={unread} onSelect={select} /></div></div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto"><RoadMessage title="No chats yet">Your team, your Oscar and invited programme chats will appear here.</RoadMessage></div>
      )}
    </section>
    <Dialog open={roomsOpen && Boolean(active)} onOpenChange={setRoomsOpen}><DialogContent className="max-w-lg bg-background">
      <DialogHeader><DialogTitle>All chats</DialogTitle><DialogDescription className="sr-only">Choose the conversation to open.</DialogDescription></DialogHeader>
      <div className="mt-3"><ChatRoomList rooms={rooms} activeId={active?.id ?? null} unread={unread} onSelect={select} /></div>
      <Button type="button" variant="outline" className="mt-5 w-full nav:hidden" onClick={() => { setRoomsOpen(false); setHelpOpen(true) }}><CircleHelp aria-hidden="true" />How chat works</Button>
    </DialogContent></Dialog>
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>How chat works</DialogTitle><DialogDescription>Rooms are created automatically from programmes and their Papas.</DialogDescription></DialogHeader><div className="mt-4 space-y-3.5 text-body"><p><strong>Programme chat:</strong> every open programme has one main chat. Active officers assigned to that programme join automatically. Open <strong>All chats</strong> and choose “programme chat” under the programme’s name.</p><p><strong>Papa rooms:</strong> adding a Papa to a programme creates their room automatically. Their name appears under the programme in All chats. The Papa’s duty officers join automatically; anyone else needs an invitation to that room.</p><p><strong>Music Ministers:</strong> all the music ministers of a programme share one room, created with the first of them. The duty officers of any of them join automatically.</p><p><strong>Add members:</strong> open the exact room, then its <strong>members</strong>, then <strong>Add people</strong>. You can also invite additional officers to the main programme chat. Invitations apply only to the selected room.</p><p><strong>Oscar chats:</strong> every Oscar has its own room for its members. The Oscar’s head, executives and admins moderate it.</p><p><strong>Mentions:</strong> type @ and choose a name to alert that officer, or @all to alert everyone in the room. A name typed without choosing it from the list alerts nobody.</p><p><strong>Restricted messages:</strong> type @@ and choose a name to send a message that only the people named, executives and admins can read.</p><p className="text-muted-foreground">Executives and admins always have access. Archived programmes are unavailable.</p></div></DialogContent></Dialog>
  </>
}
