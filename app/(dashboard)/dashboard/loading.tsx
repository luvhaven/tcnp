import { Hood } from "@/components/route/Hood"
import { Skeleton } from "@/components/ui/skeleton"

/** Shown for the route and while the page reads its data, so it changes once and not twice. */
export default function DashboardLoading() {
  return (
    <div role="status" className="space-y-6">
      <Hood title="Dashboard" size="tall">
        <div className="space-y-3 px-3 pt-1 nav:px-7" aria-hidden="true">
          <Skeleton className="h-[88px] w-full rounded-xl nav:max-w-2xl" />
          <Skeleton className="mx-2 h-4 w-56 max-w-full" />
        </div>
      </Hood>
      <div className="space-y-2" aria-hidden="true">
        <Skeleton className="h-5 w-36" />
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[60px] w-full rounded-xl" />)}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
