'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { AlertTriangle, MapPin, Phone, X, ShieldAlert, Volume2, VolumeX } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { isAdmin } from '@/lib/utils'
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
  /** The number to call: the lead duty officer's, or the first on the team who has one. */
  doPhone?: string | null
  cheetahCallSign: string
  timestamp: string
  /** Command's acknowledgement, once someone has given it. */
  acknowledgedAt?: string | null
  acknowledgedBy?: string | null
  /** Silenced on this screen. Kept with the emergency, so the next one sounds. */
  muted?: boolean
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
/** Most screens are not the sender's, so the siren waits only this long to find out. */
const SENDER_WITHIN_MS = 1_000
/** Checks for an emergency already under way are at least this far apart. */
const CHECK_GAP_MS = 10_000
const LOADING = 'Loading…'
/** A Broken Arrow report recorded this long before the current one belongs to an earlier emergency. */
const SAME_REPORT_MS = 5 * 60_000
const FOCUSABLE = 'a[href], button:not([disabled])'
const SECONDARY_ACTION = 'flex min-h-11 items-center justify-center gap-2 rounded-lg border-2 border-red-400 bg-red-900/60 px-4 py-2 text-sm font-semibold text-red-100 transition-colors hover:bg-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white'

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
  const panelRef = useRef<HTMLDivElement>(null)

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
  // which emergencies nobody has acknowledged or muted here.
  const sounding = alerts.filter(entry => !entry.acknowledgedAt && !entry.muted).map(entry => `${entry.journeyId}:${entry.declaredAt}`).join('|')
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

  // Silences what is on this screen now. App sounds in Settings is left alone,
  // and an emergency declared later sounds.
  const waiting = alerts.some(entry => !entry.acknowledgedAt)
  const muted = waiting && !sounding
  const handleMuteToggle = useCallback(() => {
    updateAlerts(current => current.map(entry => ({ ...entry, muted: Boolean(sounding) })))
  }, [sounding, updateAlerts])

  // The alarm covers the whole screen, so the keyboard and a screen reader must
  // be in it, not on the page behind. Focus goes back when it closes.
  const isOpen = Boolean(alert)
  useEffect(() => {
    if (!isOpen) return
    const before = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current
      if (!panel) return
      if (event.key === 'Escape') {
        // Also what the phone app's Back button sends. An alarm is answered or
        // closed on purpose, never by a stray key, and nothing behind it closes.
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key !== 'Tab') return
      event.stopPropagation()
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
      const at = items.indexOf(document.activeElement as HTMLElement)
      if (event.shiftKey ? at <= 0 : at === -1 || at === items.length - 1) {
        event.preventDefault()
        items[event.shiftKey ? items.length - 1 : 0]?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      before?.focus?.()
    }
  }, [isOpen])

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
    // Emergencies this officer sent. Each later change to the journey would
    // otherwise ask again and, on a slow line, sound the siren again.
    const sentHere = new Set<string>()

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
        let doPhone: string | null = null
        try {
          // DO team (lead first), falling back to the journey's lead DO column.
          const { data: team } = await db.from('journey_duty_officers')
            .select('is_lead, status, users:user_id(full_name, phone)').eq('journey_id', journey.id)
          const onDuty = ((team as any[]) || [])
            .filter(row => row.status !== 'rejected' && row.users?.full_name)
            .sort((a, b) => Number(b.is_lead) - Number(a.is_lead))
          names.push(...onDuty.map(row => row.users.full_name as string))
          doPhone = onDuty.find(row => row.users.phone)?.users.phone ?? null
          const leadId = journey.assigned_duty_officer_id || journey.assigned_do_id
          if (names.length === 0 && leadId) {
            const { data } = await db.from('users').select('full_name, phone').eq('id', leadId).maybeSingle()
            if (data?.full_name) names.push(data.full_name)
            doPhone = data?.phone ?? null
          }
        } catch { /* The alert shows without the name. */ }
        put({ doName: names.length ? [...new Set(names)].join(', ') : 'Unassigned', doPhone })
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

    /**
     * Did this officer send it? The siren and a panel over the controls are the
     * last things an officer in distress needs, and the server leaves the
     * sender out of its own alerts too. Only the sender: the rest of the duty
     * team is alerted. If the answer fails the alarm sounds; if it comes late the
     * alarm sounds until it does.
     */
    const sentByMe = async (journeyId: string, declaredAt: string | null) => {
      const me = userIdRef.current
      if (!me) return false
      const { data } = await (supabase as any).from('journey_events').select('triggered_by, created_at')
        .eq('journey_id', journeyId).eq('event_type', 'Broken Arrow')
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (data?.triggered_by !== me) return false
      const age = Date.parse(declaredAt ?? '') - Date.parse(data.created_at)
      return Number.isNaN(age) || age < SAME_REPORT_MS
    }

    const raise = async (journey: BrokenArrowJourney, onOpening: boolean) => {
      const id = journey.id
      const declaredAt = sameSpelling(journey.status_updated_at)
      const round = cleared.get(id) ?? 0
      const showing = showingFor(id)
      if (sentHere.has(`${id}:${declaredAt}`)) return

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
      const mine = sentByMe(id, declaredAt).catch(() => false)
      void mine.then(yes => {
        if (!yes || stopped) return
        sentHere.add(`${id}:${declaredAt}`)
        // The answer came after the alarm went up: take it down.
        if (showingFor(id)?.declaredAt === declaredAt) updateAlerts(current => current.filter(entry => entry.journeyId !== id))
      })
      const mineInTime = withinTime(mine, SENDER_WITHIN_MS, false)
      if (await withinTime(alertsMutedForMe(), DECIDE_WITHIN_MS, false)) return
      await mineInTime
      if (sentHere.has(`${id}:${declaredAt}`)) return
      if (stopped || (cleared.get(id) ?? 0) !== round) return
      if (showingFor(id)?.declaredAt === declaredAt) return
      // Closed on this device while the answers were on their way.
      const closedSince = readClosedAlarm(id, userIdRef.current)
      if (closedSince && closedSince.declaredAt === declaredAt) return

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

          {/* Alert panel. It scrolls: on a small phone, with large text or two
              emergencies, it is taller than the screen, and its buttons must
              always be reachable. */}
          <motion.div
            key="alert"
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1, transition: { type: 'spring', stiffness: 350, damping: 25 } }}
            exit={{ scale: 0.9, opacity: 0 }}
            // pointer-events-auto: an open list or menu switches touches off for the
            // rest of the page, and that took the alarm's buttons with it.
            className="pointer-events-auto fixed inset-0 z-[10000] overflow-y-auto overscroll-contain"
            // The phone app's Back button looks for this mark (OPEN_OVERLAY in
            // lib/native-shell.ts, which knows dialogs but not alert dialogs).
            // Without it Back changed the page behind a sounding alarm.
            data-radix-popper-content-wrapper=""
          >
            <div className="flex min-h-full items-center justify-center px-4 pb-[calc(1rem+var(--safe-bottom))] pt-[calc(1rem+var(--safe-top))]">
            <div
              ref={panelRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="ba-title"
              aria-describedby="ba-desc"
              tabIndex={-1}
              className="relative max-h-none w-full max-w-lg rounded-2xl border-4 border-red-500 bg-red-950 text-white shadow-[0_0_80px_rgba(239,68,68,0.8)] outline-none animate-pulse-slow"
            >
              <div className="space-y-4 p-4 text-center sm:p-8">
                {/* Animated icon */}
                <div className="flex justify-center">
                  <div className="relative">
                    <ShieldAlert aria-hidden="true" className="absolute inset-0 h-12 w-12 animate-ping text-red-400 opacity-75 motion-reduce:animate-none sm:h-20 sm:w-20" />
                    <ShieldAlert aria-hidden="true" className="relative h-12 w-12 text-red-300 sm:h-20 sm:w-20" />
                  </div>
                </div>

                {/* Title */}
                <div>
                  <h2 id="ba-title" className="text-2xl font-black uppercase tracking-widest text-red-300 sm:text-4xl">
                    BROKEN ARROW
                  </h2>
                  <p className="mt-1 text-sm font-medium tracking-wide text-red-300">
                    MAJOR INCIDENT DECLARED — ALL UNITS STANDBY
                  </p>
                  {alert.acknowledgedAt && (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-red-950" role="status">
                      Command has this. Alarm silenced.
                    </p>
                  )}
                  {/* Muted indicator */}
                  {muted && (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-red-900/40 px-3 py-1 text-xs text-red-300" role="status">
                      <VolumeX className="h-3 w-3" aria-hidden="true" />
                      Sound muted. The emergency is still active.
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
                <div id="ba-desc" className="space-y-2 rounded-xl border border-red-700 bg-red-900/60 p-3 text-left sm:p-4">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="font-medium text-red-300">Papa:</span>
                    <span className="min-w-0 break-words text-right font-bold">{alert.papaName}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="font-medium text-red-300">DO:</span>
                    <span className="min-w-0 break-words text-right font-bold">{alert.doName}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="font-medium text-red-300">Cheetah:</span>
                    <span className="min-w-0 break-words text-right font-bold">{alert.cheetahCallSign}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="font-medium text-red-300">Time:</span>
                    <span className="font-mono font-bold">{alert.timestamp}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-sm" role="status">
                    <span className="font-medium text-red-300">Command:</span>
                    <span className="text-right font-bold">
                      {alert.acknowledgedAt
                        ? `Acknowledged ${receiptTime(alert.acknowledgedAt)}${alert.acknowledgedBy ? ` · ${alert.acknowledgedBy}` : ''}`
                        : 'Not acknowledged yet'}
                    </span>
                  </div>
                </div>

                {/* What to do, most useful first; muting comes after. */}
                <div className="flex w-full flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap sm:justify-center">
                  {/* Command acknowledges for the record; others close their own alarm. */}
                  {isCommand && !alert.acknowledgedAt && (
                    <Button
                      type="button"
                      className="h-auto min-h-11 bg-white font-semibold text-red-950 hover:bg-red-100"
                      disabled={acknowledging}
                      onClick={() => void handleAcknowledge()}
                    >
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      {acknowledging ? 'Recording…' : 'Acknowledge for Command'}
                    </Button>
                  )}
                  {alert.doPhone && (
                    <a href={`tel:${alert.doPhone.replace(/[^\d+]/g, '')}`} className={SECONDARY_ACTION}>
                      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Call duty officer
                    </a>
                  )}
                  {/* Same rule as the live map page (canViewLiveTracking), so it never bounces anyone. */}
                  {isCommand && (
                    <Link href="/tracking/live" prefetch={false} onClick={() => handleDismiss()} className={SECONDARY_ACTION}>
                      <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Close and open live map
                    </Link>
                  )}
                  {/* Nothing to mute once Command has them all. */}
                  {waiting && (
                    <button type="button" onClick={handleMuteToggle} className={SECONDARY_ACTION}>
                      {muted ? <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      {muted ? 'Unmute alarm' : 'Mute alarm'}
                    </button>
                  )}
                  {(!isCommand || alert.acknowledgedAt) && (
                    <button type="button" onClick={() => handleDismiss()} className={SECONDARY_ACTION}>
                      Close alarm
                    </button>
                  )}
                </div>
              </div>

              {/* Last in the page order, so the keyboard meets the actions first. */}
              <button
                type="button"
                onClick={() => handleDismiss()}
                className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-red-800 transition-colors hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                aria-label="Close the alarm on this screen"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
