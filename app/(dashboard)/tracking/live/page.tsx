'use client'

import LiveTrackingMap from '@/components/tracking/LiveTrackingMap'

import { canViewLiveTracking } from '@/lib/utils'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { ErrorState } from '@/components/ui/error-state'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { MapPin } from 'lucide-react'
import LiveTrackingLoading from './loading'

export default function LiveTrackingPage() {
  const { data: currentUser, isLoading: loading, isError: clearanceUnknown, refetch, isFetching } = useCurrentUser()
  // Leadership comes from the role or the admin grant only; the Oscar is a
  // display label (null here so a "Command" Oscar never opens the map).
  const hasAccess = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))

  if (loading) return <LiveTrackingLoading />

  // The profile read failed, so this officer's clearance was never checked.
  // Accusing them of not having it would be a guess dressed as a verdict.
  // A failed refresh keeps the profile already held, and the map with it.
  if (clearanceUnknown && !currentUser) {
    return (
      <ErrorState
        title="We couldn't confirm your clearance"
        description="Live Tracking needs your profile, and it did not load. Check your connection and try again."
        onRetry={() => { void refetch() }}
        retrying={isFetching}
      />
    )
  }

  if (!hasAccess) {
    return (
      <EmptyState
        icon={MapPin}
        title="The live map is for Command and leadership"
        description="Ask Command if you need to know where an officer is."
        action={<Button asChild variant="outline"><Link href="/dashboard">Back to the dashboard</Link></Button>}
      />
    )
  }

  return (
    <div className="live-tracking-frame flex flex-col h-[calc(var(--app-h)-4rem-var(--safe-top)-var(--bottom-nav-h)-var(--safe-bottom)-1.5rem)] -mx-3 -mb-4 p-2 sm:-mx-4 sm:-mb-6 sm:px-3 overflow-hidden bg-background">
      <LiveTrackingMap />
    </div>
  )
}
