'use client'

import { useEffect, useState, useCallback, useRef, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { AlertTriangle, X, ShieldAlert, Volume2, VolumeX } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { cn, isAdmin } from '@/lib/utils'
import { audioManager } from '@/lib/audio/AudioManager'
import { toast } from 'sonner'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { acknowledgeEmergency, fetchEmergencyStatus, receiptTime } from '@/lib/journey-report'
import { alertsMutedForMe } from '@/lib/platform-controls'

interface BrokenArrowEvent {
  journeyId: string
  papaName: string
  /** Duty officer(s) on the journey, lead first. */
  doName: string
  cheetahCallSign: string
  timestamp: string
  /** Command's acknowledgement, once someone has given it. */
  acknowledgedAt?: string | null
  acknowledgedBy?: string | null
}

export function BrokenArrowAlert() {
  const supabase = createClient()
  const [alert, setAlert] = useState<BrokenArrowEvent | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [acknowledging, setAcknowledging] = useState(false)
  const { data: currentUser } = useCurrentUser()
  // Command acknowledges for the record; everyone else only closes the alarm
  // on their own screen. The server makes the final check.
  const isCommand = Boolean(currentUser && isAdmin(currentUser.role, currentUser.has_admin_access))
  // Mirror the global muted state for rendering
  const muted = useSyncExternalStore(audioManager.subscribe, audioManager.getMuted, () => false)
  // Journeys whose broken_arrow the operator has already acknowledged. Prevents
  // re-alarming when the same still-broken_arrow row is updated again (e.g. an
  // admin edits ETA, or a duplicate realtime frame arrives). Cleared when the
  // journey leaves broken_arrow, so a genuinely new incident alerts again.
  const acknowledgedRef = useRef<Set<string>>(new Set())
  const alertRef = useRef<BrokenArrowEvent | null>(null)

  const isAcknowledged = useCallback((journeyId: string) => {
    if (acknowledgedRef.current.has(journeyId)) return true
    if (typeof window !== 'undefined') {
      try {
        if (sessionStorage.getItem(`tcnp_ack_broken_arrow_${journeyId}`) === 'true') {
          acknowledgedRef.current.add(journeyId)
          return true
        }
      } catch {}
    }
    return false
  }, [])

  const markAcknowledged = useCallback((journeyId: string) => {
    acknowledgedRef.current.add(journeyId)
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem(`tcnp_ack_broken_arrow_${journeyId}`, 'true')
      } catch {}
    }
  }, [])

  const clearAcknowledgement = useCallback((journeyId: string) => {
    acknowledgedRef.current.delete(journeyId)
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem(`tcnp_ack_broken_arrow_${journeyId}`)
      } catch {}
    }
  }, [])

  const handleDismiss = useCallback(() => {
    // 1. Immediately silence any playing or pending alarm sound
    audioManager.stopAlarm()

    // 2. Mark this journey as acknowledged so future update echoes or background events never re-open it
    const currentId = alertRef.current?.journeyId || alert?.journeyId
    if (currentId) {
      markAcknowledged(currentId)
    }

    // 3. Clear component state
    setDismissed(true)
    setAlert(null)
    alertRef.current = null
  }, [alert, markAcknowledged])

  /**
   * Command's acknowledgement is recorded and the duty officer is told. The
   * alarm closes only once the server has it; if it cannot be recorded the
   * alarm stays, and the X still closes it on this screen.
   */
  const handleAcknowledge = useCallback(async () => {
    const current = alertRef.current
    if (!current || acknowledging) return
    setAcknowledging(true)
    try {
      const result = await acknowledgeEmergency(current.journeyId)
      if (result === undefined) {
        toast.warning('Alarm closed on this screen', { description: 'Acknowledgements are not recorded yet. Contact the duty officer directly.' })
      } else if (result?.duplicate) {
        toast.info(`Already acknowledged${result.acknowledgedBy ? ` by ${result.acknowledgedBy}` : ''}${result.acknowledgedAt ? ` at ${receiptTime(result.acknowledgedAt)}` : ''}`)
      } else {
        toast.success('Acknowledged', { description: 'Recorded on the incident. The duty officer can see it.' })
      }
      handleDismiss()
    } catch (error: any) {
      toast.error('Not acknowledged', { description: error?.message ? String(error.message).slice(0, 160) : 'Check your connection and try again.' })
    } finally {
      setAcknowledging(false)
    }
  }, [acknowledging, handleDismiss])

  const handleMuteToggle = useCallback(() => {
    const nowMuted = audioManager.toggleMute()
    // Only restart alarm if unmuting while an active, undismissed, unacknowledged alert is currently displayed
    if (!nowMuted && alert && !dismissed && !alert.acknowledgedAt) {
      audioManager.startAlarm()
    }
  }, [alert, dismissed])

  // Start / stop alarm loop via AudioManager
  // Once Command has acknowledged, the alarm goes quiet on every screen: the
  // emergency has an owner. The panel stays, saying who has it, until closed.
  const acknowledgedAt = alert?.acknowledgedAt ?? null
  useEffect(() => {
    if (!alert || dismissed || acknowledgedAt) {
      audioManager.stopAlarm()
      return
    }
    audioManager.startAlarm()
    audioManager.vibrateEmergency()
    return () => {
      audioManager.stopAlarm()
    }
  }, [alert, dismissed, acknowledgedAt])

  // Safety net on unmount: ensure alarm sound is unconditionally killed
  useEffect(() => {
    return () => {
      audioManager.stopAlarm()
    }
  }, [])

  // Realtime listener: watch for broken_arrow status changes
  useEffect(() => {
    const channel = supabase
      .channel('broken-arrow-monitor')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'journeys' },
        async (payload) => {
          const updated = payload.new as any
          if (!updated?.id) return

          if (updated.status !== 'broken_arrow') {
            // Journey resumed or cleared — forget prior acknowledgement so a
            // future broken_arrow on this journey raises a fresh alarm.
            clearAcknowledgement(updated.id)
            if (alertRef.current?.journeyId === updated.id) {
              audioManager.stopAlarm()
              setDismissed(true)
              setAlert(null)
              alertRef.current = null
            }
            return
          }

          // Already acknowledged this incident — don't re-open or re-sound it.
          if (isAcknowledged(updated.id)) return

          // Already on screen: this update is something else changing on the
          // journey, usually Command acknowledging. Show that; do not restart
          // the alarm or undo a mute.
          if (alertRef.current?.journeyId === updated.id) {
            try {
              const emergency = await fetchEmergencyStatus(updated.id)
              const showing = alertRef.current
              if (emergency?.acknowledgedAt && showing && showing.journeyId === updated.id) {
                const next: BrokenArrowEvent = { ...showing, acknowledgedAt: emergency.acknowledgedAt, acknowledgedBy: emergency.acknowledgedBy }
                alertRef.current = next
                setAlert(next)
              }
            } catch { /* The alert stays as it is. */ }
            return
          }

          // App-wide notifications are off (Super Admin, Settings): no alarm
          // on this screen. The Super Admin and officers in a test still get it.
          if (await alertsMutedForMe()) return

          let papaName = 'Unknown Papa'
          let doName = 'Unassigned'
          let cheetahCallSign = 'Unknown Cheetah'

          // DO team (lead first), falling back to the journey's lead DO column.
          try {
            const { data: team } = await (supabase as any)
              .from('journey_duty_officers')
              .select('is_lead, status, users:user_id(full_name)')
              .eq('journey_id', updated.id)
            const names = ((team as any[]) || [])
              .filter(row => row.status !== 'rejected' && row.users?.full_name)
              .sort((a, b) => Number(b.is_lead) - Number(a.is_lead))
              .map(row => row.users.full_name as string)
            const leadId = updated.assigned_duty_officer_id || updated.assigned_do_id
            if (names.length === 0 && leadId) {
              const { data } = await (supabase as any).from('users').select('full_name').eq('id', leadId).maybeSingle()
              if (data?.full_name) names.push(data.full_name)
            }
            if (names.length) doName = [...new Set(names)].join(', ')
          } catch { /* The alert must still show without the DO name. */ }

          if (updated.papa_id) {
            const { data } = await (supabase as any)
              .from('papas')
              .select('full_name')
              .eq('id', updated.papa_id)
              .single()
            if (data?.full_name) papaName = data.full_name
          }

          if (updated.assigned_cheetah_id) {
            const { data } = await (supabase as any)
              .from('cheetahs')
              .select('call_sign')
              .eq('id', updated.assigned_cheetah_id)
              .single()
            if (data?.call_sign) cheetahCallSign = data.call_sign
          }

          // Someone at Command may already have it (this screen opened late).
          let acknowledgedAt: string | null = null
          let acknowledgedBy: string | null = null
          try {
            const emergency = await fetchEmergencyStatus(updated.id)
            acknowledgedAt = emergency?.acknowledgedAt ?? null
            acknowledgedBy = emergency?.acknowledgedBy ?? null
          } catch { /* The alert must still show. */ }

          // Critical check: Re-verify acknowledgement after async database calls!
          // If the operator acknowledged/dismissed while queries were in flight, abort now.
          if (isAcknowledged(updated.id)) return

          const newAlert: BrokenArrowEvent = {
            journeyId: updated.id,
            papaName,
            doName,
            cheetahCallSign,
            timestamp: new Date().toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            acknowledgedAt,
            acknowledgedBy,
          }

          alertRef.current = newAlert
          // Reset mute for each new incident so it always alerts
          audioManager.setMuted(false)
          setDismissed(false)
          setAlert(newAlert)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [supabase, isAcknowledged, clearAcknowledgement])

  return (
    <AnimatePresence>
      {alert && !dismissed && (
        <>
          {/* Full-screen backdrop */}
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9999] bg-red-950/80 backdrop-blur-sm"
            aria-hidden="true"
          />

          {/* Alert panel */}
          <motion.div
            key="alert"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="ba-title"
            aria-describedby="ba-desc"
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1, transition: { type: 'spring', stiffness: 350, damping: 25 } }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
          >
            <div className="relative w-full max-w-lg rounded-2xl border-4 border-red-500 bg-red-950 text-white shadow-[0_0_80px_rgba(239,68,68,0.8)] animate-pulse-slow">
              {/* Top-right: dismiss only */}
              <button
                type="button"
                onClick={handleDismiss}
                className="absolute right-3 top-3 rounded-full bg-red-800 p-1.5 hover:bg-red-700 transition-colors"
                aria-label="Close the alarm on this screen"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="p-8 text-center space-y-4">
                {/* Animated icon */}
                <div className="flex justify-center">
                  <div className="relative">
                    <ShieldAlert className="h-20 w-20 text-red-400 animate-ping absolute inset-0 opacity-75" />
                    <ShieldAlert className="h-20 w-20 text-red-300 relative" />
                  </div>
                </div>

                {/* Title */}
                <div>
                  <h2 id="ba-title" className="text-4xl font-black tracking-widest uppercase text-red-300">
                    BROKEN ARROW
                  </h2>
                  <p className="text-red-400 text-sm font-medium mt-1 tracking-wide">
                    MAJOR INCIDENT DECLARED — ALL UNITS STANDBY
                  </p>
                  {alert.acknowledgedAt && (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-red-950" role="status">
                      Command has this. Alarm silenced.
                    </p>
                  )}
                  {/* Muted indicator */}
                  {muted && !alert.acknowledgedAt && (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-red-300/70 bg-red-900/40 rounded-full px-3 py-1">
                      <VolumeX className="h-3 w-3" />
                      Sound muted — alert is still active
                    </p>
                  )}
                </div>

                {/* Details */}
                <div id="ba-desc" className="bg-red-900/60 rounded-xl p-4 space-y-2 text-left border border-red-700">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-red-400 font-medium">Papa:</span>
                    <span className="font-bold text-right">{alert.papaName}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-red-400 font-medium">DO:</span>
                    <span className="font-bold text-right">{alert.doName}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-red-400 font-medium">Cheetah:</span>
                    <span className="font-bold">{alert.cheetahCallSign}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-red-400 font-medium">Time:</span>
                    <span className="font-bold font-mono">{alert.timestamp}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm" role="status">
                    <span className="text-red-400 font-medium">Command:</span>
                    <span className="font-bold text-right">
                      {alert.acknowledgedAt
                        ? `Acknowledged ${receiptTime(alert.acknowledgedAt)}${alert.acknowledgedBy ? ` · ${alert.acknowledgedBy}` : ''}`
                        : 'Not acknowledged yet'}
                    </span>
                  </div>
                </div>

                {/* Action row: mute toggle + acknowledge */}
                <div className="flex flex-col sm:flex-row gap-2 justify-center pt-2 w-full">
                  {/* Mute / Unmute — prominent, labelled. Nothing to mute once Command has it. */}
                  {!alert.acknowledgedAt && <button
                    type="button"
                    onClick={handleMuteToggle}
                    className={cn(
                      "flex items-center justify-center gap-2 rounded-lg border-2 px-4 py-2 text-sm font-semibold transition-all",
                      muted
                        ? "border-yellow-400 bg-yellow-400/10 text-yellow-300 hover:bg-yellow-400/20"
                        : "border-red-400 bg-red-900/60 text-red-200 hover:bg-red-800"
                    )}
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    {muted ? 'Unmute Alarm' : 'Mute Alarm'}
                  </button>}

                  {/* Command acknowledges for the record; others close their own alarm. */}
                  {isCommand && !alert.acknowledgedAt ? (
                    <Button
                      type="button"
                      className="bg-white text-red-950 hover:bg-red-100 font-semibold"
                      disabled={acknowledging}
                      onClick={() => void handleAcknowledge()}
                    >
                      <AlertTriangle className="h-4 w-4 mr-2" />
                      {acknowledging ? 'Recording…' : 'Acknowledge for Command'}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      className="border-red-400 text-red-100 hover:bg-red-800 bg-transparent"
                      onClick={handleDismiss}
                    >
                      <AlertTriangle className="h-4 w-4 mr-2" />
                      Close alarm
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
