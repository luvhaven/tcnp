'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Radio, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIsClient } from '@/hooks/useIsClient'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useLocationSharing } from '@/hooks/useLocationSharing'
import { isDesktopShell, isNativeShell } from '@/lib/native-shell'
import { connectCompanion, disconnectCompanion, getCompanionStatus, type CompanionSetup } from '@/lib/companion-tracker'
import {
  TRACKER_APP_NAME, TRACKER_APP_STORE_URL, TRACKER_PLAY_STORE_URL, TRACKER_START_LINK, TRACKER_STOP_LINK, type CompanionStatus,
} from '@/lib/location-companion'

/** A position this recent means the tracker app is running now. */
const LIVE_WITHIN_MS = 90_000
/** While waiting for the tracker's first position, look again this often. */
const WAITING_CHECK_MS = 20_000

const errorMessage = (error: unknown) => error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.'
const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function phonePlatform(): 'ios' | 'android' | null {
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1)) return 'ios'
  return /Android/i.test(ua) ? 'android' : null
}

/**
 * Lets an officer who uses TCNP in the browser or from the Home Screen stay
 * on the map with the phone locked, by pairing a free tracker app with TCNP
 * (lib/location-companion.ts explains why a web page cannot do this itself).
 *
 * Not shown inside the TCNP Android app, which tracks in the background on
 * its own, or on a computer, which nobody carries on duty.
 */
