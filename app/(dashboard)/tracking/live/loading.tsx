import { PageHood } from "@/components/route/PageHood"
import { Skeleton } from "@/components/ui/skeleton"

export default function LiveTrackingLoading() {
    return (
        <>
            <PageHood title="Live map" />
            <div role="status" aria-label="Loading the map" className="live-tracking-frame flex min-h-[22rem] flex-col gap-2 overflow-hidden">
                <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-3 nav:px-0">
                    <Skeleton className="h-9 w-44" />
                    <Skeleton className="h-11 w-28" />
                </div>
                <Skeleton className="min-h-0 w-full flex-1 rounded-none nav:rounded-xl" />
            </div>
        </>
    )
}
