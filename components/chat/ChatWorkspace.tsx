'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Search, Users } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { chatRoomTitle } from '@/lib/chat-room-list'
import { NO_UNREAD_ROOMS, unreadAcross, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { cn } from '@/lib/utils'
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
  /** Room for the list and the conversation side by side. Otherwise one at a time. */
  wide: boolean
  /** With one at a time: the conversation, not the list. */
  showConversation: boolean
  canManageMembers?: boolean
  /** Unread messages per room id; rooms with none are absent. */
  unread?: UnreadRooms
  /** How many are in the open room, and whether it is connected. */
  facts?: { members: number; online: number; state: 'connected' | 'connecting' | 'updating' | 'offline' } | null
  searchOpen?: boolean
  onSearch?: () => void
  onSelectRoom: (room: ChatRoomSummary) => void
  /** Back to the list, where the two take turns. */
  onBack?: () => void
  onRetry: () => void
  onOpenMembers?: () => void
  /** Export and archive, for administrators. On a phone they are in the members sheet. */
  actions?: React.ReactNode
  children: React.ReactNode
}

const STATE_WORDS = { connecting: 'Connecting', updating: 'Updating', offline: 'Offline' } as const

/**
 * The chats this officer may open and the conversation, like a messaging app:
 * side by side on a wide screen, one at a time on a phone. The title strip
 * names the open room, and nothing below repeats it. A conversation that is not
 * on screen is not mounted, because mounting it marks it read.
 */
