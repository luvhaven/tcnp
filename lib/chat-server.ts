import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { canManageChatMemberships, isChatProgramOpen, MUSIC_CHAT_TEAM, type ChatRoomScope } from '@/lib/chat-access'

export const CHAT_PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store' }

export function chatError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: CHAT_PRIVATE_HEADERS })
}

/**
 * Who is asking, or the refusal to send back. A check that got no answer is a
 * 503, never a refusal: the chat screen closes the room on a 401 or 403, and
 * keeps it, with what the officer was typing, on a 503.
 */
export async function getChatCaller() {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError && isServerFault(authError)) return { error: chatError(ACCESS_NOT_CHECKED, 503) } as const
  if (authError || !user) return { error: chatError('Sign in to open chat.', 401) } as const
  const { data: profile, error } = await auth.from('users')
    .select('id, role, has_admin_access, team, activation_status, is_active')
    .eq('id', user.id).maybeSingle()
  if (error) return { error: chatError(ACCESS_NOT_CHECKED, 503) } as const
  if (!profile || profile.activation_status !== 'active' || profile.is_active !== true) {
    return { error: chatError('Your account does not currently have chat access.', 403) } as const
  }
  return {
    auth,
    db: createAdminClient() as any,
    profile,
    canManageMembers: canManageChatMemberships(profile.role, profile.has_admin_access),
  } as const
}

export async function assertOpenChatScope(db: any, scope: ChatRoomScope) {
  if (scope.team && scope.team !== MUSIC_CHAT_TEAM) return null
  // Some deployed schemas have archive/delete flags in addition to status.
  // Read the row rather than naming optional columns; never return it verbatim.
  const { data: program, error } = await db.from('programs').select('*').eq('id', scope.programId).maybeSingle()
  if (error) return chatError('Could not check this chat room. Please retry.', 500)
  if (!program || !isChatProgramOpen(program)) return chatError('This program chat is no longer available.', 404)
  if (scope.team === MUSIC_CHAT_TEAM) {
    const { data: ministers, error: ministerError } = await db.from('papas')
      .select('id, is_deleted').eq('program_id', scope.programId).eq('is_music_minister', true)
    if (ministerError) return chatError('Could not check this chat room. Please retry.', 500)
    if (!(ministers ?? []).some((papa: { is_deleted: boolean | null }) => papa.is_deleted !== true)) return chatError('This program has no music ministers, so it has no Music Ministers chat.', 404)
  }
  if (scope.papaId) {
    const { data: papa, error: papaError } = await db.from('papas')
      .select('id, program_id, is_deleted').eq('id', scope.papaId).maybeSingle()
    if (papaError) return chatError('Could not check this chat room. Please retry.', 500)
    if (!papa || papa.is_deleted || papa.program_id !== scope.programId) return chatError('This Papa chat is no longer available.', 404)
  }
  return null
}
