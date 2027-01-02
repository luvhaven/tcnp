'use client'

import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { Settings, Sun, Moon, Monitor } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { TextSizeControl } from '@/components/theme/TextSizeControl'
import { useTheme, type AppTheme } from '@/components/theme/ThemeProvider'
import { DeviceNotificationControl } from '@/components/notifications/DeviceNotificationControl'
import { LocationSharingControl } from '@/components/tracking/LocationSharingControl'
import { BackgroundTrackerControl } from '@/components/tracking/BackgroundTrackerControl'
import { audioManager } from '@/lib/audio/AudioManager'
import { ChatAlertControl } from '@/components/notifications/ChatAlertControl'
import { NotificationFeedbackControl } from '@/components/notifications/NotificationFeedbackControl'
import { PlatformControls } from '@/components/platform/PlatformControls'

const themes: { value: AppTheme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'auto', label: 'Follow device', icon: Monitor },
]

export default function SettingsPage() {
  const { theme, setTheme } = useTheme()
  const muted = useSyncExternalStore(audioManager.subscribe, audioManager.getMuted, () => false)
  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-6">
      <PageHeader icon={Settings} title="Settings" description="Manage your preferences and device permissions." />
      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle><CardDescription>Changes apply immediately and stay in sync with the profile menu on this device.</CardDescription></CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="App appearance">
            {themes.map(({ value, label, icon: Icon }) => (
              <Button key={value} type="button" variant={theme === value ? 'default' : 'outline'} aria-pressed={theme === value} onClick={() => setTheme(value)}>
                <Icon className="mr-2 h-4 w-4" aria-hidden />{label}
              </Button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Saved automatically on this device. Follow device updates when your device changes between light and dark mode.</p>
          <TextSizeControl className="mt-5 border-t pt-5" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Notifications and sound</CardTitle><CardDescription>Device notifications and sounds are managed separately.</CardDescription></CardHeader>
        <CardContent className="space-y-6">
          <DeviceNotificationControl compact />
          <div className="flex items-start justify-between gap-4 border-t pt-5">
            <div className="space-y-1"><Label htmlFor="app-sounds">App sounds</Label>
              <p id="app-sounds-description" className="text-sm text-muted-foreground">{muted ? 'Off' : 'On'}. Covers chat, alert and assignment sounds while the app is open. The Broken Arrow alarm sounds even when this is off. Device notification sounds follow your device’s own settings.</p></div>
            <Switch id="app-sounds" checked={!muted} onCheckedChange={enabled => audioManager.setMuted(!enabled)} aria-describedby="app-sounds-description" />
          </div>
          <ChatAlertControl />
          <NotificationFeedbackControl />
        </CardContent>
      </Card>
      <PlatformControls />
      <Card>
        <CardHeader><CardTitle>Location</CardTitle><CardDescription>Choose whether to share your location with TCNP.</CardDescription></CardHeader>
        <CardContent><LocationSharingControl /><BackgroundTrackerControl className="mt-4" /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Account</CardTitle><CardDescription>Keep your officer details and sign-in credentials up to date.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button asChild variant="outline"><Link href="/profile">My profile</Link></Button>
          <Button asChild variant="outline"><Link href="/change-password">Change password</Link></Button>
        </CardContent>
      </Card>
    </div>
  )
}
