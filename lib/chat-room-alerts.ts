import { createHash } from 'node:crypto'
import webPush from 'web-push'
import { getChatRoomId, MUSIC_CHAT_TEAM, oscarSlugFromChatTeam, parseChatRoomScope, roomAlertTag, type ChatRoomScope } from '@/lib/chat-access'
import { getAvailableProgramDutyOfficerIds, getChatRemovals, getPapaDutyOfficerIds } from '@/lib/chat-auto-membership'
import { getMusicRoomMembers } from '@/lib/chat-music-room'
import { getOscarLeadIds, getOscarMemberLevels } from '@/lib/chat-oscar-rooms'
import { getProgramChatAssignments } from '@/lib/chat-program-membership'
import { validPushEndpoint } from '@/lib/push-validation'
import { PLATFORM_ACCESS_FILTER } from '@/lib/utils'

/**
 * Alerts for ordinary chat messages, straight to the phones of the people in
 * the room (migration 20270112090000). One alert per room: the first is heard,
 * those of the next minutes only update it, and reading the room closes it. Nothing is stored, and a
 * device that misses one still finds the message unread in Chat.
 */

type Db = any
type Message = { id: string; sender_id: string | null; program_id: string | null; papa_id: string | null; team: string | null }

const idsOf = ({ data, error }: { data: unknown; error: unknown }, key = 'id') => {
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map(row => row[key]).filter((id): id is string => typeof id === 'string')
}

/** Who belongs to this room, and who is in it only by position. Mirrors app/api/chat/room-members. */
async function peopleIn(db: Db, scope: ChatRoomScope): Promise<{ members: Set<string>; others: Set<string> }> {
  const [leads, privileged] = await Promise.all([
    getOscarLeadIds(db),
    db.from('users').select('id').or(PLATFORM_ACCESS_FILTER).eq('is_active', true).then(idsOf),
  ])
  let members: Set<string>, removed = new Set<string>()
  const oscar = oscarSlugFromChatTeam(scope.team)
  if (oscar) {
    const { levels, error } = await getOscarMemberLevels(db, oscar)
    if (error) throw error
    members = new Set(levels.keys())
  } else if (scope.team === MUSIC_CHAT_TEAM) {
    const room = await getMusicRoomMembers(db, scope.programId!)
    members = room.memberIds; removed = room.removedIds
  } else if (scope.team) {
    members = new Set(idsOf(await db.from('users').select('id').eq('team', scope.team).eq('is_active', true)))
  } else {
    const invited = db.from('chat_room_memberships').select('user_id').eq('program_id', scope.programId)
    const [rows, removals, duty, assigned] = await Promise.all([
      scope.papaId ? invited.eq('papa_id', scope.papaId) : invited.is('papa_id', null),
      getChatRemovals(db, { programId: scope.programId!, papaId: scope.papaId }),
      scope.papaId ? getPapaDutyOfficerIds(db, scope.papaId) : getAvailableProgramDutyOfficerIds(db, scope.programId!),
      scope.papaId ? { data: [], error: null } : getProgramChatAssignments(db, { programId: scope.programId! }),
    ])
    removed = new Set(removals.rows.map(row => row.user_id))
    members = new Set([...idsOf(rows, 'user_id'), ...duty, ...idsOf(assigned, 'user_id')])
  }
  // A removal overrides everything but an administrator's access.
  for (const id of removed) members.delete(id)
  return { members, others: new Set([...[...leads].filter(id => !removed.has(id)), ...privileged].filter(id => !members.has(id))) }
}

/** Never names a Papa: the alert can be read on a locked phone. */
function roomWords(scope: ChatRoomScope): string {
  if (oscarSlugFromChatTeam(scope.team)) return 'an Oscar chat'
  if (scope.team === MUSIC_CHAT_TEAM) return 'the Music Ministers chat'
  if (scope.team) return 'your team chat'
  return scope.papaId ? 'a Papa chat' : 'the programme chat'
}

