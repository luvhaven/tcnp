'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { BellOff, BellRing, FlaskConical, Loader2, Trash2, UserMinus } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { createClient } from '@/lib/supabase/client'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { notifyError, UserFacingError } from '@/lib/notify'
import { officerRoleLabel } from '@/lib/officer-directory'
import {
  APP_WIDE_NOTIFICATIONS_LABEL, PLATFORM_OVERVIEW_QUERY_KEY, PLATFORM_STATE_QUERY_KEY, RESUME_OPTIONS,
  isMissingPlatformFunction, resetPlatformStateCache, resumeAtFor,
  type PlatformControlsOverview, type ResumeOption,
} from '@/lib/platform-controls'
import { OfficerPicker } from '@/components/platform/OfficerPicker'

const supabase = createClient()

/** null means the database does not have these controls yet. */
async function loadOverview(): Promise<PlatformControlsOverview | null> {
  const { data, error } = await (supabase as any).rpc('platform_controls_overview')
  if (isMissingPlatformFunction(error)) return null
  if (error) throw error
  return data as PlatformControlsOverview
}

async function call(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await (supabase as any).rpc(fn, args)
  if (error) {
    // The functions raise sentences written for the Super Admin.
    if (error.code === '22023' || error.code === '42501') throw new UserFacingError(error.message)
    throw error
  }
  return data
}

const TEST_STEPS: { href: string; label: string; detail: string }[] = [
  { href: '/programs', label: 'Programme', detail: 'Create a test programme, then use Request Availability on it to ask one officer.' },
  { href: '/papas', label: 'Papa', detail: 'Add a test Papa on that programme.' },
  { href: '/tango', label: 'Cheetah and driver', detail: 'Add a test Cheetah and a test driver.' },
  { href: '/victor', label: 'Theatre', detail: 'Add a test Theatre if the programme needs one.' },
  { href: '/nests', label: 'Nest', detail: 'Add a test Nest.' },
  { href: '/alpha', label: 'Eagle Square', detail: 'Add a test Eagle Square.' },
  { href: '/journeys', label: 'Journey', detail: 'Create the test journey and assign the officer as Duty Officer.' },
  { href: '/operations-monitor', label: 'Operations Monitor', detail: 'Watch the officer run it end to end.' },
]

