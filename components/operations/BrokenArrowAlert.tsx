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
import { acknowledgeEmergency, fetchEmergencyStatus, receiptTime, type EmergencyStatus } from '@/lib/journey-report'
import { alertsMutedForMe } from '@/lib/platform-controls'
import { alarmOnOpening, forgetClosedAlarm, readClosedAlarm, saveClosedAlarm, withinTime } from '@/lib/broken-arrow-alarm'

interface BrokenArrowEvent {
  journeyId: string
  /** The incident on record, once the server has said. */
  incidentId: string | null
  /** The journey's status_updated_at: when this Broken Arrow was declared. */
  declaredAt: string | null
  papaName: string
  /** Duty officer(s) on the journey, lead first. */
  doName: string
  cheetahCallSign: string
  timestamp: string
  /** Command's acknowledgement, once someone has given it. */
  acknowledgedAt?: string | null
  acknowledgedBy?: string | null
}

/** The parts of a journey row the alarm reads, from realtime or a query. */
interface BrokenArrowJourney {
  id: string
  status?: string | null
  is_deleted?: boolean | null
  status_updated_at: string | null
  papa_id: string | null
  assigned_cheetah_id: string | null
  assigned_duty_officer_id: string | null
  assigned_do_id: string | null
}

const JOURNEY_COLUMNS = 'id, status_updated_at, papa_id, assigned_cheetah_id, assigned_duty_officer_id, assigned_do_id'
/** How long the alarm may wait for an answer that could keep it quiet. */
const DECIDE_WITHIN_MS = 3_000
/** Checks for an emergency already under way are at least this far apart. */
const CHECK_GAP_MS = 10_000
const LOADING = 'Loading…'

/** One spelling per moment: realtime and a query may write the same time differently. */
const sameSpelling = (iso: string | null) => {
  const at = Date.parse(iso ?? '')
  return Number.isNaN(at) ? null : new Date(at).toISOString()
}

