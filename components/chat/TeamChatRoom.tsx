'use client'

import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Segmented } from '@/components/route/PageParts'
import ChatSystem from '@/components/chat/ChatSystem'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { getAccessibleTeamChats, isPlatformAdministrator, OFFICER_TEAMS, type OfficerTeam } from '@/lib/utils'

/** Compatibility entry point; every room uses the same secured conversation engine. */
export default function TeamChatRoom({ joinOnly = false }: { joinOnly?: boolean } = {}) {
  const { data: currentUser, isLoading } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null)
  const [joiningTeam, setJoiningTeam] = useState<OfficerTeam | null>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const joiningRef = useRef(false)
  const rooms = getAccessibleTeamChats(currentUser?.role, currentUser?.team, currentUser?.has_admin_access)
  const team = rooms.find(room => room.value === selectedTeam)?.value
    ?? rooms.find(room => room.value === currentUser?.team)?.value
    ?? rooms[0]?.value
    ?? null
  const canJoin = Boolean(currentUser && !currentUser.team && !isPlatformAdministrator(currentUser.role, currentUser.has_admin_access))

  const joinTeam = async (nextTeam: OfficerTeam) => {
    if (!currentUser || !canJoin || joiningRef.current) return
    joiningRef.current = true
    setJoinError(null)
    const label = OFFICER_TEAMS.find(item => item.value === nextTeam)?.label ?? 'this team'
    // The server takes one choice only: a wrong tap needs somebody else to undo it.
    if (!await confirm({ title: `Join ${label}?`, message: 'Only a team head or an administrator can change your team after this.', confirmText: `Join ${label}` })) {
      joiningRef.current = false
      return
    }
    setJoiningTeam(nextTeam)
    try {
      const response = await fetch('/api/teams/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team: nextTeam }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not join the team. Please retry.')
      queryClient.setQueryData(['currentUser'], (previous: typeof currentUser | undefined) => previous ? { ...previous, team: nextTeam } : previous)
      setSelectedTeam(nextTeam)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['currentUser'] }),
        queryClient.invalidateQueries({ queryKey: ['chat-rooms'] }),
      ])
      toast.success(`You joined ${label}`)
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : 'Could not join the team. Check your connection and retry.')
    } finally {
      joiningRef.current = false
      setJoiningTeam(null)
    }
  }

  if (isLoading) {
    return <div aria-busy="true" aria-label="Loading team chat" className="space-y-3"><div className="skeleton h-11 w-64 rounded-md" /><div className="skeleton h-72 rounded-xl" /></div>
  }
  if (!currentUser || (joinOnly && !canJoin)) return null

  if (!team) {
    return (
      <section className="max-w-2xl bg-card text-card-foreground" aria-labelledby="team-chat-join-title">
        <h2 id="team-chat-join-title" className="text-title-sm font-extrabold">{canJoin ? 'Join your team' : 'Your team is unavailable'}</h2>
        <p className="mt-1 text-body text-muted-foreground">{canJoin ? 'Choose the team you were assigned to. It is saved to your profile, and only a team head or an administrator can change it later.' : 'Ask an administrator to check your team assignment.'}</p>
        {canJoin && (
          <div className="mt-4 grid gap-2 sm:grid-cols-3" role="group" aria-label="Join a team">
            {OFFICER_TEAMS.map(room => (
              <Button key={room.value} variant="outline" disabled={joiningTeam !== null} pending={joiningTeam === room.value} onClick={() => void joinTeam(room.value)}>{room.label}</Button>
            ))}
          </div>
        )}
        {joinError && <p role="alert" className="mt-4 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">{joinError}</p>}
      </section>
    )
  }

  return (
    <div className="space-y-3">
      {rooms.length > 1 && (
        <Segmented label="Team chat rooms" value={team} onChange={setSelectedTeam} options={rooms.map(room => ({ value: room.value as string, label: room.label }))} />
      )}
      <ChatSystem key={`${currentUser.id}:team:${team}`} team={team} roomLabel={OFFICER_TEAMS.find(room => room.value === team)?.label ?? 'Team chat'} />
    </div>
  )
}
