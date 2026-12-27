"use client"

import { useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '@/hooks/useBrowserSnapshot'
import { Wifi, WifiOff } from 'lucide-react'

/**
 * Tells the officer the phone has no connection and what still works. It sits in
 * the page above the header (it used to cover the header) and takes the notch
 * space itself: see .offline-strip in globals.css.
 *
 * Only reads the browser's online state, so it is safe on every device. The
 * sentence lists exactly what the outbox saves (lib/offline-queue).
 */
export function OnlineStatusBanner() {
    const isOnline = useOnlineStatus()
    const wasOffline = useRef(false)
    const [justBack, setJustBack] = useState(false)

    useEffect(() => {
        if (!isOnline) {
            wasOffline.current = true
            return
        }
        if (!wasOffline.current) return
        wasOffline.current = false
        setJustBack(true)
        const timer = setTimeout(() => setJustBack(false), 3000)
        return () => clearTimeout(timer)
    }, [isOnline])

    // The live region stays on the page so a screen reader hears it change.
    return (
        <div role="status" className={!isOnline || justBack ? 'offline-strip shrink-0' : undefined}>
            {!isOnline ? (
                <p className="flex items-start justify-center gap-2 bg-warning px-4 pb-2 pt-[calc(0.5rem+var(--safe-top))] text-sm leading-snug text-warning-foreground">
                    <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                        <strong className="font-semibold">You are offline.</strong>{' '}
                        Call signs, check-ins and incident reports are saved on this phone and sent when you are back. Anything else needs a connection.
                    </span>
                </p>
            ) : justBack ? (
                <p className="flex items-center justify-center gap-2 bg-success px-4 pb-2 pt-[calc(0.5rem+var(--safe-top))] text-sm font-medium text-success-foreground">
                    <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Back online
                </p>
            ) : null}
        </div>
    )
}