function recordSummary(records: PlatformControlsOverview['test_records']): string {
  const parts = [
    [records.programmes, 'programme', 'programmes'], [records.papas, 'Papa', 'Papas'], [records.cheetahs, 'Cheetah', 'Cheetahs'],
    [records.drivers, 'driver', 'drivers'], [records.venues, 'venue', 'venues'], [records.journeys, 'journey', 'journeys'],
    [records.requests, 'availability request', 'availability requests'],
  ] as const
  const present = parts.filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`)
  return present.length ? present.join(', ') : 'No test records yet'
}

/** Super Admin only: app-wide notifications and the test sandbox. */
export function PlatformControls() {
  const { data: currentUser } = useCurrentUser()
  if (currentUser?.role !== 'super_admin') return null
  return <PlatformControlsCard superAdminId={currentUser.id} />
}

function PlatformControlsCard({ superAdminId }: { superAdminId: string }) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [resume, setResume] = useState<ResumeOption>('60')
  const [adding, setAdding] = useState(false)
  const { data: overview, isLoading, isError, refetch } = useQuery({
    queryKey: PLATFORM_OVERVIEW_QUERY_KEY,
    queryFn: loadOverview,
    retry: false,
  })

  const accept = (next: PlatformControlsOverview) => {
    queryClient.setQueryData(PLATFORM_OVERVIEW_QUERY_KEY, next)
    resetPlatformStateCache()
    queryClient.invalidateQueries({ queryKey: PLATFORM_STATE_QUERY_KEY })
  }

  const notifications = useMutation({
    mutationFn: (enabled: boolean) => call('set_officer_notifications', { enabled, resume_at: enabled ? null : resumeAtFor(resume) }),
    onSuccess: (next: PlatformControlsOverview, enabled) => {
      accept(next)
      toast.success(enabled ? `${APP_WIDE_NOTIFICATIONS_LABEL} are on` : `${APP_WIDE_NOTIFICATIONS_LABEL} are off`, {
        description: enabled ? 'Every officer receives their alerts again.' : 'Only you are receiving alerts.',
      })
    },
    onError: error => notifyError(error, 'The notification switch could not be changed'),
  })

  const testMode = useMutation({
    mutationFn: (enabled: boolean) => call('set_test_mode', { enabled }),
    // Every list on every page changes with the mode, so start from a clean load.
    onSuccess: () => { queryClient.clear(); window.location.reload() },
    onError: error => notifyError(error, 'Test mode could not be changed'),
  })

  const participant = useMutation({
    mutationFn: ({ id, add }: { id: string; add: boolean }) => call(add ? 'add_test_participant' : 'remove_test_participant', { target: id }),
    onSuccess: (next: PlatformControlsOverview) => accept(next),
    onError: error => notifyError(error, 'The test officers could not be changed'),
  })

  const clear = useMutation({
    mutationFn: () => call('clear_test_data'),
    onSuccess: (result: { controls: PlatformControlsOverview }) => {
      accept(result.controls)
      queryClient.invalidateQueries()
      toast.success('Test data deleted', { description: 'Every test record and its alerts are gone, and no officer is in the test.' })
    },
    onError: (error: any) => notifyError(
      error?.code === '23503'
        ? new UserFacingError(`A test record is still used by something this cannot remove, so nothing was deleted. ${error.details || error.message || ''}`.trim())
        : error,
      'The test data could not be deleted'),
  })

  const switchNotifications = async (enabled: boolean) => {
    const backOn = resumeAtFor(resume)
    if (!enabled && !await confirm({
      title: `Turn off ${APP_WIDE_NOTIFICATIONS_LABEL.toLowerCase()}?`,
      message: 'Every officer except you stops receiving notifications, phone alerts, chat banners and alarms, including Broken Arrow. Alerts raised while this is off are not delivered later. '
        + (backOn ? `They turn back on by themselves on ${formatLagosDateTime(backOn)}.` : 'They stay off until you turn them back on yourself.'),
      confirmText: 'Turn off',
    })) return
    notifications.mutate(enabled)
  }

  const deleteTestData = async () => {
    if (!await confirm({
      title: 'Delete all test data?',
      message: 'Every test programme, Papa, Cheetah, driver, venue, journey and availability request is deleted, with the alerts they raised. Officers are removed from the test. This cannot be undone. Live records are not touched.',
      confirmText: 'Delete test data',
      variant: 'destructive',
    })) return
    clear.mutate()
  }

  const busy = notifications.isPending || testMode.isPending || participant.isPending || clear.isPending
  const records = overview?.test_records
  const hasTestRecords = !!records && Object.values(records).some(count => count > 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Super Admin controls</CardTitle>
        <CardDescription>Only you can see this section. These switches apply to the whole app, not just this device.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading controls…</p>}
        {isError && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-destructive">The controls could not be loaded.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        )}
        {overview === null && (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
            These controls need a database update that has not been applied yet
            (<span className="font-mono text-xs large-text:break-all">20261213120000_platform_controls_and_test_mode</span>). Until then the app behaves as before.
          </p>
        )}
        {overview && (
          <>
            <section className="space-y-3" aria-labelledby="app-wide-notifications-title">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="app-wide-notifications" id="app-wide-notifications-title" className="flex items-center gap-2">
                    {overview.officer_notifications_enabled ? <BellRing className="h-4 w-4 text-muted-foreground" aria-hidden /> : <BellOff className="h-4 w-4 text-amber-600" aria-hidden />}
                    {APP_WIDE_NOTIFICATIONS_LABEL}
                  </Label>
                  <p id="app-wide-notifications-description" className="text-sm text-muted-foreground">
                    {overview.officer_notifications_enabled
                      ? 'On — every officer receives their alerts as normal.'
                      : `Off — only you are receiving alerts${overview.officer_notifications_changed_at ? ` (since ${formatLagosDateTime(overview.officer_notifications_changed_at)})` : ''}. ${overview.officer_notifications_resume_at ? `They turn back on at ${formatLagosDateTime(overview.officer_notifications_resume_at)}.` : 'They stay off until you turn them back on.'}`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    For every officer in the app: inbox, phone alerts, chat banners and alarms. Turn it off while you test so nobody else is disturbed.
                    Your own device notifications are a separate setting, under Notifications and sound above.
                  </p>
                </div>
                <Switch id="app-wide-notifications" checked={overview.officer_notifications_enabled} disabled={busy}
                  onCheckedChange={switchNotifications} aria-describedby="app-wide-notifications-description" />
              </div>
              {overview.officer_notifications_enabled && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <label htmlFor="app-wide-notifications-resume" className="text-muted-foreground">When turned off, keep it off</label>
                  <select id="app-wide-notifications-resume" value={resume} onChange={event => setResume(event.target.value as ResumeOption)} disabled={busy}
                    className="h-11 rounded-md border bg-background px-3 text-base text-foreground sm:h-9 sm:text-sm">
                    {RESUME_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label.toLowerCase()}</option>)}
                  </select>
                </div>
              )}
              {!overview.officer_notifications_enabled && (
                <p className="text-xs text-muted-foreground">Officers in a test still receive that test’s alerts. Alerts raised while this is off are not delivered later.</p>
              )}
            </section>

            <section className="space-y-4 border-t pt-5" aria-labelledby="test-mode-title">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="test-mode" id="test-mode-title" className="flex items-center gap-2">
                    <FlaskConical className={overview.test_mode ? 'h-4 w-4 text-amber-600' : 'h-4 w-4 text-muted-foreground'} aria-hidden />
                    Test mode
                  </Label>
                  <p id="test-mode-description" className="text-sm text-muted-foreground">
                    {overview.test_mode
                      ? 'On — everything you create now is a test record, and you see test records only.'
                      : 'Off — you are working with live records.'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    While on, every Programme, Papa, Cheetah, driver, venue, journey and availability request you create is a test record.
                    Only you and the officers in the test can see them or receive their alerts. No other officer, Command included, sees anything.
                  </p>
                </div>
                <Switch id="test-mode" checked={overview.test_mode} disabled={busy} onCheckedChange={enabled => testMode.mutate(enabled)} aria-describedby="test-mode-description" />
              </div>

              {overview.test_mode && (
                <ol className="space-y-1.5 rounded-md border bg-muted/30 p-3 text-sm">
                  {TEST_STEPS.map((step, index) => (
                    <li key={step.href} className="flex gap-2">
                      <span className="w-5 shrink-0 text-muted-foreground">{index + 1}.</span>
                      <span><Link href={step.href} className="font-medium text-primary underline-offset-2 hover:underline">{step.label}</Link> <span className="text-muted-foreground">— {step.detail}</span></span>
                    </li>
                  ))}
                </ol>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Officers in the test</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setAdding(open => !open)} disabled={busy}>{adding ? 'Done' : 'Add an officer'}</Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  They see test records beside their live work. An officer joins automatically when you send them a test availability request or make them Duty Officer on a test journey.
                </p>
                {overview.participants.length === 0 && <p className="text-sm text-muted-foreground">Nobody yet.</p>}
                <ul className="divide-y rounded-md border empty:hidden">
                  {overview.participants.map(officer => (
                    <li key={officer.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{officer.full_name || 'Unnamed officer'}</span>
                        <span className="block truncate text-xs text-muted-foreground">{[officer.oscar, officerRoleLabel(officer.role)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => participant.mutate({ id: officer.id, add: false })}
                        aria-label={`Remove ${officer.full_name || 'officer'} from the test`}>
                        <UserMinus className="mr-1.5 h-4 w-4" aria-hidden />Remove
                      </Button>
                    </li>
                  ))}
                </ul>
                {adding && (
                  <OfficerPicker
                    label="Add an officer to the test"
                    selected={overview.participants.map(officer => officer.id)}
                    exclude={[superAdminId]}
                    disabled={busy}
                    onToggle={officer => participant.mutate({ id: officer.id, add: !overview.participants.some(entry => entry.id === officer.id) })}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div className="space-y-0.5 text-sm">
                  <p className="font-medium">Test records</p>
                  <p className="text-muted-foreground">{records ? recordSummary(records) : ''}</p>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={busy || (!hasTestRecords && overview.participants.length === 0)} onClick={deleteTestData}>
                  {clear.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />}
                  Delete all test data
                </Button>
              </div>
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
