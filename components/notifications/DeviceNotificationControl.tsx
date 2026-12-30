'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, BellOff, CheckCircle2, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isDesktopShell, isNativeShell } from '@/lib/native-shell'
import {
  blockedHelp, devicePushConnected, disconnectDevicePush, enableDevicePush, pushDisabled, pushSupport, pushSupportMessage,
  sendDeviceNotificationTest, type PushSupport,
} from '@/lib/device-push'

const ENABLED = 'On for this device — you’ll be alerted even when TCNP is closed.'
const TEST_SENT = 'Test sent. If nothing appeared, allow banners and sounds for TCNP in your device’s notification settings and turn off Do Not Disturb / Focus.'
/** Large words on a small phone need two lines in a button. */
const WRAPS = 'h-auto min-h-11 whitespace-normal py-1.5 sm:min-h-9'
const errorMessage = (error: unknown) => error instanceof Error && error.message ? error.message : 'Could not update device notifications. Please try again.'

type Status = 'checking' | 'unsupported' | 'blocked' | 'off' | 'connecting' | 'on'

export function DeviceNotificationControl({ compact = false, onEnabled }: { compact?: boolean; onEnabled?: () => void }) {
  const [status, setStatus] = useState<Status>('checking')
  const [support, setSupport] = useState<PushSupport>('supported')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('Checking this device…')
  const working = useRef(false)

  const refresh = useCallback(async () => {
    if (working.current) return
    const next = pushSupport()
    setSupport(next)
    if (next !== 'supported') {
      setStatus('unsupported')
      // The native app's web view has no browser push; say so plainly instead of blaming the browser.
      setMessage(isNativeShell()
        ? 'Alerts appear inside TCNP while the app is open. Notifications with the app closed are coming to the TCNP app in an update.'
        : isDesktopShell()
          ? 'Alerts appear on this computer while TCNP is open. Keep it running, or minimised, to keep receiving them.'
          : pushSupportMessage(next))
      return
    }
    const permission = Notification.permission
    if (permission === 'denied') { setStatus('blocked'); setMessage(blockedHelp()); return }
    if (permission === 'granted' && !pushDisabled()) {
      if (await devicePushConnected()) { setStatus('on'); setMessage(ENABLED); return }
      // Allowed but not yet linked (new login, reinstall): the app links it in the background.
      setStatus('connecting'); setMessage('Notifications are allowed. Tap Enable to finish connecting this device.')
      return
    }
    setStatus('off')
    setMessage(pushDisabled() ? 'Off for this device. Your in-app notification bell still works.' : 'Get mission, chat and journey alerts on this device, even when TCNP is closed.')
  }, [])

  useEffect(() => {
    const onChange = () => { void refresh() }
    void Promise.resolve().then(onChange)
    const onVisible = () => { if (document.visibilityState === 'visible') onChange() }
    window.addEventListener('tcnp-push-change', onChange)
    window.addEventListener('focus', onChange)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('tcnp-push-change', onChange)
      window.removeEventListener('focus', onChange)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  const enable = () => {
    if (working.current) return
    working.current = true
    setBusy(true)
    // Called synchronously inside the tap: iPhone only shows the prompt from the tap itself.
    enableDevicePush(setMessage).then(() => {
      setStatus('on'); setMessage(ENABLED)
      onEnabled?.()
    }, error => {
      setMessage(errorMessage(error))
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') setStatus('blocked')
    }).finally(() => { working.current = false; setBusy(false) })
  }
  const disable = async () => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await disconnectDevicePush()
      setStatus('off'); setMessage('Off for this device. Your in-app notification bell still works.')
    } catch (error) { setMessage(errorMessage(error)) }
    finally { working.current = false; setBusy(false) }
  }
  const test = async () => {
    try { await sendDeviceNotificationTest(); setMessage(TEST_SENT) }
    catch (error) { setMessage(errorMessage(error)) }
  }

  const Icon = status === 'on' ? CheckCircle2 : status === 'blocked' ? BellOff : support === 'ios-install' ? Smartphone : Bell
  return <section className={compact ? 'space-y-3' : 'space-y-3 rounded-lg bg-muted/60 p-4'} aria-label="Device notifications" data-status={status}>
    <div>
      <h3 className="flex items-center gap-2 text-row"><Icon className={`h-5 w-5 shrink-0 ${status === 'on' ? 'text-success-text' : 'text-muted-foreground'}`} aria-hidden />Device notifications</h3>
      <p className="mt-1 text-body text-muted-foreground" role="status" aria-live="polite">{message}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {status === 'on'
        ? <>
          <Button type="button" variant="outline" size="sm" className={WRAPS} disabled={busy} onClick={() => void test()}>Send test notification</Button>
          <Button type="button" variant="ghost" size="sm" className={WRAPS} disabled={busy} pending={busy} onClick={() => void disable()}>Turn off on this device</Button>
        </>
        : status === 'blocked'
          ? <Button type="button" variant="outline" size="sm" className={WRAPS} onClick={() => void refresh()}>I’ve allowed it — check again</Button>
          : status !== 'unsupported' && status !== 'checking' &&
            <Button type="button" variant="dark" className="h-auto min-h-11 whitespace-normal py-1.5" disabled={busy} pending={busy} onClick={enable}>{busy ? 'Enabling…' : 'Enable notifications'}</Button>}
    </div>
  </section>
}
