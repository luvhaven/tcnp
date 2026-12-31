/**
 * Polls in chats. A poll is an ordinary message whose `attachments` hold one
 * entry: { type: 'poll', question, options, multiple, anonymous, closes_at }.
 * The database checks it and writes the message text itself
 * (supabase/migrations/20261231140000_chat_polls.sql). The question and the
 * options travel with the message; only the counts are read separately.
 */

import { isPlatformAdministrator } from '@/lib/utils'

export const POLL_LIMITS = { question: 300, option: 100, minOptions: 2, maxOptions: 12 } as const

export type ChatPoll = {
  question: string
  options: string[]
  /** More than one option may be chosen. */
  multiple: boolean
  /** Nobody is told who chose what. */
  anonymous: boolean
  closes_at: string | null
}

export type PollResults = {
  message_id: string
  /** Goes up with every change; older results never replace newer ones. */
  version: number
  closed_at: string | null
  /** Officers who voted. With several answers allowed the counts add up to more. */
  voters: number
  counts: number[]
  /** The latest three voters of each option; null for an anonymous poll. */
  faces: string[][] | null
}

export type PollEntry = {
  results: PollResults
  /** This officer's saved vote; null when only news of the poll has arrived. */
  mine: number[] | null
  /** A vote on its way to the server: shown already. */
  wanted?: number[]
  /** News that arrived meanwhile. It may count that vote already, so it waits. */
  waiting?: PollResults
}
export type PollEntries = Record<string, PollEntry>

/** Where a room's poll results are held, for this officer. */
export const chatPollsKey = (userId: string | undefined, roomKey: string) => ['chat-polls', userId, roomKey] as const

/** The same rule as can_create_chat_poll() in the database, which has the last word. */
export function canCreateChatPoll(user: { role?: string | null; has_admin_access?: boolean | null } | null | undefined, headsProgramme: boolean): boolean {
  return isPlatformAdministrator(user?.role, user?.has_admin_access) || user?.role === 'head_of_command' || headsProgramme
}