const clockTime = (iso: string | null) => {
  const at = iso ? new Date(iso) : new Date()
  return (Number.isNaN(at.getTime()) ? new Date() : at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function BrokenArrowAlert() {
  const supabase = createClient()
  // Every emergency not yet closed on this screen; the first one is shown.
  const [alerts, setAlerts] = useState<BrokenArrowEvent[]>([])
  const alertsRef = useRef<BrokenArrowEvent[]>([])
  const alert = alerts[0] ?? null
  const [acknowledging, setAcknowledging] = useState(false)
  const { data: currentUser } = useCurrentUser()
  const userIdRef = useRef<string | null>(null)
  useEffect(() => { userIdRef.current = currentUser?.id ?? null }, [currentUser?.id])
  // Command acknowledges for the record; everyone else only closes the alarm
  // on their own screen. The server makes the final check.
  const isCommand = Boolean(currentUser && isAdmin(currentUser.role, currentUser.has_admin_access))
  // Mirror the global muted state for rendering
  const muted = useSyncExternalStore(audioManager.subscribe, audioManager.getMuted, () => false)

  const updateAlerts = useCallback((change: (current: BrokenArrowEvent[]) => BrokenArrowEvent[]) => {
    alertsRef.current = change(alertsRef.current)
    setAlerts(alertsRef.current)
  }, [])

  const handleDismiss = useCallback((journeyId?: string) => {
    const closing = journeyId ? alertsRef.current.find(entry => entry.journeyId === journeyId) : alertsRef.current[0]
    if (!closing) return
    // Remembered on this device, so later changes to the same emergency never
    // re-open it. A new Broken Arrow on the journey does.
    saveClosedAlarm(closing.journeyId, { incidentId: closing.incidentId, declaredAt: closing.declaredAt, userId: userIdRef.current })
    updateAlerts(current => current.filter(entry => entry.journeyId !== closing.journeyId))
  }, [updateAlerts])

  /**
   * Command's acknowledgement is recorded and the duty officer is told. The
   * alarm closes only once the server has it; if it cannot be recorded the
   * alarm stays, and the X still closes it on this screen.
   */
  const handleAcknowledge = useCallback(async () => {
    const current = alertsRef.current[0]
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
      handleDismiss(current.journeyId)
    } catch (error: any) {
      toast.error('Not acknowledged', { description: error?.message ? String(error.message).slice(0, 160) : 'Check your connection and try again.' })
    } finally {
      setAcknowledging(false)
    }
  }, [acknowledging, handleDismiss])

  // Once Command has acknowledged, the alarm goes quiet on every screen: the
  // emergency has an owner. The panel stays, saying who has it, until closed.
  // Names filling in later must not restart the sound, so it follows only
  // which emergencies nobody has acknowledged.
  const sounding = alerts.filter(entry => !entry.acknowledgedAt).map(entry => `${entry.journeyId}:${entry.declaredAt}`).join('|')
  useEffect(() => {
    if (!sounding) {
      audioManager.stopAlarm()
      return
    }
    audioManager.startAlarm()
    audioManager.vibrateEmergency()
    return () => {
      audioManager.stopAlarm()
    }
  }, [sounding])

  const handleMuteToggle = useCallback(() => {
    const nowMuted = audioManager.toggleMute()
    // Only restart the alarm if an unacknowledged emergency is on this screen
    if (!nowMuted && sounding) audioManager.startAlarm()
  }, [sounding])

  // Safety net on unmount: ensure alarm sound is unconditionally killed
  useEffect(() => {
    return () => {
      audioManager.stopAlarm()
    }
  }, [])

  // Two ways to learn of an emergency: the live change, and a check for one
  // already under way whenever this screen may have missed the change (the app
  // was just opened, came back to the front, or reconnected).
  useEffect(() => {
    let stopped = false
    // Counts each time a journey leaves Broken Arrow, so an answer that was on
    // its way when it did cannot raise an alarm for something that is over.
    const cleared = new Map<string, number>()

    const showingFor = (journeyId: string) => alertsRef.current.find(entry => entry.journeyId === journeyId)

    const patch = (journeyId: string, declaredAt: string | null, change: Partial<BrokenArrowEvent>) => {
      if (stopped) return
      updateAlerts(current => current.map(entry =>
        entry.journeyId === journeyId && entry.declaredAt === declaredAt ? { ...entry, ...change } : entry))
    }

    const record = (emergency: EmergencyStatus) => ({
      incidentId: emergency.incidentId, acknowledgedAt: emergency.acknowledgedAt, acknowledgedBy: emergency.acknowledgedBy,
    })

    const clear = (journeyId: string) => {
      cleared.set(journeyId, (cleared.get(journeyId) ?? 0) + 1)
      forgetClosedAlarm(journeyId)
      if (showingFor(journeyId)) updateAlerts(current => current.filter(entry => entry.journeyId !== journeyId))
    }

    /** The names and the acknowledgement, each filled in as it arrives. */
    const fillIn = (journey: BrokenArrowJourney, declaredAt: string | null, emergency: EmergencyStatus | null | undefined) => {
      const db = supabase as any
      const put = (change: Partial<BrokenArrowEvent>) => patch(journey.id, declaredAt, change)

      void (async () => {
        const names: string[] = []
        try {
          // DO team (lead first), falling back to the journey's lead DO column.
          const { data: team } = await db.from('journey_duty_officers')
            .select('is_lead, status, users:user_id(full_name)').eq('journey_id', journey.id)
          names.push(...((team as any[]) || [])
            .filter(row => row.status !== 'rejected' && row.users?.full_name)
            .sort((a, b) => Number(b.is_lead) - Number(a.is_lead))
            .map(row => row.users.full_name as string))
          const leadId = journey.assigned_duty_officer_id || journey.assigned_do_id
          if (names.length === 0 && leadId) {
            const { data } = await db.from('users').select('full_name').eq('id', leadId).maybeSingle()
            if (data?.full_name) names.push(data.full_name)
          }
        } catch { /* The alert shows without the name. */ }
        put({ doName: names.length ? [...new Set(names)].join(', ') : 'Unassigned' })
      })()

      void (async () => {
        let papaName = 'Unknown Papa'
        try {
          if (journey.papa_id) {
            const { data } = await db.from('papas').select('full_name').eq('id', journey.papa_id).maybeSingle()
            if (data?.full_name) papaName = data.full_name
          }
        } catch { /* The alert shows without the name. */ }
        put({ papaName })
      })()

      void (async () => {
        let cheetahCallSign = 'Unknown Cheetah'
        try {
          if (journey.assigned_cheetah_id) {
            const { data } = await db.from('cheetahs').select('call_sign').eq('id', journey.assigned_cheetah_id).maybeSingle()
            if (data?.call_sign) cheetahCallSign = data.call_sign
          }
        } catch { /* The alert shows without the call sign. */ }
        put({ cheetahCallSign })
      })()

      // Someone at Command may already have it.
      if (!emergency) {
        fetchEmergencyStatus(journey.id).then(found => { if (found) put(record(found)) }).catch(() => { /* It stays unacknowledged. */ })
      }
    }

    const raise = async (journey: BrokenArrowJourney, onOpening: boolean) => {
      const id = journey.id
      const declaredAt = sameSpelling(journey.status_updated_at)
      const round = cleared.get(id) ?? 0
      const showing = showingFor(id)

      // Already on screen, and this is something else changing on the journey,
      // usually Command acknowledging. Show that; do not restart the alarm or
      // undo a mute.
      if (showing && showing.declaredAt === declaredAt) {
        try {
          const emergency = await fetchEmergencyStatus(id)
          if (emergency) patch(id, declaredAt, record(emergency))
        } catch { /* The alert stays as it is. */ }
        return
      }

      // Closed on this device, and nothing has been declared since.
      const closed = readClosedAlarm(id, userIdRef.current)
      if (closed && closed.declaredAt === declaredAt) return

      // Declared again, or found on opening: is it one this device already
      // showed, or one Command already has? No answer in time counts as no.
      let emergency: EmergencyStatus | null | undefined
      if (onOpening || showing || closed) {
        emergency = await withinTime(fetchEmergencyStatus(id), DECIDE_WITHIN_MS, undefined)
        if (stopped || (cleared.get(id) ?? 0) !== round) return
        if (emergency && showing && showing.incidentId === emergency.incidentId) {
          patch(id, showing.declaredAt, { ...record(emergency), declaredAt })
          return
        }
        if (emergency && closed && closed.incidentId === emergency.incidentId) {
          saveClosedAlarm(id, { ...closed, declaredAt })
          return
        }
        if (onOpening && !alarmOnOpening(emergency, declaredAt)) return
      }

      // App-wide notifications are off (Super Admin, Settings): no alarm on
      // this screen. The Super Admin and officers in a test still get it.
      if (await withinTime(alertsMutedForMe(), DECIDE_WITHIN_MS, false)) return
      if (stopped || (cleared.get(id) ?? 0) !== round) return
      if (showingFor(id)?.declaredAt === declaredAt) return
      // Closed on this device while the answers were on their way.
      const closedSince = readClosedAlarm(id, userIdRef.current)
      if (closedSince && closedSince.declaredAt === declaredAt) return

      // Reset mute for each new incident so it always alerts
      audioManager.setMuted(false)
      // Shown and sounding at once; the names follow.
      const event: BrokenArrowEvent = {
        journeyId: id, incidentId: null, declaredAt,
        papaName: LOADING, doName: LOADING, cheetahCallSign: LOADING, timestamp: clockTime(declaredAt),
        acknowledgedAt: null, acknowledgedBy: null, ...(emergency ? record(emergency) : {}),
      }
      updateAlerts(current => [...current.filter(entry => entry.journeyId !== id), event])
      fillIn(journey, declaredAt, emergency)
    }

    // ── Emergencies already under way ──────────────────────────────────────
    let timer: ReturnType<typeof setTimeout> | null = null
    let dueAt = 0
    let lastCheckAt = 0
    let failures = 0

    const check = async () => {
      timer = null
      lastCheckAt = Date.now()
      const rounds = new Map(cleared)
      const before = alertsRef.current
      const { data, error } = await (supabase as any).from('journeys').select(JOURNEY_COLUMNS)
        .eq('status', 'broken_arrow').or('is_deleted.is.null,is_deleted.eq.false')
        .order('status_updated_at', { ascending: false }).limit(10)
        .then((result: any) => result, (failure: unknown) => ({ data: null, error: failure }))
      if (stopped) return
      if (error || !data) {
        // A weak signal on opening is exactly when this matters: try again.
        failures += 1
        checkSoon(Math.min(CHECK_GAP_MS * 2 ** (failures - 1), 60_000))
        return
      }
      failures = 0
      const journeys = data as BrokenArrowJourney[]
      // Resumed while this screen was not listening: take the alarm down.
      if (journeys.length < 10) {
        for (const entry of before) {
          const still = showingFor(entry.journeyId)
          if (still && still.declaredAt === entry.declaredAt && !journeys.some(journey => journey.id === entry.journeyId)) clear(entry.journeyId)
        }
      }
      for (const journey of journeys) {
        if ((cleared.get(journey.id) ?? 0) === (rounds.get(journey.id) ?? 0)) void raise(journey, true)
      }
    }

    const checkSoon = (delay: number) => {
      if (stopped) return
      const at = Math.max(Date.now() + delay, lastCheckAt ? lastCheckAt + CHECK_GAP_MS : 0)
      if (timer) {
        if (at >= dueAt) return
        clearTimeout(timer)
      }
      dueAt = at
      timer = setTimeout(() => void check(), Math.max(0, at - Date.now()))
    }

    // Normally the check waits for the live connection, so nothing falls
    // between the two. It does not wait long for it.
    checkSoon(DECIDE_WITHIN_MS)
    let connectedBefore = false
    const onVisible = () => { if (document.visibilityState === 'visible') checkSoon(0) }
    const onOnline = () => checkSoon(0)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)

    const channel = supabase
      .channel('broken-arrow-monitor')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'journeys' },
        (payload) => {
          const updated = payload.new as BrokenArrowJourney
          if (!updated?.id) return
          // Journey resumed, ended or removed: a future Broken Arrow on it
          // raises a fresh alarm.
          if (updated.status !== 'broken_arrow' || updated.is_deleted) clear(updated.id)
          else void raise(updated, false)
        }
      )
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        // After an outage every phone reconnects at once: spread the checks.
        checkSoon(connectedBefore ? Math.random() * 2_000 : 0)
        connectedBefore = true
      })

    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      supabase.removeChannel(channel)
    }
  }, [supabase, updateAlerts])

  return (
    <AnimatePresence>
      {alert && (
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
                onClick={() => handleDismiss()}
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

                {/* One panel at a time, so nobody acknowledges the wrong one. */}
                {alerts.length > 1 && (
                  <p className="rounded-lg border border-red-400 bg-red-900 px-3 py-2 text-sm font-semibold" role="status">
                    {alerts.length - 1} more {alerts.length === 2 ? 'emergency' : 'emergencies'}: {alerts.slice(1).map(other => other.papaName).join(', ')}. Shown when you close this one.
                  </p>
                )}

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
                      onClick={() => handleDismiss()}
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
