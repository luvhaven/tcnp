"use client"

import { Suspense } from "react"
import Link from "next/link"
import { CalendarCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { MeetingsClient } from "@/components/meetings/MeetingsClient"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canUseMeetings } from "@/lib/meetings-access"

export default function MeetingsPage() {
  const { data: currentUser, isLoading, isError, isFetching, refetch } = useCurrentUser()

  const loading = (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-32 w-full" />
    </div>
  )

  // Nothing about meetings is read until the account is known to be allowed.
  if (isLoading) return loading

  // "Could not check" is not "not allowed".
  if (isError && !currentUser) {
    return <ErrorState title="We could not check your access" onRetry={() => void refetch()} retrying={isFetching} />
  }

  if (!canUseMeetings(currentUser?.role)) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center p-8 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <CalendarCheck className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Meetings is not open yet</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          This page is being set up and is not available on your account for now.
        </p>
        <Button asChild variant="outline" className="mt-5 min-h-11">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </div>
    )
  }

  return <Suspense fallback={loading}><MeetingsClient /></Suspense>
}
