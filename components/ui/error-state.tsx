"use client"

import * as React from "react"
import { RefreshCcw } from "lucide-react"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { Button } from "@/components/ui/button"

export interface ErrorStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title?: React.ReactNode
  description?: React.ReactNode
  /** Shows a "Try again" button when provided. */
  onRetry?: () => void
  /** Disables the retry button and shows a spinner while a retry is running. */
  retrying?: boolean
}

/** A load failed. Distinct from EmptyState so "nothing here" is never shown for "couldn't check". */
export function ErrorState({
  title = "We couldn't load this",
  description = "Check your connection and try again.",
  onRetry,
  retrying = false,
  className,
  ...props
}: ErrorStateProps) {
  return (
    <div className={className} {...props}>
      <RoadMessage
        state="failed"
        title={title}
        action={onRetry && (
          <Button variant="outline" onClick={onRetry} pending={retrying}>
            {!retrying && <RefreshCcw aria-hidden="true" />}
            Try again
          </Button>
        )}
      >
        {description}
      </RoadMessage>
    </div>
  )
}
