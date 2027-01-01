'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, Download } from 'lucide-react'
import packageInfo from '@/package.json'
import { PublicSheet, PUBLIC_ACTION } from '@/components/landing/PublicSheet'
import { Button } from '@/components/ui/button'
import { useIsClient } from '@/hooks/useIsClient'
import { usePWAInstall } from '@/hooks/usePWAInstall'
import { PWAInstallModal } from '@/components/pwa/PWAInstallModal'

/**
 * Public install page. One button on every device: it raises the native
 * install dialog where the browser allows that, and opens the device-specific
 * steps only where it does not.
 */
export default function InstallPage() {
    const mounted = useIsClient()
    const { isInstalled, install, platform } = usePWAInstall()
    const [showModal, setShowModal] = useState(false)
    const [busy, setBusy] = useState(false)

    const handleInstall = async () => {
        if (busy) return
        setBusy(true)
        try {
            if (await install() === 'show-instructions') setShowModal(true)
        } finally {
            setBusy(false)
        }
    }

    return (
        <PublicSheet
            title={mounted && isInstalled ? 'TCNP is installed' : 'Get the app'}
            footer={<p>For officers of The Covenant Nation Protocol. Version {packageInfo.version}</p>}
        >
            {/* Which button to offer is known only once the app is running. The space is kept, so nothing jumps. */}
            {!mounted ? <div className="h-[13rem]" /> : isInstalled ? (
                <div className="mt-4 space-y-5">
                    <p className="flex items-start gap-2 text-body-lg">
                        <Check className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-success-text" aria-hidden="true" />
                        You can open it from your apps on this device.
                    </p>
                    <Button asChild className={PUBLIC_ACTION}>
                        <Link href="/dashboard">Open TCNP</Link>
                    </Button>
                </div>
            ) : (
                <div className="mt-4 space-y-3">
                    <p className="pb-2 text-body-lg text-muted-foreground">
                        One tap from your Home Screen, the whole screen for your work, and alerts even when the app is closed.
                    </p>
                    <Button onClick={handleInstall} pending={busy} className={PUBLIC_ACTION}>
                        {!busy && <Download aria-hidden="true" />}
                        Install app
                    </Button>
                    <Button asChild variant="ghost" size="lg" className="w-full">
                        <Link href="/dashboard">Continue in browser</Link>
                    </Button>
                </div>
            )}

            {showModal && <PWAInstallModal platform={platform} onClose={() => setShowModal(false)} />}
        </PublicSheet>
    )
}
