'use client'

import Link from 'next/link'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BellOff, FlaskConical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePlatformState } from '@/hooks/usePlatformState'
import { createClient } from '@/lib/supabase/client'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { notifyError } from '@/lib/notify'
import { APP_WIDE_NOTIFICATIONS_LABEL, PLATFORM_OVERVIEW_QUERY_KEY, PLATFORM_STATE_QUERY_KEY, resetPlatformStateCache } from '@/lib/platform-controls'

const supabase = createClient()
const BAR = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground'

/**
 * Says, on every page, when the app is not in its normal state:
 *  - Super Admin: test mode is on, or app-wide notifications are off. Both
 *    are easy to forget and neither should be left on by accident.
 *  - An officer in a test: the test records they see are not live work.
 * Everyone else sees nothing.
 */
export function PlatformStateBanner() {
  const state = usePlatformState()
  const queryClient = useQueryClient()

  const leaveTestMode = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).rpc('set_test_mode', { enabled: false })
      if (error) throw error
    },
    onSuccess: () => { queryClient.clear(); window.location.reload() },
    onError: error => notifyError(error, 'Test mode could not be turned off'),
  })
  const turnNotificationsOn = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).rpc('set_officer_notifications', { enabled: true, resume_at: null })
      if (error) throw error
    },
    onSuccess: () => {
      resetPlatformStateCache()
      queryClient.invalidateQueries({ queryKey: PLATFORM_STATE_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: PLATFORM_OVERVIEW_QUERY_KEY })
    },
    onError: error => notifyError(error, 'Notifications could not be turned back on'),
  })

  if (!state.supported) return null
  const notificationsOff = state.isSuperAdmin && !state.officerNotificationsEnabled
  if (!state.testMode && !notificationsOff && !state.testParticipant) return null

  return (
    <div role="status" aria-live="polite" className="space-y-2">
      {state.testMode && (
        <div className={BAR}>
          <p className="flex min-w-0 items-start gap-2.5">
            <FlaskConical className="h-5 w-5 shrink-0 text-warning-text" aria-hidden />
            <span><strong>Test mode is on.</strong> You are seeing test records only, and what you create is hidden from every officer outside the test.</span>
          </p>
          <span className="flex flex-wrap items-center gap-2">
            <Button asChild variant="ghost" size="sm"><Link href="/settings">Test settings</Link></Button>
            <Button type="button" variant="outline" size="sm" disabled={leaveTestMode.isPending} onClick={() => leaveTestMode.mutate()}>Leave test mode</Button>
          </span>
        </div>
      )}
      {notificationsOff && (
        <div className={BAR}>
          <p className="flex min-w-0 items-start gap-2.5">
            <BellOff className="h-5 w-5 shrink-0 text-warning-text" aria-hidden />
            <span>
              <strong>{APP_WIDE_NOTIFICATIONS_LABEL} are off.</strong> No officer but you is being alerted
              {state.officerNotificationsResumeAt ? ` until ${formatLagosDateTime(state.officerNotificationsResumeAt)}` : ''}.
            </span>
          </p>
          <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={turnNotificationsOn.isPending} onClick={() => turnNotificationsOn.mutate()}>Turn back on</Button>
        </div>
      )}
      {state.testParticipant && !state.testMode && (
        <div className={BAR}>
          <p className="flex min-w-0 items-start gap-2.5">
            <FlaskConical className="h-5 w-5 shrink-0 text-warning-text" aria-hidden />
            <span><strong>You are taking part in a test.</strong> The test programme, journey and alerts are a rehearsal, visible only to you and the Super Admin.</span>
          </p>
        </div>
      )}
    </div>
  )
}
