'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleHelp, MessageSquare, RefreshCw, Users } from 'lucide-react'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { NO_UNREAD_ROOMS, unreadAcross, unreadLabel, unreadSuffix, type UnreadRooms } from '@/lib/chat-unread-rooms'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

type Mode = 'program' | 'team' | 'oscar'

type Props = {
  rooms: ChatRoomSummary[]
  selectedRoomId: string | null
  loading?: boolean
  error?: string | null
  canManageMembers?: boolean
  showConversationInitially?: boolean
  /** Unread messages per room id; rooms with none are absent. */
  unread?: UnreadRooms
  onSelectRoom: (room: ChatRoomSummary) => void
  onRetry: () => void
  onOpenMembers?: () => void
  actions?: React.ReactNode
  children: React.ReactNode
}

/** Compact selectors above one full-width conversation, using authorized rooms only. */
export function ChatWorkspace({ rooms, selectedRoomId, loading, error, canManageMembers, unread = NO_UNREAD_ROOMS, onSelectRoom, onRetry, onOpenMembers, actions, children }: Props) {
  const frameRef = useRef<HTMLElement>(null)
  const [remembered, setRemembered] = useState<{ team?: string; oscar?: string; program?: string }>({})
  const [helpOpen, setHelpOpen] = useState(false)
  const active = rooms.find(room => room.id === selectedRoomId)
  const teams = rooms.filter(room => room.kind === 'team')
  const oscars = rooms.filter(room => room.kind === 'oscar')
  const programRooms = rooms.filter(room => room.kind === 'program' || room.kind === 'papa' || room.kind === 'music')
  const programs = useMemo(() => [...new Map(programRooms.map(room => [room.programId!, room.programName || room.label])).entries()], [programRooms])
  const modeOf = (room: ChatRoomSummary): Mode => room.kind === 'team' || room.kind === 'oscar' ? room.kind : 'program'
  const mode: Mode = active ? modeOf(active) : programRooms.length ? 'program' : teams.length ? 'team' : 'oscar'
  const roomsFor = (value: Mode) => value === 'team' ? teams : value === 'oscar' ? oscars : programRooms
  const currentProgramRooms = programRooms.filter(room => room.programId === active?.programId)
  // Rooms other than the open one that hold unread messages; mentions first.
  const waiting = rooms.filter(room => room.id !== selectedRoomId && unread[room.id])
    .sort((a, b) => Number(unread[b.id].mentions > 0) - Number(unread[a.id].mentions > 0) || unread[b.id].unread - unread[a.id].unread)
  const waitingName = (room: ChatRoomSummary) => room.kind === 'papa' || room.kind === 'music' ? `${room.programName || 'Program'} · ${room.label}` : room.kind === 'program' ? room.programName || room.label : room.label
  const tabUnread = (value: Mode) => unreadAcross(unread, roomsFor(value).filter(room => room.id !== selectedRoomId).map(room => room.id))
  const select = (room: ChatRoomSummary | undefined) => {
    if (!room) return
    setRemembered(previous => ({ ...previous, [modeOf(room)]: room.id }))
    onSelectRoom(room)
  }
  const switchMode = (next: Mode) => {
    if (active && next === mode) return
    if (active) setRemembered(previous => ({ ...previous, [mode]: active.id }))
    const options = roomsFor(next)
    select(options.find(room => room.id === remembered[next]) || options[0])
  }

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
    return () => {
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
      observer.disconnect()
      document.documentElement.classList.remove('chat-keyboard-open')
    }
  }, [])

  const selectClass = 'h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-base shadow-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm'

  return <section ref={frameRef} aria-label="Chat workspace" className="chat-workspace flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card">
    <header className="relative grid shrink-0 grid-cols-2 items-end gap-2 border-b p-2 sm:flex sm:flex-wrap sm:gap-3 sm:p-3 sm:px-4">
      {/* On a phone the tabs and the room buttons share one row, each with its
          own space; on wider screens they are items of the header itself. */}
      {rooms.length > 0 && <div className="col-span-2 flex min-w-0 items-center gap-1 sm:contents">
      <div className="min-w-0 flex-1 overflow-x-auto sm:flex-none"><div role="group" aria-label="Chat type" className="inline-flex h-12 shrink-0 items-center gap-1 rounded-lg bg-muted p-1 sm:h-10">
        {([['program', 'Programmes'], ['team', 'Teams'], ['oscar', 'Oscars']] as const).filter(([value]) => roomsFor(value).length > 0).map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => switchMode(value)} className={cn('h-10 rounded-md px-2 text-sm sm:h-8 sm:px-3 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', mode === value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}>{tabUnread(value).unread > 0 ? <>{label}<span aria-hidden="true" className="ml-1 inline-block h-2 w-2 rounded-full bg-destructive align-middle sm:hidden" /><span className="sr-only inline-flex items-center sm:not-sr-only sm:ml-1.5 sm:min-w-[1.125rem] justify-center sm:px-1 rounded-full bg-destructive text-caption font-semibold leading-[1.125rem] text-destructive-foreground"><span className="sr-only">, </span>{tabUnread(value).mentions > 0 && <span aria-label="you were mentioned,">@&nbsp;</span>}{unreadLabel(tabUnread(value).unread)}<span className="sr-only"> unread</span></span></> : label}</button>)}
      </div>
      </div>
      {active && <div className="ml-auto flex h-10 shrink-0 items-center gap-1 sm:order-last"><Button variant="ghost" size="sm" className="h-10 gap-2 px-2.5 sm:px-3" title={canManageMembers && mode === 'program' ? 'Manage members of this room' : 'View room members'} aria-label={`${canManageMembers && mode === 'program' ? 'Manage members' : 'Members'} of ${active.label}`} onClick={onOpenMembers}><Users className="h-4 w-4" /><span className="hidden sm:inline">{canManageMembers && mode === 'program' ? 'Manage members' : 'Members'}</span></Button><Button variant="ghost" size="icon" className="h-10 w-10" aria-label="How chat works" title="How chat works" onClick={() => setHelpOpen(true)}><CircleHelp className="h-4 w-4" /></Button>{actions}</div>}
      </div>}
      {mode === 'program' && programs.length > 0 && <>
        <div className="min-w-0 flex-1 basis-44 sm:max-w-xs"><label htmlFor="chat-program" className="sr-only text-caption font-medium text-muted-foreground sm:not-sr-only sm:mb-1 sm:block">Program</label><select id="chat-program" className={selectClass} value={active?.programId || ''} onChange={event => { const options = programRooms.filter(room => room.programId === event.target.value); select(options.find(room => room.kind === 'program') || options[0]) }}>
          {!active?.programId && <option value="" disabled>Select a program</option>}
          {programs.map(([id, name]) => <option key={id} value={id}>{name}{unreadSuffix(unreadAcross(unread, programRooms.filter(room => room.programId === id && room.id !== selectedRoomId).map(room => room.id)))}</option>)}
        </select></div>
        {currentProgramRooms.length > 0 && <div className="min-w-0 flex-1 basis-44 sm:max-w-xs"><label htmlFor="chat-room" className="sr-only text-caption font-medium text-muted-foreground sm:not-sr-only sm:mb-1 sm:block">Room</label><select id="chat-room" className={selectClass} value={active?.id || ''} onChange={event => select(currentProgramRooms.find(room => room.id === event.target.value))}>{currentProgramRooms.map(room => <option key={room.id} value={room.id}>{room.kind === 'program' ? 'Program chat' : room.kind === 'music' ? room.label : `Papa · ${room.label}`}{room.id === selectedRoomId ? '' : unreadSuffix(unread[room.id])}</option>)}</select></div>}
      </>}
      {mode === 'team' && teams.length > 0 && <div className="col-span-2 min-w-0 flex-1 basis-44 sm:max-w-xs"><label htmlFor="chat-team" className="sr-only text-caption font-medium text-muted-foreground sm:not-sr-only sm:mb-1 sm:block">Team</label><select id="chat-team" className={selectClass} value={active?.id || ''} onChange={event => select(teams.find(room => room.id === event.target.value))}>{!active && <option value="" disabled>Select a team</option>}{teams.map(room => <option key={room.id} value={room.id}>{room.label}{room.id === selectedRoomId ? '' : unreadSuffix(unread[room.id])}</option>)}</select></div>}
      {mode === 'oscar' && oscars.length > 0 && <div className="col-span-2 min-w-0 flex-1 basis-44 sm:max-w-xs"><label htmlFor="chat-oscar" className="sr-only text-caption font-medium text-muted-foreground sm:not-sr-only sm:mb-1 sm:block">Oscar</label><select id="chat-oscar" className={selectClass} value={active?.id || ''} onChange={event => select(oscars.find(room => room.id === event.target.value))}>{!active && <option value="" disabled>Select an Oscar</option>}{oscars.map(room => <option key={room.id} value={room.id}>{room.label}{room.id === selectedRoomId ? '' : unreadSuffix(unread[room.id])}</option>)}</select></div>}
    </header>
    {waiting.length > 0 && <nav aria-label="Rooms with unread messages" className="flex shrink-0 items-center gap-2 overflow-x-auto border-b bg-muted/30 px-2 py-1.5 sm:px-4 [.chat-keyboard-open_&]:hidden">
      <span className="shrink-0 text-caption font-medium text-muted-foreground">Unread</span>
      {waiting.slice(0, 8).map(room => <button type="button" key={room.id} onClick={() => select(room)}
        aria-label={`Open ${waitingName(room)}, ${unread[room.id].unread} unread${unread[room.id].mentions > 0 ? ', you were mentioned' : ''}`}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-background pl-3 pr-1.5 text-caption font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <span className="max-w-[11rem] truncate">{waitingName(room)}</span>
        {unread[room.id].mentions > 0 && <span aria-hidden="true" className="inline-flex h-[1.125rem] w-[1.125rem] items-center justify-center rounded-full bg-primary text-caption font-bold leading-none text-primary-foreground">@</span>}
        <span aria-hidden="true" className="inline-flex min-w-[1.125rem] items-center justify-center rounded-full bg-destructive px-1 text-caption font-semibold leading-[1.125rem] text-destructive-foreground">{unreadLabel(unread[room.id].unread)}</span>
      </button>)}
    </nav>}
    <div className="min-h-0 flex-1">
      {loading ? <div aria-label="Loading chat" className="space-y-4 p-5"><div className="skeleton h-14 w-3/5 rounded-xl" /><div className="skeleton ml-auto h-16 w-1/2 rounded-xl" /></div> : error ? <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><p className="text-sm text-muted-foreground">{error}</p><Button variant="outline" onClick={onRetry}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button></div> : active ? children : <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><MessageSquare className="h-7 w-7 text-muted-foreground" /><p className="text-sm text-muted-foreground">{rooms.length ? 'Select a conversation above.' : 'Your team, your Oscar and invited program chats will appear here.'}</p></div>}
    </div>
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>How chat works</DialogTitle><DialogDescription>Rooms are created automatically from programs and their Papas.</DialogDescription></DialogHeader><div className="space-y-4 text-sm leading-relaxed"><p><strong>Program chat:</strong> every open program has one main chat. Active officers assigned to that program join automatically. Choose the program, then select “Program chat” under Room.</p><p><strong>Papa rooms:</strong> adding a Papa to a program creates their room automatically. Their name appears under Room. The Papa’s duty officers join automatically; anyone else needs an invitation to that room.</p><p><strong>Music Ministers:</strong> all the music ministers of a program share one room, created with the first of them. The duty officers of any of them join automatically.</p><p><strong>Add members:</strong> choose the exact room, open <strong>Manage members</strong>, then <strong>Add people</strong>. You can also invite additional officers to the main Program chat. Invitations apply only to the selected room.</p><p><strong>Oscar chats:</strong> every Oscar has its own room for its members. The Oscar’s head, executives and admins moderate it.</p><p><strong>Mentions:</strong> type @ and choose a name to alert that officer, or @all to alert everyone in the room. A name typed without choosing it from the list alerts nobody.</p><p><strong>Restricted messages:</strong> type @@ and choose a name to send a message that only the people named, executives and admins can read.</p><p className="text-muted-foreground">Executives and admins always have access. Archived programs are unavailable.</p></div></DialogContent></Dialog>
  </section>
}
