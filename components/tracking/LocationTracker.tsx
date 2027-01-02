'use client'

import { useEffect, useState, useRef } from 'react'
import { useIsClient } from '@/hooks/useIsClient'
import { toast } from 'sonner'
import { createLocationSharingGuard, isLocationSharingEnabled } from '@/lib/location-sharing'
import { isConnected, subscribeConnection } from '@/lib/connection'
import { publishLocation } from '@/lib/location-upload'
import { createKeepAwake, type KeepAwake } from '@/lib/keep-awake'
import { PocketModeScreen } from '@/components/tracking/PocketModeScreen'

const BATTERY_CRITICAL_PERCENT = 15
const BATTERY_ALERT_KEY = 'tcnp-battery-critical-alert-sent'

function hasSentBatteryAlertThisSession(): boolean {
  try { return window.sessionStorage.getItem(BATTERY_ALERT_KEY) === '1' } catch { return false }
}

function markBatteryAlertSent() {
  try { window.sessionStorage.setItem(BATTERY_ALERT_KEY, '1') } catch { /* storage blocked */ }
}

/**
 * LocationTracker Component - Clean Permission Flow
 * 
 * This version:
 * 1. Runs only after the officer opts in using the profile location switch
 * 2. No alerts during initial permission request
 * 3. Only alerts when tracking is LOST after being established
 * 4. Works on iPhone, Android, and Desktop
 * 5. Uses WakeLock API to keep screen alive
 */
