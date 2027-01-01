'use client'

import { useEffect, useRef, useState } from 'react'
import { MessagesSquare, RefreshCw } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { NO_UNREAD_ROOMS, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { isNativeShell } from '@/lib/native-shell'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChatRoomList } from './ChatRoomList'

type Props = {
  rooms: ChatRoomSummary[]
  selectedRoomId: string | null
  loading?: boolean
  error?: string | null
  /** Room for the list and the conversation side by side. Otherwise one at a time. */
  wide: boolean
  /** With one at a time: the conversation, not the list. */
  showConversation: boolean
  /** Unread messages per room id; rooms with none are absent. */
  unread?: UnreadRooms
  onSelectRoom: (room: ChatRoomSummary) => void
  onRetry: () => void
  children: React.ReactNode
}

/**
 * The chats this officer may open and the conversation, like a messaging app:
 * side by side on a wide screen, one at a time on a phone. A conversation that
 * is not on screen is not mounted, because mounting it marks it read.
 */
export function ChatWorkspace({ rooms, selectedRoomId, loading, error, wide, showConversation, unread = NO_UNREAD_ROOMS, onSelectRoom, onRetry, children }: Props) {
  const frameRef = useRef<HTMLElement>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const active = rooms.find(room => room.id === selectedRoomId)
  const conversation = wide || showConversation

  // A conversation has the whole phone to itself; its back button returns to the tab bar.
  const fullScreen = !wide && showConversation
  useEffect(() => {
    document.documentElement.classList.toggle('chat-conversation-open', fullScreen)
    return () => document.documentElement.classList.remove('chat-conversation-open')
  }, [fullScreen])

  const tallest = useRef(0)
  const width = useRef(0)
  useEffect(() => {
    const update = () => {
      const frame = frameRef.current
      if (!frame) return
      const height = window.visualViewport?.height ?? window.innerHeight
      // Turned on its side a phone is half as tall, which is not a keyboard:
      // measured against upright, the tab bar stayed hidden until it was turned back.
      if (window.innerWidth !== width.current) { width.current = window.innerWidth; tallest.current = 0 }
      // Compare with the tallest the window has been. In a browser only the
      // visual viewport shrinks for the keyboard; in the phone app the whole
      // window does, so comparing the two against each other never fired and
      // the tab bar stayed up over the message box.
      tallest.current = Math.max(tallest.current, window.innerHeight, height)
      document.documentElement.classList.toggle('chat-keyboard-open', height < tallest.current * 0.78)
      frame.style.setProperty('--chat-available-height', `${Math.max(220, height - frame.getBoundingClientRect().top)}px`)
    }
    // To show the message box an iPhone moves the whole page up behind the
    // keyboard. The chat has just been made to fit above it, so that move only
    // pushes the newest messages off the top: put the page back. Done after the
    // keyboard has settled, never while the page is being dragged, and not in
    // the phone app, whose window shrinks instead.
    const putBack = () => {
      const view = window.visualViewport
      if (!view || view.scale !== 1 || view.offsetTop <= 0 || isNativeShell()) return
      if (!frameRef.current?.contains(document.activeElement)) return
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
      // Measured while the page was moved, the chat would reach behind the keyboard.
      update()
    }
    const onKeyboard = () => { update(); putBack() }
    let settled: ReturnType<typeof setTimeout> | undefined
    const onFocus = () => { clearTimeout(settled); settled = setTimeout(putBack, 400) }
    const frame = frameRef.current
    update()
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', onKeyboard)
    frame?.addEventListener('focusin', onFocus)
    const observer = new ResizeObserver(update)
    if (frameRef.current?.parentElement) observer.observe(frameRef.current.parentElement)
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', onKeyboard)
      frame?.removeEventListener('focusin', onFocus)
      clearTimeout(settled)
      observer.disconnect()
      document.documentElement.classList.remove('chat-keyboard-open')
    }
  }, [])

  return <section ref={frameRef} aria-label="Chat workspace" className="chat-workspace flex min-h-0 min-w-0 overflow-hidden bg-card">
    {/* Kept while a phone shows the conversation, so Back returns to the same place in it. */}
    <div className={cn('h-full min-h-0 min-w-0 flex-col', wide ? 'flex w-[min(20rem,42%)] shrink-0 border-r xl:w-[min(22rem,38%)]' : conversation ? 'hidden' : 'flex flex-1')}>
      {loading ? <div aria-label="Loading chats" className="space-y-4 p-4"><div className="skeleton h-10 rounded-full" />{[0, 1, 2, 3, 4].map(row => <div key={row} className="flex items-center gap-3"><div className="skeleton h-11 w-11 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><div className="skeleton h-3.5 w-3/5 rounded" /><div className="skeleton h-3 w-2/5 rounded" /></div></div>)}</div>
        : error ? !wide && <LoadFailed error={error} onRetry={onRetry} />
        : <ChatRoomList rooms={rooms} openId={conversation ? selectedRoomId : null} unread={unread} onSelect={room => { if (!conversation || room.id !== selectedRoomId) onSelectRoom(room) }} onHelp={() => setHelpOpen(true)} />}
    </div>
    {conversation && <div className={cn('h-full min-h-0 min-w-0 flex-1', !wide && 'duration-200 animate-in fade-in slide-in-from-right-6 motion-reduce:animate-none')}>
      {loading ? <div aria-label="Loading chat" className="space-y-4 p-5"><div className="skeleton h-14 w-3/5 rounded-2xl" /><div className="skeleton ml-auto h-16 w-1/2 rounded-2xl" /></div>
        : error ? <LoadFailed error={error} onRetry={onRetry} />
        : active ? children
        : <div className="flex h-full flex-col items-center justify-center gap-3 bg-muted/20 p-6 text-center"><MessagesSquare aria-hidden="true" className="h-8 w-8 text-muted-foreground/60" /><p className="text-sm text-muted-foreground">{rooms.length ? 'Choose a chat to open it here.' : 'Your conversations will open here.'}</p></div>}
    </div>}
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>How chat works</DialogTitle><DialogDescription>Rooms are created automatically from programs and their Papas.</DialogDescription></DialogHeader><div className="space-y-4 text-sm leading-relaxed"><p><strong>Program chat:</strong> every open program has one main chat. Active officers assigned to that program join automatically. Its chat carries the program’s name.</p><p><strong>Papa rooms:</strong> adding a Papa to a program creates their room automatically. Their name appears in the list of chats. The Papa’s duty officers join automatically; anyone else needs an invitation to that room.</p><p><strong>Music Ministers:</strong> all the music ministers of a program share one room, created with the first of them. The duty officers of any of them join automatically.</p><p><strong>Add members:</strong> open the exact room, tap the <strong>members</strong> button at the top, then <strong>Add people</strong>. You can also invite additional officers to the main Program chat. Invitations apply only to the selected room.</p><p><strong>Oscar chats:</strong> every Oscar has its own room for its members. The Oscar’s head, executives and admins moderate it.</p><p><strong>Reply and like:</strong> on a phone, tap a message or hold your finger on it, then choose an emoji or <strong>Reply</strong>. Sliding the message to the right also starts a reply. On a computer, point at the message.</p><p><strong>Mentions:</strong> type @ and choose a name to alert that officer, or @all to alert everyone in the room. A name typed without choosing it from the list alerts nobody.</p><p><strong>Restricted messages:</strong> type @@ and choose a name to send a message that only the people named, executives and admins can read.</p><p><strong>Pinned messages:</strong> admins, the Head of Command, HOPs and executives can pin up to three messages at the top of a chat for everyone in it. Tap the pinned bar to go to the message.</p><p className="text-muted-foreground">Executives and admins always have access. When a program is completed, its chats leave the list.</p></div></DialogContent></Dialog>
  </section>
}

function LoadFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><p className="text-sm text-muted-foreground">{error}</p><Button variant="outline" onClick={onRetry}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button></div>
}
