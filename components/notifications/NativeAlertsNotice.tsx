'use client'

import { useEffect, useRef, useState } from 'react'
import { Bell, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { hasNativeAlerts } from '@/lib/native-shell'
import { devicePermission, enableDevicePush } from '@/lib/device-push'

const ASKED = 'tcnp-native-alerts-asked'
/** Set by the older app's notice, which sent this phone to Chrome for alerts. */
export const OLD_ALERTS_NOTICE = 'tcnp-native-alerts-notice-seen'
export const sentToChrome = () => { try { return localStorage.getItem(OLD_ALERTS_NOTICE) === 'true' } catch { return false } }
const asked = () => { try { return localStorage.getItem(ASKED) === 'true' } catch { return false } }

/**
 * Inside the Android app, once: a short offer to switch alerts on. An app too
 * old to have them shows nothing here; Settings says what to do. Mount it in
 * the native app only.
 */
export function NativeAlertsNotice() {
  // 'ask': alerts are not allowed yet. 'moved': they already are, on a phone that was told to use Chrome.
  const [kind, setKind] = useState<'ask' | 'moved' | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const working = useRef(false)
  useEffect(() => {
    if (!hasNativeAlerts() || asked()) return
    let live = true
    devicePermission().then(permission => {
      if (!live) return
      if (permission !== 'granted') setKind('ask')
      else if (sentToChrome()) setKind('moved')
    }, () => undefined)
    return () => { live = false }
  }, [])
  const close = () => {
    setKind(null)
    try { localStorage.setItem(ASKED, 'true') } catch { /* It may show again next time. */ }
  }
  const enable = () => {
    if (working.current) return
    working.current = true
    setBusy(true); setProblem('')
    enableDevicePush().then(close, error => setProblem(error instanceof Error && error.message ? error.message : 'Could not turn alerts on. Please try again.'))
      .finally(() => { working.current = false; setBusy(false) })
  }
  if (!kind) return null
  return <div className="notification-reminder pointer-events-auto relative w-full rounded-xl border bg-card p-3 pr-11 shadow-elevation-lg" role="dialog" aria-label="Alerts on this phone">
    <button type="button" aria-label="Close" onClick={close} className="absolute right-0 top-0 grid h-11 w-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><X className="h-4 w-4" aria-hidden /></button>
    <p className="flex items-center gap-2 text-sm font-medium"><Bell className="h-4 w-4 shrink-0" aria-hidden />{kind === 'ask' ? 'Turn on alerts' : 'Alerts now come from this app'}</p>
    <p className="mt-0.5 text-sm text-muted-foreground" role="status" aria-live="polite">
      {problem || (kind === 'ask' ? 'Get TCNP alerts on this phone, even when the app is closed.' : 'Turn off TCNP notifications in Chrome on this phone, or they come twice.')}
    </p>
    <div className="mt-2">
      {kind === 'ask'
        ? <Button type="button" size="sm" disabled={busy} pending={busy} onClick={enable}>{busy ? 'Turning on…' : 'Turn on'}</Button>
        : <Button type="button" size="sm" variant="outline" onClick={close}>Got it</Button>}
    </div>
  </div>
}
