import { NextResponse } from 'next/server'
import { CHAT_PRIVATE_HEADERS, assertOpenChatScope, chatError, getChatCaller } from '@/lib/chat-server'
import { CHAT_UUID_PATTERN, canManageChatMemberships, MUSIC_CHAT_TEAM, oscarSlugFromChatTeam, parseChatRoomScope, type ChatRoomMember } from '@/lib/chat-access'
import { getMusicRoomMembers } from '@/lib/chat-music-room'
import { getOscarLeadIds, getOscarMemberLevels } from '@/lib/chat-oscar-rooms'
import { PLATFORM_ACCESS_FILTER, isExecutiveRole } from '@/lib/utils'
import { isOfficerOnline } from '@/lib/presence'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { getProgramChatAssignments } from '@/lib/chat-program-membership'
import { getAvailableOfficerIds, getAvailableProgramDutyOfficerIds, getChatRemovals, getPapaDutyOfficerIds } from '@/lib/chat-auto-membership'

const MEMBER_FIELDS = 'id, full_name, role, has_admin_access, oscar, photo_url, is_online, last_seen, is_active, activation_status, team'

function memberView(user: any, accessType: ChatRoomMember['accessType'], available = false, removed = false): ChatRoomMember {
  return {
    id: user.id, full_name: user.full_name, role: user.role, oscar: user.oscar,
    photo_url: user.photo_url, last_seen: user.last_seen,
    is_online: isOfficerOnline(user), accessType, available, removed,
  }
}

function oscarRank(member: ChatRoomMember) {
  return member.accessType === 'executive' ? 0 : member.accessType === 'head' ? 1 : member.accessType === 'lead' ? 3 : 2
}

