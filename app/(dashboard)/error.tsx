'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { reportError } from '@/lib/monitoring/report-error'
import { useMissingFileReload } from '@/hooks/useMissingFileReload'
import { reloadPage } from '@/lib/missing-file'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { AlertTriangle, Home, RefreshCcw } from 'lucide-react'

/**
 * Route-segment error boundary for every page under (dashboard).
 *
 * Next 16 passes `retry` (re-fetches and re-renders the segment) and the older
 * `reset` (re-renders without re-fetching). Recovery tries them in that order
 * first; if the boundary is still showing after an in-place attempt, the next
 * click falls back to a full reload. A page file that could not be downloaded
 * (the app was updated while open) goes straight to the reload, by itself once.
 */
export default function Error({
    error,
    retry,
    reset,
}: {
    error: Error & { digest?: string }
    retry?: () => void
    reset?: () => void
}) {
    const [attempts, setAttempts] = useState(0)
    const [isPending, startTransition] = useTransition()
    const { missingFile, reloading } = useMissingFileReload(error)

    useEffect(() => {
        console.error('Dashboard Error:', error)
        reportError(error, { tags: { boundary: 'dashboard-error' } })
    }, [error])

    const recover = () => {
        const inPlace = retry ?? reset
        // If this component is still mounted after an in-place attempt, that
        // attempt failed: a reload also refreshes the JS chunks and session.
        if (attempts === 0 && inPlace && !missingFile) {
            setAttempts(1)
            startTransition(() => inPlace())
            return
        }
        reloadPage()
    }

    return (
        <div className="flex min-h-[50vh] items-center justify-center p-4">
            <Card className={cn('max-w-md w-full', !missingFile && 'border-destructive/30')}>
                <CardHeader>
                    <CardTitle className={cn('flex items-center gap-2', !missingFile && 'text-destructive')}>
                        {missingFile ? <RefreshCcw className="h-5 w-5" aria-hidden="true" /> : <AlertTriangle className="h-5 w-5" aria-hidden="true" />}
                        {reloading ? 'Loading the latest TCNP' : missingFile ? 'This page needs a reload' : 'Something went wrong'}
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <p role={missingFile ? 'status' : undefined} className="text-sm text-muted-foreground">
                        {!missingFile
                            ? <>This page hit an unexpected problem and couldn&apos;t be shown. Reports saved on this phone are kept. Try again, or go back to the dashboard.</>
                            : <>Part of this page couldn&apos;t be downloaded. The app was probably just updated, or the connection dropped. Reports saved on this phone are kept. {reloading ? 'Reloading now…' : 'Check your connection, then reload.'}</>}
                    </p>
                    {process.env.NODE_ENV === 'development' && (
                        <div className="rounded-md bg-black/5 p-2 text-xs font-mono text-destructive overflow-auto max-h-32">
                            {error.message}
                        </div>
                    )}
                    {error.digest && (
                        <p className="text-xs text-muted-foreground">Reference: {error.digest}</p>
                    )}
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <Button onClick={recover} pending={isPending} className="flex-1 gap-2">
                            {!isPending && <RefreshCcw className="h-4 w-4" aria-hidden="true" />}
                            {missingFile || attempts > 0 ? 'Reload page' : 'Try again'}
                        </Button>
                        <Button asChild variant="outline" className="flex-1 gap-2">
                            <Link href="/dashboard">
                                <Home className="h-4 w-4" aria-hidden="true" />
                                Go to dashboard
                            </Link>
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
