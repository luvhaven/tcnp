"use client"

import { useEffect, useCallback, useRef, useState } from 'react'
import { isConnected } from '@/lib/connection'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { getCallSignLabel, type CallSignKey } from '@/lib/constants/call-signs'
import {
  EVENT_CALL_SIGNS,
  STATUS_CALL_SIGNS,
  isNetworkFailure,
  isServerBusy,
  lastSavedReport,
  onJourneyReceipt,
  receiptTime,
  sendJourneyReport,
  undoJourneyReport,
} from '@/lib/journey-report'
import { travelFromRow, type DOCompletionReason, type DOReturnDestination, type DOTravelAction } from '@/lib/duty-workflow'
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { offlineQueue } from '@/lib/offline-queue'
import { UserFacingError, databaseRefusal, friendlyErrorMessage } from '@/lib/notify'
import { haptic, hapticSuccess, hapticWarning } from '@/lib/haptics'

export { STATUS_CALL_SIGNS, EVENT_CALL_SIGNS, isNetworkFailure }

const OFFLINE_SAVED_MESSAGE = 'Saved on this phone – will send when connected'

/**
 * Says a change is recorded, and that Command was alerted only once the alert is
 * confirmed. The two are separate requests, and the second can fail on its own.
 */
export function sayWhenTold(told: Promise<boolean>, title: string, description = '') {
  const id = toast.success(title, { description: `${description} Alerting Command…`.trim() })
  void told.then(confirmed => {
    if (confirmed) toast.success(title, { id, description: `${description} Command has been alerted.`.trim() })
    else {
      toast.warning(title, {
        id, duration: 30000,
        description: 'It is recorded, but the alert did not go out. Tell Command by radio or phone.',
      })
    }
  })
}

/** Removes Broken Arrow reports the server refused for this journey from the phone, once a later one is received. */
async function clearRefusedDistress(journeyId: string) {
  try {
    const entries = await offlineQueue.getAllPending()
    await Promise.all(entries
      .filter(entry => entry.refused && entry.type === 'journey_report' && entry.data?.journey_id === journeyId && entry.data?.call_sign === 'broken_arrow')
      .map(entry => offlineQueue.removeFromQueue(entry.id)))
  } catch { /* It stays in the Outbox, where the officer can discard it. */ }
}

/** What the officer's last call sign has become: saved on the phone, received by the server, or refused by it. */
export interface LastReport {
  callSign: CallSignKey
  state: 'queued' | 'received' | 'refused'
  /** When it was saved on the phone, or when the server received it. */
  at: string
  /** When it was first saved on this phone, if it had to wait for a connection. */
  queuedAt?: string
  incidentId?: string | null
  /** What was sent with it: for Arrived, the place. */
  note?: string | null
  /** Why it was refused. */
  reason?: string | null
}

interface UpdateVariables {
  /** A call sign, or — for Undo only — any journey_status value (e.g. 'planned'). */
  callSign: CallSignKey | string
  notes?: string
  /** Restoring the previous status: no event row, no further Undo offered. */
  isUndo?: boolean
  /** The report Undo corrects. */
  undoReportId?: string
  /** Status before this update, used to offer Undo for routine movement signs. */
  previousStatus?: string | null
  /** Offer a 5s Undo toast instead of the plain success toast. */
  undoable?: boolean
  /** The journey's status_updated_at as this device last saw it (server time). */
  seenStatusAt?: string | null
}

export interface UpdateResult {
  callSign: string
  isEventOnly: boolean
  queued: boolean
  /** When the server received it (absent while queued). */
  receivedAt?: string
  reportId?: string
  incidentId?: string | null
}

export interface UseJourneyStatusOptions {
  /** Called after any status write settles successfully (sent or queued). */
  onChanged?: () => void
  /** Papa and route, so a report saved without signal can be named in the Outbox. */
  about?: string
}

