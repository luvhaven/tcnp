/**
 * Who has seen a chat post. Works from what the chat already holds (each
 * message's readers and the room's members), so it asks the server for nothing
 * extra and nothing is sent live.
 */
import { canAccessCommandCentre, isExecutiveRole } from '@/lib/utils'

export type SeenMember = {
  id: string
  full_name: string | null
  role: string | null
  oscar: string | null
  photo_url?: string | null
  is_online: boolean
  accessType: string
  removed?: boolean
}

export type SeenMessage = {
  sender_id: string
  read_by: string[]
  mentions: string[]
  is_private: boolean
}

export type SeenBreakdown = {
  seen: SeenMember[]
  /** Expected to read it and have not yet. Online officers come first. */
  waiting: SeenMember[]
  /** Readers who are no longer listed in the room. */
  others: number
  seenCount: number
  audience: number
}

/** The author of a post, the room's moderators, Admin, Command and executives. */
export function canSeeWhoSaw(viewer: { isOwn: boolean; canModerate: boolean; role?: string | null; hasAdminAccess?: boolean | null }): boolean {
  if (viewer.isOwn || viewer.canModerate) return true
  return isExecutiveRole(viewer.role) || canAccessCommandCentre(viewer.role, null, viewer.hasAdminAccess)
}

const byName = (a: SeenMember, b: SeenMember) => (a.full_name || '').localeCompare(b.full_name || '')
// Executives and admins can open every room without being part of it, so they
// are never chased for a post: they show once they have seen it.
const automatic = (member: SeenMember) => member.accessType === 'executive' || member.accessType === 'admin'

export function seenBreakdown(message: SeenMessage, members: SeenMember[]): SeenBreakdown {
  const readers = new Set(message.read_by)
  readers.delete(message.sender_id)
  const listed = members.filter(member => member.id !== message.sender_id)
  const listedIds = new Set(listed.map(member => member.id))
  const seen = listed.filter(member => readers.has(member.id)).sort(byName)
  // A restricted post is only for the people it mentions.
  const expected = (member: SeenMember) => message.is_private ? message.mentions.includes(member.id) : !automatic(member)
  const waiting = listed
    .filter(member => !readers.has(member.id) && !member.removed && expected(member))
    .sort((a, b) => Number(b.is_online) - Number(a.is_online) || byName(a, b))
  const others = Array.from(readers).filter(id => !listedIds.has(id)).length
  const seenCount = seen.length + others
  return { seen, waiting, others, seenCount, audience: seenCount + waiting.length }
}
