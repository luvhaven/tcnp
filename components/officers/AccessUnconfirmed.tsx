"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { ErrorState } from "@/components/ui/error-state"

/**
 * The page could not read who is asking. That is not "not allowed": say so and
 * offer another try, instead of sending an administrator away without a word.
 */
export function AccessUnconfirmed() {
  const router = useRouter()
  const [retrying, startRetry] = useTransition()
  return (
    <ErrorState
      className="rounded-xl bg-card text-card-foreground"
      title="We couldn't confirm your access"
      description="This page needs your profile, and it did not load. Check your connection and try again."
      onRetry={() => startRetry(() => router.refresh())}
      retrying={retrying}
    />
  )
}
