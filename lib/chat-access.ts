import { isPlatformAdministrator, OFFICER_TEAMS } from '@/lib/utils'

export type ChatRoomKind = 'team' | 'oscar' | 'program' | 'papa' | 'music'

export type ChatRoomScope = {
  programId: string | null
  papaId: string | null
  team: string | null
}

export type ChatRoomSummary = ChatRoomScope & {
  id: string
  kind: ChatRoomKind
  label: string
  programName?: string | null
  /** A Papa's own photo, for his room. */
  photoUrl?: string | null
  memberCount?: number
}

export type ChatRoomMember = {
  id: string
  full_name: string | null
  role: string | null
  oscar: string | null
  photo_url: string | null
  is_online: boolean
  last_seen: string | null
  accessType: 'executive' | 'admin' | 'member' | 'team' | 'oscar' | 'head' | 'program' | 'duty' | 'lead'
  /** Said "available" to this program's mission request. */
  available?: boolean
  /** Removed from this room by an admin; adding them back restores access. */
  removed?: boolean
}

export type ChatRoomsResponse = {
  rooms: ChatRoomSummary[]
  canManageMembers: boolean
}

export type ChatRoomMembersResponse = {
  members: ChatRoomMember[]
  candidates?: ChatRoomMember[]
  canManageMembers: boolean
  /** Automatic (program/DO) members can be removed too. */
  canRemoveAutomatic?: boolean
  /** False for someone in this room only by position, as an admin or an Oscar lead. */
  belongs?: boolean
}

/**
 * Oscar rooms live in chat_messages.team as 'oscar:<unit slug>' (see
 * supabase/migrations/20261129150000_oscar_chat_rooms.sql). Echo is no longer
 * a standalone Oscar and has no room.
 */
export const OSCAR_CHAT_PREFIX = 'oscar:'

export function oscarChatTeam(slug: string): string {
  return `${OSCAR_CHAT_PREFIX}${slug}`
}

/** The unit slug of an Oscar room's team value, or null for anything else. */
export function oscarSlugFromChatTeam(team: string | null | undefined): string | null {
  if (!team?.startsWith(OSCAR_CHAT_PREFIX)) return null
  const slug = team.slice(OSCAR_CHAT_PREFIX.length)
  return /^[a-z_]+$/.test(slug) && slug !== 'echo' ? slug : null
}

/**
 * All the music ministers of a programme share one room, named by the programme
 * and this team value together (migration 20261225180000). It is the only room
 * that has both, so neither alone may be read as it.
 */
export const MUSIC_CHAT_TEAM = 'music_ministers'
export const MUSIC_CHAT_LABEL = 'Music Ministers'

/** A team value that names a room by itself: an officer team or an Oscar. */
export function isChatTeamValue(team: unknown): team is string {
  return typeof team === 'string' && (OFFICER_TEAMS.some(item => item.value === team) || oscarSlugFromChatTeam(team) !== null)
}

export const CHAT_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function canManageChatMemberships(role?: string | null, hasAdminAccess?: boolean | null): boolean {
  return isPlatformAdministrator(role, hasAdminAccess)
}

export function isChatProgramOpen(program: {
  status?: string | null
  is_archived?: boolean | null
  is_deleted?: boolean | null
  is_test?: boolean | null
}): boolean {
  // The same rule as can_access_chat_room() in the database. Nothing is deleted:
  // a programme set back to active has its chats again.
  return !['completed', 'archived'].includes(program.status?.trim().toLowerCase() ?? '')
    && program.is_archived !== true
    && program.is_deleted !== true
    // A Super Admin test programme has no chat room: administrators can read
    // every programme room, so a message there would reach people outside the test.
    && program.is_test !== true
}

/** Exactly one room scope is required; a program invitation never implies a Papa or Music Ministers invitation. */
export function parseChatRoomScope(value: {
  programId?: unknown
  papaId?: unknown
  team?: unknown
}): ChatRoomScope | null {
  const programId = value.programId == null || value.programId === '' ? null : value.programId
  const papaId = value.papaId == null || value.papaId === '' ? null : value.papaId
  const team = value.team == null || value.team === '' ? null : value.team
  if (team === MUSIC_CHAT_TEAM) {
    if (typeof programId !== 'string' || !CHAT_UUID_PATTERN.test(programId) || papaId !== null) return null
    return { programId, papaId: null, team: MUSIC_CHAT_TEAM }
  }
  if (team !== null) {
    if (programId !== null || papaId !== null || !isChatTeamValue(team)) return null
    return { programId: null, papaId: null, team: team as string }
  }
  if (typeof programId !== 'string' || !CHAT_UUID_PATTERN.test(programId)) return null
  if (papaId !== null && (typeof papaId !== 'string' || !CHAT_UUID_PATTERN.test(papaId))) return null
  return { programId, papaId: papaId as string | null, team: null }
}

/** The tray tag of a chat's one alert; the page closes it once the chat was read. */
export const roomAlertTag = (roomId: string) => `room-${roomId}`

export function getChatRoomId(scope: ChatRoomScope): string {
  if (scope.team === MUSIC_CHAT_TEAM) return `music:${scope.programId}`
  if (scope.team) return oscarSlugFromChatTeam(scope.team) ? scope.team : `team:${scope.team}`
  if (scope.papaId) return `papa:${scope.papaId}`
  return `program:${scope.programId}`
}
