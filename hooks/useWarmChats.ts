'use client'

import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isConnected } from '@/lib/connection'
import { createClient } from '@/lib/supabase/client'
import type { ChatRoomSummary } from '@/lib/chat-access'
import { warmChatHistory } from '@/lib/chat-history'
import { bumpChatRooms, orderChatRooms } from '@/lib/chat-room-list'
import type { UnreadRooms } from '@/lib/chat-unread-rooms'

/** Lets the list draw, the unread figures arrive and an opened chat go first. */
const SETTLE_MS = 1_200

/** Makes the chats at the top of the list ready, so a tap on one opens it at once. */
export function useWarmChats(userId: string | undefined, rooms: readonly ChatRoomSummary[], unread: UnreadRooms) {
  const queryClient = useQueryClient()
  const latest = useRef({ rooms, unread })
  useEffect(() => { latest.current = { rooms, unread } })
  const ready = Boolean(userId) && rooms.length > 0
  useEffect(() => {
    if (!ready || !userId) return
    // Data saver on, or a very slow line: only what is asked for is read.
    const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection
    if (line?.saveData || line?.effectiveType?.includes('2g')) return
    let left = false
    const timer = setTimeout(() => {
      const { rooms: list, unread: figures } = latest.current
      const next = orderChatRooms(list, bumpChatRooms([], {}, figures))
      void warmChatHistory(queryClient, createClient(), userId, next, () => !left && document.visibilityState === 'visible' && isConnected())
    }, SETTLE_MS)
    return () => { left = true; clearTimeout(timer) }
  }, [ready, userId, queryClient])
}
