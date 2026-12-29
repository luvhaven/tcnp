'use client'

import { useSyncExternalStore } from 'react'
import { Settings, Sun, Moon, Monitor } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Row, Rows, Section, Segmented } from '@/components/route/PageParts'
import { TextSizeControl } from '@/components/theme/TextSizeControl'
import { useTheme, type AppTheme } from '@/components/theme/ThemeProvider'
import { DeviceNotificationControl } from '@/components/notifications/DeviceNotificationControl'
import { LocationSharingControl } from '@/components/tracking/LocationSharingControl'
import { BackgroundTrackerControl } from '@/components/tracking/BackgroundTrackerControl'
import { audioManager } from '@/lib/audio/AudioManager'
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
    <div className="space-y-6">
      <PageHeader icon={Settings} title="Settings" description="For this device and your account" />
      {/* What an officer comes here for first: alerts that reach them, then their location. */}
      <div className="grid gap-6 min-[1180px]:grid-cols-2 min-[1180px]:items-start">
        <Section title="Notifications and sound">
          <Card>
            <CardContent className="space-y-5">
              <DeviceNotificationControl compact />
              <div className="flex items-start justify-between gap-4 border-t pt-5">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="app-sounds">App sounds</Label>
                  <p id="app-sounds-description" className="text-body text-muted-foreground">{muted ? 'Off' : 'On'}. Covers chat, alert and assignment sounds while the app is open. The Broken Arrow alarm sounds even when this is off. Device notification sounds follow your device’s own settings.</p>
                </div>
                <Switch id="app-sounds" checked={!muted} onCheckedChange={enabled => audioManager.setMuted(!enabled)} aria-describedby="app-sounds-description" />
              </div>
              <NotificationFeedbackControl />
            </CardContent>
          </Card>
        </Section>
        <div className="min-w-0 space-y-6">
          <Section title="Location">
            <Card>
              <CardContent><LocationSharingControl /><BackgroundTrackerControl className="mt-4" /></CardContent>
            </Card>
          </Section>
          <Section title="Appearance">
            <Card>
              <CardContent>
                <Segmented label="App appearance" value={theme} onChange={setTheme} options={themes} className="flex w-full flex-wrap [&>button]:min-h-11 [&>button]:min-w-min" />
                <p className="mt-3 text-caption text-muted-foreground">Saved on this device at once. Follow device changes with your device between light and dark.</p>
                <TextSizeControl className="mt-5 border-t pt-5" />
              </CardContent>
            </Card>
          </Section>
          <Section title="Account">
            <Rows>
              <Row title="My profile" href="/profile" />
              <Row title="Change password" href="/change-password" />
            </Rows>
          </Section>
        </div>
      </div>
      <PlatformControls />
    </div>
  )
}
