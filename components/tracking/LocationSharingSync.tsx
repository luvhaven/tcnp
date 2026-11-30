'use client'

import { useEffect } from 'react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { setLocationSharingUser, refreshLocationSharing } from '@/lib/location-toggle'

// Keeps this device in step with the officer's location-sharing switch when it
// is changed on another device. There is no live listener: the users table
// left the realtime feed (every presence heartbeat went through it), so this
// re-checks on a timer, on focus and on reconnect. Privacy does not wait for
// the timer: the server rejects uploads from an officer who switched sharing
// off, and a rejected upload (tcnp-location-rejected) re-checks at once.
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
    sync()
    const interval = window.setInterval(sync, FALLBACK_CHECK_MS)
    window.addEventListener('online', sync)
    window.addEventListener('focus', syncIfStale)
    window.addEventListener('tcnp-location-rejected', sync)
    const visible = () => { if (document.visibilityState === 'visible') syncIfStale() }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(interval); window.removeEventListener('online', sync); window.removeEventListener('focus', syncIfStale); window.removeEventListener('tcnp-location-rejected', sync); document.removeEventListener('visibilitychange', visible) }
  }, [user?.id])
  return null
}
