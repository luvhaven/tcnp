'use client'

import { useId, useSyncExternalStore } from 'react'
import { useLocationSharing } from '@/hooks/useLocationSharing'
import { getServerSharing, getServerSharingSnapshot, subscribeToServerSharing } from '@/lib/location-toggle'
import { isDesktopShell } from '@/lib/native-shell'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

export function LocationSharingControl() {
  const id = useId()
  const { enabled, checked, pending, error, setEnabled } = useLocationSharing()
  // The program for Windows and Mac cannot share, so its own switch reads "off"
  // while the officer's phone may be sharing. From here they can still stop that,
  // say when the phone is lost or flat. Null on the server, so the page matches.
  const serverSharing = useSyncExternalStore(subscribeToServerSharing, getServerSharing, getServerSharingSnapshot)
  if (serverSharing === true && !enabled && !pending && !error && isDesktopShell()) return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Location sharing</p>
      <p className="text-xs text-muted-foreground">On for your account, from your phone. Turning it off takes you off Command’s map.</p>
      <Button type="button" size="sm" variant="outline" onClick={() => setEnabled(false)}>Turn sharing off</Button>
    </div>
  )

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <Label htmlFor={id}>Location sharing</Label>
        <p id={`${id}-description`} className="text-xs text-muted-foreground">
          {error || (pending ? checked ? 'Enabling location sharing…' : 'Hiding your shared location…' : enabled
            ? 'On — the app can use your location when browser permission is allowed.'
            : 'Off — tracking has stopped and your pin is hidden on this device.')}
          {' '}Saved automatically on this device. Device location settings stay unchanged.
        </p>
        {error && <button type="button" className="text-xs underline" onClick={() => setEnabled(false)}>Retry hiding location</button>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={setEnabled} aria-describedby={`${id}-description`} />
    </div>
  )
}