export function LocationTracker() {
  const isClient = useIsClient()
  const [isTracking, setIsTracking] = useState(false)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const resumeRef = useRef<(() => void) | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [hasEverTracked, setHasEverTracked] = useState(false) // NEW: Track if we've successfully tracked before
  // iPhone: sharing is on but location must be re-allowed from a tap. Shown as
  // a visible button so the officer knows the map is not receiving them.
  const [needsTap, setNeedsTap] = useState(false)
  // Pocket mode: a dark, touch-proof screen that keeps TCNP in front.
  const [pocketMode, setPocketMode] = useState(false)
  const [lastSentAt, setLastSentAt] = useState<number | null>(null)
  const [screenHeld, setScreenHeld] = useState(false)
  const keepAwakeRef = useRef<KeepAwake | null>(null)
  const mountedRef = useRef(true)
  const lastPositionRef = useRef<{ latitude: number; longitude: number; timestamp: number } | null>(null)
  // The watch callbacks are created once per start, so they read the live
  // tracking state through refs rather than the values captured at start.
  const isTrackingRef = useRef(false)
  const hasEverTrackedRef = useRef(false)
  useEffect(() => { isTrackingRef.current = isTracking }, [isTracking])
  useEffect(() => { hasEverTrackedRef.current = hasEverTracked }, [hasEverTracked])
  const batteryAlertSentRef = useRef(false)
  const batteryAlertInFlightRef = useRef(false)
  // Re-runs the battery check; set once the Battery API resolves.
  const batteryCheckRef = useRef<(() => void) | null>(null)

  // Audio Alert System & Admin Notification
  const audioContextRef = useRef<AudioContext | null>(null)

  // Tells Command and platform admins (not this officer) that tracking for
  // this officer went dark. The SECURITY DEFINER RPC picks the audience and
  // writes the text, so a client cannot address notifications to others.
  // Resolves true only when the RPC accepted the alert, so callers that send
  // once can retry after a failure (the RPC throttles repeats server-side).
  const sendAdminAlert = async (type: 'LOCATION_LOSS' | 'BATTERY_CRITICAL'): Promise<boolean> => {
    const canShare = createLocationSharingGuard()
    if (!canShare() || !mountedRef.current) return false
    try {
      const { createClient } = await import('@/lib/supabase/client')
      const supabase = createClient()
      if (!canShare() || !mountedRef.current) return false
      const { error } = await (supabase as any).rpc('notify_location_offline', {
        reason: type === 'LOCATION_LOSS' ? 'location_lost' : 'battery_critical',
      })
      if (error) throw error
      return true
    } catch (e) {
      console.warn('Failed to send admin alert', e)
      return false
    }
  }

  const playAlert = (type: 'location_lost' | 'network_lost') => {
    if (!isLocationSharingEnabled() || !mountedRef.current) return
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)()
      }

      const ctx = audioContextRef.current
      if (ctx.state === 'suspended') ctx.resume()

      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)

      if (type === 'location_lost') {
        osc.type = 'square'
        osc.frequency.setValueAtTime(880, ctx.currentTime)
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1)
        osc.frequency.setValueAtTime(0, ctx.currentTime + 0.15)
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.25)
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.35)

        gain.gain.setValueAtTime(0.5, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5)

        osc.start()
        osc.stop(ctx.currentTime + 0.6)

        if (navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 100])
      } else {
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(440, ctx.currentTime)
        osc.frequency.linearRampToValueAtTime(220, ctx.currentTime + 0.5)

        gain.gain.setValueAtTime(0.3, ctx.currentTime)
        gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.5)

        osc.start()
        osc.stop(ctx.currentTime + 0.5)

        if (navigator.vibrate) navigator.vibrate([500])
      }
    } catch (e) {
      console.warn('Audio/Vibration failed (user interaction required first)')
    }
  }

  // Network Monitoring
  useEffect(() => {
    const handleOffline = () => {
      if (!isLocationSharingEnabled()) return
      console.warn('⚠️ Network connection lost')
      toast.error('No connection. Your latest position is sent when it is back.')
      if (hasEverTracked) playAlert('network_lost') // Only alert if we've been tracking
    }
    const handleOnline = () => {
      if (!isLocationSharingEnabled()) return
      console.log('✅ Network restored')
      toast.success('Connected again. Your position is being sent.')
    }

    // The checked answer, so a change from Wi-Fi to mobile data is not an alarm.
    return subscribeConnection(() => { if (isConnected()) handleOnline(); else handleOffline() })
  }, [hasEverTracked])

  // Keep the screen on while sharing. A locked iPhone stops sending its
  // location and no web app can prevent that, so the screen must not lock.
  // iPhone only lets a page hold the screen after a tap, so this is retried on
  // every tap and whenever the app comes back into view (lib/keep-awake).
  useEffect(() => {
    const keepAwake = createKeepAwake()
    keepAwakeRef.current = keepAwake
    const hold = () => {
      if (!isLocationSharingEnabled()) return
      keepAwake.enable()
      setScreenHeld(keepAwake.isHeld())
    }
    hold()
    const onVisible = () => { if (document.visibilityState === 'visible') hold() }
    const check = window.setInterval(() => setScreenHeld(keepAwake.isHeld()), 5000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pointerup', hold, { passive: true })
    window.addEventListener('touchend', hold, { passive: true })
    return () => {
      window.clearInterval(check)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pointerup', hold)
      window.removeEventListener('touchend', hold)
      keepAwake.disable()
      keepAwakeRef.current = null
    }
  }, [])

  // When this phone's position last reached the server (shown in pocket mode).
  useEffect(() => {
    let expires: ReturnType<typeof setTimeout> | undefined
    const invalidate = () => setConfirmed(false)
    const sent = () => {
      clearTimeout(expires)
      expires = setTimeout(invalidate, 120000)
      if (!isLocationSharingEnabled()) return
      setLastSentAt(Date.now())
      setConfirmed(true)
    }
    window.addEventListener('tcnp-location-sent', sent)
    window.addEventListener('tcnp-location-rejected', invalidate)
    window.addEventListener('offline', invalidate)
    return () => {
      clearTimeout(expires)
      window.removeEventListener('tcnp-location-sent', sent)
      window.removeEventListener('tcnp-location-rejected', invalidate)
      window.removeEventListener('offline', invalidate)
    }
  }, [])

  // Helper to calculate distance in meters
  const getDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3
    const φ1 = lat1 * Math.PI / 180
    const φ2 = lat2 * Math.PI / 180
    const Δφ = (lat2 - lat1) * Math.PI / 180
    const Δλ = (lon2 - lon1) * Math.PI / 180

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) *
      Math.sin(Δλ / 2) * Math.sin(Δλ / 2)
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

    return R * c
  }

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Battery tracking state
  const batteryLevel = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    let detach: (() => void) | null = null
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      try {
        // @ts-ignore
        navigator.getBattery().then((battery: any) => {
          if (cancelled) return
          const updateBattery = () => {
            const level = Math.round(battery.level * 100)
            batteryLevel.current = level
            // Tell Command once per browser session when a sharing officer's
            // phone is about to die, so they know the dot may go dark. The
            // session is only marked once the RPC succeeds, so a failed send
            // is retried on the next battery or tracking change.
            if (
              level < BATTERY_CRITICAL_PERCENT &&
              !battery.charging &&
              isTrackingRef.current &&
              isLocationSharingEnabled() &&
              !batteryAlertSentRef.current &&
              !batteryAlertInFlightRef.current &&
              !hasSentBatteryAlertThisSession()
            ) {
              batteryAlertInFlightRef.current = true
              void sendAdminAlert('BATTERY_CRITICAL').then(sent => {
                batteryAlertInFlightRef.current = false
                if (sent) {
                  batteryAlertSentRef.current = true
                  markBatteryAlertSent()
                }
              })
            }
          }

          updateBattery()
          batteryCheckRef.current = updateBattery
          // chargingchange covers unplugging the charger while already low.
          battery.addEventListener('levelchange', updateBattery)
          battery.addEventListener('chargingchange', updateBattery)
          detach = () => {
            battery.removeEventListener('levelchange', updateBattery)
            battery.removeEventListener('chargingchange', updateBattery)
            batteryCheckRef.current = null
          }
        }).catch(() => { /* Battery status unavailable */ })
      } catch (e) {
        console.warn('Battery status not supported')
      }
    }
    return () => {
      cancelled = true
      detach?.()
    }
  }, [])

  // A phone already below the threshold when tracking starts is reported
  // straight away, not only after the battery drops another percent.
  useEffect(() => {
    if (isTracking) batteryCheckRef.current?.()
  }, [isTracking])

  useEffect(() => {
    if (!isClient) return
    const canShare = createLocationSharingGuard()
    const geo = navigator.geolocation
    if (!geo) return
    let disposed = false
    let generation = 0
    let watch: number | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let permission: PermissionStatus | undefined
    let lastActivity = Date.now()
    let failures = 0
    let waitingForTap = false
    const active = () => !disposed && canShare()
    const clear = () => {
      generation++
      if (retry !== null) clearTimeout(retry)
      retry = null
      if (watch !== null) { try { geo.clearWatch(watch) } catch { /* already gone */ } }
      watch = null
    }
    const publish = (userId: string, position: GeolocationPosition) => {
      let speed = position.coords.speed
      const currentTimestamp = position.timestamp || Date.now()

      if (speed === null && lastPositionRef.current) {
        const dist = getDistanceMeters(
          lastPositionRef.current.latitude,
          lastPositionRef.current.longitude,
          position.coords.latitude,
          position.coords.longitude
        )
        const timeDiff = (currentTimestamp - lastPositionRef.current.timestamp) / 1000

        if (timeDiff > 0) {
          speed = dist / timeDiff
        }
      }

      lastPositionRef.current = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        timestamp: currentTimestamp
      }

      publishLocation(userId, {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        altitude: position.coords.altitude ?? null,
        heading: position.coords.heading ?? null,
        speed: speed ?? 0,
        batteryLevel: batteryLevel.current
      })
    }

    // A watch id only confirms registration. A fresh fix and an upload
    // acknowledgement are separate milestones.
    const start = async (fromTap = false) => {
      if (!active() || navigator.onLine === false || document.visibilityState === 'hidden') return
      clear()
      setIsTracking(false)
      lastPositionRef.current = null
      const run = generation
      const current = () => active() && run === generation
      lastActivity = Date.now()
      waitingForTap = false
      setNeedsTap(false)
      setConfirmed(false)
      const fail = (denied: boolean) => {
        if (!current()) return
        clear()
        const wasTracking = isTrackingRef.current
        isTrackingRef.current = false
        setIsTracking(false)
        setConfirmed(false)
        if (wasTracking && hasEverTrackedRef.current) {
          void sendAdminAlert('LOCATION_LOSS')
          playAlert('location_lost')
          toast.error('Location lost. Check location settings and signal.')
        }
        if (denied) {
          waitingForTap = true
          setNeedsTap(true)
          return
        }
        retry = setTimeout(() => void start(), Math.min(60000, 5000 * 2 ** failures++))
      }
      try {
        // Begin inside the button gesture, before any await. Safari can
        // continue to report "prompt" even after the officer tapped Allow.
        const getFix = () => new Promise<GeolocationPosition | null>((resolve, reject) =>
          geo.getCurrentPosition(resolve, e => e.code === 1 ? reject(e) : resolve(null),
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 5000 }))
        const gesture = fromTap ? await getFix() : null
        if (!current()) return
        const { createClient } = await import('@/lib/supabase/client')
        const { data: { user } } = await createClient().auth.getUser()
        if (!current()) return
        if (!user) { fail(false); return }
        const accept = (position: GeolocationPosition) => {
          if (!current()) return
          if (Date.now() - position.timestamp > 60_000) return
          if (lastPositionRef.current && position.timestamp <= lastPositionRef.current.timestamp) return
          lastActivity = Date.now()
          failures = 0
          isTrackingRef.current = true
          hasEverTrackedRef.current = true
          setIsTracking(true)
          setHasEverTracked(true)
          publish(user.id, position)
        }
        if (gesture) accept(gesture)
        // Start the high accuracy watch immediately, even indoors.
        watch = geo.watchPosition(accept, error => fail(error.code === 1),
          { enableHighAccuracy: true, timeout: 30000, maximumAge: 5000 })
        if (!fromTap) {
          const first = await getFix()
          if (first) accept(first)
        }
      } catch (error) {
        fail((error as GeolocationPositionError)?.code === 1)
      }
    }
    resumeRef.current = () => void start(true)
    const resume = () => {
      if (document.visibilityState === 'hidden') { clear(); setConfirmed(false); return }
      void start()
    }
    const changed = () => {
      if (permission?.state === 'granted') resume()
      else if (active()) {
        clear()
        waitingForTap = true
        setNeedsTap(true)
        setConfirmed(false)
        setIsTracking(false)
      }
    }
    if (navigator.permissions?.query) {
      void navigator.permissions.query({ name: 'geolocation' }).then(status => {
        if (!active()) return
        permission = status
        status.addEventListener('change', changed)
      }).catch(() => {})
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume() }
    const focus = () => { if (waitingForTap || Date.now() - lastActivity > 15000) resume() }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('focus', focus)
    window.addEventListener('pageshow', restore)
    window.addEventListener('tcnp-location-ready', resume)
    // A silent watch can survive an OS interruption without producing errors.
    const check = window.setInterval(() => {
      if (!waitingForTap && retry === null && Date.now() - lastActivity >= 90000) void start()
    }, 10000)
    void start()
    return () => {
      disposed = true
      clear()
      resumeRef.current = null
      window.clearInterval(check)
      permission?.removeEventListener('change', changed)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('focus', focus)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('tcnp-location-ready', resume)
    }
  }, [isClient])

  if (isClient && !navigator.geolocation) {
    return <div role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">Location is unavailable in this browser.</div>
  }

  if (needsTap) {
    return (
      <div className="pointer-events-none flex justify-center sm:justify-end">
        <button
          type="button"
          onClick={() => resumeRef.current?.()}
          className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-full bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-lg"
        >
          <span className="inline-flex h-2 w-2 rounded-full bg-white animate-pulse" />
          Allow location in Settings, then tap to retry
        </button>
      </div>
    )
  }

  if (pocketMode) {
    return <PocketModeScreen lastSentAt={lastSentAt} screenHeld={screenHeld} onExit={() => setPocketMode(false)} />
  }

  if (!confirmed || !isTracking) {
    return <button type="button" onClick={() => resumeRef.current?.()} className="pointer-events-auto rounded-full bg-amber-100 px-3 py-2 text-sm text-amber-950">
      {isTracking ? 'Waiting for upload' : 'Waiting for location'} - Tap to retry
    </button>
  }

  const showBanner = isTracking && !bannerDismissed

  if (!showBanner) return null

  return (
    <div className="pointer-events-none flex justify-center sm:justify-end">
      <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-emerald-600 px-3 py-2 text-xs text-white shadow-lg sm:text-sm whitespace-nowrap large-text:max-sm:max-w-full large-text:max-sm:rounded-2xl large-text:max-sm:whitespace-normal [&>button]:shrink-0 [&>button]:whitespace-nowrap">
        <span className="inline-flex h-2 w-2 rounded-full bg-emerald-300 animate-pulse" />
        <span>Live location sharing is active.</span>
        <button
          type="button"
          onClick={() => { keepAwakeRef.current?.enable(); setPocketMode(true) }}
          className="ml-1 rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold text-white hover:bg-white/30"
        >
          Pocket mode
        </button>
        <button
          type="button"
          onClick={() => setBannerDismissed(true)}
          className="ml-1 text-xs font-medium text-emerald-100 hover:text-white"
        >
          Hide
        </button>
      </div>
    </div>
  )
}
