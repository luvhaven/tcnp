"use client"

import { useEffect, useRef, useState } from 'react'
import { useOnlineStatus } from '@/hooks/useBrowserSnapshot'
import { Check, WifiOff } from 'lucide-react'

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

    // The notch space stays black: the phone draws its own clock there in white.
    // The live region stays on the page so a screen reader hears it change.
    return (
        <div role="status" className={!isOnline || justBack ? 'offline-strip hood dark shrink-0 bg-hood pt-[var(--safe-top)]' : undefined}>
            {!isOnline ? (
                <p className="flex items-start justify-center gap-2 bg-warning px-4 py-2 text-caption text-warning-foreground">
                    <WifiOff className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
                    <span>
                        <strong className="font-bold">You are offline.</strong>{' '}
                        Call signs, check-ins and incident reports are saved on this phone and sent when you are back. Anything else needs a connection.
                    </span>
                </p>
            ) : justBack ? (
                <p className="flex items-center justify-center gap-2 px-4 py-2 text-caption font-semibold text-hood-foreground">
                    <Check className="h-[1.125rem] w-[1.125rem] shrink-0 text-success-text" aria-hidden="true" />
                    Back online
                </p>
            ) : null}
        </div>
    )
}
