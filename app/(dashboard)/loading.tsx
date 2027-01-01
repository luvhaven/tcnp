import { CallSignGlyph } from '@/components/route/CallSignGlyph'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Generic fallback while a (dashboard) route segment streams in: still grey rows,
 * the shape most pages have. The frame already shows the page's name above it.
 * A page with a more specific shape can add its own loading.tsx next to it.
 */
export default function Loading() {
  return (
    <div role="status">
      <span className="sr-only">Loading page</span>
      <div aria-hidden="true" className="rounded-xl bg-card px-3.5">
        {['w-40', 'w-52', 'w-36', 'w-48', 'w-44', 'w-32'].map(width => (
          <div key={width} className="flex min-h-[60px] items-center gap-3 border-t py-2.5 first:border-t-0">
            <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className={`h-3.5 max-w-full ${width}`} />
              <Skeleton className="h-3 w-24 max-w-full" />
            </div>
            <CallSignGlyph sign="planned" />
          </div>
        ))}
      </div>
    </div>
  )
}
