'use client'

import { useCallback } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'

/**
 * Which chats alert this officer of ordinary messages (chat_alert_choices).
 * Mentions and replies always do. Kept in memory for the whole visit: it only
 * changes here, or on the officer's other device.
 */
export type ChatAlertChoices = { supported: boolean; rooms: Readonly<Record<string, boolean>> }
export const ALL_CHATS = '*'
const NONE: ChatAlertChoices = { supported: false, rooms: {} }
const keyOf = (userId: string) => ['chat-alert-choices', userId] as const

export async function readChatAlertChoices(userId: string): Promise<ChatAlertChoices> {
  const { data, error } = await (createClient() as any).from('chat_alert_choices').select('room, alerts').eq('user_id', userId).limit(1000)
  // The table comes with migration 20270112090000; until then there is nothing to choose.
  if (error?.code === '42P01' || error?.code === 'PGRST205') return NONE
  if (error) throw error
  return { supported: true, rooms: Object.fromEntries((data ?? []).map((row: { room: string; alerts: boolean }) => [row.room, row.alerts])) }
}
const optionsFor = (userId: string) => ({ queryKey: keyOf(userId), queryFn: () => readChatAlertChoices(userId), staleTime: 6 * 60 * 60_000, gcTime: Infinity })

/** The choices for code outside a component; "not supported" when they cannot be read. */
export const chatAlertChoicesFor = (client: QueryClient, userId: string): Promise<ChatAlertChoices> => client.ensureQueryData(optionsFor(userId)).catch(() => NONE)

/** As chat_alert_devices() decides it. `belongs`: in the room as a member, not only by position. */
export function roomAlerts(choices: ChatAlertChoices, roomId: string, belongs: boolean): boolean {
  return choices.rooms[roomId] ?? choices.rooms[ALL_CHATS] ?? belongs
}

export function useChatAlertChoices(userId: string | undefined) {
  const client = useQueryClient()
  const { data = NONE } = useQuery({ ...optionsFor(userId ?? ''), enabled: Boolean(userId) })
  const choose = useCallback(async (room: string, alerts: boolean) => {
    if (!userId) return
    const table = (createClient() as any).from('chat_alert_choices')
    // "Every chat" on is the absence of a choice.
    const clear = room === ALL_CHATS && alerts
    const { error } = clear
      ? await table.delete().eq('user_id', userId).eq('room', room)
      : await table.upsert({ user_id: userId, room, alerts, changed_at: new Date().toISOString() }, { onConflict: 'user_id,room' })
    if (error) throw error
    client.setQueryData(keyOf(userId), (current: ChatAlertChoices = NONE) => {
      const rooms = { ...current.rooms }
      if (clear) delete rooms[room]; else rooms[room] = alerts
      return { supported: true, rooms }
    })
  }, [client, userId])
  return { choices: data, choose }
}
