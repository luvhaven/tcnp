import type { Metadata } from 'next'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Page not found' }

/** An old or mistyped link. The phone app has no address bar, so this page must lead back. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 px-6 pb-[calc(1.5rem+var(--safe-bottom))] pt-[calc(1.5rem+var(--safe-top))] text-center">
      <div className="space-y-2">
        <h1 className="text-title font-semibold">This page does not exist</h1>
        <p className="text-sm text-muted-foreground">The link may be old, or what it opened has been removed.</p>
      </div>
      <Button asChild className="w-full"><Link href="/dashboard">Go to the dashboard</Link></Button>
    </main>
  )
}
