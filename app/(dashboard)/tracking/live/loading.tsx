import { Skeleton } from "@/components/ui/skeleton"

export default function LiveTrackingLoading() {
    return (
        <div role="status" aria-label="Loading the map" className="live-tracking-frame -mx-3 -mb-4 flex h-[calc(var(--app-h)-4rem-var(--safe-top)-var(--bottom-nav-h)-var(--safe-bottom)-1.5rem)] flex-col gap-3 overflow-hidden bg-background p-2 sm:-mx-4 sm:-mb-6 sm:px-3">
            <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-7 w-36" />
                <Skeleton className="h-8 w-28" />
            </div>
            <Skeleton className="min-h-0 w-full flex-1 rounded-xl" />
        </div>
    )
}