const missing = (error: { code?: string } | null) => error?.code === 'PGRST202' || error?.code === '42883'
let installed = false, askedAt = 0
/** Whether this database has the function yet; asked before anything else is read. */
async function roomAlertsInstalled(db: Db): Promise<boolean> {
  if (installed) return true
  if (Date.now() - askedAt < 5 * 60_000) return false
  const { error } = await db.rpc('chat_alert_devices', { target_room: '*', members: [], others: [] })
  if (error && !missing(error)) throw error
  installed = !error; askedAt = Date.now()
  return installed
}

// The server's push keys change only when somebody replaces them.
type Keys = { subject: string; publicKey: string; privateKey: string }
let keys: { at: number; value: Keys } | null = null
async function pushKeys(db: Db): Promise<Keys | null> {
  if (keys && Date.now() - keys.at < 10 * 60_000) return keys.value
  const { data, error } = await db.rpc('get_device_push_config')
  if (error || !data?.publicKey || !data?.privateKey) return null
  keys = { at: Date.now(), value: data }
  return data
}

// A busy room asks who is in it once every half minute, not for each message.
type People = Awaited<ReturnType<typeof peopleIn>>
const held = new Map<string, { at: number; people: Promise<People> }>()
function peopleHeld(db: Db, roomId: string, scope: ChatRoomScope): Promise<People> {
  const known = held.get(roomId)
  if (known && Date.now() - known.at < 30_000) return known.people
  if (held.size > 200) held.clear()
  const people = peopleIn(db, scope)
  held.set(roomId, { at: Date.now(), people })
  people.catch(() => { if (held.get(roomId)?.people === people) held.delete(roomId) })
  return people
}

/**
 * `already`: officers this message alerts by name, as a mention or a reply.
 * `claim`: false when this message was already sent out, so a phone asking the
 * server again after a lost answer alerts nobody twice.
 */
export async function alertRoom(db: Db, message: Message, sender: string, already: Iterable<string>, claim: () => Promise<boolean>): Promise<number> {
  const scope = parseChatRoomScope({ programId: message.program_id, papaId: message.papa_id, team: message.team })
  if (!scope || !await roomAlertsInstalled(db) || !await claim()) return 0
  const roomId = getChatRoomId(scope)
  const people = await peopleHeld(db, roomId, scope)
  const except = new Set([message.sender_id, ...already])
  const members = [...people.members].filter(id => !except.has(id)), others = [...people.others].filter(id => !except.has(id))
  if (!members.length && !others.length) return 0
  const { data, error } = await db.rpc('chat_alert_devices', { target_room: roomId, members, others })
  if (error) throw error
  const devices = (Array.isArray(data) ? data : []) as { id: string; user_id: string; endpoint: string; p256dh: string; auth_key: string }[]
  if (!devices.length) return 0
  const config = await pushKeys(db)
  if (!config) return 0

  const params = new URLSearchParams({ highlight: message.id })
  if (scope.programId) params.set('programId', scope.programId)
  if (scope.papaId) params.set('papaId', scope.papaId)
  if (scope.team) params.set('team', scope.team)
  const words = { title: sender || 'New chat message', body: `Sent a message in ${roomWords(scope)}. Tap to read it.`, tag: roomAlertTag(roomId), room: true, url: `/chat?${params}` }
  // A phone without a connection gets the newest alert of a chat, not all of
  // them: Google drops everything it holds for a phone at a hundred, which would
  // take an urgent alert with it.
  const topic = createHash('sha256').update(roomId).digest('base64url').slice(0, 32)
  const gone: string[] = []
  let sent = 0
  const send = async (device: typeof devices[number]) => {
    if (!validPushEndpoint(device.endpoint)) return
    try {
      await webPush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth_key } }, JSON.stringify({ ...words, targetUserId: device.user_id }), {
        vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }, TTL: 4 * 3600, timeout: 5000, urgency: 'high', topic,
      })
      sent++
    } catch (failure) {
      const status = (failure as { statusCode?: number })?.statusCode
      if (status === 404 || status === 410) gone.push(device.id)
    }
  }
  for (let at = 0; at < devices.length; at += 25) await Promise.all(devices.slice(at, at + 25).map(send))
  // Not one saved in the last two minutes: Google can be early with "gone" for a new address (lib/push-validation.ts).
  if (gone.length) await db.from('device_push_subscriptions').delete().in('id', gone).lt('updated_at', new Date(Date.now() - 2 * 60_000).toISOString())
  return sent
}