export function useJourneyStatus(journeyId: string, options: UseJourneyStatusOptions = {}) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  // A stable unique suffix so two components watching the same journey (or a
  // remount racing the previous unmount's removeChannel) never share a topic.
  const [channelSuffix] = useState(() => Math.random().toString(36).slice(2, 10))
  const onChangedRef = useRef(options.onChanged)
  useEffect(() => { onChangedRef.current = options.onChanged }, [options.onChanged])
  // Double taps on a phone fire two clicks before React re-renders the
  // disabled state — this ref is the guard that actually stops the duplicate.
  const inFlight = useRef(false)

  /**
   * Undo corrects one report, and only while it is still the latest change
   * to the journey: the server refuses if another officer has reported since
   * and says who. The report stays on the timeline, marked undone. Never
   * queued offline, because an Undo replayed later could undo the wrong thing.
   */
  const undoReport = async (reportId: string | undefined, previous: string): Promise<UpdateResult> => {
    if (!isConnected()) {
      throw new UserFacingError('No connection. Undo was not sent; the report stands.')
    }
    const undone = reportId ? await undoJourneyReport(reportId) : null
    if (undone) {
      return { callSign: undone.restoredStatus ?? previous, isEventOnly: false, queued: false, receivedAt: undone.undoneAt }
    }
    // Only before the undo migration is applied: the old direct write, now
    // refusing to claim success when the database changed nothing.
    const now = new Date().toISOString()
    const { data, error } = await (supabase as any).from('journeys')
      .update({ status: previous, status_updated_at: now, updated_at: now }).eq('id', journeyId).select('id')
    if (error) throw error
    if (!data?.length) throw new UserFacingError('You can no longer change this journey.')
    return { callSign: previous, isEventOnly: false, queued: false, receivedAt: now }
  }

  // 1. Fetch Status with React Query
  const { data, isLoading } = useQuery({
    queryKey: ['journeyStatus', journeyId],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('journeys')
        .select('status, updated_at, status_updated_at, do_return_destination, do_completion_reason')
        .eq('id', journeyId)
        .single()
      if (error) throw error
      return data as { status: string; updated_at: string | null; status_updated_at: string | null; do_return_destination: DOReturnDestination | null; do_completion_reason: DOCompletionReason | null }
    },
    enabled: !!journeyId
  })

  // Travel with the Papa to another city (20261213140000). Read on its own so
  // the card keeps working on a database that does not have the columns yet.
  // The journey's realtime row and this phone's own reports keep it current.
  const { data: travelRow } = useQuery({
    queryKey: ['journeyTravel', journeyId],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('journeys')
        .select('do_travel_city, do_travel_started_at, do_travel_arrived_at')
        .eq('id', journeyId)
        .maybeSingle()
      if (error) return null
      return (data ?? null) as { do_travel_city: string | null; do_travel_started_at: string | null; do_travel_arrived_at: string | null } | null
    },
    enabled: !!journeyId,
    // Realtime keeps it current; a refetch on returning to the app is the backstop.
    staleTime: 60_000,
    retry: false,
  })

  // 2. Realtime Subscriptions targeting the Query Cache
  useEffect(() => {
    if (!journeyId) return
    const channel = supabase
      .channel(`journey-status-${journeyId}-${channelSuffix}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'journeys',
          filter: `id=eq.${journeyId}`,
        },
        (payload) => {
          queryClient.setQueryData(['journeyStatus', journeyId], {
            status: payload.new.status,
            updated_at: payload.new.updated_at,
            status_updated_at: payload.new.status_updated_at ?? null,
            do_return_destination: payload.new.do_return_destination ?? null,
            do_completion_reason: payload.new.do_completion_reason ?? null,
          })
          queryClient.setQueryData(['journeyTravel', journeyId], {
            do_travel_city: payload.new.do_travel_city ?? null,
            do_travel_started_at: payload.new.do_travel_started_at ?? null,
            do_travel_arrived_at: payload.new.do_travel_arrived_at ?? null,
          })
          queryClient.invalidateQueries({ queryKey: ['journeys'] })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [journeyId, supabase, queryClient, channelSuffix])

  // The officer's last report and where it stands. A report the outbox
  // delivers later flips to "received" from the receipt, with no extra request.
  const [lastReport, setLastReport] = useState<LastReport | null>(null)
  useEffect(() => onJourneyReceipt(receipt => {
    if (receipt.journeyId !== journeyId) return
    setLastReport(previous => ({
      callSign: receipt.callSign, state: 'received', at: receipt.receivedAt, incidentId: receipt.incidentId,
      // A report that waited in the outbox keeps the time it was saved.
      queuedAt: previous?.state === 'queued' && previous.callSign === receipt.callSign ? previous.at : undefined,
      note: previous?.callSign === receipt.callSign ? previous.note : undefined,
    }))
    // Command has this Broken Arrow now. One refused earlier for the same
    // journey would bring "Command does not know" back at the next visit.
    if (receipt.callSign === 'broken_arrow') void clearRefusedDistress(journeyId)
  }), [journeyId])

  // What is still on this phone is known again after the app was closed, and a
  // refusal that came later, from the outbox, is shown on the card too. Reads
  // the phone's own storage only.
  useEffect(() => {
    let cancelled = false
    const read = () => offlineQueue.getAllPending().then(entries => {
      if (cancelled) return
      const saved = lastSavedReport(entries, journeyId)
      setLastReport(previous => {
        // Sent (its receipt comes first) or discarded in the Outbox.
        if (!saved) return previous?.state === 'queued' ? null : previous
        // Newer than what is saved: the server has it, or has just refused it.
        if (previous && previous.state !== 'queued' && Date.parse(previous.at) > Date.parse(saved.at)) return previous
        return {
          callSign: saved.callSign, at: saved.at, note: saved.note,
          state: saved.refusedReason ? 'refused' : 'queued', reason: saved.refusedReason,
        }
      })
    }).catch(() => { /* The card keeps what it knew. */ })
    void read()
    const off = offlineQueue.onChange(() => { void read() })
    return () => { cancelled = true; off() }
  }, [journeyId])

  // A report refused only when the outbox sent it: the screen has been showing
  // it as the journey's status since it was saved. Read the real one again.
  useEffect(() => {
    if (lastReport?.state !== 'refused') return
    const shown = queryClient.getQueryData(['journeyStatus', journeyId]) as { status?: string } | undefined
    if (shown?.status !== lastReport.callSign) return
    void queryClient.invalidateQueries({ queryKey: ['journeyStatus', journeyId] })
    onChangedRef.current?.()
  }, [lastReport, journeyId, queryClient])

  // 3. React Query Mutations for status updates
  const updateMutation = useMutation({
    mutationFn: async ({ callSign, notes, isUndo, undoReportId, seenStatusAt }: UpdateVariables): Promise<UpdateResult> => {
      const isEventOnly = EVENT_CALL_SIGNS.includes(callSign as CallSignKey)
      if (isUndo) return undoReport(undoReportId, callSign)

      // One request to report_journey_call_sign: status, timeline and (for
      // Broken Arrow) the incident together, with a receipt. Saved in the
      // outbox under the same report id when the connection is down.
      const outcome = await sendJourneyReport({
        journeyId,
        callSign: callSign as CallSignKey,
        notes,
        source: 'my_operations',
        seenStatusAt,
        allowQueue: true,
        about: options.about,
      })
      if (outcome.state === 'queued') {
        setLastReport({ callSign: outcome.callSign, state: 'queued', at: outcome.queuedAt, note: notes ?? null })
        return { callSign, isEventOnly, queued: true }
      }
      const { receipt } = outcome
      setLastReport({ callSign: receipt.callSign, state: 'received', at: receipt.receivedAt, incidentId: receipt.incidentId, note: notes ?? null })
      return { callSign, isEventOnly, queued: false, receivedAt: receipt.receivedAt, incidentId: receipt.incidentId, reportId: receipt.reportId }
    },
    onMutate: async ({ callSign }) => {
      const isEventOnly = EVENT_CALL_SIGNS.includes(callSign as CallSignKey)
      if (isEventOnly) return

      // Optimistic Update
      await queryClient.cancelQueries({ queryKey: ['journeyStatus', journeyId] })
      const previousState = queryClient.getQueryData(['journeyStatus', journeyId])
      const now = new Date().toISOString()

      queryClient.setQueryData(['journeyStatus', journeyId], {
        ...(previousState as object || {}),
        status: callSign,
        updated_at: now,
        status_updated_at: now,
      })

      return { previousState }
    },
    onError: (err: any, variables, context) => {
      // Only while the screen still shows the refused call sign: a Broken Arrow
      // sent on top of it stays.
      const shown = queryClient.getQueryData(['journeyStatus', journeyId]) as { status?: string } | undefined
      if (context?.previousState && shown?.status === variables.callSign) {
        queryClient.setQueryData(['journeyStatus', journeyId], context.previousState)
      }
      console.error('Call sign update failed:', err)
      hapticWarning()
      if (variables.isUndo) {
        // Usually someone else reported in the meantime: show their report.
        void queryClient.invalidateQueries({ queryKey: ['journeyStatus', journeyId] })
        toast.error('Undo not possible', {
          description: friendlyErrorMessage(err, 'The report stands. Check the journey status.'),
          duration: 8000,
        })
        return
      }
      const label = getCallSignLabel(variables.callSign)
      const reason = friendlyErrorMessage(err, 'TCNP could not record it just now. Please try again.')
      if (variables.callSign === 'broken_arrow') {
        // Stays on the card with a button to send it again: a toast is gone in seconds.
        setLastReport({ callSign: 'broken_arrow', state: 'refused', at: new Date().toISOString(), reason, note: variables.notes ?? null })
        toast.error('Broken Arrow was NOT sent', { description: `${reason} Tell Command by radio or phone now.`, duration: 30000 })
        return
      }
      toast.error(`${label} was not sent`, { description: reason })
    },
    onSuccess: (result, variables) => {
      onChangedRef.current?.()
      const label = getCallSignLabel(result.callSign)
      if (result.queued && result.callSign === 'broken_arrow') {
        hapticWarning()
        toast.error('Broken Arrow is NOT sent yet', {
          description: 'There is no connection. It is saved on this phone and goes as soon as there is one. Use the radio or call Command now.',
          duration: 30000,
        })
        return
      }
      hapticSuccess()
      if (result.queued) {
        toast.info(OFFLINE_SAVED_MESSAGE, { description: variables.isUndo ? 'Undo' : label })
        return
      }
      if (variables.isUndo) {
        // The undone report no longer stands, so the card stops showing it.
        setLastReport(null)
        const back = label.replace(/_/g, ' ')
        toast.success(`Undone · back to ${back.charAt(0).toUpperCase()}${back.slice(1)}`)
        return
      }
      // Say what is known: the server has it. Whether Command has read it is
      // a separate fact.
      const received = result.receivedAt ? ` · received ${receiptTime(result.receivedAt)}` : ''
      if (result.callSign === 'broken_arrow') {
        toast.success(`Broken Arrow${received}`, { description: result.incidentId ? 'Incident opened. Command is being alerted.' : 'Command is being alerted.' })
        return
      }
      if (result.isEventOnly) {
        toast.success(`${label} sent${received}`)
        return
      }
      const previous = variables.previousStatus
      if (variables.undoable && previous && previous !== result.callSign) {
        toast.success(`${label} sent${received}`, {
          duration: 5000,
          action: {
            label: 'Undo',
            onClick: () => {
              if (inFlight.current) return
              inFlight.current = true
              updateMutation.mutate(
                { callSign: previous, isUndo: true, undoReportId: result.reportId },
                { onSettled: () => { inFlight.current = false } }
              )
            },
          },
        })
        return
      }
      toast.success(`${label} sent${received}`)
    }
  })

  const completeMutation = useMutation({
    mutationFn: async (reason: DOCompletionReason | null) => {
      const { data: journey, error } = await (supabase as any).rpc('complete_do_journey', { target_journey_id: journeyId, completion_reason: reason })
      if (error) throw error
      return journey
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['journeyStatus', journeyId] })
    },
    onError: (err: any, reason) => {
      // "Boarded for another city" is not on this database yet (20261225120000):
      // say what to do, and never let it be recorded as the end of his operation.
      if (reason === 'flight_onward' && err?.code === '22023') {
        toast.error('Duty not completed yet', {
          description: '“Boarded for another city” is not switched on yet. Keep the duty open and tell Command.',
        })
        return
      }
      toast.error('Duty not completed', {
        description: isNetworkFailure(err) ? 'No connection. Try again when you are back online.'
          : isServerBusy(err) ? 'The server is busy. Your duty is still open. Try again in a moment.'
          : databaseRefusal(err)?.message ?? 'Check that the return escort and the final checkpoint are recorded, then try again.',
      })
    },
    onSuccess: (journey: any) => {
      queryClient.setQueryData(['journeyStatus', journeyId], journey)
      onChangedRef.current?.()
      void broadcastJourneyUpdate(journeyId, 'completed')
      toast.success('Journey marked as complete')
    }
  })

  const returnMutation = useMutation({
    mutationFn: async (destination: DOReturnDestination) => {
      const { data, error } = await (supabase as any).rpc('start_do_return', { target_journey_id: journeyId, return_destination: destination })
      if (error) throw error
      return data
    },
    onSuccess: (journey: any) => {
      queryClient.setQueryData(['journeyStatus', journeyId], journey)
      onChangedRef.current?.()
      void broadcastJourneyUpdate(journeyId, 'return_started')
      toast.success('Return escort recorded', { description: 'Stay with Papa until the duty is complete.' })
    },
    onError: (err: any) => toast.error('Return escort was not recorded', {
      description: isNetworkFailure(err) ? 'No connection. Try again when you are back online.'
        : databaseRefusal(err)?.message ?? 'Check that your arrival at the Theatre is recorded, then try again.',
    }),
  })

  const travelMutation = useMutation({
    mutationFn: async ({ action, city }: { action: DOTravelAction; city?: string }) => {
      const { data, error } = await (supabase as any).rpc('record_do_travel', {
        target_journey_id: journeyId, travel_action: action, travel_city: city ?? null,
      })
      if (error) throw error
      return data
    },
    onSuccess: (journey: any, { action, city }) => {
      queryClient.setQueryData(['journeyStatus', journeyId], journey)
      queryClient.setQueryData(['journeyTravel', journeyId], {
        do_travel_city: journey?.do_travel_city ?? null,
        do_travel_started_at: journey?.do_travel_started_at ?? null,
        do_travel_arrived_at: journey?.do_travel_arrived_at ?? null,
      })
      onChangedRef.current?.()
      hapticSuccess()
      const where = journey?.do_travel_city ?? city ?? 'the city'
      if (action === 'start') {
        sayWhenTold(broadcastJourneyUpdate(journeyId, 'travel_started'), `Travelling with Papa to ${where}`, 'Your duty stays open; report when you arrive.')
      } else if (action === 'arrive') {
        sayWhenTold(broadcastJourneyUpdate(journeyId, 'travel_arrived'), `Arrived in ${where}`, 'Your duty continues here. SITREPs are running again.')
      } else {
        sayWhenTold(broadcastJourneyUpdate(journeyId, 'travel_cancelled'), 'Travel cancelled', 'Your duty continues at Eagle Square.')
      }
    },
    onError: (err: any) => {
      hapticWarning()
      // Not on this database yet: say so plainly instead of a generic failure.
      const missing = err?.code === 'PGRST202' || err?.code === '42883'
      toast.error('Travel was not recorded', {
        description: missing ? 'This report is not switched on yet. Tell Command by radio.'
          : isNetworkFailure(err) ? 'No connection. Try again when you are back online, before you board.'
          : friendlyErrorMessage(err, 'Check your connection and try again.'),
      })
    },
  })

  /**
   * Send a call sign. Resolves with the result (or null when it failed or a
   * send was already in flight). Pass `undoable` for routine movement signs.
   */
  const updateStatus = useCallback(async (
    callSign: CallSignKey,
    notes?: string,
    opts: { undoable?: boolean } = {}
  ): Promise<UpdateResult | null> => {
    // Distress always goes through — a routine send hanging on a bad network
    // must never be what stops a Broken Arrow.
    const isDistress = callSign === 'broken_arrow'
    if (inFlight.current && !isDistress) return null
    // Immediate tactile acknowledgement while still inside the tap.
    haptic(isDistress ? [200, 100, 200] : 25)
    inFlight.current = true
    try {
      const known = queryClient.getQueryData(['journeyStatus', journeyId]) as { status?: string; status_updated_at?: string | null } | undefined
      return await updateMutation.mutateAsync({
        callSign, notes, previousStatus: known?.status ?? null, seenStatusAt: known?.status_updated_at ?? null, undoable: opts.undoable,
      })
    } catch {
      return null // already surfaced by onError
    } finally {
      inFlight.current = false
    }
  }, [updateMutation, queryClient, journeyId])

  const completeJourney = useCallback(async (reason: DOCompletionReason | null): Promise<boolean> => {
    if (inFlight.current) return false
    inFlight.current = true
    try { await completeMutation.mutateAsync(reason); return true } catch { return false }
    finally { inFlight.current = false }
  }, [completeMutation])

  const startReturn = useCallback(async (destination: DOReturnDestination) => {
    if (inFlight.current) return
    inFlight.current = true
    try { await returnMutation.mutateAsync(destination) } catch { /* Presented by onError. */ }
    finally { inFlight.current = false }
  }, [returnMutation])

  /** Report travelling with the Papa to another city, arriving there, or not travelling after all. */
  const recordTravel = useCallback(async (action: DOTravelAction, city?: string): Promise<boolean> => {
    if (inFlight.current) return false
    inFlight.current = true
    try { await travelMutation.mutateAsync({ action, city }); return true } catch { return false }
    finally { inFlight.current = false }
  }, [travelMutation])

  const travel = travelFromRow(travelRow)

  return {
    status: data?.status || null,
    lastUpdated: data?.status_updated_at || data?.updated_at || null,
    /** Changes on any update to the journey, including Command acknowledging an emergency. */
    rowUpdatedAt: data?.updated_at || null,
    returnDestination: data?.do_return_destination ?? null,
    completionReason: data?.do_completion_reason ?? null,
    /** Travel with the Papa to another city, when the DO has reported it. */
    travel,
    loading: isLoading || updateMutation.isPending || completeMutation.isPending || returnMutation.isPending || travelMutation.isPending,
    sending: updateMutation.isPending || completeMutation.isPending || returnMutation.isPending || travelMutation.isPending,
    lastReport,
    updateStatus,
    completeJourney,
    startReturn,
    recordTravel,
  }
}
