import { createHash } from 'node:crypto'
import { after, NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit, checkUserRateLimit } from '@/lib/security/rate-limit'
import { isServerFault } from '@/lib/supabase/error-utils'
import { isPlatformAdministrator } from '@/lib/utils'
import { getProgramChatAssignments } from '@/lib/chat-program-membership'
import { getAvailableProgramDutyOfficerIds, getChatRemovals, getPapaDutyOfficerIds } from '@/lib/chat-auto-membership'
import { MUSIC_CHAT_TEAM, oscarSlugFromChatTeam } from '@/lib/chat-access'
import { getMusicRoomMembers } from '@/lib/chat-music-room'
import { getOscarLeadIds, getOscarMemberLevels } from '@/lib/chat-oscar-rooms'
import { alertRoom } from '@/lib/chat-room-alerts'

export const maxDuration = 60

// "@all" mentions a whole room, so this is a room's worth of people. It stays
// bounded: every id travels in the lookups below, and one message must not
// become an unlimited burst of alerts.
const MAX_RECIPIENTS = 200
const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function notificationId(messageId: string, recipientId: string) {
  // Stable ids make concurrent retries idempotent without a notification spam race.
  const bytes = createHash('sha256').update(`chat-mention:${messageId}:${recipientId}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * A check that could not be made is not a refusal: the sender's phone asks
 * again on a 503, and stops for good on a 401, 403 or 404.
 */
const notChecked = () => NextResponse.json({ error: 'Could not check this message just now. Please retry.' }, { status: 503 })

/**
 * Tells the officers a stored message is meant for: those it mentions, and the
 * author of the message it answers. All of them pass exact room membership
 * before anything is written. Everyone else in the room is alerted after the
 * answer (lib/chat-room-alerts.ts), so nobody waits for that.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (!user && authError && isServerFault(authError)) return notChecked()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    // Per sender, not per IP: officers at one venue share a single public
    // address, and a shared limit silently dropped their mention alerts.
    const limitCheck = await checkRateLimit(req, `chat-mention-notify:${user.id}`, 30, 60 * 1000)
    if (!limitCheck.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    const body = await req.json().catch(() => null)
    const messageId = typeof body?.messageId === 'string' ? body.messageId : ''
    if (!UUID_PATTERN.test(messageId)) return NextResponse.json({ error: 'messageId is required' }, { status: 400 })

    const { data: profile, error: profileError } = await supabase.from('users').select('full_name, activation_status, is_active').eq('id', user.id).maybeSingle()
    if (profileError) return notChecked()
    if (!profile || profile.activation_status !== 'active' || profile.is_active !== true) {
      return NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 })
    }
    // Caller-bound access also handles membership revocation and archived programs.
    const { data: allowed, error: accessError } = await (supabase as any).rpc('can_access_chat_message', { target_message_id: messageId })
    if (accessError) return notChecked()
    if (allowed !== true) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    const { data: message, error: messageError } = await supabase.from('chat_messages')
      .select('id, sender_id, content, mentions, created_at, deleted_at, is_archived, is_private, program_id, papa_id, team, reply_to_id')
      .eq('id', messageId).maybeSingle()
    if (messageError) return notChecked()
    if (!message || message.sender_id !== user.id || message.deleted_at || message.is_archived) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    }
    const age = Date.now() - Date.parse(message.created_at ?? '')
    if (!Number.isFinite(age) || age < 0 || age > MAX_MESSAGE_AGE_MS) {
      return NextResponse.json({ error: 'Message is too old to notify' }, { status: 409 })
    }
    const self = user.id.toLowerCase()
    const mentionedIds = new Set(
      (Array.isArray(message.mentions) ? message.mentions : []).filter((id): id is string => typeof id === 'string' && UUID_PATTERN.test(id))
        .map(id => id.toLowerCase()).filter(id => id !== self)
    )
    // A restricted message is only for the people it names, so a restricted
    // answer tells nobody else.
    const answersId = message.is_private ? null : message.reply_to_id
    const db = createAdminClient() as any
    const sender = typeof profile.full_name === 'string' ? profile.full_name.replace(/\s+/g, ' ').trim() : ''
    let answeredId: string | null = null
    const alertOthers = () => {
      if (message.is_private) return
      // As many as are told by name below; anyone past that is one of the room.
      const already = [...(answeredId ? [answeredId] : []), ...mentionedIds].slice(0, MAX_RECIPIENTS)
      const claim = async () => (await checkUserRateLimit(user.id, `chat-room-alert:${message.id}`, 1, MAX_MESSAGE_AGE_MS)).success
      after(() => alertRoom(db, message, sender, already, claim).catch(error => console.warn('[chat] Room alert not sent:', error?.code ?? error?.message)))
    }
    if (!mentionedIds.size && !answersId) { alertOthers(); return NextResponse.json({ success: true, recipients: 0 }) }

    if (answersId) {
      const { data: answered, error: answeredError } = await db.from('chat_messages').select('sender_id').eq('id', answersId).maybeSingle()
      if (answeredError) return notChecked()
      const author = typeof answered?.sender_id === 'string' ? answered.sender_id.toLowerCase() : null
      // One alert per officer: whoever is also mentioned is told of that.
      if (author && author !== self && !mentionedIds.has(author)) answeredId = author
    }
    // The answered officer comes first, so a full list never drops them. Asking
    // twice is safe: the ids below are fixed, and a repeat writes nothing.
    const recipientIds = [...(answeredId ? [answeredId] : []), ...mentionedIds].slice(0, MAX_RECIPIENTS)
    if (!recipientIds.length) { alertOthers(); return NextResponse.json({ success: true, recipients: 0 }) }

    const { data: activeRecipients, error: recipientError } = await db.from('users')
      .select('id, role, has_admin_access, team').in('id', recipientIds).eq('is_active', true).eq('activation_status', 'active')
    if (recipientError) throw recipientError
    const candidates = (activeRecipients ?? []) as { id: string; role: string | null; has_admin_access: boolean; team: string | null }[]
    const permitted = new Set(candidates.filter(recipient => isPlatformAdministrator(recipient.role, recipient.has_admin_access)).map(recipient => recipient.id))

    // Oscar leads are in every room; a removal below still takes them out of one.
    const leadIds = await getOscarLeadIds(db, recipientIds)
    if (message.team !== MUSIC_CHAT_TEAM) for (const id of leadIds) permitted.add(id)

    const oscarSlug = oscarSlugFromChatTeam(message.team)
    if (oscarSlug) {
      const { levels, error: oscarError } = await getOscarMemberLevels(db, oscarSlug)
      if (oscarError) throw oscarError
      candidates.filter(recipient => levels.has(recipient.id)).forEach(recipient => permitted.add(recipient.id))
    } else if (message.team === MUSIC_CHAT_TEAM && message.program_id) {
      const { memberIds } = await getMusicRoomMembers(db, message.program_id, leadIds)
      candidates.filter(recipient => memberIds.has(recipient.id)).forEach(recipient => permitted.add(recipient.id))
    } else if (message.team) {
      candidates.filter(recipient => recipient.team === message.team).forEach(recipient => permitted.add(recipient.id))
    } else if (message.program_id) {
      let membershipQuery = db.from('chat_room_memberships').select('user_id')
        .eq('program_id', message.program_id).in('user_id', recipientIds)
      membershipQuery = message.papa_id
        ? membershipQuery.eq('papa_id', message.papa_id)
        : membershipQuery.is('papa_id', null)
      const { data: memberships, error: membershipError } = await membershipQuery
      if (membershipError) throw membershipError
      if (!message.papa_id) {
        const { data: assigned, error: assignmentError } = await getProgramChatAssignments(db, { programId: message.program_id, userIds: recipientIds })
        if (assignmentError) throw assignmentError
        for (const assignment of assigned ?? []) permitted.add(assignment.user_id)
      }
      ;(memberships ?? []).forEach((membership: { user_id: string }) => permitted.add(membership.user_id))
      // Officers who are in the room automatically (a Papa's duty officers, a
      // programme's available duty officers) are members too, exactly as the
      // room-members route and SQL can_access_chat_room() count them. Without
      // this a mentioned duty officer got no inbox entry and no push.
      const removals = await getChatRemovals(db, { programId: message.program_id, papaId: message.papa_id })
      if (removals.supported) {
        const automatic = message.papa_id
          ? await getPapaDutyOfficerIds(db, message.papa_id)
          : await getAvailableProgramDutyOfficerIds(db, message.program_id)
        for (const id of automatic) if (recipientIds.includes(id)) permitted.add(id)
        // A removal overrides every automatic rule, for non-admins.
        const admins = new Set(candidates.filter(recipient => isPlatformAdministrator(recipient.role, recipient.has_admin_access)).map(recipient => recipient.id))
        for (const row of removals.rows) if (!admins.has(row.user_id)) permitted.delete(row.user_id)
      }
    }
    // Restricted message recipients originate from the stored mentions list above;
    // room membership is still required even if somebody was @mentioned by id.
    const recipients = candidates.filter(recipient => permitted.has(recipient.id))
    if (!recipients.length) { alertOthers(); return NextResponse.json({ success: true, recipients: 0 }) }
    const roomParams = new URLSearchParams({ highlight: message.id })
    if (message.program_id) roomParams.set('programId', message.program_id)
    if (message.papa_id) roomParams.set('papaId', message.papa_id)
    if (message.team) roomParams.set('team', message.team)
    const title = (answer: boolean) => !sender ? 'New chat message' : answer ? `${sender} replied to you` : `${sender} mentioned you`
    const rows = recipients.map(recipient => ({
      id: notificationId(message.id, recipient.id), user_id: recipient.id,
      title: title(recipient.id === answeredId), message: String(message.content ?? '').slice(0, 1000),
      type: 'chat', channel: 'push',
      metadata: { kind: recipient.id === answeredId ? 'reply' : 'mention', message_id: message.id, sender_id: user.id, program_id: message.program_id, papa_id: message.papa_id, team: message.team, url: `/chat?${roomParams}` },
    }))
    const { error } = await db.from('notifications').upsert(rows, { onConflict: 'id', ignoreDuplicates: true })
    if (error) throw error
    alertOthers()
    return NextResponse.json({ success: true, recipients: rows.length })
  } catch (error) {
    console.error('[chat/mention-notifications] Failed:', error)
    return NextResponse.json({ error: 'Could not send mention notifications' }, { status: 500 })
  }
}
