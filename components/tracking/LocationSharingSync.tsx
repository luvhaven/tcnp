'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { setLocationSharingUser, refreshLocationSharing, getServerSharing } from '@/lib/location-toggle'

// Each check is a server request that reads the database. The realtime row
// listener reports a change made on another device straight away, so the poll
// is only a safety net, and the server rejects uploads from opted-out officers.
const FALLBACK_CHECK_MS = 60_000
const FOCUS_CHECK_GAP_MS = 10_000

export function LocationSharingSync() {
  const { data: user } = useCurrentUser()
  useEffect(() => {
    if (!user?.id) return
    setLocationSharingUser(user.id)
    let lastCheck = 0
    const sync = () => { lastCheck = Date.now(); void refreshLocationSharing() }
    // Focus and visibilitychange both fire when an officer returns to the app.
    const syncIfStale = () => { if (Date.now() - lastCheck > FOCUS_CHECK_GAP_MS) sync() }
    // The presence heartbeat updates this same row every minute; only a change
    // to the sharing switch itself needs a re-check.
    const onRowChange = (payload: { new?: { location_sharing_enabled?: unknown } }) => {
      const next = payload?.new?.location_sharing_enabled
      if (typeof next === 'boolean' && next === getServerSharing()) return
      sync()
    }
    sync()
    const db = createClient()
    const channel = db.channel(`location-sharing-${user.id}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users', filter: `id=eq.${user.id}` }, onRowChange).subscribe()
    const interval = window.setInterval(sync, FALLBACK_CHECK_MS)
    window.addEventListener('online', sync)
    window.addEventListener('focus', syncIfStale)
    window.addEventListener('tcnp-location-rejected', sync)
    const visible = () => { if (document.visibilityState === 'visible') syncIfStale() }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(interval); window.removeEventListener('online', sync); window.removeEventListener('focus', syncIfStale); window.removeEventListener('tcnp-location-rejected', sync); document.removeEventListener('visibilitychange', visible); void db.removeChannel(channel) }
  }, [user?.id])
  return null
}
