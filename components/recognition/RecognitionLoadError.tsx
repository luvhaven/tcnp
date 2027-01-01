"use client"

import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { isNotProvisioned } from "@/components/compliance/inspection-logic"

/** "Not switched on yet" only when the tables really are missing; a dropped connection gets a retry. */
export function RecognitionLoadError({ query, title }: { query: { error: unknown; isFetching: boolean; refetch: () => unknown }; title: string }) {
  if (isNotProvisioned(query.error)) {
    return <EmptyState title="Awards and feedback are not switched on yet" description="The database update for them has not been applied." />
  }
  return <ErrorState title={title} onRetry={() => { void query.refetch() }} retrying={query.isFetching} />
}
