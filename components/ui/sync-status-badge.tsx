"use client"

import { useEffect, useState } from 'react'
import { syncService } from '@/lib/sync-service'
import { offlineQueue } from '@/lib/offline-queue'
import { cn } from '@/lib/utils'
import { Cloud, CloudOff, AlertTriangle } from 'lucide-react'
import Link from 'next/link'
import { useOnlineStatus } from '@/hooks/useBrowserSnapshot'

/** How many reports are still on this phone. The whole pill opens the outbox. */
export function SyncStatusBadge() {
    const [pendingCount, setPendingCount] = useState(0)
    const [hasEmergency, setHasEmergency] = useState(false)
    const isOnline = useOnlineStatus()

    useEffect(() => {
        let live = true
        const updateCount = async () => {
            const count = await syncService.getPendingCount()
            const emergency = count > 0 && await syncService.hasPendingEmergency()
            if (!live) return
            setPendingCount(count)
            setHasEmergency(emergency)
        }

        void updateCount()

        // The queue says when it changes, so there is no need to ask every few
        // seconds. Another tab of the app is covered by coming back to this one.
        const stopQueue = offlineQueue.onChange(updateCount)
        const stopSync = syncService.onSync(updateCount)
        window.addEventListener('online', updateCount)
        document.addEventListener('visibilitychange', updateCount)

        return () => {
            live = false
            stopQueue()
            stopSync()
            window.removeEventListener('online', updateCount)
            document.removeEventListener('visibilitychange', updateCount)
        }
    }, [])

    if (pendingCount === 0) return null

    const Icon = hasEmergency ? AlertTriangle : isOnline ? Cloud : CloudOff
    return (
        <Link
            href="/outbox"
            className={cn(
                'pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-row shadow-elevation-lg',
                hasEmergency
                    ? 'self-center border-destructive bg-destructive text-destructive-foreground sm:self-end'
                    : 'self-end border-border bg-popover text-popover-foreground'
            )}
        >
            <Icon className={cn('h-5 w-5 shrink-0', !hasEmergency && (isOnline ? 'text-muted-foreground' : 'text-warning-text'))} aria-hidden="true" />
            {hasEmergency
                ? 'Emergency report not sent yet. Review'
                : `${pendingCount} ${pendingCount === 1 ? 'report' : 'reports'} not sent yet. Review`}
        </Link>
    )
}
