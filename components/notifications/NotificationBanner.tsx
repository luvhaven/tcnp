'use client'

import { Bell, MessageCircle, ShieldAlert, X } from 'lucide-react'

export function NotificationBanner({ title, message, category = 'update', saved = true, onOpen, onDismiss }: {
  title: string; message: string; category?: 'chat' | 'update' | 'emergency'; saved?: boolean; onOpen: () => void; onDismiss: () => void
}) {
  const Icon = category === 'chat' ? MessageCircle : category === 'emergency' ? ShieldAlert : Bell
  return <div className="flex w-[var(--width)] max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-elevation-lg" data-notification-banner>
    <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${category === 'emergency' ? 'text-destructive-text' : 'text-muted-foreground'}`} aria-hidden />
    <button type="button" onClick={onOpen} className="min-h-11 min-w-0 flex-1 rounded-sm text-left">
      <span className="mb-0.5 flex items-center gap-1.5 text-caption font-semibold text-muted-foreground"><span>TCNP</span><span aria-hidden>·</span><span>{category === 'emergency' ? 'Emergency' : 'Now'}</span></span>
      <span className="block break-words text-row">{title}</span>
      <span className="mt-0.5 line-clamp-2 break-words text-body text-muted-foreground">{message}</span>
      <span className="mt-1.5 block text-caption font-semibold">{saved ? 'Tap to open · Saved in notifications' : 'Tap to open chat'}</span>
    </button>
    <button type="button" aria-label="Hide notification banner" onClick={onDismiss} className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent"><X className="h-5 w-5" aria-hidden /></button>
  </div>
}
