'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { usePWAInstall } from '@/hooks/usePWAInstall'
import { PWAInstallModal } from './PWAInstallModal'

/**
 * Install, in the title strip on desktop and as a line of the account menu and
 * the More menu on a phone (`row`).
 * - Wherever the browser can install on request (Android, desktop Chrome and
 *   Edge), a click raises the native install dialog straight away.
 * - The instructions modal appears only where the device gives a page no way
 *   to install itself (iOS, Safari on Mac, Firefox, in-app browsers).
 * - Hidden entirely once the app is installed
 */
export default function InstallButton({ row = false }: { row?: boolean }) {
  const { isInstalled, install, platform } = usePWAInstall()
  const [showModal, setShowModal] = useState(false)
  const [busy, setBusy] = useState(false)

  if (isInstalled) return null

  const handleClick = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await install()
      if (result === 'show-instructions') {
        setShowModal(true)
      } else if (result === 'accepted') {
        toast.success('TCNP installed — check your home screen or app launcher.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {row ? (
        <button type="button" onClick={handleClick} disabled={busy} aria-busy={busy || undefined} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-row font-semibold hover:bg-muted">
          <Download className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Install the app</span>
        </button>
      ) : (
        <Button onClick={handleClick} pending={busy} variant="outline">
          {!busy && <Download aria-hidden="true" />}
          Install app
        </Button>
      )}

      {showModal && (
        <PWAInstallModal platform={platform} onClose={() => setShowModal(false)} />
      )}
    </>
  )
}
