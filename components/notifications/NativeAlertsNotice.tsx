'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { hasNativeAlerts } from '@/lib/native-shell'
import { devicePermission } from '@/lib/device-push'
import { DeviceNotificationControl } from './DeviceNotificationControl'

// The app from 1.0.3 has alerts to switch on, so it asks once more.
const OLD_NOTICE = 'tcnp-native-alerts-notice-seen'
const seenKey = () => hasNativeAlerts() ? 'tcnp-native-alerts-asked' : OLD_NOTICE
// The older app told this phone to use Chrome for alerts: say once that they come from the app now.
const sentToChrome = () => { try { return localStorage.getItem(OLD_NOTICE) === 'true' } catch { return false } }

/**
 * Inside the Android app, in place of the browser's reminder: offers once to
 * switch alerts on or, in an older app, says how to get them with it closed. The same words stay in
 * Settings. Mount it in the native app only.
 */
export function NativeAlertsNotice() {
  const [visible, setVisible] = useState(() => { try { return localStorage.getItem(seenKey()) !== 'true' } catch { return true } })
  const close = () => {
    setVisible(false)
    try { localStorage.setItem(seenKey(), 'true') } catch { /* It may show again next time. */ }
  }
  // Already allowed: DevicePushBridge connects the phone, and there is nothing to ask.
  const [asking, setAsking] = useState(() => !hasNativeAlerts() || sentToChrome())
  useEffect(() => {
    let live = true
    if (!asking) devicePermission().then(permission => { if (live && permission !== 'granted') setAsking(true) }, () => undefined)
    return () => { live = false }
  }, [asking])
  if (!visible || !asking) return null
  return <div className="notification-reminder pointer-events-auto relative w-full rounded-xl border bg-card p-4 pr-12 shadow-elevation-lg" role="dialog" aria-label="Alerts when the app is closed">
    <button type="button" aria-label="Close" onClick={close} className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><X className="h-4 w-4" aria-hidden /></button>
    <DeviceNotificationControl compact onEnabled={close} />
    <button type="button" className="mt-1 min-h-11 rounded text-left text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={close}>Got it. This stays in Settings</button>
  </div>
}
