import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { EmptyRoad } from '@/components/route/EmptyRoad'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Page not found' }

/** An old or mistyped link. The phone app has no address bar, so this page must lead back. */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-hood">
      <div className="hood dark flex shrink-0 items-center gap-2.5 bg-hood px-5 pb-3 pt-[calc(0.75rem+var(--safe-top))] text-hood-foreground nav:px-7">
        <Image src="/tcnp_logo.png" alt="" width={46} height={46} className="crest h-[46px] w-[46px] shrink-0 object-contain" />
        <p className="text-row">TCN Protocol</p>
      </div>
      <main className="flex flex-1 flex-col items-center justify-center rounded-t-hood bg-background px-5 pb-[calc(2.5rem+var(--safe-bottom))] pt-10 text-center text-foreground">
        <EmptyRoad />
        <h1 className="mt-5 text-title-lg">This page does not exist</h1>
        <p className="mt-2 max-w-sm text-body-lg text-muted-foreground">The link may be old, or what it opened has been removed.</p>
        <Button asChild size="lg" className="mt-6 w-full max-w-xs"><Link href="/dashboard">Go to the dashboard</Link></Button>
      </main>
    </div>
  )
}
