"use client"

import * as React from "react"
import { CloudOff, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"

/** The parts of a useQuery result this reads; pass the result itself. */
export interface ListStateQuery {
  data: unknown
  isError: boolean
  /** 'paused' = React Query is holding the request because there is no connection. */
  fetchStatus: "fetching" | "paused" | "idle"
  refetch: () => unknown
}

export interface ListStateProps {
  query: ListStateQuery
  /** True when the loaded list has nothing to show. Read only once it has loaded. */
  isEmpty: boolean
  /** What "nothing here" looks like: usually an <EmptyState>. */
  empty: React.ReactNode
  /** Placeholder while loading; three rows when left out. */
  skeleton?: React.ReactNode
  /** Names what failed: "We couldn't load the drivers". */
  errorTitle?: React.ReactNode
  children: React.ReactNode
}

/**
 * Loading, failed, offline, empty or loaded: each says what it is, so "could not
 * check" is never shown as "nothing here".
 *
 * A list that has loaded once stays on screen. If a later refresh fails or the
 * connection is gone, one line above it says the list may be out of date.
 *
 *   <ListState query={drivers} isEmpty={rows.length === 0} empty={<EmptyState title="No drivers yet" />}>
 *     {rows.map(…)}
 *   </ListState>
 */
export function ListState({ query, isEmpty, empty, skeleton, errorTitle, children }: ListStateProps) {
  const offline = query.fetchStatus === "paused"
  const retrying = query.fetchStatus === "fetching"
  const retry = () => { void query.refetch() }

  if (query.data === undefined) {
    if (offline) {
      return <ErrorState title="You are offline" description="This will load as soon as you have a connection." />
    }
    if (query.isError) return <ErrorState title={errorTitle} onRetry={retry} retrying={retrying} />
    return (
      <div role="status">
        <span className="sr-only">Loading</span>
        {skeleton ?? (
          <div className="space-y-3" aria-hidden="true">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {(offline || query.isError) && (
        <div role="status" className="mb-3 flex items-center gap-2.5 rounded-lg bg-warning-wash px-3.5 py-2 text-body text-foreground">
          <CloudOff className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            {offline ? "You are offline. This may be out of date." : "This could not be refreshed and may be out of date."}
          </p>
          {!offline && (
            <Button type="button" variant="outline" size="sm" onClick={retry} pending={retrying}>
              {!retrying && <RefreshCcw aria-hidden="true" />}
              Retry
            </Button>
          )}
        </div>
      )}
      {isEmpty ? empty : children}
    </>
  )
}
