/**
 * "@all" in a chat message: mention everyone in the room, as on WhatsApp.
 *
 * Nothing new is stored. A message that says @all is saved with every other
 * room member in its ordinary `mentions` list, so everything that already
 * works for a mention works for @all: the highlighted bubble, the "you were
 * mentioned" mark on the room, the in-app notice and the push alert.
 *
 * Dependency-free so tests/chat-mention-all.test.cjs can load it directly.
 */

/** The picker row and draft entry for @all. Never stored: it is not a user id. */
export const ALL_MENTION_ID = 'all'
export const ALL_MENTION_NAME = 'all'

/** "@all" as its own word, in any case. Not "@@all", not "@allison", not "me@all.com". */
const ALL_MENTION = /(^|\s)@all(?=$|[\s.,!?;:()[\]{}'"/])/iu

export function mentionsEveryone(text: string | null | undefined): boolean {
  return ALL_MENTION.test(text ?? '')
}

/** Whether the picker should offer @all for what has been typed after "@". */
export function everyoneOptionMatches(query: string | null | undefined): boolean {
  const typed = (query ?? '').trim().toLocaleLowerCase()
  return typed === '' || 'all'.startsWith(typed) || 'everyone'.startsWith(typed)
}

/**
 * The ids to store with a message: the people picked by name and, when the
 * text says @all, everyone else in the room. The sender is never included.
 */
export function mentionedIds(input: {
  picked: readonly string[]
  everyone: boolean
  memberIds: readonly string[]
  senderId: string | null | undefined
}): string[] {
  const ids = input.everyone ? [...input.picked, ...input.memberIds] : [...input.picked]
  return [...new Set(ids)].filter(id => id !== ALL_MENTION_ID && id !== input.senderId)
}