/** The poll a message carries, or null. Anything malformed is treated as none. */
export function chatPollOf(attachments: unknown): ChatPoll | null {
  if (!Array.isArray(attachments) || attachments.length !== 1) return null
  const entry = attachments[0] as Record<string, unknown> | null
  if (!entry || typeof entry !== 'object' || entry.type !== 'poll') return null
  const { question, options, multiple, anonymous, closes_at } = entry
  if (typeof question !== 'string' || !Array.isArray(options) || options.length < POLL_LIMITS.minOptions || options.length > POLL_LIMITS.maxOptions) return null
  if (options.some(option => typeof option !== 'string')) return null
  return {
    question, options: options as string[], multiple: multiple === true, anonymous: anonymous === true,
    closes_at: typeof closes_at === 'string' && !Number.isNaN(Date.parse(closes_at)) ? closes_at : null,
  }
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim()

/** What the officer typed, ready to send, or what is still missing. */
export function readPollDraft(draft: { question: string; options: string[]; multiple: boolean; anonymous: boolean; closesAt: string | null }, now = Date.now()): { poll: ChatPoll } | { problem: string } {
  const question = tidy(draft.question)
  const options = draft.options.map(tidy).filter(Boolean)
  if (!question) return { problem: 'Write the question.' }
  if (options.length < POLL_LIMITS.minOptions) return { problem: 'Add at least two options.' }
  if (new Set(options.map(option => option.toLowerCase())).size !== options.length) return { problem: 'Two options are the same.' }
  if (draft.closesAt !== null) {
    const closes = Date.parse(draft.closesAt)
    if (Number.isNaN(closes)) return { problem: 'Choose when the poll closes.' }
    if (closes <= now) return { problem: 'That closing time has passed.' }
    if (closes > now + 365 * 86_400_000) return { problem: 'Choose a closing time within a year.' }
  }
  return { poll: { question, options, multiple: draft.multiple, anonymous: draft.anonymous, closes_at: draft.closesAt === null ? null : new Date(draft.closesAt).toISOString() } }
}

export function pollHasClosed(poll: ChatPoll, results: PollResults | undefined, now = Date.now()): boolean {
  return Boolean(results?.closed_at) || (poll.closes_at !== null && Date.parse(poll.closes_at) <= now)
}

/** The vote after a tap on an option: tapping it again takes it back. */
export function tapOption(mine: readonly number[], option: number, multiple: boolean): number[] {
  if (mine.includes(option)) return mine.filter(item => item !== option)
  return multiple ? [...mine, option].sort((a, b) => a - b) : [option]
}

/** The results to draw: a vote on its way is counted already. */
export function shownPoll(entry: PollEntry, userId: string | undefined): PollResults & { mine: number[] } {
  const { results, wanted } = entry
  const mine = entry.mine ?? []
  if (!wanted) return { ...results, mine }
  return {
    ...results, mine: wanted,
    voters: Math.max(0, results.voters - (mine.length ? 1 : 0) + (wanted.length ? 1 : 0)),
    counts: results.counts.map((count, option) => Math.max(0, count - (mine.includes(option) ? 1 : 0) + (wanted.includes(option) ? 1 : 0))),
    faces: results.faces && userId ? results.faces.map((faces, option) => {
      const others = faces.filter(id => id !== userId)
      return (wanted.includes(option) ? [userId, ...others] : others).slice(0, 3)
    }) : results.faces,
  }
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** Results as the database sends them; null for anything else. */
export function readPollResults(value: unknown): PollResults | null {
  if (!value || typeof value !== 'object') return null
  const { message_id, version, closed_at, voters, counts, faces } = value as Record<string, unknown>
  if (typeof message_id !== 'string' || !isCount(version) || !isCount(voters) || !Array.isArray(counts) || !counts.every(isCount)) return null
  return {
    message_id, version, voters, counts, closed_at: typeof closed_at === 'string' ? closed_at : null,
    faces: Array.isArray(faces) ? faces.map(list => Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []) : null,
  }
}

/** New counts arrived live. `held` is null on a database without polls. */
export function applyPollNews(held: PollEntries | null | undefined, payload: unknown): PollEntries | null | undefined {
  const news = readPollResults(payload)
  if (!news || held === null) return held
  const entry = held?.[news.message_id]
  if (!entry) return { ...held, [news.message_id]: { results: news, mine: null } }
  if (news.version <= (entry.waiting ?? entry.results).version) return held
  return { ...held, [news.message_id]: entry.wanted ? { ...entry, waiting: news } : { ...entry, results: news } }
}

export function askForVote(held: PollEntries, id: string, wanted: number[]): PollEntries {
  return held[id] ? { ...held, [id]: { ...held[id], wanted } } : held
}

/** The server answered a vote; without an answer it was not saved. `next` is a later tap still to be sent. */
export function settleVote(held: PollEntries, id: string, answer: { results: PollResults; mine: number[] } | null, next?: number[]): PollEntries {
  const entry = held[id]
  if (!entry) return held
  const saved = answer ?? { results: entry.results, mine: entry.mine }
  const results = entry.waiting && entry.waiting.version > saved.results.version ? entry.waiting : saved.results
  return { ...held, [id]: { results, mine: saved.mine, ...(next ? { wanted: next } : {}) } }
}

/** Results read again. News, or a vote, that arrived during the read is newer than what it brought. */
export function mergePollRead(held: PollEntries | null | undefined, read: PollEntries): PollEntries {
  const merged: PollEntries = {}
  for (const [id, fresh] of Object.entries(read)) {
    const before = held?.[id]
    merged[id] = !before ? fresh
      : before.results.version > fresh.results.version ? { ...before, mine: before.mine ?? fresh.mine }
      : { ...fresh, ...(before.wanted ? { wanted: before.wanted, waiting: before.waiting } : {}) }
  }
  return merged
}

export function pollShare(count: number, voters: number): number {
  return voters > 0 ? Math.round((count / voters) * 100) : 0
}
