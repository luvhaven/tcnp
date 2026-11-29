import { NextResponse } from 'next/server'
import { CHAT_PRIVATE_HEADERS, assertOpenChatScope, chatError, getChatCaller } from '@/lib/chat-server'
import { CHAT_UUID_PATTERN, canManageChatMemberships, oscarSlugFromChatTeam, parseChatRoomScope, type ChatRoomMember } from '@/lib/chat-access'
import { getOscarMemberLevels } from '@/lib/chat-oscar-rooms'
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
  return member.accessType === 'executive' ? 0 : member.accessType === 'head' ? 1 : 2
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
    const scopeError = await assertOpenChatScope(db, scope)
    if (scopeError) return scopeError

    let memberIds: string[] = []
    const programMemberIds = new Set<string>()
    const dutyMemberIds = new Set<string>()
    let availableIds = new Set<string>()
    let removedIds = new Set<string>()
    let removalsSupported = false
    // Oscar rooms list the Oscar's active members plus every executive. Admins
    // can open every Oscar room but are listed only in the Oscar they belong to.
    const oscarSlug = oscarSlugFromChatTeam(scope.team)
    let oscarLevels = new Map<string, string>()
    if (oscarSlug) {
      const result = await getOscarMemberLevels(db, oscarSlug)
      if (result.error) return chatError('Could not load Oscar members. Please retry.', 500)
      oscarLevels = result.levels
      memberIds = [...oscarLevels.keys()]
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
      memberIds = [...new Set([...memberIds, ...programMemberIds, ...dutyMemberIds])].filter(id => !removedIds.has(id))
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
      if (scope.team && !oscarSlug) assigned = await readUsers(() => baseUsers().eq('team', scope.team))
      else for (let offset = 0; offset < memberIds.length; offset += 100) {
        const ids = memberIds.slice(offset, offset + 100)
        assigned.push(...await readUsers(() => baseUsers().in('id', ids)))
      }
      activeUsers = [...new Map([...privileged, ...assigned].map((user: any) => [user.id, user])).values()]
    }
    // Team assignments remain operational data; this endpoint never moves users between teams.
    const explicitIds = new Set(memberIds)
    const members = oscarSlug
      ? activeUsers.filter(user => isExecutiveRole(user.role) || oscarLevels.has(user.id))
        .map(user => memberView(user, isExecutiveRole(user.role) ? 'executive'
          : oscarLevels.get(user.id) === 'head' ? 'head'
            : canManageChatMemberships(user.role, user.has_admin_access) ? 'admin' : 'oscar'))
        // Executives, then the Oscar's head(s), then everyone else by name.
        .sort((a, b) => oscarRank(a) - oscarRank(b))
      : activeUsers.filter(user => canManageChatMemberships(user.role, user.has_admin_access) || (scope.team ? user.team === scope.team : explicitIds.has(user.id)))
      .map(user => memberView(
        user,
        canManageChatMemberships(user.role, user.has_admin_access) ? isExecutiveRole(user.role) ? 'executive' : 'admin'
          : scope.team ? 'team' : dutyMemberIds.has(user.id) ? 'duty' : programMemberIds.has(user.id) ? 'program' : 'member',
        availableIds.has(user.id),
      ))
    // Officers removed from this room come first so an admin can add them back,
    // then available officers (keeping alphabetical order within each group).
    const candidates = canManageMembers && !scope.team
      ? activeUsers.filter(user => !canManageChatMemberships(user.role, user.has_admin_access) && !explicitIds.has(user.id))
        .map(user => memberView(user, 'member', availableIds.has(user.id), removedIds.has(user.id)))
        .sort((a, b) => Number(b.removed) - Number(a.removed) || Number(b.available) - Number(a.available))
      : undefined
    return NextResponse.json({
      members, candidates,
      canManageMembers: canManageMembers && !scope.team,
      // Removing automatic members needs the chat_room_removals migration.
      canRemoveAutomatic: canManageMembers && !scope.team && removalsSupported,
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
    if (!scope || scope.team) return chatError('Choose a program or Papa chat room.', 400)
    if (typeof body.userId !== 'string' || !CHAT_UUID_PATTERN.test(body.userId)) return chatError('Choose a valid officer.', 400)
    const scopeError = await assertOpenChatScope(caller.db, scope)
    if (scopeError) return scopeError
    const { data: target, error: targetError } = await caller.db.from('users')
      .select('id, role, has_admin_access, activation_status, is_active, is_directory_hidden').eq('id', body.userId).maybeSingle()
    if (targetError) return chatError('Could not check this officer. Please retry.', 500)
    if (!target || target.is_directory_hidden) return chatError('Choose a valid officer.', 400)
    if (!remove && (target.is_active !== true || target.activation_status !== 'active')) return chatError('Choose an active officer.', 400)
    if (canManageChatMemberships(target.role, target.has_admin_access)) return chatError('Executives and admins always have access to every chat room and cannot be removed.', 400)
    const removals = await getChatRemovals(caller.db, { programId: scope.programId!, papaId: scope.papaId, userId: body.userId })
    let automatic = false
    if (!scope.papaId) {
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
