'use client'

import type { ReactNode } from 'react'
import {
  ArrowUpRight, Check, Download, EllipsisVertical, Globe, MonitorDown, PanelBottom,
  Share, SquarePlus,
} from 'lucide-react'
import { type PWAPlatform } from '@/hooks/usePWAInstall'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface PWAInstallModalProps {
  platform: PWAPlatform | null
  onClose: () => void
}

type Step = { icon: ReactNode; label: ReactNode }

const ICON = 'h-6 w-6'

/**
 * Shown only when the browser gives a page no way to install itself. Each
 * entry says why this device needs the manual way, then the shortest path.
 */
const CONFIG: Record<PWAPlatform, { title: string; subtitle: string; steps: Step[]; note?: string }> = {
  ios: {
    title: 'Add TCNP to your Home Screen',
    subtitle: 'iPhone and iPad don’t let a website install itself, so it takes three taps.',
    steps: [
      { icon: <Share className={ICON} />, label: <>Tap the <strong>Share</strong> button in your browser’s toolbar</> },
      { icon: <SquarePlus className={ICON} />, label: <>Scroll down and tap <strong>Add to Home Screen</strong></> },
      { icon: <Check className={ICON} />, label: <>Tap <strong>Add</strong> in the top-right corner</> },
    ],
    note: 'Works in Safari, and in Chrome and Edge on iOS 16.4 or later.',
  },
  android: {
    title: 'Install TCNP from your browser menu',
    subtitle: 'This browser didn’t offer one-tap install, so use its menu instead.',
    steps: [
      { icon: <EllipsisVertical className={ICON} />, label: <>Open the browser <strong>menu</strong> (the three dots)</> },
      { icon: <Download className={ICON} />, label: <>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong></> },
      { icon: <Check className={ICON} />, label: <>Tap <strong>Install</strong> to confirm</> },
    ],
    note: 'If TCNP is already installed, open it from your app drawer.',
  },
  'mac-safari': {
    title: 'Add TCNP to your Dock',
    subtitle: 'Safari on Mac installs apps from its own menu, not from the page.',
    steps: [
      { icon: <Share className={ICON} />, label: <>Click <strong>File</strong> in the menu bar, or the <strong>Share</strong> button</> },
      { icon: <PanelBottom className={ICON} />, label: <>Choose <strong>Add to Dock…</strong></> },
      { icon: <Check className={ICON} />, label: <>Click <strong>Add</strong> to confirm</> },
    ],
    note: 'Needs macOS Sonoma (14) or later.',
  },
  'desktop-chrome': {
    title: 'Install TCNP from the address bar',
    subtitle: 'Your browser isn’t offering one-click install right now, so use its own control.',
    steps: [
      { icon: <MonitorDown className={ICON} />, label: <>Click the <strong>install icon</strong> at the right of the address bar</> },
      { icon: <EllipsisVertical className={ICON} />, label: <>Or open the browser <strong>menu</strong> and choose <strong>Install TCNP</strong></> },
      { icon: <Check className={ICON} />, label: <>Click <strong>Install</strong> to confirm</> },
    ],
    note: 'If TCNP is already installed on this computer, open it from your apps instead.',
  },
  'desktop-other': {
    title: 'Open TCNP in Chrome or Edge',
    subtitle: 'This browser can’t install web apps, so TCNP can only run in a tab here.',
    steps: [
      { icon: <Globe className={ICON} />, label: <>Open this page in <strong>Chrome</strong> or <strong>Edge</strong></> },
      { icon: <Download className={ICON} />, label: <>Sign in and click <strong>Install app</strong></> },
    ],
  },
  'in-app': {
    title: 'Open TCNP in your browser first',
    subtitle: 'You’re inside another app’s built-in browser, which can’t install apps.',
    steps: [
      { icon: <EllipsisVertical className={ICON} />, label: <>Open this screen’s <strong>menu</strong> (the three dots)</> },
      { icon: <ArrowUpRight className={ICON} />, label: <>Choose <strong>Open in browser</strong></> },
      { icon: <Download className={ICON} />, label: <>Then tap <strong>Install</strong> again</> },
    ],
  },
}

export function PWAInstallModal({ platform, onClose }: PWAInstallModalProps) {
  if (!platform) return null
  const config = CONFIG[platform]

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{config.title}</DialogTitle>
          <DialogDescription>{config.subtitle}</DialogDescription>
        </DialogHeader>

        <ol className="mt-4 divide-y divide-border">
          {config.steps.map((step, index) => (
            <li key={index} className="flex min-h-[56px] items-center gap-3 py-2.5">
              <span className="w-4 shrink-0 text-title-sm tabular-nums" aria-hidden="true">{index + 1}</span>
              <span className="min-w-0 flex-1 text-body-lg">{step.label}</span>
              {/* What to look for on the screen. */}
              <span className="shrink-0" aria-hidden="true">{step.icon}</span>
            </li>
          ))}
        </ol>

        {config.note && <p className="mt-2 text-caption text-muted-foreground">{config.note}</p>}

        <Button variant="dark" size="lg" className="mt-5 w-full" onClick={onClose}>Got it</Button>
      </DialogContent>
    </Dialog>
  )
}
