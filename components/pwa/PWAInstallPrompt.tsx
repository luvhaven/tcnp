'use client'

import { useState } from 'react'
import { Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePWAInstall } from '@/hooks/usePWAInstall'
import { PWAInstallModal } from './PWAInstallModal'

/**
 * Floating bottom banner — shown after the user hasn't dismissed it for 7 days
 * and the app is not yet installed. On Android/Desktop it triggers the native
 * install dialog; on iOS/macOS Safari it opens the instructions modal.
 */
export function PWAInstallPrompt() {
  const { isInstalled, install, platform } = usePWAInstall()
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false
    try {
      const ts = localStorage.getItem('pwa-prompt-dismissed')
      if (!ts) return false
      return (Date.now() - Number(ts)) / 86_400_000 < 7
    } catch {
      // iOS private mode can throw on localStorage access
      return false
    }
  })
  const [showModal, setShowModal] = useState(false)

  if (isInstalled || dismissed) return null

  const handleClick = async () => {
    const result = await install()
    if (result === 'show-instructions') setShowModal(true)
  }

  const handleDismiss = () => {
    try { localStorage.setItem('pwa-prompt-dismissed', Date.now().toString()) } catch { }
    setDismissed(true)
  }

  return (
    <>
      {/* Phones only: from the `nav` breakpoint up the header carries a labelled
          "Install App" button on every page, so a floating card repeats it.
          `.install-prompt` also yields to every other request in the column
          (components/layout/FloatingStack). */}
      <div className="install-prompt pointer-events-auto w-full animate-in slide-in-from-bottom-4 duration-300 nav:hidden">
        <div className="rounded-xl border bg-card shadow-xl shadow-black/20 py-2 pl-4 pr-1 flex items-center gap-3 large-text:flex-wrap large-text:gap-y-1">
          <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Download className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>

          <div className="flex-1 min-w-0 large-text:min-w-[6.5rem]">
            <p className="text-sm font-semibold">Install TCNP</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {platform === 'ios'
                ? 'Add to your Home Screen for instant access.'
                : 'Install for quick access and offline support.'}
            </p>
          </div>

          {/* Full-size targets side by side: a bare 16px X beside a small Install
              opened the install dialog for officers who meant to dismiss it. */}
          <div className="flex shrink-0 items-center gap-1 large-text:ml-auto">
            <Button type="button" onClick={handleClick}>Install</Button>
            <Button type="button" variant="ghost" size="icon" onClick={handleDismiss} aria-label="Dismiss install prompt">
              <X aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {showModal && (
        <PWAInstallModal platform={platform} onClose={() => setShowModal(false)} />
      )}
    </>
  )
}
