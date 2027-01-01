import { Skeleton } from '@/components/ui/skeleton'

/** The list while it is read: the rows' own height, so nothing jumps when they come. */
export function ListSkeleton({ label, rows = 6 }: { label: string; rows?: number }) {
  return (
    <div className="rounded-xl bg-card px-4 py-2" aria-busy="true" role="status">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex min-h-[64px] items-center justify-between gap-6">
          <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-2/3 max-w-60" /><Skeleton className="h-3.5 w-1/2 max-w-40" /></div>
          <Skeleton className="h-5 w-14 shrink-0" />
        </div>
      ))}
    </div>
  )
}
