'use client'

import { startTransition, Suspense, useEffect, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useChatUnreadRooms } from '@/hooks/useChatUnreadRooms'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useWarmChats } from '@/hooks/useWarmChats'
import { getChatRoomMembers } from '@/hooks/useChatConversation'
import { conversationKey } from '@/lib/chat-conversation'
import { programChatFor } from '@/lib/chat-mention-room'
import type { ChatRoomSummary, ChatRoomsResponse } from '@/lib/chat-access'
import { chatRoomDetail, chatRoomTitle } from '@/lib/chat-room-list'
import { isPlatformAdministrator } from '@/lib/utils'
import ChatSystem from '@/components/chat/ChatSystem'
import TeamChatRoom from '@/components/chat/TeamChatRoom'
import { ChatWorkspace } from '@/components/chat/ChatWorkspace'
import { ChatRoomAvatar } from '@/components/chat/ChatRoomAvatar'
import { ChatMembersPanel } from '@/components/chat/ChatMembersPanel'
import { AdminChatControls } from '@/components/chat/AdminChatControls'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/button'

/** The address parameters that name a room, or belong to the one it names. */
const ROOM_PARAMS = ['roomId', 'programId', 'program', 'papaId', 'papa', 'team', 'message', 'highlight', 'mention']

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
  // An officer picked from "Online now": the chat opens with them mentioned.
  // Without a room in the address, that is the Program chat. With several
  // programmes open it is the one that officer is in (lib/chat-mention-room),
  // which takes reading who is in each. Once chosen it is kept, so the chat
  // does not change under what is being typed when a member list refreshes.
  const requestedMention = params.get('mention')
  const namesRoom = Boolean(requestedId || requestedPapa || requestedProgram || requestedTeam)
  const hasRequestedRoom = namesRoom || Boolean(requestedMention)
  const programRooms = requestedMention && !namesRoom ? rooms.filter(room => room.kind === 'program') : []
  const [mentionRoom, setMentionRoom] = useState<{ id: string; requestKey: string } | null>(null)
  const keptMentionRoom = mentionRoom?.requestKey === requestKey ? programRooms.find(room => room.id === mentionRoom.id) : undefined
  const memberLists = useQueries({
    // The conversation reads the same list under the same key, so the chat that opens asks for nothing twice.
    queries: (keptMentionRoom || programRooms.length < 2 ? [] : programRooms).map(room => ({
      queryKey: ['chat-room-members', me?.id, conversationKey({ programId: room.programId })],
      queryFn: ({ signal }: { signal?: AbortSignal }) => getChatRoomMembers({ programId: room.programId }, signal),
      staleTime: 30_000, retry: 1,
    })),
  })
  const mentionProgramRoom = keptMentionRoom ?? programChatFor(requestedMention ?? '', programRooms, memberLists.map(list =>
    list.data ? list.data.members.filter(member => !member.removed).map(member => member.id) : list.isError ? null : undefined))
  if (mentionProgramRoom && mentionProgramRoom.id !== keptMentionRoom?.id) setMentionRoom({ id: mentionProgramRoom.id, requestKey })
  // Still reading who is in each Program chat.
  const choosingRoom = mentionProgramRoom === null
  const requestedRoom = !namesRoom ? mentionProgramRoom ?? undefined : rooms.find(room => requestedId ? room.id === requestedId : requestedPapa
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
  // Programs/Teams choices) must not be remounted for them.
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
      // Opened from the list on a phone, the conversation is a step of its own,
      // so the phone's Back returns to the list.
      if (!wide && !hasRequestedRoom) window.history.pushState({ chatFromList: true }, '', url)
      else window.history.replaceState(null, '', url)
    })
  }
  const closeRoom = () => {
    setMembersOpen(false)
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
  const loading = userLoading || (Boolean(me) && query.isPending) || choosingRoom
  const initialMessage = !selected && !consumedSeeds.includes(requestKey) ? params.get('message') || undefined : undefined
  const initialMention = !selected && !consumedSeeds.includes(requestKey) ? requestedMention || undefined : undefined
  useEffect(() => {
    if (active && (initialMessage || initialMention)) setConsumedSeeds(previous => previous.includes(requestKey) ? previous : [...previous, requestKey])
  }, [active?.id, initialMessage, initialMention, requestKey])

  const showConversation = hasRequestedRoom && (loading || Boolean(active))
  // Team and Oscar rooms fill themselves; only program rooms have members to manage.
  const manages = query.data?.canManageMembers && active?.kind !== 'team' && active?.kind !== 'oscar'

  return <div className="min-w-0">
    <h1 className="sr-only">Chat</h1>
    {!loading && !roomsUnavailable && hasRequestedRoom && !requestedRoom && !selected && <p role="status" className="border-b bg-muted/30 px-4 py-3 text-sm text-muted-foreground">{namesRoom ? 'This conversation is unavailable. The programme may be completed, or you may need an invitation. Choose another chat from the list.' : 'You are not in an open programme chat, so this officer cannot be mentioned there. Choose another chat from the list.'}</p>}
    {!loading && me && !me.team && !platform && (wide || !showConversation) && <details className="border-b bg-card px-4 py-3"><summary className="cursor-pointer text-sm font-medium">Choose your team</summary><div className="pt-3"><TeamChatRoom joinOnly /></div></details>}
    <ChatWorkspace key={`${me?.id}:${workspaceKey}`} rooms={rooms} selectedRoomId={active?.id ?? null} loading={loading}
      error={userUnavailable ? 'Your account could not be loaded just now. Please retry.'
        : roomsUnavailable ? 'Conversations could not load just now. Please retry.'
        : !me && !userLoading ? 'Sign in to load your conversations.' : null}
      wide={wide} showConversation={showConversation} unread={unread}
      onSelectRoom={selectRoom} onRetry={() => { void (userUnavailable ? refetchUser() : query.refetch()) }}>
      {active && me && <ErrorBoundary key={`${active.id}:${version}`} fallback={<div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><AlertTriangle className="h-6 w-6 text-muted-foreground" /><p className="text-sm">This conversation could not display.</p><div className="flex gap-2">{!wide && <Button variant="ghost" onClick={closeRoom}>All chats</Button>}<Button variant="outline" onClick={() => setVersion(value => value + 1)}>Try again</Button></div></div>}><ChatSystem key={`${me.id}:${active.id}:${version}`} programId={active.programId ?? undefined} papaId={active.papaId ?? undefined} team={active.team ?? undefined} roomLabel={chatRoomTitle(active)} roomDetail={chatRoomDetail(active)} avatar={<ChatRoomAvatar room={active} className="h-10 w-10" />} initialMessage={initialMessage} initialMention={initialMention} embedded
        onBack={wide ? undefined : closeRoom} onOpenMembers={() => setMembersOpen(true)} membersLabel={manages ? 'Manage members' : 'Members'}
        actions={platform ? <AdminChatControls programId={active.programId} papaId={active.papaId} programName={active.kind === 'program' || active.kind === 'papa' ? active.label : active.kind === 'music' ? `${active.label}, ${active.programName}` : null} team={active.team} teamName={active.kind === 'team' || active.kind === 'oscar' ? active.label : null} canManageAll onChanged={() => setVersion(value => value + 1)} /> : null} /></ErrorBoundary>}
    </ChatWorkspace>
    {active && <ChatMembersPanel key={active.id} room={active} open={membersOpen} onOpenChange={setMembersOpen} />}
  </div>
}

export default function ChatPage() {
  return <Suspense fallback={<div aria-label="Loading chat" className="skeleton h-[70dvh]" />}><ChatContent /></Suspense>
}
