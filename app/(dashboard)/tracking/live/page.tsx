'use client'

import LiveTrackingMap from '@/components/tracking/LiveTrackingMap'

import { canViewLiveTracking } from '@/lib/utils'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { ErrorState } from '@/components/ui/error-state'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { PageHood } from '@/components/route/PageHood'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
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
      <>
        <PageHood title="Live map" />
        <ErrorState
          title="We couldn't confirm your clearance"
          description="The live map needs your profile, and it did not load. Check your connection and try again."
          onRetry={() => { void refetch() }}
          retrying={isFetching}
        />
      </>
    )
  }

  if (!hasAccess) {
    return (
      <>
        <PageHood title="Live map" />
        <RoadMessage
          state="cancelled"
          title="The live map is for Command and leadership"
          action={<Button asChild variant="outline"><Link href="/dashboard">Back to the dashboard</Link></Button>}
        >
          Ask Command if you need to know where an officer is.
        </RoadMessage>
      </>
    )
  }

  return (
    // globals.css gives the frame what is left under the title strip. The least
    // height keeps the map usable while Broken Arrow stands above it.
    <div className="live-tracking-frame flex min-h-[22rem] flex-col overflow-hidden">
      <LiveTrackingMap hood />
    </div>
  )
}