export async function GET(request: Request) {
  try {
    const caller = await getChatCaller()
    if ('error' in caller) return caller.error
    const { auth, db, canManageMembers } = caller
    const params = new URL(request.url).searchParams
    const scope = parseChatRoomScope({ programId: params.get('programId'), papaId: params.get('papaId'), team: params.get('team') })
    if (!scope) return chatError('Choose a valid chat room.', 400)
    const { data: allowed, error: accessError } = await (auth as any).rpc('can_access_chat_room', {
      target_program_id: scope.programId, target_papa_id: scope.papaId, target_team: scope.team,
    })
    if (accessError) return chatError('Chat access is being updated. Please retry shortly.', 503)
    if (!allowed) return chatError('You have not been added to this chat room.', 403)
    // Asked together, once the caller is known to have access. Every Oscar's
    // Team Lead and Sub-Team Leads are in every room.
    const [scopeError, leadIds] = await Promise.all([assertOpenChatScope(db, scope), getOscarLeadIds(db)])
    if (scopeError) return scopeError

    let memberIds: string[] = []
    const programMemberIds = new Set<string>()
    const dutyMemberIds = new Set<string>()
    let availableIds = new Set<string>()
    let removedIds = new Set<string>()
    let removalsSupported = false
    let ownIds = new Set<string>()
    // Oscar rooms list the Oscar's active members, every executive and the other
    // Oscars' leads. Admins can open every Oscar room but are listed only in the
    // Oscar they belong to.
    const oscarSlug = oscarSlugFromChatTeam(scope.team)
    let oscarLevels = new Map<string, string>()
    if (oscarSlug) {
      const result = await getOscarMemberLevels(db, oscarSlug)
      if (result.error) return chatError('Could not load Oscar members. Please retry.', 500)
      oscarLevels = result.levels
      memberIds = [...new Set([...oscarLevels.keys(), ...leadIds])]
    }
    // A programme's Music Ministers room is managed like a Papa room, whatever its team value.
    const musicRoom = scope.team === MUSIC_CHAT_TEAM
    const teamRoom = Boolean(scope.team) && !musicRoom
    if (musicRoom) {
      const room = await getMusicRoomMembers(db, scope.programId!, leadIds)
      memberIds = [...room.memberIds]
      ownIds = new Set([...(room.invitedIds ?? []), ...room.dutyIds].filter(id => !room.removedIds.has(id)))
      for (const id of room.dutyIds) dutyMemberIds.add(id)
      removedIds = room.removedIds
      removalsSupported = true
      availableIds = await getAvailableOfficerIds(db, scope.programId!).catch(() => new Set<string>())
    }
    if (!scope.team) {
      let query = db.from('chat_room_memberships').select('user_id').eq('program_id', scope.programId)
      query = scope.papaId ? query.eq('papa_id', scope.papaId) : query.is('papa_id', null)
      const result = await query
      if (result.error) return chatError('Could not load room members. Please retry.', 500)
      memberIds = (result.data ?? []).map((row: { user_id: string }) => row.user_id)
      const removals = await getChatRemovals(db, { programId: scope.programId!, papaId: scope.papaId })
      removedIds = new Set(removals.rows.map(row => row.user_id))
      removalsSupported = removals.supported
      // Officers who said they're available for this program are listed first when adding people.
      availableIds = await getAvailableOfficerIds(db, scope.programId!).catch(() => new Set<string>())
      if (!scope.papaId) {
        const assignments = await getProgramChatAssignments(db, { programId: scope.programId! })
        if (assignments.error) return chatError('Could not load program chat members. Please retry.', 500)
        for (const assignment of assignments.data ?? []) if (assignment.user_id) programMemberIds.add(assignment.user_id)
        if (removals.supported) {
          for (const id of await getAvailableProgramDutyOfficerIds(db, scope.programId!, availableIds)) programMemberIds.add(id)
        }
      } else if (removals.supported) {
        for (const id of await getPapaDutyOfficerIds(db, scope.papaId)) dutyMemberIds.add(id)
      }
      ownIds = new Set([...memberIds, ...programMemberIds, ...dutyMemberIds].filter(id => !removedIds.has(id)))
      memberIds = [...new Set([...ownIds, ...[...leadIds].filter(id => !removedIds.has(id))])]
    }
    const baseUsers = () => db.from('users').select(MEMBER_FIELDS).eq('is_active', true).eq('activation_status', 'active').eq('is_directory_hidden', false).order('full_name').order('id')
    const readUsers = async (build: () => any) => {
      const rows: any[] = []
      for (let offset = 0; ; offset += 500) {
        const result = await build().range(offset, offset + 499)
        if (result.error) throw new Error('Could not load room members.')
        rows.push(...(result.data ?? []))
        if (!result.data || result.data.length < 500) return rows
      }
    }
    let activeUsers: any[]
    if (canManageMembers) {
      activeUsers = await readUsers(baseUsers)
    } else {
      const privileged = await readUsers(() => baseUsers().or(PLATFORM_ACCESS_FILTER))
      let assigned: any[] = []
      const ids = teamRoom && !oscarSlug ? [...leadIds] : memberIds
      if (teamRoom && !oscarSlug) assigned = await readUsers(() => baseUsers().eq('team', scope.team))
      for (let offset = 0; offset < ids.length; offset += 100) {
        const page = ids.slice(offset, offset + 100)
        assigned.push(...await readUsers(() => baseUsers().in('id', page)))
      }
      activeUsers = [...new Map([...privileged, ...assigned].map((user: any) => [user.id, user])).values()]
    }
    // Team assignments remain operational data; this endpoint never moves users between teams.
    const explicitIds = new Set(memberIds)
    const members = oscarSlug
      ? activeUsers.filter(user => isExecutiveRole(user.role) || explicitIds.has(user.id))
        .map(user => memberView(user, isExecutiveRole(user.role) ? 'executive'
          : oscarLevels.get(user.id) === 'head' ? 'head' : !oscarLevels.has(user.id) ? 'lead'
            : canManageChatMemberships(user.role, user.has_admin_access) ? 'admin' : 'oscar'))
        // Executives, the Oscar's head(s), its members, then other Oscars' leads, each by name.
        .sort((a, b) => oscarRank(a) - oscarRank(b))
      : activeUsers.filter(user => canManageChatMemberships(user.role, user.has_admin_access) || (teamRoom ? user.team === scope.team || leadIds.has(user.id) : explicitIds.has(user.id)))
      .map(user => memberView(
        user,
        canManageChatMemberships(user.role, user.has_admin_access) ? isExecutiveRole(user.role) ? 'executive' : 'admin'
          : teamRoom ? user.team === scope.team ? 'team' : 'lead'
            : dutyMemberIds.has(user.id) ? 'duty' : programMemberIds.has(user.id) ? 'program' : leadIds.has(user.id) ? 'lead' : 'member',
        availableIds.has(user.id),
      ))
    // Officers removed from this room come first so an admin can add them back,
    // then available officers (keeping alphabetical order within each group).
    const candidates = canManageMembers && !teamRoom
      ? activeUsers.filter(user => !canManageChatMemberships(user.role, user.has_admin_access) && !explicitIds.has(user.id))
        .map(user => memberView(user, 'member', availableIds.has(user.id), removedIds.has(user.id)))
        .sort((a, b) => Number(b.removed) - Number(a.removed) || Number(b.available) - Number(a.available))
      : undefined
    // Whether the caller belongs here, or is in every chat by position: decides
    // if this chat alerts them by default (lib/chat-room-alerts.ts).
    const self = caller.profile.id
    const belongs = oscarSlug ? oscarLevels.has(self)
      : teamRoom ? activeUsers.some(user => user.id === self && user.team === scope.team)
        : ownIds.has(self)
    return NextResponse.json({
      members, candidates, belongs,
      canManageMembers: canManageMembers && !teamRoom,
      // Removing automatic members needs the chat_room_removals migration.
      canRemoveAutomatic: canManageMembers && !teamRoom && removalsSupported,
    }, { headers: CHAT_PRIVATE_HEADERS })
  } catch (error) {
    console.error('[chat/room-members] Could not load members:', error)
    return chatError('Could not load room members. Please retry.', 500)
  }
}

