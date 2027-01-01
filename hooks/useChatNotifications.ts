'use client'

import { useEffect, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { usePathname, useRouter } from 'next/navigation'
import { presentNotification } from '@/lib/notification-presentation'
import { listenForChatInserts } from '@/lib/realtime/chat-inserts'
import { showSystemNotification } from '@/lib/services/system-notification'
import { devicePushConnected } from '@/lib/device-push'
import { alertsMutedForMe } from '@/lib/platform-controls'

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

        // An answer to this officer's own message is pushed by the server too,
        // like a mention. Whose message it answers is asked only when that
        // decides whether this device would be alerted twice.
        const answersMe = async () => {
          if (!msg.reply_to_id || msg.is_private) return false
          try {
            const { data } = await supabase.from('chat_messages').select('sender_id').eq('id', msg.reply_to_id).maybeSingle()
            return data?.sender_id === currentUserId
          } catch { return false }
        }
        const pushedToo = async () => (isMentioned || Boolean(msg.reply_to_id)) && await devicePushConnected() && (isMentioned || await answersMe())

        // System notification while the tab is in the background
        if ((document.hidden || !document.hasFocus()) && !await pushedToo()) {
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
  }, [currentUserId, supabase, router])
}
