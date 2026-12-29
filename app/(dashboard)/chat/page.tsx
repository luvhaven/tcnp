'use client'

import { startTransition, Suspense, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, MessagesSquare } from 'lucide-react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useChatUnreadRooms } from '@/hooks/useChatUnreadRooms'
import type { ChatRoomSummary, ChatRoomsResponse } from '@/lib/chat-access'
import { isPlatformAdministrator } from '@/lib/utils'
import ChatSystem from '@/components/chat/ChatSystem'
import TeamChatRoom from '@/components/chat/TeamChatRoom'
import { ChatWorkspace } from '@/components/chat/ChatWorkspace'
import { ChatMembersPanel } from '@/components/chat/ChatMembersPanel'
import { AdminChatControls } from '@/components/chat/AdminChatControls'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/button'

function ChatContent() {
  // `isError` is not the same as no user: it means the profile read never
  // got an answer, so telling this officer to sign in would be a lie about
  // a session they still have.
  const { data: me, isLoading: userLoading, isError: userFailed, refetch: refetchUser } = useCurrentUser()
  // A failed refresh of a profile already held changes nothing on screen.
  const userUnavailable = userFailed && !me
  const params = useSearchParams()
  const unread = useChatUnreadRooms()
  const requestKey = params.toString()
  const [selection, setSelection] = useState<{ id: string; requestKey: string } | null>(null)
  const selected = selection?.requestKey === requestKey ? selection.id : null
  const [membersOpen, setMembersOpen] = useState(false)
  const [version, setVersion] = useState(0)
  const [consumedSeeds, setConsumedSeeds] = useState<string[]>([])
  const query = useQuery<ChatRoomsResponse>({
    queryKey: ['chat-rooms', me?.id, me?.role, me?.team, me?.has_admin_access],
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/chat/rooms', { signal, cache: 'no-store' })
      const body = await response.json()
      if (!response.ok) throw Object.assign(new Error(body.error || 'Conversations could not load.'), { status: response.status })
      return body
    },
    // The list changes rarely, and room, membership and deletion events refresh
    // it straight away. Each request runs about ten database queries on the
    // server, so the timer is only a slow safety net.
    enabled: Boolean(me), staleTime: 30_000, refetchInterval: 60_000, retry: 1,
  })
  // Refused is not the same as unreachable. A refusal hides the rooms at once;
  // a check that got no answer on weak signal keeps them, and the open
  // conversation with whatever is being typed in it.
  const refused = query.isError && [401, 403].includes((query.error as { status?: number } | null)?.status ?? 0)
  const roomsUnavailable = query.isError && (refused || !query.data)
  const rooms = roomsUnavailable ? [] : query.data?.rooms ?? []
  const requestedProgram = params.get('programId') || params.get('program')
  const requestedPapa = params.get('papaId') || params.get('papa')
  const requestedTeam = params.get('team')
  const requestedId = params.get('roomId')
  const hasRequestedRoom = Boolean(requestedId || requestedPapa || requestedProgram || requestedTeam)
  const requestedRoom = rooms.find(room => requestedId ? room.id === requestedId : requestedPapa
    ? room.papaId === requestedPapa && (!requestedProgram || room.programId === requestedProgram)
    // A program with a team value is its Music Ministers room; without one, the Program chat.
    : requestedProgram ? room.programId === requestedProgram && !room.papaId && room.team === requestedTeam
      : requestedTeam ? room.team === requestedTeam : false)
  const active = selected ? rooms.find(room => room.id === selected) : requestedRoom || (!hasRequestedRoom ? rooms.find(room => room.kind === 'program') || rooms.find(room => room.kind === 'papa' || room.kind === 'music') || rooms[0] : undefined)
  // Addresses written by selectRoom below. They change useSearchParams like a
  // navigation would, but they are not one: the workspace (and its remembered
  // Programs/Teams choices) must not be remounted for them.
  const [ownKeys, setOwnKeys] = useState<string[]>([])
  const [workspaceKey, setWorkspaceKey] = useState(requestKey)
  if (requestKey !== workspaceKey && !ownKeys.includes(requestKey)) setWorkspaceKey(requestKey)
  const selectRoom = (room: ChatRoomSummary) => {
    // The picked room goes in the address so a refresh or a shared link opens
    // it. The other room params named the previous room, and a ?message= seed
    // or ?highlight= belonged to it, so they go; anything else is kept.
    const url = new URL(window.location.href)
    for (const name of ['programId', 'program', 'papaId', 'papa', 'team', 'message', 'highlight']) url.searchParams.delete(name)
    url.searchParams.set('roomId', room.id)
    const nextKey = url.searchParams.toString()
    // One transition with the router's own update for replaceState, so no
    // render sees the new selection against the old address (or vice versa).
    startTransition(() => {
      setOwnKeys(previous => previous.includes(nextKey) ? previous : [...previous, nextKey])
      setSelection({ id: room.id, requestKey: nextKey })
      setMembersOpen(false)
      window.history.replaceState(null, '', url)
    })
  }
  const platform = isPlatformAdministrator(me?.role, me?.has_admin_access)
  const loading = userLoading || (Boolean(me) && query.isPending)
  const initialMessage = !selected && !consumedSeeds.includes(requestKey) ? params.get('message') || undefined : undefined
  useEffect(() => {
    if (active && initialMessage) setConsumedSeeds(previous => previous.includes(requestKey) ? previous : [...previous, requestKey])
  }, [active?.id, initialMessage, requestKey])

  return <div className="min-w-0 nav:space-y-4">
    {/* Phones: the conversation is the page. The tab bar already says "Chat". */}
    <div className="hidden items-center gap-3 nav:flex"><span className="flex h-10 w-10 items-center justify-center rounded-xl border bg-card text-primary"><MessagesSquare className="h-5 w-5" /></span><div><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Chat</h1><p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">Stay connected. Keep everyone in step.</p></div></div>
    {!loading && !roomsUnavailable && hasRequestedRoom && !requestedRoom && !selected && <p role="status" className="rounded-xl border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">This conversation is unavailable. It may be archived, or you may need an invitation. Choose another conversation from the dropdowns.</p>}
    {!loading && me && !me.team && !platform && <details className="rounded-xl border bg-card px-4 py-3"><summary className="cursor-pointer text-sm font-medium">Choose your team</summary><div className="pt-3"><TeamChatRoom joinOnly /></div></details>}
    <ChatWorkspace key={`${me?.id}:${workspaceKey}`} rooms={rooms} selectedRoomId={active?.id ?? null} loading={loading}
      error={userUnavailable ? 'Your account could not be loaded. Check your connection and retry.'
        : roomsUnavailable ? 'Conversations could not load. Check your connection and retry.'
        : !me && !userLoading ? 'Sign in to load your conversations.' : null}
      canManageMembers={query.data?.canManageMembers} showConversationInitially={hasRequestedRoom} unread={unread}
      onSelectRoom={selectRoom} onRetry={() => { void (userUnavailable ? refetchUser() : query.refetch()) }} onOpenMembers={() => setMembersOpen(true)}
      actions={active && platform ? <AdminChatControls programId={active.programId} papaId={active.papaId} programName={active.kind === 'program' || active.kind === 'papa' ? active.label : active.kind === 'music' ? `${active.label}, ${active.programName}` : null} team={active.team} teamName={active.kind === 'team' || active.kind === 'oscar' ? active.label : null} canManageAll onChanged={() => setVersion(value => value + 1)} /> : null}>
      {active && me && <ErrorBoundary key={`${active.id}:${version}`} fallback={<div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><AlertTriangle className="h-6 w-6 text-muted-foreground" /><p className="text-sm">This conversation could not display.</p><Button variant="outline" onClick={() => setVersion(value => value + 1)}>Try again</Button></div>}><ChatSystem key={`${me.id}:${active.id}:${version}`} programId={active.programId ?? undefined} papaId={active.papaId ?? undefined} team={active.team ?? undefined} roomLabel={active.label} initialMessage={initialMessage} embedded onOpenMembers={() => setMembersOpen(true)} /></ErrorBoundary>}
    </ChatWorkspace>
    {active && <ChatMembersPanel key={active.id} room={active} open={membersOpen} onOpenChange={setMembersOpen} />}
  </div>
}

export default function ChatPage() {
  return <Suspense fallback={<div aria-label="Loading chat" className="skeleton h-[70dvh] rounded-2xl" />}><ChatContent /></Suspense>
}
