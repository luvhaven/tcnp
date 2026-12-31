'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { conversationKey, type ConversationScope } from '@/lib/chat-conversation'
import { askForVote, chatPollsKey, mergePollRead, readPollResults, settleVote, type PollEntries } from '@/lib/chat-polls'

const NO_POLLS: PollEntries = {}
const NO_MINE: number[] = []
/** A little longer than the pause the database keeps between two announcements. */
const ANNOUNCE_AFTER_MS = 2_300
const mineOf = (row: { mine?: unknown }) => Array.isArray(row.mine) ? row.mine.filter((item): item is number => typeof item === 'number') : NO_MINE

/**
 * The results of the polls on the page. A chat without polls reads nothing
 * (officers who may create one ask once whether the database has polls); with
 * polls there is one small read, and after that new counts arrive with the
 * live news (useChatConversation), so nothing is read when somebody votes.
 */
export function useChatPolls({ scope, userId, allowed, pollIds, mayCreate }: {
  scope: ConversationScope; userId: string | undefined; allowed: boolean; pollIds: string[]; mayCreate: boolean
}) {
  const { programId, papaId, team } = scope
  const roomKey = conversationKey(scope)
  const queryClient = useQueryClient()
  const key = useMemo(() => chatPollsKey(userId, roomKey), [userId, roomKey])
  const { data } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<PollEntries | null> => {
      const { data: rows, error } = await (createClient() as any).rpc('get_chat_polls', {
        target_program_id: programId || null, target_papa_id: papaId || null, target_team: team || null, message_ids: pollIds,
      })
      // The database has no polls yet: remembered, so it is not asked again and again.
      if (error?.code === 'PGRST202') return null
      if (error) throw error
      const read: PollEntries = {}
      // One the server left out (just removed) is held empty, and not asked for again.
      for (const id of pollIds) read[id] = { results: { message_id: id, version: 0, closed_at: null, voters: 0, counts: [], faces: null }, mine: NO_MINE }
      for (const row of (rows ?? []) as { mine?: unknown }[]) {
        const results = readPollResults(row)
        if (results) read[results.message_id] = { results, mine: mineOf(row) }
      }
      return mergePollRead(queryClient.getQueryData<PollEntries | null>(key), read)
    },
    enabled: allowed && Boolean(userId) && (mayCreate || pollIds.length > 0),
    staleTime: 5 * 60_000,
    // A closed or sleeping chat hears no news, so its polls are read again when it is back.
    refetchOnMount: query => query.state.data === null || pollIds.length === 0 || 'always',
    refetchOnWindowFocus: query => query.state.data !== null && pollIds.length > 0 && 'always',
    retry: false,
  })

  // An earlier page, or a new message, brought a poll whose results are not held yet.
  const missing = Boolean(data) && pollIds.some(id => !data?.[id] || data[id].mine === null)
  useEffect(() => { if (missing) void queryClient.invalidateQueries({ queryKey: key }) }, [missing, pollIds, queryClient, key])

  const update = useCallback((change: (held: PollEntries) => PollEntries) => {
    queryClient.setQueryData<PollEntries | null>(key, held => held ? change(held) : held)
  }, [queryClient, key])

  const next = useRef(new Map<string, number[]>())
  const busy = useRef(new Set<string>())
  const announcing = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  /**
   * Shown at once. Quick taps are sent one after the other, and only the
   * latest of those still waiting: the vote saved is always the last one seen.
   */
  const vote = useCallback(async (id: string, choices: number[]) => {
    next.current.set(id, choices)
    update(held => askForVote(held, id, choices))
    if (busy.current.has(id)) return
    busy.current.add(id)
    try {
      for (let wanted = next.current.get(id); wanted; wanted = next.current.get(id)) {
        next.current.delete(id)
        const { data: row, error } = await (createClient() as any).rpc('vote_chat_poll', { target_message_id: id, choices: wanted })
        const results = error ? null : readPollResults(row)
        if (!results) throw error ?? new Error('The vote could not be saved.')
        update(held => settleVote(held, id, { results, mine: mineOf(row) }, next.current.get(id)))
        if (row.announced === false) {
          // Many officers are voting at once. The last counts still go out.
          const timer = announcing.current.get(id)
          if (timer) clearTimeout(timer)
          announcing.current.set(id, setTimeout(() => {
            announcing.current.delete(id)
            void Promise.resolve((createClient() as any).rpc('announce_chat_poll', { target_message_id: id })).catch(() => undefined)
          }, ANNOUNCE_AFTER_MS))
        }
      }
    } catch (error) {
      next.current.delete(id)
      update(held => settleVote(held, id, null))
      // It may have been saved although the answer was lost, or the poll has closed.
      void queryClient.invalidateQueries({ queryKey: key })
      throw error
    } finally { busy.current.delete(id) }
  }, [update, queryClient, key])

  const close = useCallback(async (id: string) => {
    const { error } = await (createClient() as any).rpc('close_chat_poll', { target_message_id: id })
    if (error) throw error
    await queryClient.invalidateQueries({ queryKey: key })
  }, [queryClient, key])

  return { polls: allowed && data ? data : NO_POLLS, ready: allowed && Boolean(data), vote, close }
}
