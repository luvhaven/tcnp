import { Skeleton } from "@/components/ui/skeleton"

/** The same shape the page opens with, so nothing jumps when it arrives. */
export default function AuditLogsLoading() {
  return (
    <div className="space-y-4" role="status">
      <span className="sr-only">Loading</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-24 w-full rounded-xl" />
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}
      </div>
    </div>
  )
}
