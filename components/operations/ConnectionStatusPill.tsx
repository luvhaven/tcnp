"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { RefreshCw, WifiOff } from 'lucide-react'
import { syncService } from '@/lib/sync-service'
import { offlineQueue } from '@/lib/offline-queue'
import { cn } from '@/lib/utils'
import type { LiveState } from '@/hooks/useMyOperations'

const STATE_COPY: Record<LiveState, { label: string; Icon?: React.ComponentType<{ className?: string }> }> = {
  live: { label: 'Live' },
  reconnecting: { label: 'Reconnecting', Icon: RefreshCw },
  stale: { label: 'Out of date', Icon: RefreshCw },
  offline: { label: 'Offline', Icon: WifiOff },
}

/**
 * Tells a field officer whether what they see is current and whether anything
 * they sent is still waiting on the device. "N not sent" links to the Outbox,
 * where queued submissions can be reviewed and retried. A page without live
 * updates passes null when all is well, so it never claims to be "Live".
 *
 * Words beside the page title: quiet while all is well, amber when it is not.
 * The amber carries its own dark ground (`dark`), so it reads on the black hood
 * and on the red one of a Broken Arrow.
 */
export default function ConnectionStatusPill({ state, className }: { state: LiveState | null; className?: string }) {
  const [queued, setQueued] = useState(0)

  useEffect(() => {
    let active = true
    const refresh = async () => {
      const count = await syncService.getPendingCount()
      if (active) setQueued(count)
    }
    void refresh()
    const offSync = syncService.onSync(() => { void refresh() })
    const offQueue = offlineQueue.onChange(() => { void refresh() })
    // Fallback poll: replay can also be triggered from other tabs/pages
    const interval = setInterval(() => { void refresh() }, 15_000)
    return () => {
      active = false
      offSync()
      offQueue()
      clearInterval(interval)
    }
  }, [])

  const copy = state && STATE_COPY[state]

  return (
    <div role="status" aria-live="polite" className={cn('flex flex-wrap items-center gap-x-2.5 text-caption', className)}>
      {copy && (copy.Icon ? (
        <span className="dark inline-flex min-h-7 items-center gap-1.5 rounded-sm bg-warning-wash px-2 font-semibold text-foreground">
          <copy.Icon className="h-4 w-4 text-warning-text" aria-hidden />
          {copy.label}
        </span>
      ) : (
        <span className="inline-flex items-center gap-[7px] text-muted-foreground">
          <span className="h-2 w-2 rounded-full bg-success-text" aria-hidden />
          {copy.label}
        </span>
      ))}
      {queued > 0 && (
        <Link
          href="/outbox"
          className="dark -my-2 inline-flex min-h-11 items-center font-bold"
          aria-label={`${queued} report${queued === 1 ? '' : 's'} saved on this phone and not sent. Open the Outbox`}
        >
          <span className="inline-flex min-h-7 items-center rounded-sm bg-warning-wash px-2 text-warning-text underline underline-offset-4">{queued} not sent</span>
        </Link>
      )}
    </div>
  )
}
