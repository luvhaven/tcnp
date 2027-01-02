'use client'

import { useEffect, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { usePathname, useRouter } from 'next/navigation'
import { presentNotification } from '@/lib/notification-presentation'
import { listenForChatInserts } from '@/lib/realtime/chat-inserts'
import { showSystemNotification } from '@/lib/services/system-notification'
import { devicePushConnected } from '@/lib/device-push'
import { alertsMutedForMe } from '@/lib/platform-controls'
import { roomIdOfMessage } from '@/lib/chat-unread-rooms'
import { chatAlertChoicesFor, roomAlerts } from '@/hooks/useChatAlertChoices'
import { useQueryClient } from '@tanstack/react-query'

// Audio is handled by the global AudioManager singleton (respects global mute)

// Names of officers who have already messaged, so a busy room does not make
// every open app look the sender up again for each message.
const senderNames = new Map<string, string>()

/**
 * Global hook — mount once in the dashboard layout.
 * Listens for new chat_messages and notifies the user when they are
 * not on the /chat page, or when they are @mentioned anywhere.
 */
export function useChatNotifications(currentUserId: string | null) {
  const supabase = useMemo(() => createClient(), [])
  const queryClient = useQueryClient()
  const pathname = usePathname()
  const router = useRouter()
  // Read through a ref: with pathname as a dependency the channel was torn down and
  // rebuilt on every navigation, and the rebuilt one never received events.
  const pathnameRef = useRef(pathname)
  useEffect(() => { pathnameRef.current = pathname }, [pathname])

  useEffect(() => {
    if (!currentUserId) return
    let live = true

    // Shares one realtime listener with the unread badge (lib/realtime/chat-inserts).
    const stop = listenForChatInserts(currentUserId, {
      onInsert: async (msg) => {
        // Don't notify for own messages
        if (msg.sender_id === currentUserId) return
        // App-wide notifications are off (Super Admin, Settings): no banner or sound.
        if (await alertsMutedForMe()) return

        const mentions = Array.isArray(msg.mentions) ? msg.mentions : []
        const isMentioned = mentions.includes(currentUserId)
        const isOnChatPage = pathnameRef.current?.startsWith('/chat') ?? false

        // A chat this officer switched off: only mentions and replies.
        const choices = await chatAlertChoicesFor(queryClient, currentUserId)
        if (!isMentioned && !roomAlerts(choices, roomIdOfMessage(msg) ?? '', true)) {
          if (!msg.reply_to_id || msg.is_private) return
          const { data: answered } = await (supabase as any).from('chat_messages').select('sender_id').eq('id', msg.reply_to_id).maybeSingle().then((answer: unknown) => answer, () => ({ data: null }))
          if (answered?.sender_id !== currentUserId) return
        }

        // Skip toast if user is on chat page and not mentioned
        if (isOnChatPage && !document.hidden && document.hasFocus() && !isMentioned) return

        // Fetch sender name
        let senderName = senderNames.get(msg.sender_id) ?? 'Team member'
        if (!senderNames.has(msg.sender_id)) {
          try {
            const { data } = await supabase
              .from('users')
              .select('full_name')
              .eq('id', msg.sender_id)
              .maybeSingle()
            if (data?.full_name) {
              senderName = data.full_name
              senderNames.set(msg.sender_id, senderName)
            }
          } catch {
            // Non-fatal
          }
        }

        const preview = (msg.content ?? '').slice(0, 100)
        const toastTitle = isMentioned
          ? `${senderName} mentioned you`
          : senderName
        const params = new URLSearchParams({ highlight: msg.id })
        if (msg.program_id) params.set('programId', msg.program_id)
        if (msg.papa_id) params.set('papaId', msg.papa_id)
        if (msg.team) params.set('team', msg.team)
        const roomUrl = `/chat?${params}`

        if (!live) return
        // The stored mention and this realtime message use the same key, so
        // either may arrive first without duplicating the banner or sound.
        presentNotification({ id: `chat:${msg.id}`, title: toastTitle, message: preview,
          kind: isMentioned ? 'mention' : 'chat', category: 'chat', persisted: false, onOpen: () => router.push(roomUrl) })

        // System notification while the tab is in the background. A connected
        // device gets it from the server instead: one alert per chat.
        if ((document.hidden || !document.hasFocus()) && !((isMentioned || choices.supported) && await devicePushConnected())) {
          void showSystemNotification(`TCNP — ${toastTitle}`, {
            body: preview,
            tag: `chat-${msg.id}`,
            requireInteraction: isMentioned,
            onClickUrl: roomUrl,
            onClick: () => router.push(roomUrl),
          })
        }
      },
    })

    return () => {
      live = false
      stop()
    }
  }, [currentUserId, supabase, router, queryClient])
}
