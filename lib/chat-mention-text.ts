/**
 * Mentions as they are read in a message, and as they are typed.
 *
 * A name is only shown as a mention when that officer was really mentioned
 * (picked from the list, so stored with the message). Typing "@John" without
 * picking him alerts nobody, and must not look as if it did.
 *
 * Dependency-free so tests/chat-meetings-mentions.test.cjs can load it directly.
 */

const NAME_END = '(?=$|[\\s.,!?;:()\\[\\]{}\'’"/])'
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type MentionPart = { type: 'text' | 'mention' | 'restricted'; text: string }

/** Cuts a message into plain text and mentions of @all or one of `names`. */
export function splitMentions(content: string, names: readonly string[]): MentionPart[] {
  if (!content.includes('@')) return [{ type: 'text', text: content }]
  // Longest first, so "Ada Obi" is not cut short by an "Ada".
  const known = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length).map(literal)
  const pattern = new RegExp(`(^|\\s)(@all${NAME_END}${known.length ? `|@@?(?:${known.join('|')})${NAME_END}` : ''})`, 'giu')
  const parts: MentionPart[] = []
  let from = 0
  for (const match of content.matchAll(pattern)) {
    const start = match.index + match[1].length
    if (start > from) parts.push({ type: 'text', text: content.slice(from, start) })
    parts.push({ type: match[2].startsWith('@@') ? 'restricted' : 'mention', text: match[2] })
    from = start + match[2].length
  }
  if (from < content.length) parts.push({ type: 'text', text: content.slice(from) })
  return parts
}

/** A name for comparing with what was typed: lower case, without accents. */
export const plainName = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

/**
 * The first "@word" in a draft that names somebody in the room who was not
 * picked from the list. `end` is where the word stops, for reopening the list there.
 */
export function unpickedMention(
  draft: string, picked: readonly string[], members: readonly { full_name: string | null }[],
): { word: string; end: number } | null {
  for (const match of draft.matchAll(/(^|\s)@([\p{L}][\p{L}\p{M}'’-]*)/gu)) {
    const start = match.index + match[1].length + 1
    if (picked.some(name => draft.startsWith(name, start))) continue
    const word = match[2].replace(/(?:['’]s|['’-]+)$/u, '')
    const typed = plainName(word)
    if (typed.length < 2 || typed === 'all') continue
    if (members.some(member => member.full_name?.split(/\s+/).some(part => plainName(part) === typed))) return { word, end: start + word.length }
  }
  return null
}

export type PickedMention = { id: string; name: string; restricted: boolean }

/**
 * A message box with one officer mentioned in it, for a chat opened on a
 * person (from "Online now"). What is already typed stays, and somebody
 * mentioned there already is not mentioned twice.
 */
export function withMention(
  draft: string, mentions: readonly PickedMention[], member: { id: string; name: string },
): { draft: string; mentions: PickedMention[] } {
  const typed = draft.match(new RegExp(`(?:^|\\s)(@@?)${literal(member.name)}${NAME_END}`, 'u'))
  if (typed) {
    return {
      draft,
      mentions: mentions.some(item => item.id === member.id) ? [...mentions] : [...mentions, { ...member, restricted: typed[1] === '@@' }],
    }
  }
  return {
    draft: `${draft}${draft && !/\s$/u.test(draft) ? ' ' : ''}@${member.name} `,
    mentions: [...mentions.filter(item => item.id !== member.id), { ...member, restricted: false }],
  }
}
