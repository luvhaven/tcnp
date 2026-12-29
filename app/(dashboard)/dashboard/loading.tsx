import { Skeleton } from "@/components/ui/skeleton"
import { StatGrid } from "@/components/ui/stat-card"

/** Shown for the route and while the page reads its data, so it changes once and not twice. */
export default function DashboardLoading() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading</span>
      <div className="space-y-2" aria-hidden="true">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-full max-w-72" />
      </div>
      <div aria-hidden="true">
        <StatGrid>
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}
        </StatGrid>
      </div>
      <div className="space-y-3 rounded-2xl border bg-card p-5" aria-hidden="true">
        <Skeleton className="h-5 w-36" />
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
      </div>
    </div>
  )
}
