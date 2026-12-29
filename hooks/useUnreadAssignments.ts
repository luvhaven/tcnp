"use client"

import { useEffect, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { uniqueTopic } from '@/lib/realtime/topic'
import { myOpsWorkFilter } from '@/lib/notification-route'
import { useCurrentUser } from '@/hooks/useCurrentUser'

type SupabaseBrowserClient = ReturnType<typeof createClient>

/**
 * Marks the officer's unread "you have work" notifications (the ones the My
 * Ops badge counts) as read. Called when My Operations opens, so the badge
 * clears once the officer has looked at their work.
 */
export async function markMyOpsWorkRead(supabase: SupabaseBrowserClient, userId: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false)
    .or(myOpsWorkFilter())
  if (error) throw error
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('tcnp:notifications-changed'))
}

/**
 * Returns the count of unread work notifications for the current user: Duty
 * Officer assignments, journey reminders, and unit / Den task and shift
 * assignments. Reminders for other pages (Tango licence expiry) are left out.
 * Used by the sidebar and bottom nav to show a badge on "My Operations".
 */
export function useUnreadAssignments() {
  const supabase = createClient()
  const [count, setCount] = useState(0)
  // Starts as soon as the shared identity is known, however late that is.
  const { data: currentUser } = useCurrentUser()
  const userId = currentUser?.id ?? null

  useEffect(() => {
    if (!userId) return
    let mounted = true

    const fetchCount = async () => {
      try {
        const { count: c, error } = await supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('is_read', false)
          .or(myOpsWorkFilter())

        if (!error && mounted) setCount(c ?? 0)
      } catch (err) {
        console.warn('useUnreadAssignments error:', err)
      }
    }

    // The cleanup must belong to the effect itself; returned from inside .then() it
    // never ran, and the leaked channel left later mounts with dead bindings.
    let channel: RealtimeChannel | null = null
    void fetchCount().then(() => {
      if (!mounted) return
      channel = supabase
        .channel(uniqueTopic(`unread-assignments-${userId}`))
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`,
          },
          () => {
            void fetchCount()
          }
        )
        .subscribe()
    })

    // Deletes aren't filterable server-side, so the notification list announces them.
    const onLocalChange = () => { void fetchCount() }
    window.addEventListener('tcnp:notifications-changed', onLocalChange)

    return () => {
      mounted = false
      window.removeEventListener('tcnp:notifications-changed', onLocalChange)
      if (channel) void supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  return { count }
}
