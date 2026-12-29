"use client"

import { ErrorState } from "@/components/ui/error-state"
import { isNotProvisioned } from "@/components/compliance/inspection-logic"

const NOT_READY = "Awards and feedback are not switched on yet: the database update for them has not been applied."

/** "Not switched on yet" only when the tables really are missing; a dropped connection gets a retry. */
export function RecognitionLoadError({ query, title }: { query: { error: unknown; isFetching: boolean; refetch: () => unknown }; title: string }) {
  if (isNotProvisioned(query.error)) {
    return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{NOT_READY}</p>
  }
  return <ErrorState className="rounded-xl border" title={title} onRetry={() => { void query.refetch() }} retrying={query.isFetching} />
}