async function changeMembership(request: Request, remove: boolean) {
  try {
    const limit = await checkRateLimit(request, 'chat-membership-change', 60, 60_000)
    if (!limit.success) return chatError('Too many membership changes. Please wait a moment.', 429)
    const caller = await getChatCaller()
    if ('error' in caller) return caller.error
    if (!caller.canManageMembers) return chatError('Only administrators can manage room members.', 403)
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return chatError('Provide a valid room and officer.', 400)
    const scope = parseChatRoomScope(body)
    const musicRoom = scope?.team === MUSIC_CHAT_TEAM
    if (!scope || (scope.team && !musicRoom)) return chatError('Choose a program, Papa or Music Ministers chat room.', 400)
    if (typeof body.userId !== 'string' || !CHAT_UUID_PATTERN.test(body.userId)) return chatError('Choose a valid officer.', 400)
    const scopeError = await assertOpenChatScope(caller.db, scope)
    if (scopeError) return scopeError
    const { data: target, error: targetError } = await caller.db.from('users')
      .select('id, role, has_admin_access, activation_status, is_active, is_directory_hidden').eq('id', body.userId).maybeSingle()
    if (targetError) return chatError('Could not check this officer. Please retry.', 500)
    if (!target || target.is_directory_hidden) return chatError('Choose a valid officer.', 400)
    if (!remove && (target.is_active !== true || target.activation_status !== 'active')) return chatError('Choose an active officer.', 400)
    if (canManageChatMemberships(target.role, target.has_admin_access)) return chatError('Executives and admins always have access to every chat room and cannot be removed.', 400)
    // An Oscar's lead is in the room by that alone; adding them back only lifts a removal.
    const oscarLead = (await getOscarLeadIds(caller.db, [body.userId])).has(body.userId)
    if (musicRoom) {
      // One row an officer: added or removed, overriding the automatic rule. Adding back
      // a duty officer only lifts the removal, so they are in for as long as they are on duty.
      const automatic = !remove && (oscarLead || (await getMusicRoomMembers(caller.db, scope.programId!)).dutyIds.has(body.userId))
      const choices = caller.db.from('chat_music_room_members')
      const { error } = automatic
        ? await choices.delete().eq('program_id', scope.programId).eq('user_id', body.userId)
        : await choices.upsert({
          program_id: scope.programId, user_id: body.userId, allowed: !remove,
          changed_by: caller.profile.id, changed_at: new Date().toISOString(),
        }, { onConflict: 'program_id,user_id' })
      if (error) return chatError(`Could not ${remove ? 'remove' : 'add'} this room member. Please retry.`, 500)
      return NextResponse.json({ success: true }, { headers: CHAT_PRIVATE_HEADERS })
    }
    const removals = await getChatRemovals(caller.db, { programId: scope.programId!, papaId: scope.papaId, userId: body.userId })
    let automatic = oscarLead
    if (automatic) {
      // Nothing else to look up.
    } else if (!scope.papaId) {
      const assignment = await getProgramChatAssignments(caller.db, { programId: scope.programId!, userId: body.userId })
      if (assignment.error) return chatError('Could not check this officer’s program assignment. Please retry.', 500)
      automatic = Boolean(assignment.data?.length)
      if (!automatic && removals.supported) automatic = (await getAvailableProgramDutyOfficerIds(caller.db, scope.programId!)).has(body.userId)
    } else if (removals.supported) {
      automatic = (await getPapaDutyOfficerIds(caller.db, scope.papaId)).has(body.userId)
    }
    if (remove && automatic && !removals.supported) {
      return chatError('This officer joins automatically. Apply the latest database update to remove automatic members.', 409)
    }
    const removalQuery = () => {
      const query = caller.db.from('chat_room_removals').delete().eq('program_id', scope.programId).eq('user_id', body.userId)
      return scope.papaId ? query.eq('papa_id', scope.papaId) : query.is('papa_id', null)
    }
    const membershipDb = caller.auth as any
    if (remove) {
      let query = membershipDb.from('chat_room_memberships').delete().eq('program_id', scope.programId).eq('user_id', body.userId)
      query = scope.papaId ? query.eq('papa_id', scope.papaId) : query.is('papa_id', null)
      const { error } = await query
      if (error) return chatError('Could not remove this room member. Please retry.', 500)
      if (removals.supported) {
        // The removal overrides automatic access (program assignment, DO duty, availability).
        await removalQuery()
        const { error: removalError } = await caller.db.from('chat_room_removals').insert({
          program_id: scope.programId, papa_id: scope.papaId, user_id: body.userId, removed_by: caller.profile.id,
        })
        if (removalError && removalError.code !== '23505') return chatError('Could not remove this room member. Please retry.', 500)
      }
    } else {
      if (removals.supported) {
        const { error: clearError } = await removalQuery()
        if (clearError) return chatError('Could not add this room member. Please retry.', 500)
      }
      if (!automatic) {
        const { error } = await membershipDb.from('chat_room_memberships').insert({
          program_id: scope.programId, papa_id: scope.papaId, user_id: body.userId, added_by: caller.profile.id,
        })
        if (error && error.code !== '23505') return chatError('Could not add this room member. Please retry.', 500)
      }
    }
    return NextResponse.json({ success: true }, { headers: CHAT_PRIVATE_HEADERS })
  } catch (error) {
    console.error('[chat/room-members] Could not update membership:', error)
    return chatError('Could not update room membership. Please retry.', 500)
  }
}

export const POST = (request: Request) => changeMembership(request, false)
export const DELETE = (request: Request) => changeMembership(request, true)
