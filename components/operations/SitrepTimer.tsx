'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Timer } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

/** A DO sends a SITREP to Command every 3 minutes while a journey is under way (SOP § SITREP). */
export const SITREP_INTERVAL_MS = 3 * 60 * 1000

/**
 * When the journey was started: its first logged call sign (Start journey
 * writes one), else the last status change, else when the card opened. Read
 * from the server, so the cadence is the same on every device the DO uses and
 * survives a reload.
 */
function useJourneyStartedAt(journeyId: string, underWay: boolean, fallbackIso: string | null): number | null {
  const [mountedAt] = useState(() => Date.now())
  const [logged, setLogged] = useState<{ journeyId: string; at: number } | null>(null)
  useEffect(() => {
    if (!underWay) return
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const read = (attempt: number) => {
      void (createClient() as any)
        .from('journey_events')
        .select('triggered_at')
        .eq('journey_id', journeyId)
        // A start that was undone does not start the clock.
        .is('metadata->>undone_at', null)
        .order('triggered_at', { ascending: true })
        .limit(1)
        .then(({ data }: { data: { triggered_at: string | null }[] | null }) => {
          if (cancelled) return
          const first = data?.[0]?.triggered_at ? Date.parse(data[0].triggered_at) : NaN
          if (Number.isFinite(first)) setLogged({ journeyId, at: Math.min(first, Date.now()) })
          // Start journey logs its call sign just after the status changes;
          // look once more if the read got there first.
          else if (attempt === 0) retry = setTimeout(() => read(1), 5000)
        })
    }
    read(0)
    return () => { cancelled = true; if (retry) clearTimeout(retry) }
  }, [journeyId, underWay])
  if (!underWay) return null
  if (logged?.journeyId === journeyId) return logged.at
  // Until the logged start is read: the last status change, else when this card opened.
  const fallback = fallbackIso ? Date.parse(fallbackIso) : NaN
  return Number.isFinite(fallback) ? fallback : mountedAt
}

function alertSitrepDue(count: number) {
  toast.warning(`SITREP ${count} due`, { description: 'Send your situation report to Command now.', duration: 15000 })
  if (typeof navigator !== 'undefined') navigator.vibrate?.([200, 100, 200])
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('SITREP due', { body: '3 minutes elapsed — send your SITREP to Command now.', icon: '/icon-192.png', tag: 'sitrep-due' })
    } catch { /* Some browsers only allow notifications from the service worker. */ }
  }
}

/**
 * Runs by itself from the moment the journey is started until it is completed:
 * no Start button. Deadline-based, so a phone that throttles a background tab
 * catches up as soon as the screen is back on, and stays on the 3-minute grid.
 */
export function SitrepTimer({ journeyId, underWay, startedFallback }: {
  journeyId: string
  /** The journey has been started and is not finished. */
  underWay: boolean
  /** Used until the journey's first logged call sign is read. */
  startedFallback: string | null
}) {
  const startedAt = useJourneyStartedAt(journeyId, underWay, startedFallback)
  const [now, setNow] = useState(() => Date.now())
  const alertedCount = useRef<number | null>(null)

  useEffect(() => {
    if (startedAt === null) return
    const tick = () => setNow(Date.now())
    tick()
    const id = setInterval(tick, 1000)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [startedAt])

  const elapsed = startedAt === null ? 0 : Math.max(0, now - startedAt)
  const dueCount = Math.floor(elapsed / SITREP_INTERVAL_MS) // SITREPs that have fallen due so far

  // Alert once per new deadline, never for ones already past when the card
  // opened or when the logged start time replaced the first estimate.
  const baselineStart = useRef<number | null>(null)
  useEffect(() => {
    if (startedAt === null) { alertedCount.current = null; baselineStart.current = null; return }
    if (alertedCount.current === null || baselineStart.current !== startedAt) {
      alertedCount.current = dueCount
      baselineStart.current = startedAt
      return
    }
    if (dueCount > alertedCount.current) {
      alertedCount.current = dueCount
      alertSitrepDue(dueCount)
    }
  }, [dueCount, startedAt])

  if (!underWay || startedAt === null) return null

  const remainingMs = SITREP_INTERVAL_MS - (elapsed % SITREP_INTERVAL_MS)
  const remaining = Math.ceil(remainingMs / 1000)
  const mins = Math.floor(remaining / 60)
  const secs = (remaining % 60).toString().padStart(2, '0')
  const pctElapsed = ((SITREP_INTERVAL_MS - remainingMs) / SITREP_INTERVAL_MS) * 100
  const isCritical = remaining <= 30

  return (
    <div className={cn('rounded-xl border p-3', isCritical ? 'border-red-500/40 bg-red-500/10' : 'border-border bg-muted/30')}>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Timer className={cn('h-4 w-4', isCritical ? 'text-red-500' : 'text-primary')} aria-hidden />
          Next SITREP {dueCount + 1}
        </p>
        <span
          role="timer"
          aria-label={`${mins} minutes ${secs} seconds until the next SITREP`}
          className={cn('font-mono text-2xl font-bold tabular-nums', isCritical ? 'text-red-500' : 'text-foreground')}
        >
          {mins}:{secs}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full', isCritical ? 'bg-red-500' : 'bg-primary')} style={{ width: `${pctElapsed}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">Every 3 minutes from the start of the journey, until it is completed.</p>
    </div>
  )
}
