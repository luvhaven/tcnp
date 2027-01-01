'use client'

import { startTransition, Suspense, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useChatUnreadRooms } from '@/hooks/useChatUnreadRooms'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useWarmChats } from '@/hooks/useWarmChats'
import type { ChatRoomSummary, ChatRoomsResponse } from '@/lib/chat-access'
import { isPlatformAdministrator } from '@/lib/utils'
import { PageHood } from '@/components/route/PageHood'
import { RoadMessage } from '@/components/route/EmptyRoad'
import ChatSystem, { type ChatRoomFacts } from '@/components/chat/ChatSystem'
import TeamChatRoom from '@/components/chat/TeamChatRoom'
import { ChatWorkspace } from '@/components/chat/ChatWorkspace'
import { ChatMembersPanel } from '@/components/chat/ChatMembersPanel'
import { AdminChatControls } from '@/components/chat/AdminChatControls'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/button'

/** The address parameters that name a room, or belong to the one it names. */
const ROOM_PARAMS = ['roomId', 'programId', 'program', 'papaId', 'papa', 'team', 'message', 'highlight']

function ChatContent() {
  // `isError` is not the same as no user: it means the profile read never
  // got an answer, so telling this officer to sign in would be a lie about
  // a session they still have.
  const { data: me, isLoading: userLoading, isError: userFailed, refetch: refetchUser } = useCurrentUser()
  // A failed refresh of a profile already held changes nothing on screen.
  const userUnavailable = userFailed && !me
  const params = useSearchParams()
  const unread = useChatUnreadRooms()
  // Below this the list of chats and the conversation take turns, and the
  // address says which: with a room in it the conversation, without one the list.
  const wide = useMediaQuery('(min-width: 1024px)')
  const requestKey = params.toString()
  const [selection, setSelection] = useState<{ id: string; requestKey: string } | null>(null)
  const selected = selection?.requestKey === requestKey ? selection.id : null
  const [membersOpen, setMembersOpen] = useState(false)
  const [version, setVersion] = useState(0)
  const [facts, setFacts] = useState<ChatRoomFacts | null>(null)
  // The room being searched. Another room opens without the search.
  const [searching, setSearching] = useState<string | null>(null)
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
  useWarmChats(me?.id, rooms, unread)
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
  // On a wide screen the first chat opens by itself, and stays the open one
  // when the order of the chats changes under it.
  const [firstId, setFirstId] = useState<string | null>(null)
  const opensFirst = wide && !selected && !hasRequestedRoom
  const active = selected ? rooms.find(room => room.id === selected) : requestedRoom || (opensFirst ? rooms.find(room => room.id === firstId) || rooms.find(room => room.kind === 'program') || rooms.find(room => room.kind === 'papa' || room.kind === 'music') || rooms[0] : undefined)
  const nextFirstId = opensFirst ? active?.id ?? firstId : null
  if (nextFirstId !== firstId) setFirstId(nextFirstId)
  // Addresses written by selectRoom below. They change useSearchParams like a
  // navigation would, but they are not one: the workspace (and its remembered
  // search and filter) must not be remounted for them.
  const [ownKeys, setOwnKeys] = useState<string[]>([])
  const [workspaceKey, setWorkspaceKey] = useState(requestKey)
  if (requestKey !== workspaceKey && !ownKeys.includes(requestKey)) setWorkspaceKey(requestKey)
  const selectRoom = (room: ChatRoomSummary) => {
    // The picked room goes in the address so a refresh or a shared link opens
    // it. The other room params named the previous room, and a ?message= seed
    // or ?highlight= belonged to it, so they go; anything else is kept.
    const url = new URL(window.location.href)
    for (const name of ROOM_PARAMS) url.searchParams.delete(name)
    url.searchParams.set('roomId', room.id)
    const nextKey = url.searchParams.toString()
    // One transition with the router's own update for replaceState, so no
    // render sees the new selection against the old address (or vice versa).
    startTransition(() => {
      setOwnKeys(previous => [...new Set([...previous, requestKey, nextKey])])
      setSelection({ id: room.id, requestKey: nextKey })
      setMembersOpen(false)
      setSearching(null)
      // Opened from the list on a phone, the conversation is a step of its own,
      // so the phone's Back returns to the list.
      if (!wide && !hasRequestedRoom) window.history.pushState({ chatFromList: true }, '', url)
      else window.history.replaceState(null, '', url)
    })
  }
  const closeRoom = () => {
    setMembersOpen(false)
    setSearching(null)
    if (window.history.state?.chatFromList) { window.history.back(); return }
    // Opened by a link or a notification: there is no list behind it to go back to.
    const url = new URL(window.location.href)
    for (const name of ROOM_PARAMS) url.searchParams.delete(name)
    startTransition(() => {
      setOwnKeys(previous => [...new Set([...previous, requestKey, url.searchParams.toString()])])
      setSelection(null)
      window.history.replaceState(null, '', url)
    })
  }
  const platform = isPlatformAdministrator(me?.role, me?.has_admin_access)
  const loading = userLoading || (Boolean(me) && query.isPending)
  const initialMessage = !selected && !consumedSeeds.includes(requestKey) ? params.get('message') || undefined : undefined
  useEffect(() => {
    if (active && initialMessage) setConsumedSeeds(previous => previous.includes(requestKey) ? previous : [...previous, requestKey])
  }, [active?.id, initialMessage, requestKey])

  const showConversation = hasRequestedRoom && (loading || Boolean(active))
  const roomActions = active && platform ? <AdminChatControls programId={active.programId} papaId={active.papaId} programName={active.kind === 'program' || active.kind === 'papa' ? active.label : active.kind === 'music' ? `${active.label}, ${active.programName}` : null} team={active.team} teamName={active.kind === 'team' || active.kind === 'oscar' ? active.label : null} canManageAll onChanged={() => setVersion(value => value + 1)} /> : null

  return <div className="min-w-0 nav:space-y-4">
    {!loading && !roomsUnavailable && hasRequestedRoom && !requestedRoom && !selected && <p role="status" className="mx-3 my-3 rounded-lg bg-card px-4 py-3 text-body nav:mx-0 nav:mt-0">This conversation is unavailable. The programme may be completed, or you may need an invitation. Choose another chat from the list.</p>}
    {!loading && me && !me.team && !platform && (wide || !showConversation) && <details className="mx-3 my-3 rounded-xl bg-card nav:mx-0 nav:mt-0"><summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 text-row [&::-webkit-details-marker]:hidden">Choose your team<ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0" /></summary><div className="border-t p-4"><TeamChatRoom joinOnly /></div></details>}
    <ChatWorkspace key={`${me?.id}:${workspaceKey}`} rooms={rooms} selectedRoomId={active?.id ?? null} loading={loading}
      error={userUnavailable ? 'Your account could not be loaded. Check your connection and retry.'
        : roomsUnavailable ? 'Conversations could not load. Check your connection and retry.'
        : !me && !userLoading ? 'Sign in to load your conversations.' : null}
      wide={wide} showConversation={showConversation} canManageMembers={query.data?.canManageMembers} unread={unread}
      facts={facts && facts.roomId === active?.id ? facts : null} searchOpen={Boolean(active) && searching === active?.id} onSearch={() => setSearching(current => current === active?.id ? null : active?.id ?? null)}
      onSelectRoom={selectRoom} onBack={closeRoom} onRetry={() => { void (userUnavailable ? refetchUser() : query.refetch()) }} onOpenMembers={() => setMembersOpen(true)}
      actions={roomActions}>
      {active && me && <ErrorBoundary key={`${active.id}:${version}`} fallback={<RoadMessage state="failed" title="This conversation could not display" className="h-full justify-center" action={<Button variant="outline" onClick={() => setVersion(value => value + 1)}>Try again</Button>} />}><ChatSystem key={`${me.id}:${active.id}:${version}`} programId={active.programId ?? undefined} papaId={active.papaId ?? undefined} team={active.team ?? undefined} roomLabel={active.label} initialMessage={initialMessage} embedded onOpenMembers={() => setMembersOpen(true)}
        onFacts={setFacts} searchOpen={searching === active.id} onCloseSearch={() => setSearching(null)} /></ErrorBoundary>}
    </ChatWorkspace>
    {active && <ChatMembersPanel key={active.id} room={active} open={membersOpen} onOpenChange={setMembersOpen} actions={roomActions} />}
  </div>
}

export default function ChatPage() {
  return <Suspense fallback={<><PageHood title="Chat" /><div aria-label="Loading chat" className="space-y-2.5 p-3"><div className="skeleton ml-11 h-16 w-3/5 rounded-2xl" /><div className="skeleton ml-auto h-14 w-1/2 rounded-2xl" /></div></>}><ChatContent /></Suspense>
}
