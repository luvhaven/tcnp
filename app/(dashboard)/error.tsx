'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { reportError } from '@/lib/monitoring/report-error'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { RefreshCcw } from 'lucide-react'

/**
 * Route-segment error boundary for every page under (dashboard).
 *
 * Next 16 passes `retry` (re-fetches and re-renders the segment) and the older
 * `reset` (re-renders without re-fetching). Recovery tries them in that order
 * first; if the boundary is still showing after an in-place attempt, the next
 * click falls back to a full reload.
 *
 * The page and its hood are gone, so the frame shows the page's menu name as
 * the title; this says what happened to it.
 */
export default function DashboardError({
    error,
    retry,
    reset,
}: {
    /** What was thrown: in a client component it need not be an Error. */
    error: unknown
    retry?: () => void
    reset?: () => void
}) {
    const [attempts, setAttempts] = useState(0)
    const [isPending, startTransition] = useTransition()

    useEffect(() => {
        console.error('Dashboard Error:', error)
        reportError(error, { tags: { boundary: 'dashboard-error' } })
    }, [error])

    const recover = () => {
        const inPlace = retry ?? reset
        // If this component is still mounted after an in-place attempt, that
        // attempt failed: a reload also refreshes the JS chunks and session.
        if (attempts === 0 && inPlace) {
            setAttempts(1)
            startTransition(() => inPlace())
            return
        }
        window.location.reload()
    }

    const digest = (error as { digest?: unknown } | null)?.digest

    return (
        <Card>
            <RoadMessage
                state="failed"
                className="py-10 nav:py-16"
                title={<span role="heading" aria-level={1}>This page did not load</span>}
                action={
                    <div className="flex flex-wrap justify-center gap-2">
                        <Button variant="dark" onClick={recover} pending={isPending}>
                            {!isPending && <RefreshCcw aria-hidden="true" />}
                            {attempts === 0 ? 'Try again' : 'Reload page'}
                        </Button>
                        <Button asChild variant="outline"><Link href="/dashboard">Go to the dashboard</Link></Button>
                    </div>
                }
            >
                <p>Reports saved on this phone are kept.</p>
                {typeof digest === 'string' && digest && <p className="mt-1 break-words text-caption">Reference: {digest}</p>}
                {process.env.NODE_ENV === 'development' && (
                    <p className="mt-3 max-h-32 overflow-auto break-words rounded-lg bg-muted p-3 text-left text-caption text-foreground">
                        {String(error)}
                    </p>
                )}
            </RoadMessage>
        </Card>
    )
}