export function BackgroundTrackerControl({ className = '' }: { className?: string }) {
  const isClient = useIsClient()
  const { data: user } = useCurrentUser()
  const { enabled: sharing } = useLocationSharing()
  const [status, setStatus] = useState<CompanionStatus | null>(null)
  const [setup, setSetup] = useState<CompanionSetup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unreachable, setUnreachable] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const working = useRef(false)

  const platform = isClient && !isNativeShell() && !isDesktopShell() ? phonePlatform() : null
  const userId = user?.id ?? null

  const refresh = useCallback(async () => {
    try {
      const next = await getCompanionStatus()
      setStatus(next)
      setNow(Date.now())
      setUnreachable(false)
    } catch {
      // Keep what is shown; the next check tries again. With nothing to show yet, say why.
      setUnreachable(true)
    }
  }, [])

  useEffect(() => {
    if (!platform || !userId) return
    const check = () => { if (document.visibilityState === 'visible') void refresh() }
    check()
    // Coming back from the tracker app is the moment the answer changes.
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [platform, userId, refresh])

  const live = Boolean(status?.connected && status.lastSentAt !== null && now - status.lastSentAt < LIVE_WITHIN_MS)
  const waiting = Boolean(status?.connected) && !live
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, WAITING_CHECK_MS)
    return () => window.clearInterval(timer)
  }, [waiting, refresh])

  // Without this a card left open would go on saying "On" after the tracker stopped.
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [live])

  const run = async (work: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError(null)
    try { await work() } catch (failure) { setError(errorMessage(failure)) } finally { working.current = false; setBusy(false) }
  }
  const connect = () => run(async () => {
    if (!userId) throw new Error('Sign in again, then connect the tracker.')
    setSetup(await connectCompanion(userId))
    setStatus({ connected: true, lastSentAt: null })
  })
  const disconnect = () => run(async () => {
    await disconnectCompanion()
    setSetup(null)
    setStatus({ connected: false, lastSentAt: null })
  })

  if (!platform || !userId) return null

  const storeUrl = platform === 'ios' ? TRACKER_APP_STORE_URL : TRACKER_PLAY_STORE_URL
  const always = platform === 'ios' ? '“Always Allow”' : '“Allow all the time”'
  const Icon = live ? CheckCircle2 : waiting ? TriangleAlert : Radio

  let summary: string
  if (!status) summary = unreachable ? 'Could not check your background tracker. Check your connection; this retries when you come back to TCNP.' : 'Checking…'
  else if (!status.connected) summary = `TCNP in the browser can only send your location while it is open on screen. To stay on the map with the phone locked or while you use other apps, pair the free ${TRACKER_APP_NAME} app with TCNP.`
  else if (live && !sharing) summary = `${TRACKER_APP_NAME} is running, but your location sharing switch above is off, so nothing is shown on the map.`
  else if (live) summary = `On — ${TRACKER_APP_NAME} is sending your location, even with the phone locked. Last received ${clock(status.lastSentAt!)}.`
  else if (status.lastSentAt !== null) summary = `Nothing received since ${clock(status.lastSentAt)}. Open ${TRACKER_APP_NAME} and check tracking is switched on${sharing ? '' : ', and turn on location sharing above'}.`
  else summary = `Connected, but nothing received yet. Finish the steps below${sharing ? '' : ', and turn on location sharing above'}.`

  return (
    <section className={`space-y-3 rounded-lg border border-border p-4 ${className}`} aria-label="Background tracking" data-status={!status ? 'checking' : live ? 'live' : status.connected ? 'waiting' : 'off'}>
      <div>
        <h3 className="flex items-center gap-2 text-row">
          <Icon className={`h-5 w-5 shrink-0 ${live ? 'text-success-text' : waiting ? 'text-warning-text' : ''}`} aria-hidden="true" />
          Background tracking
        </h3>
        <p className="mt-1 text-caption text-muted-foreground" role="status" aria-live="polite">{summary}</p>
        {platform === 'android' && status && !status.connected && (
          <p className="mt-1 text-caption text-muted-foreground">On Android the TCNP app does this by itself. Use {TRACKER_APP_NAME} only if you prefer TCNP in the browser.</p>
        )}
        {error && <p className="mt-1 text-caption font-semibold text-warning-text" role="alert">{error}</p>}
      </div>

      {status && !status.connected && (
        <ol className="list-decimal space-y-3 pl-5 text-row font-normal">
          <li>
            <p>Install {TRACKER_APP_NAME}. It is free.</p>
            <Button asChild variant="outline" size="sm" className="mt-1.5">
              <a href={storeUrl} target="_blank" rel="noopener noreferrer">Get {TRACKER_APP_NAME}</a>
            </Button>
          </li>
          <li>
            <p>Come back here and connect it to your TCNP account.</p>
            <Button type="button" variant="dark" size="sm" className="mt-1.5" disabled={busy} pending={busy} onClick={() => void connect()}>Connect tracker</Button>
          </li>
        </ol>
      )}

      {status?.connected && setup && (
        <ol className="list-decimal space-y-3 pl-5 text-row font-normal">
          <li>
            <p>Open {TRACKER_APP_NAME} with this button and tap <span className="font-bold">OK</span> when it asks to apply the new configuration.</p>
            {/* A real link, tapped by the officer: phones refuse to open another app from a script. */}
            <Button asChild variant="dark" size="sm" className="mt-1.5"><a href={setup.link}>Open {TRACKER_APP_NAME}</a></Button>
          </li>
          <li>
            <p>Come back here and start it. When the phone asks about location, choose <span className="font-bold">{always}</span>.</p>
            <Button asChild variant="outline" size="sm" className="mt-1.5"><a href={TRACKER_START_LINK}>Start tracking</a></Button>
          </li>
          <li>Return to TCNP. This card turns green within a minute.</li>
        </ol>
      )}

      {status?.connected && setup && (
        <details className="text-caption text-muted-foreground">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-foreground underline underline-offset-4">The button did not open the app</summary>
          <div className="mt-2 space-y-1.5">
            <p>Open {TRACKER_APP_NAME}, go to its settings and enter these by hand:</p>
            <p>Server URL: <span className="select-all break-all font-semibold text-foreground">{setup.trackUrl}</span></p>
            <p>Device identifier: <span className="select-all break-all font-semibold text-foreground">{setup.token}</span></p>
            <p>Location accuracy High, distance 0, interval 15, stop detection off, offline buffering off. Then switch tracking on.</p>
          </div>
        </details>
      )}

      {status?.connected && !setup && (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm"><a href={TRACKER_START_LINK}>Start tracking</a></Button>
          <Button asChild variant="outline" size="sm"><a href={TRACKER_STOP_LINK}>Stop tracking</a></Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void connect()}>Set up again</Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} pending={busy} onClick={() => void disconnect()}>Disconnect</Button>
        </div>
      )}
      {status?.connected && setup && (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void disconnect()}>Disconnect</Button>
      )}

      {status?.connected && (
        <p className="text-caption text-muted-foreground">
          {TRACKER_APP_NAME} uses more battery while it runs. Stop it when you come off duty, and do not swipe it closed while on duty: {platform === 'ios' ? 'an iPhone' : 'the phone'} stops tracking when the app is force-closed or the phone restarts, until you open it again.
        </p>
      )}
    </section>
  )
}
