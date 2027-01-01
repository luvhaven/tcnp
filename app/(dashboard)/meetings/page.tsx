"use client"

import { Suspense } from "react"
import Link from "next/link"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { PageHood } from "@/components/route/PageHood"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { MeetingsClient } from "@/components/meetings/MeetingsClient"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canUseMeetings } from "@/lib/meetings-access"

export default function MeetingsPage() {
  const { data: currentUser, isLoading, isError, isFetching, refetch } = useCurrentUser()

  const loading = (
    <>
      <PageHood title="Meetings" />
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </>
  )

  // Nothing about meetings is read until the account is known to be allowed.
  if (isLoading) return loading

  // "Could not check" is not "not allowed".
  if (isError && !currentUser) {
    return <><PageHood title="Meetings" /><ErrorState title="We could not check your access" onRetry={() => void refetch()} retrying={isFetching} /></>
  }

  if (!canUseMeetings(currentUser?.role)) {
    return (
      <>
        <PageHood title="Meetings" />
        <RoadMessage title="Meetings is not open yet" className="rounded-xl bg-card" action={<Button asChild variant="outline"><Link href="/dashboard">Back to dashboard</Link></Button>}>
          This page is being set up and is not available on your account for now.
        </RoadMessage>
      </>
    )
  }

  return <Suspense fallback={loading}><MeetingsClient /></Suspense>
}
