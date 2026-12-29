'use client'

import { useCallback, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { conversationKey, type ConversationScope } from '@/lib/chat-conversation'
import { changePins, chatPinsKey, type ChatPin } from '@/lib/chat-pins'

const NO_PINS: ChatPin[] = []

/**
 * The messages pinned in one room: one small read when the room opens, then
 * only when the room hears that a pin changed (useChatConversation). `ready`
 * stays false on a database without pins, and nothing is offered.
 */
export function useChatPins(scope: ConversationScope, userId: string | undefined, allowed: boolean) {
  const { programId, papaId, team } = scope
  const roomKey = conversationKey(scope)
  const queryClient = useQueryClient()
  const key = useMemo(() => chatPinsKey(userId, roomKey), [userId, roomKey])
  const { data } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<ChatPin[] | null> => {
      const { data: rows, error } = await (createClient() as any).rpc('get_chat_room_pins', {
        target_program_id: programId || null, target_papa_id: papaId || null, target_team: team || null,
      })
      // The database has no pins yet: remembered, so it is not asked again and again.
      if (error?.code === 'PGRST202') return null
      if (error) throw error
      return rows ?? []
    },
    enabled: allowed && Boolean(userId),
    staleTime: 5 * 60_000,
    // A closed room hears nothing, so its pins are read again each time it
    // opens; the ones held show meanwhile. "No pins yet" is remembered.
    refetchOnMount: query => query.state.data === null || 'always',
    retry: false,
  })

  const changing = useRef<Promise<unknown>>(Promise.resolve())
  /** Shown at once, and taken back if it is not saved. */
  const change = useCallback(async (pin: ChatPin, pinned: boolean) => {
    // A read already on its way would bring back the old pins.
    await queryClient.cancelQueries({ queryKey: key })
    const before = queryClient.getQueryData<ChatPin[] | null>(key)
    queryClient.setQueryData<ChatPin[] | null>(key, held => changePins(held ?? [], pin, pinned))
    try {
      const { error } = await (createClient() as any).rpc('set_chat_message_pinned', { target_message_id: pin.message_id, pinned })
      if (error) throw error
    } catch (error) {
      // On a bad connection the read below fails as well.
      queryClient.setQueryData<ChatPin[] | null>(key, before)
      throw error
    } finally { void queryClient.invalidateQueries({ queryKey: key }) }
  }, [queryClient, key])
  // One after the other, so taking one back never undoes another.
  const setPinned = useCallback((pin: ChatPin, pinned: boolean) => {
    const done = changing.current.then(() => change(pin, pinned))
    changing.current = done.catch(() => undefined)
    return done
  }, [change])

  return { pins: allowed && data ? data : NO_PINS, ready: allowed && Boolean(data), setPinned }
}
