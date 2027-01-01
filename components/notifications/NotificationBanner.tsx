'use client'

import { Bell, MessageCircle, X } from 'lucide-react'
import { CallSignGlyph } from '@/components/route/CallSignGlyph'
import { cn } from '@/lib/utils'

/**
 * A notification that arrives while the app is open. Black in both themes, as
 * every message at the top of the screen (.route-toast in globals.css). Broken
 * Arrow alone is red, with its own mark.
 */
export function NotificationBanner({ title, message, category = 'update', saved = true, onOpen, onDismiss }: {
  title: string; message: string; category?: 'chat' | 'update' | 'emergency'; saved?: boolean; onOpen: () => void; onDismiss: () => void
}) {
  const emergency = category === 'emergency'
  const Icon = category === 'chat' ? MessageCircle : Bell
  return <div
    data-notification-banner
    className={cn(
      'flex w-[var(--width)] max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg py-1 pl-3.5 pr-1 shadow-elevation-lg',
      emergency
        ? 'bg-destructive text-destructive-foreground [--ring:0_0%_100%]'
        : 'dark border border-hood-line bg-hood text-hood-foreground dark:border-hood-edge dark:bg-popover',
    )}
  >
    <span className="mt-2 flex h-5 shrink-0 items-center">
      {emergency ? <CallSignGlyph sign="broken_arrow" width={40} white /> : <Icon className="h-5 w-5" aria-hidden />}
    </span>
    <button type="button" onClick={onOpen} className="min-h-11 min-w-0 flex-1 rounded-sm py-2 text-left">
      {emergency && <span className="sr-only">Emergency. </span>}
      <span className="block break-words text-row">{title}</span>
      <span className="mt-0.5 line-clamp-2 break-words text-caption">{message}</span>
      <span className={cn('mt-1.5 block text-caption', emergency ? 'font-bold' : 'text-hood-muted')}>{saved ? 'Tap to open. Saved in notifications' : 'Tap to open chat'}</span>
    </button>
    <button
      type="button" aria-label="Hide notification banner" onClick={onDismiss}
      className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-md', emergency ? 'hover:bg-destructive-deep' : 'hover:bg-accent')}
    >
      <X className="h-5 w-5" aria-hidden />
    </button>
  </div>
}
