'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { DeviceNotificationControl } from './DeviceNotificationControl'

const SEEN_KEY = 'tcnp-native-alerts-notice-seen'

/**
 * Inside the Android app, where the browser reminder has nothing to switch on:
 * says once how to get alerts with the app closed. The same words stay in
 * Settings. Mount it in the native app only.
 */
export function NativeAlertsNotice() {
  const [visible, setVisible] = useState(() => { try { return localStorage.getItem(SEEN_KEY) !== 'true' } catch { return true } })
  const close = () => {
    setVisible(false)
    try { localStorage.setItem(SEEN_KEY, 'true') } catch { /* It may show again next time. */ }
  }
  if (!visible) return null
  return <div className="notification-reminder pointer-events-auto relative w-full rounded-xl border bg-card p-4 pr-12 shadow-elevation-lg" role="dialog" aria-label="Alerts when the app is closed">
    <button type="button" aria-label="Close" onClick={close} className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><X className="h-4 w-4" aria-hidden /></button>
    <DeviceNotificationControl compact />
    <button type="button" className="mt-1 min-h-11 rounded text-left text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={close}>Got it. This stays in Settings</button>
  </div>
}
