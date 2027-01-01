import { isPlatformAdministrator } from '@/lib/utils'

export type ConversationScope = { programId?: string | null; papaId?: string | null; team?: string | null }
export type ConversationMessage = {
  id: string
  sender_id: string
  content: string
  created_at: string
  program_id?: string | null
  papa_id?: string | null
  team?: string | null
  mentions?: unknown
  read_by?: unknown
  is_private?: boolean | null
  is_archived?: boolean | null
}

export function conversationKey(scope: ConversationScope): string {
  // Oscar rooms already carry their kind ('oscar:alpha'); realtime topics are
  // chat-room:<kind>:<id> and SQL can_access_chat_topic() expects two parts.
  if (scope.team?.startsWith('oscar:')) return scope.team
  // Only the Music Ministers room has both a program and a team value.
  if (scope.team && scope.programId) return `music:${scope.programId}`
  return scope.team ? `team:${scope.team}` : scope.papaId ? `papa:${scope.papaId}` : `program:${scope.programId ?? 'unavailable'}`
}

export function roomSearchParams(scope: ConversationScope): URLSearchParams {
  const params = new URLSearchParams()
  if (scope.programId) params.set('programId', scope.programId)
  if (scope.papaId) params.set('papaId', scope.papaId)
  if (scope.team) params.set('team', scope.team)
  return params
}

export function matchesConversation(message: ConversationMessage, scope: ConversationScope): boolean {
  if (scope.team) return message.team === scope.team && (message.program_id || null) === (scope.programId || null) && !message.papa_id
  if (!scope.programId || message.program_id !== scope.programId || message.team) return false
  return (message.papa_id ?? null) === (scope.papaId ?? null)
}

export function chatIds(value: unknown): string[] {
  if (typeof value === 'string') {
    try { return chatIds(JSON.parse(value)) } catch { return [] }
  }
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

export function canReadChatMessage(message: ConversationMessage, user: { id: string; role?: string | null; has_admin_access?: boolean }): boolean {
  if (message.is_archived) return false
  return !message.is_private || message.sender_id === user.id || isPlatformAdministrator(user.role, user.has_admin_access) || chatIds(message.mentions).includes(user.id)
}

/** Stable keyset pagination also handles many messages sent in the same instant. */
export function chatCursorFilter(cursor: { created_at: string; id: string }): string {
  if (!Number.isFinite(Date.parse(cursor.created_at)) || !/^[0-9a-f-]{36}$/i.test(cursor.id)) throw new Error('Invalid message cursor')
  return `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
}

export function compareChatMessages(a: { created_at: string; id: string }, b: { created_at: string; id: string }): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

/**
 * The conversation after its newest page was read again (the signal came
 * back). The page is the truth for everything it covers, so an edit or a
 * deletion made meanwhile shows. Kept from what was on screen: receipts,
 * messages still being sent, messages that arrived while the page was on its
 * way, and earlier pages when the new page joins up with them (otherwise there
 * would be a silent gap, so they go and can be loaded again).
 */
export function refreshedHistory<T extends { id: string; created_at: string; read_by: string[]; pending?: boolean }>(
  held: readonly T[], heldBefore: ReadonlySet<string>, page: readonly T[], full: boolean,
): { messages: T[]; keptEarlier: T[] } {
  const inPage = new Set(page.map(message => message.id))
  const joinsUp = full && held.some(message => inPage.has(message.id))
  const keptEarlier = joinsUp ? held.filter(message => !message.pending && !inPage.has(message.id) && compareChatMessages(message, page[0]) < 0) : []
  const receipts = new Map(held.map(message => [message.id, message.read_by]))
  const next = new Map(keptEarlier.map(message => [message.id, message]))
  for (const message of page) {
    const seen = receipts.get(message.id)
    next.set(message.id, seen ? { ...message, read_by: [...new Set([...message.read_by, ...seen])] } : message)
  }
  for (const message of held) if (!next.has(message.id) && (message.pending || !heldBefore.has(message.id))) next.set(message.id, message)
  return { messages: [...next.values()].sort(compareChatMessages), keptEarlier }
}

export function newChatMessageId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, letter => {
    const value = Math.floor(Math.random() * 16)
    return (letter === 'x' ? value : (value & 3) | 8).toString(16)
  })
}

/** A message's reactions with this officer's own emoji added or taken back. */
export function withReaction(list: readonly { emoji: string; count: number; userIds: string[] }[], emoji: string, userId: string, on: boolean) {
  const others = (list.find(reaction => reaction.emoji === emoji)?.userIds ?? []).filter(id => id !== userId)
  const userIds = on ? [...others, userId] : others
  const next = { emoji, count: userIds.length, userIds }
  const changed = list.some(reaction => reaction.emoji === emoji)
    ? list.map(reaction => reaction.emoji === emoji ? next : reaction)
    : [...list, next]
  return changed.filter(reaction => reaction.userIds.length > 0)
}