export function ChatWorkspace({ rooms, selectedRoomId, loading, error, wide, showConversation, canManageMembers, unread = NO_UNREAD_ROOMS, facts, searchOpen = false, onSearch, onSelectRoom, onBack, onRetry, onOpenMembers, actions, children }: Props) {
  const frameRef = useRef<HTMLElement>(null)
  const beside = useNavWide()
  const [helpOpen, setHelpOpen] = useState(false)
  const conversation = wide || showConversation
  const active = loading || error || !conversation ? undefined : rooms.find(room => room.id === selectedRoomId)
  const waiting = unreadAcross(unread, rooms.filter(room => room.id !== selectedRoomId).map(room => room.id))
  const waitingWords = waiting.unread > 0 ? `, ${waiting.unread} unread in other rooms${waiting.mentions > 0 ? ', you were mentioned' : ''}` : ''
  const manages = canManageMembers && active?.kind !== 'team' && active?.kind !== 'oscar'
  const membersLabel = active && `${manages ? 'Manage members' : 'Members'} of ${active.label}`
  // One line, cut at its end: a lost connection comes first, so it is never what is cut.
  const about = active && [
    facts && facts.state !== 'connected' ? STATE_WORDS[facts.state] : null,
    active.kind === 'papa' || active.kind === 'music' ? active.programName : null,
    facts?.state === 'connected' && facts.members > 0 ? `${facts.members} ${facts.members === 1 ? 'member' : 'members'}, ${facts.online} online` : null,
  ].filter(Boolean).join(', ')

  // A conversation has the whole phone to itself; its back button returns to the tab bar.
  const fullScreen = !wide && showConversation
  useEffect(() => {
    document.documentElement.classList.toggle('chat-conversation-open', fullScreen)
    return () => document.documentElement.classList.remove('chat-conversation-open')
  }, [fullScreen])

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
      // On a small phone a long name stops at two lines, so the messages keep their room.
      title={active ? <span className="line-clamp-2">{chatRoomTitle(active)}</span> : 'Chat'}
      description={about ? <span className="line-clamp-1">{about}</span> : undefined}
      leading={fullScreen && onBack && <button type="button" onClick={onBack} aria-label={`Back to all chats${waitingWords}`} className="flex h-[44px] min-w-[44px] items-center justify-center rounded-md">
        <ChevronLeft aria-hidden="true" className="h-[24px] w-[24px] shrink-0" />
        {/* Beside the arrow and clear of the room's name, which an @ would otherwise seem to belong to. The exact count is in the list and the label. The smallest phones give its room to a large name. */}
        {waiting.unread > 0 && <span aria-hidden="true" className="-ml-1 mr-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-hood-foreground px-1 text-caption font-bold tabular-nums text-hood large-text:max-[359px]:hidden">{waiting.mentions > 0 ? '@' : waiting.unread > 9 ? '9+' : waiting.unread}</span>}
      </button>}
      // In px, so that with enlarged text the room goes to the name.
      quick={active && <>
        <Button ref={beside ? undefined : searchButton} variant="ghost" size="icon" className="size-[44px] [&_svg]:size-[24px]" aria-label="Search this conversation" aria-pressed={searchOpen} onClick={onSearch}><Search aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" className="size-[44px] [&_svg]:size-[24px]" aria-label={membersLabel} onClick={onOpenMembers}><Users aria-hidden="true" /></Button>
      </>}
      actions={active && <>
        <Button variant="outline" aria-label={membersLabel} onClick={onOpenMembers}><Users aria-hidden="true" />{manages ? 'Manage members' : 'Members'}</Button>
        <Button ref={beside ? searchButton : undefined} variant="ghost" size="icon" aria-label="Search this conversation" title="Search this conversation" aria-pressed={searchOpen} onClick={onSearch}><Search aria-hidden="true" /></Button>
        {actions}
      </>}
    />
    <section ref={frameRef} aria-label="Chat workspace" className="chat-workspace flex min-h-0 min-w-0 gap-5 overflow-hidden">
      {/* Kept while a phone shows the conversation, so Back returns to the same place in it. */}
      <div className={cn('h-full min-h-0 min-w-0 flex-col overflow-hidden bg-card text-card-foreground nav:rounded-xl', wide ? 'flex w-[min(20rem,42%)] shrink-0 xl:w-[min(22rem,38%)]' : conversation ? 'hidden' : 'flex flex-1')}>
        {loading ? <div aria-label="Loading chats" className="space-y-4 p-4"><div className="skeleton h-11 rounded-md" />{[0, 1, 2, 3, 4].map(row => <div key={row} className="flex items-center gap-3"><div className="skeleton h-11 w-11 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><div className="skeleton h-4 w-3/5 rounded" /><div className="skeleton h-3 w-2/5 rounded" /></div></div>)}</div>
          : error ? !conversation && <LoadFailed error={error} onRetry={onRetry} />
          : <ChatRoomList rooms={rooms} openId={conversation ? selectedRoomId : null} unread={unread} onSelect={room => { if (!conversation || room.id !== selectedRoomId) onSelectRoom(room) }} onHelp={() => setHelpOpen(true)} />}
      </div>
      {conversation && <div className="h-full min-h-0 min-w-0 flex-1">
        {loading ? <div aria-label="Loading chat" className="space-y-2.5 p-3"><div className="skeleton ml-11 h-16 w-3/5 rounded-2xl" /><div className="skeleton ml-auto h-14 w-1/2 rounded-2xl" /><div className="skeleton ml-11 h-20 w-2/3 rounded-2xl" /></div>
          : error ? <LoadFailed error={error} onRetry={onRetry} />
          : active ? children
          : <div className="flex h-full flex-col justify-center overflow-y-auto"><RoadMessage title={rooms.length ? 'No chat is open' : 'No chats yet'}>{rooms.length ? 'Choose one from the list.' : 'Your conversations will open here.'}</RoadMessage></div>}
      </div>}
    </section>
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>How chat works</DialogTitle><DialogDescription>Rooms are created automatically from programmes and their Papas.</DialogDescription></DialogHeader><div className="mt-4 space-y-3.5 text-body"><p><strong>Programme chat:</strong> every open programme has one main chat. Active officers assigned to that programme join automatically. Its chat carries the programme’s name.</p><p><strong>Papa rooms:</strong> adding a Papa to a programme creates their room automatically. Their name appears in the list of chats. The Papa’s duty officers join automatically; anyone else needs an invitation to that room.</p><p><strong>Music Ministers:</strong> all the music ministers of a programme share one room, created with the first of them. The duty officers of any of them join automatically.</p><p><strong>Add members:</strong> open the exact room, tap <strong>members</strong> at the top, then <strong>Add people</strong>. You can also invite additional officers to the main programme chat. Invitations apply only to the selected room.</p><p><strong>Oscar chats:</strong> every Oscar has its own room for its members. The Oscar’s head, executives and admins moderate it.</p><p><strong>Mentions:</strong> type @ and choose a name to alert that officer, or @all to alert everyone in the room. A name typed without choosing it from the list alerts nobody.</p><p><strong>Restricted messages:</strong> type @@ and choose a name to send a message that only the people named, executives and admins can read.</p><p><strong>Pinned messages:</strong> admins, the Head of Command, HOPs and executives can pin up to three messages at the top of a chat for everyone in it. Tap the pinned bar to go to the message.</p><p className="text-muted-foreground">Executives and admins always have access. When a programme is completed, its chats leave the list.</p></div></DialogContent></Dialog>
  </>
}

function LoadFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <div className="flex h-full flex-col justify-center overflow-y-auto"><RoadMessage state="failed" title="Chat did not load" action={<Button variant="outline" onClick={onRetry}>Retry</Button>}>{error}</RoadMessage></div>
}
