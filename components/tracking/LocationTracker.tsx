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
  const [permissionRequested, setPermissionRequested] = useState(false)
  const [hasEverTracked, setHasEverTracked] = useState(false) // NEW: Track if we've successfully tracked before
  // iPhone: sharing is on but location must be re-allowed from a tap. Shown as
  // a visible button so the officer knows the map is not receiving them.
  const [needsTap, setNeedsTap] = useState(false)
  // Pocket mode: a dark, touch-proof screen that keeps TCNP in front.
  const [pocketMode, setPocketMode] = useState(false)
  const [lastSentAt, setLastSentAt] = useState<number | null>(null)
  const [screenHeld, setScreenHeld] = useState(false)
  const keepAwakeRef = useRef<KeepAwake | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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
    const sent = () => setLastSentAt(Date.now())
    window.addEventListener('tcnp-location-sent', sent)
    return () => window.removeEventListener('tcnp-location-sent', sent)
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
      if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current)
      if (watchIdRef.current !== null) {
        try {
          navigator.geolocation.clearWatch(watchIdRef.current)
        } catch (e) {
          // Ignore cleanup errors
        }
      }
    }
  }, [])

  // Battery tracking state
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null)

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
            setBatteryLevel(level)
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

  // The switch requests permission within the tap gesture. Also restart when
  // that request finishes on Safari versions without a Permissions API event.
  useEffect(() => {
    const ready = () => { if (isLocationSharingEnabled()) setPermissionRequested(false) }
    window.addEventListener('tcnp-location-ready', ready)
    return () => window.removeEventListener('tcnp-location-ready', ready)
  }, [])

  // iOS Safari suspends geolocation watches while the app is in the background
  // and doesn't always resume them. Restart the watch when the officer returns.
  useEffect(() => {
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
      if (!isLocationSharingEnabled() || !hiddenAt || Date.now() - hiddenAt < 15000) return
      hiddenAt = 0
      if (watchIdRef.current !== null) {
        try { navigator.geolocation.clearWatch(watchIdRef.current) } catch { /* already gone */ }
        watchIdRef.current = null
      }
      setPermissionRequested(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // Permissions API Listener for robustness (silent - no alerts on permission changes)
  useEffect(() => {
    let cancelled = false
    let permission: PermissionStatus | null = null
    const handleChange = () => {
      if (cancelled || !isLocationSharingEnabled()) return
      if (permission?.state === 'granted') setPermissionRequested(false)
      else if (permission?.state === 'denied') setIsTracking(false)
    }
    if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
      navigator.permissions.query({ name: 'geolocation' }).then((permissionStatus) => {
        if (cancelled) return
        permission = permissionStatus
        permission.addEventListener('change', handleChange)
      }).catch(() => { /* Permissions API is unavailable on some browsers. */ })
    }
    return () => {
      cancelled = true
      permission?.removeEventListener('change', handleChange)
    }
  }, [])

  // Start tracking with permission request - IMMEDIATE, NO DELAY
  useEffect(() => {
    if (!isClient) return
    if (permissionRequested) return

    const startTracking = async () => {
      setPermissionRequested(true)

      try {
        if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
          console.log('📍 Geolocation not available on this device')
          return
        }

        const canShare = createLocationSharingGuard()
        const isActive = () => mountedRef.current && canShare()
        if (!isActive()) return

        const { createClient } = await import('@/lib/supabase/client')
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user || !isActive()) return

        // iOS: never auto-fire the native prompt without a user gesture.
        // If permission hasn't been decided yet, wait — the profile switch
        // provides the gesture, and the permission-change listener
        // above restarts this effect once granted.
        const isIOSDevice = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
        if (isIOSDevice && 'permissions' in navigator) {
          try {
            const status = await (navigator as any).permissions.query({ name: 'geolocation' })
            if (status.state === 'prompt') {
              // Safari often reports "prompt" again after a reload even though the
              // officer opted in. Ask on their next tap (a real gesture) rather
              // than waiting for them to find the profile switch again.
              console.log('📍 iOS: will request location on the next tap')
              setNeedsTap(true)
              const onGesture = () => {
                window.removeEventListener('touchend', onGesture)
                window.removeEventListener('click', onGesture)
                setNeedsTap(false)
                if (isActive()) setPermissionRequested(false)
              }
              window.addEventListener('touchend', onGesture, { once: true, passive: true })
              window.addEventListener('click', onGesture, { once: true })
              return
            }
            if (status.state === 'denied') return
          } catch {
            // Permissions API unavailable — proceed; worst case iOS shows the prompt
          }
        }

        if (!isActive()) return

        // Function to update location in database
        const updateLocation = async (position: GeolocationPosition) => {
          if (!isActive()) return

          try {
            let currentBattery = batteryLevel
            if (currentBattery === null && 'getBattery' in navigator) {
              try {
                // @ts-ignore
                const batt = await navigator.getBattery()
                currentBattery = Math.round(batt.level * 100)
                setBatteryLevel(currentBattery)
              } catch (e) { }
            }

            if (!isActive()) return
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

            publishLocation(user.id, {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              accuracy: position.coords.accuracy,
              altitude: position.coords.altitude ?? null,
              heading: position.coords.heading ?? null,
              speed: speed ?? 0,
              batteryLevel: currentBattery
            })
          } catch (e) {
            console.warn('📍 Location DB update failed (non-fatal):', e)
          }
        }

        console.log('📍 Requesting location permission (Native Trigger)...')

        try {
          // Silent retry - only for background recovery
          const silentRetry = () => {
            if (!isActive()) return
            console.log('📍 Silent background retry...')
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                if (!isActive()) return
                setIsTracking(true)
                setHasEverTracked(true)
                updateLocation(pos)
              },
              (err) => {
                console.warn('Silent retry failed:', err)
                // Silent - no alert, will try again later via permission change
              },
              { enableHighAccuracy: true, timeout: 10000 }
            )
          }

          // Initial fix. Older iPhones often can't get a high-accuracy fix
          // within 10s indoors; fall back to a coarse fix, and if that also
          // times out still start the watch below — it delivers once GPS locks.
          const getFix = (highAccuracy: boolean, timeout: number) => new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(
              resolve,
              reject,
              { enableHighAccuracy: highAccuracy, timeout, maximumAge: highAccuracy ? 0 : 60000 }
            )
          })
          let position: GeolocationPosition | null = null
          try {
            position = await getFix(true, 10000)
          } catch (firstError: any) {
            if (firstError?.code === 1) throw firstError // PERMISSION_DENIED
            if (!isActive()) return
            try {
              position = await getFix(false, 20000)
            } catch (secondError: any) {
              if (secondError?.code === 1) throw secondError
              console.warn('📍 No initial fix yet; continuing with the watch')
            }
          }

          if (!isActive()) return

          if (position) {
            console.log('📍 Initial location obtained, starting continuous tracking')
            setHasEverTracked(true)
            await updateLocation(position)
            if (!isActive()) return
          }

          if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current)

          watchIdRef.current = navigator.geolocation.watchPosition(
            async (pos) => {
              if (isActive()) {
                if (!isTrackingRef.current) {
                  isTrackingRef.current = true
                  setIsTracking(true)
                  console.log('📍 Tracking recovered via watch.')
                }
                await updateLocation(pos)
              }
            },
            (error) => {
              if (!isActive()) return
              console.warn('📍 Watch position error:', error.message)
              const wasTracking = isTrackingRef.current
              isTrackingRef.current = false
              setIsTracking(false)

              // ONLY alert if we were already tracking (not initial setup)
              if (wasTracking && hasEverTrackedRef.current) {
                sendAdminAlert('LOCATION_LOSS')
                playAlert('location_lost')
                toast.error('Location Access Lost! Please check settings.')
              }

              // Silent retry for recovery
              if (error.code === error.PERMISSION_DENIED || error.code === error.POSITION_UNAVAILABLE) {
                if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current)
                retryTimerRef.current = setTimeout(silentRetry, 5000)
              }
            },
            // A few seconds of cached position keeps older iPhones from timing
            // out between fixes without making the map noticeably stale.
            { enableHighAccuracy: true, timeout: 30000, maximumAge: 5000 }
          )

          setIsTracking(true)

        } catch (error: any) {
          if (!isActive()) return
          console.warn('📍 Initial Location Permission Failed:', error)
          // NO ALERT on initial failure - user hasn't granted permission yet
          // Just show a silent toast
          toast('Location permission needed for tracking', {
            description: 'Please enable location access to use live tracking features.',
            duration: 5000
          })
        }
      } catch (error) {
        console.warn('📍 Location tracking setup failed:', error)
      }
    }

    startTracking()
  }, [isClient, permissionRequested])

  if (needsTap) {
    return (
      <div className="pointer-events-none flex justify-center sm:justify-end">
        <button
          type="button"
          onClick={() => { setNeedsTap(false); setPermissionRequested(false) }}
          className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-full bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-lg"
        >
          <span className="inline-flex h-2 w-2 rounded-full bg-white animate-pulse" />
          Tap to resume sharing your location
        </button>
      </div>
    )
  }

  if (pocketMode) {
    return <PocketModeScreen lastSentAt={lastSentAt} screenHeld={screenHeld} onExit={() => setPocketMode(false)} />
  }

  // Only show banner if tracking is active and not dismissed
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
