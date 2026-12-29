"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Car, Check, CheckCircle, ChevronDown, CloudOff, Crown, Home, Loader2,
  MapPin, MapPinCheck, Minus, Navigation, Phone, Plane, PlaneLanding, Play, Shield,
} from 'lucide-react'
import { fetchEmergencyStatus, fetchReportHealth, receiptTime, sendSitrep, type EmergencyStatus } from '@/lib/journey-report'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { CallSignChip } from '@/components/ui/call-sign-chip'
import { useCelebrate } from '@/components/providers/CelebrateProvider'
import DistressButton from '@/components/operations/DistressButton'
import { sayWhenTold, useJourneyStatus, STATUS_CALL_SIGNS, EVENT_CALL_SIGNS, type LastReport } from '@/hooks/useJourneyStatus'
import type { DutyOfficer, OpsJourney } from '@/hooks/useMyOperations'
import {
  CALL_SIGNS, nextCallSignFor, firstCallSignFor, getCallSignLabel, getCallSignVisual,
  SEVERITY_SOFT, SITREP_CODES, dbEnumToCallSignKey, type CallSignDirection, type CallSignKey,
} from '@/lib/constants/call-signs'
import {
  arrivalPlace, arrivalPlaceName, isPositionCallSign, positionStands, vanguardOffered, type DOPosition,
} from '@/lib/do-position'
import { cn } from '@/lib/utils'
import { formatLagosTime } from '@/lib/lagos-date'
import { UserFacingError, notifyError } from '@/lib/notify'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { DutyCompletionDialog } from '@/components/operations/DutyCompletionDialog'
import { TravelWithPapaDialog } from '@/components/operations/TravelWithPapaDialog'
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { useLocationSharing } from '@/hooks/useLocationSharing'
import {
  canStartTravel, dutyCompletionReasons, dutyStages, isPreDeparture, isSelfArrival, needsReturnEscort, travelStage,
  type DOCompletionReason, type DOReturnDestination, type DOTravel, type DOTravelAction,
} from '@/lib/duty-workflow'
import { sitrepReturning } from '@/lib/sitrep'
import { SitrepTimer, type SitrepTransport } from '@/components/operations/SitrepTimer'

/** Direction glyph per movement phase — identity carried by form, not colour. */
const PHASE_ICON: Record<CallSignDirection, React.ComponentType<{ className?: string }>> = {
  outbound: ArrowUpRight,
  inbound: ArrowDownLeft,
  transit: Navigation,
  arrived: MapPin,
  alert: AlertTriangle,
  none: Minus,
}

const TERMINAL = ['completed', 'cancelled']

/** What a call sign means once the DO is with the Papa in another city. */
const AWAY_MEANING: Partial<Record<CallSignKey, string>> = {
  first_course: 'Leaving the accommodation',
  cocktail: 'Papa in transit',
  chapman: 'Arrived at the venue',
  dessert: 'Leaving the venue',
}

interface CurrentMissionCardProps {
  journey: OpsJourney
  currentUserId: string | null
  /** Reload page data after a write lands (realtime confirms it too). */
  onChanged: () => void
  /** Optimistic patches so the page reflects the tap before the reload. */
  onStatusPatched: (status: string) => void
  onAcknowledged: (patch: Partial<DutyOfficer>) => void
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

function timeWithCountdown(iso: string | null, now: number) {
  if (!iso) return null
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const rel = Math.abs(at.getTime() - now) < 60_000 ? 'now' : formatDistanceToNow(at, { addSuffix: true })
  return { clock: formatLagosTime(at), rel }
}

/**
 * The one card a Duty Officer needs in the field: who, where, when, who to
 * call, and the next step as a single large button. Routine signs are one
 * tap with a 5s Undo; only Complete (confirm dialog) and Broken Arrow
 * (press-and-hold) ask for deliberate confirmation.
 *
 * This component owns the data: the journey's live status, the reports and
 * the assignment answer. MissionCardView below draws it.
 */
export default function CurrentMissionCard({
  journey, currentUserId, onChanged, onStatusPatched, onAcknowledged,
}: CurrentMissionCardProps) {
  const supabase = createClient()
  const celebrate = useCelebrate()
  const confirm = useConfirm()
  // Kept with a report saved without signal, so the Outbox can say what it is.
  const about = `${[journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(' ') || 'Papa'}: ${journey.origin} → ${journey.destination}`
  const {
    status: liveStatus, lastUpdated, rowUpdatedAt, sending, lastReport: ownReport, updateStatus, completeJourney,
    returnDestination: liveReturnDestination, startReturn, travel, recordTravel,
  } = useJourneyStatus(journey.id, { onChanged, about })
  // A refused report never happened: it says nothing about where the officer is.
  const lastReport = ownReport?.state === 'refused' ? null : ownReport
  const queryClient = useQueryClient()
  const [acknowledging, setAcknowledging] = useState(false)
  const [declining, setDeclining] = useState(false)
  const ackInFlight = useRef(false)

  const status = liveStatus ?? journey.status
  const updatedAt = lastUpdated ?? journey.status_updated_at
  const statusRef = useRef(status)
  useEffect(() => { statusRef.current = status }, [status])
  const locationSharing = useLocationSharing()
  const isBrokenArrow = status === 'broken_arrow'
  const returnDestination = liveReturnDestination ?? journey.do_return_destination ?? null

  // Has Command acknowledged the emergency? Read when the journey is in
  // Broken Arrow and again whenever the journey row changes, which is what
  // Command's acknowledgement does. No polling.
  const [emergency, setEmergency] = useState<{ journeyId: string; status: EmergencyStatus | null } | null>(null)
  useEffect(() => {
    if (!isBrokenArrow) return
    let cancelled = false
    void fetchEmergencyStatus(journey.id).then(found => {
      if (!cancelled && found !== undefined) setEmergency({ journeyId: journey.id, status: found })
    }).catch(() => { /* The card says "waiting" only when it knows. */ })
    return () => { cancelled = true }
  }, [isBrokenArrow, journey.id, rowUpdatedAt])
  const emergencyStatus = isBrokenArrow && emergency?.journeyId === journey.id ? emergency.status : null

  // Where the officer is standing (Vanguard, Arrived). The server's record is
  // the journey's last report, which the SITREP clock reads anyway when the
  // journey is under way: the two share one request. A report sent from this
  // phone since then is newer, and any other call sign ends the position.
  const { data: reportHealth } = useQuery({
    queryKey: ['journeyReportHealth', journey.id],
    queryFn: () => fetchReportHealth([journey.id]),
    staleTime: 30_000,
    retry: false,
  })
  const sitrepTransport = useMemo<SitrepTransport>(() => ({
    fetchHealth: ids => ids.length === 1 && ids[0] === journey.id
      ? queryClient.fetchQuery({ queryKey: ['journeyReportHealth', journey.id], queryFn: () => fetchReportHealth(ids) })
      : fetchReportHealth(ids),
    send: input => sendSitrep({ ...input, about }),
  }), [about, journey.id, queryClient])
  const recorded = reportHealth?.[0]
  const recordedKey = recorded?.broadcastCode ? dbEnumToCallSignKey(recorded.broadcastCode) : null
  const serverPosition: DOPosition | null = recorded?.broadcastAt && isPositionCallSign(recordedKey)
    ? { key: recordedKey, at: recorded.broadcastAt, note: recorded.broadcastNote }
    : null
  const sentHere = lastReport && (!serverPosition || Date.parse(lastReport.at) >= Date.parse(serverPosition.at))
  const reported: DOPosition | null = sentHere
    ? (isPositionCallSign(lastReport.callSign) ? { key: lastReport.callSign, at: lastReport.at, note: lastReport.note } : null)
    : serverPosition
  // A position sent from this phone is judged by the status it was sent under,
  // not by clock times: until the server answers, the status time on this
  // phone is the phone's own, and a phone clock can be minutes out.
  const [sentUnder, setSentUnder] = useState<{ at: string; status: string } | null>(null)
  const stands = sentHere && reported && sentUnder?.at === reported.at
    ? sentUnder.status === status && positionStands(reported, status, null)
    : positionStands(reported, status, updatedAt)
  const position = stands ? reported : null
  const lastReportAt = lastReport && isPositionCallSign(lastReport.callSign) ? lastReport.at : null
  useEffect(() => {
    if (lastReportAt) setSentUnder(previous => (previous?.at === lastReportAt ? previous : { at: lastReportAt, status: statusRef.current }))
  }, [lastReportAt])

  const escortReturn = async (destination: DOReturnDestination) => {
    if (!await confirm({ title: 'Start Papa’s return escort?', message: `Confirm Papa has finished on stage and you are staying with him on the return to ${destination === 'nest' ? 'the Nest' : 'Eagle Square'}.`, confirmText: 'Record return escort' })) return
    await startReturn(destination)
  }

  const send = async (key: CallSignKey, notes?: string) => {
    const isEvent = EVENT_CALL_SIGNS.includes(key)
    // Routine movement signs get Undo; broadcasts are event rows (nothing to
    // revert) and Broken Arrow must never be one tap away from being undone.
    const result = await updateStatus(key, notes, { undoable: !isEvent && key !== 'broken_arrow' })
    if (result && !isEvent) onStatusPatched(key)
  }

  const reportTravel = async (action: DOTravelAction, city?: string): Promise<boolean> => {
    if (action === 'arrive' && !await confirm({
      title: `Arrived in ${travel?.city ?? 'the city'}?`,
      message: 'Confirm you and Papa have arrived. SITREPs start again and Command is told.',
      confirmText: 'Report arrival',
    })) return false
    if (action === 'cancel' && !await confirm({
      title: 'Not travelling after all?',
      message: `This removes the report that you are travelling with Papa to ${travel?.city ?? 'another city'}. Your duty continues at Eagle Square.`,
      confirmText: 'Cancel travel',
      variant: 'destructive',
    })) return false
    const recorded = await recordTravel(action, city)
    // Arrival puts the journey back in transit.
    if (recorded && action === 'arrive' && !isBrokenArrow) onStatusPatched('cocktail')
    return recorded
  }

  const handleAcknowledge = async () => {
    if (ackInFlight.current || !currentUserId) return
    ackInFlight.current = true
    setAcknowledging(true)
    try {
      const acknowledged_at = new Date().toISOString()
      const { data, error } = await (supabase as any)
        .from('journey_duty_officers')
        .update({ status: 'acknowledged', acknowledged_at })
        .eq('journey_id', journey.id)
        .eq('user_id', currentUserId)
        .select('journey_id')
      if (error) throw error
      // No row changed: the assignment was withdrawn or given to someone else.
      if (!data?.length) throw new UserFacingError('This assignment is no longer yours to accept.')
      void broadcastJourneyUpdate(journey.id, 'acknowledged')
      onAcknowledged({ status: 'acknowledged', acknowledged_at })
      // Closes the assignment notice on other pages.
      void queryClient.invalidateQueries({ queryKey: ['pending-assignments'] })
      celebrate('Assignment accepted. Stay with Papa until the duty is complete.')
      onChanged()
    } catch (err) {
      notifyError(err, 'The assignment was not accepted. Try again.')
    } finally {
      ackInFlight.current = false
      setAcknowledging(false)
    }
  }

  const handleDecline = async () => {
    if (ackInFlight.current || !currentUserId) return
    if (!await confirm({
      title: 'Decline this assignment?',
      message: 'Command will see that you declined and will need to assign another duty officer.',
      confirmText: 'Decline assignment',
      variant: 'destructive',
    })) return
    ackInFlight.current = true
    setDeclining(true)
    try {
      const { data, error } = await (supabase as any)
        .from('journey_duty_officers')
        .update({ status: 'rejected' })
        .eq('journey_id', journey.id)
        .eq('user_id', currentUserId)
        .eq('status', 'pending')
        .select('journey_id')
      if (error) throw error
      if (!data?.length) throw new UserFacingError('This assignment has already changed.')
      sayWhenTold(broadcastJourneyUpdate(journey.id, 'declined'), 'Assignment declined')
      void queryClient.invalidateQueries({ queryKey: ['pending-assignments'] })
      onChanged()
    } catch (err) {
      notifyError(err, 'The assignment was not declined. Try again.')
    } finally {
      ackInFlight.current = false
      setDeclining(false)
    }
  }

  return (
    <MissionCardView
      journey={journey}
      currentUserId={currentUserId}
      status={status}
      updatedAt={updatedAt}
      sending={sending}
      lastReport={ownReport}
      emergencyStatus={emergencyStatus}
      returnDestination={returnDestination}
      travel={travel}
      location={{ enabled: locationSharing.enabled, pending: locationSharing.pending, onEnable: () => void locationSharing.setEnabled(true) }}
      acknowledging={acknowledging}
      declining={declining}
      onAcknowledge={() => void handleAcknowledge()}
      onDecline={() => void handleDecline()}
      onSend={(key, notes) => void send(key, notes)}
      onEscort={destination => void escortReturn(destination)}
      onTravel={reportTravel}
      onComplete={completeJourney}
      position={position}
      sitrepTransport={sitrepTransport}
    />
  )
}

export interface MissionCardViewProps {
  journey: OpsJourney
  currentUserId: string | null
  status: string
  updatedAt: string | null
  sending: boolean
  lastReport: LastReport | null
  emergencyStatus: EmergencyStatus | null
  returnDestination: DOReturnDestination | null
  /** Travel with the Papa to another city, once the DO has reported it. */
  travel: DOTravel | null
  location: { enabled: boolean; pending: boolean; onEnable: () => void }
  acknowledging: boolean
  declining: boolean
  onAcknowledge: () => void
  onDecline: () => void
  onSend: (key: CallSignKey, notes?: string) => void
  onEscort: (destination: DOReturnDestination) => void
  onTravel: (action: DOTravelAction, city?: string) => Promise<boolean>
  onComplete: (reason: DOCompletionReason | null) => Promise<boolean>
  /** Where the officer is standing, while that report stands: Vanguard or Arrived. */
  position?: DOPosition | null
  sitrepTransport?: SitrepTransport
}

/**
 * The mission card as the officer sees it. Top to bottom: who and where, where
 * the duty stands, anything that needs attention, the SITREP clock, then the
 * one next step. Everything else is one tap further away.
 */
export function MissionCardView({
  journey, currentUserId, status, updatedAt, sending, lastReport: ownReport, emergencyStatus, returnDestination, travel,
  location, acknowledging, declining, onAcknowledge, onDecline, onSend, onEscort, onTravel, onComplete, position = null, sitrepTransport,
}: MissionCardViewProps) {
  const now = useNow(30_000)
  const [completionOpen, setCompletionOpen] = useState(false)
  const [travelOpen, setTravelOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  // Refused reports are shown apart: they changed nothing.
  const lastReport = ownReport?.state === 'refused' ? null : ownReport
  const refused = ownReport?.state === 'refused' ? ownReport : null
  // A Broken Arrow that Command cannot have seen: refused, or still on this phone.
  const unsentDistress = ownReport?.callSign === 'broken_arrow' && ownReport.state !== 'received' ? ownReport : null

  // The call sign marked Current is the last one this officer sent. A traffic
  // report (Blue Cocktail, Red Cocktail, Re-order) leaves the journey status
  // alone, so it is remembered here, against the status it was sent under,
  // and gives way as soon as any other call sign is sent or the status moves.
  const reportStamp = lastReport ? `${lastReport.callSign}:${lastReport.queuedAt ?? lastReport.at}` : null
  const [seenReport, setSeenReport] = useState<string | null>(null)
  const [trafficReport, setTrafficReport] = useState<{ key: CallSignKey; status: string } | null>(null)
  if (seenReport !== reportStamp) {
    setSeenReport(reportStamp)
    // Vanguard and Arrived are shown from `position`, which also knows what the server has.
    setTrafficReport(lastReport && EVENT_CALL_SIGNS.includes(lastReport.callSign) && !isPositionCallSign(lastReport.callSign) ? { key: lastReport.callSign, status } : null)
  }
  const currentSign = trafficReport && trafficReport.status === status ? trafficReport.key : status
  const trafficCurrent = currentSign !== status

  const myDORecord = journey.duty_officers?.find(d => d.user_id === currentUserId)
  const isLead = !!(myDORecord?.is_lead || journey.assigned_duty_officer_id === currentUserId)
  const isPendingAcknowledge = myDORecord?.status === 'pending'
  const isPlanned = isPreDeparture(status)
  const isTerminal = TERMINAL.includes(status)
  const isBrokenArrow = status === 'broken_arrow'

  const papaName = journey.papas ? `${journey.papas.title ?? ''} ${journey.papas.full_name}`.trim() : 'Unassigned Papa'
  const cheetahName = journey.cheetahs?.call_sign ?? journey.cheetahs?.registration_number ?? null
  const etd = timeWithCountdown(journey.etd ?? journey.scheduled_departure, now)
  const eta = timeWithCountdown(journey.eta ?? journey.scheduled_arrival, now)

  const lead = journey.duty_officers?.find(d => d.is_lead && d.user_id !== currentUserId)
  const contacts = [
    // The Cheetah's driver stays behind when the DO travels on with Papa.
    journey.driver?.driver_phone && !travel
      ? { key: 'driver', label: `Driver${journey.driver.driver_name ? ` · ${journey.driver.driver_name}` : ''}`, phone: journey.driver.driver_phone }
      : null,
    lead?.users?.phone
      ? { key: 'lead', label: `Lead DO · ${lead.users.full_name}`, phone: lead.users.phone }
      : null,
  ].filter((c): c is { key: string; label: string; phone: string } => !!c)

  const selfArrival = isSelfArrival(journey)
  // Papa makes his own way, so the DO's duty starts when he reaches the Theatre gate.
  const firstSign = selfArrival ? 'chapman' : firstCallSignFor(journey.origin, journey.destination)
  const hasPapa = Boolean(journey.papa_id)
  const stage = travelStage(travel)
  const travelling = stage === 'travelling'
  const awayCity = stage === 'arrived' && travel ? travel.city : null
  const completionReasons = dutyCompletionReasons(journey, returnDestination, travel)
  const needsReturnChoice = hasPapa && needsReturnEscort(journey) && !returnDestination
  const canChooseReturn = hasPapa && !selfArrival && !travel && (status === 'chapman' || status === 'dessert' || Boolean(returnDestination))
  const travelOffered = !isPendingAcknowledge && !isBrokenArrow && canStartTravel({ journey, status, hasPapa, returnDestination, travel })
  const underWay = !isPlanned && !isTerminal && !isPendingAcknowledge

  // Where the officer is standing. Vanguard: at Eagle Square before an airport
  // pickup starts. Arrived: at the place this trip was going to.
  const waiting = position?.key === 'vanguard'
  const arrived = position?.key === 'arrived'
  const canReportPosition = !isPendingAcknowledge && !isTerminal && !isBrokenArrow
  const vanguardReady = canReportPosition && !waiting && vanguardOffered({ journey, status })
  const arrivalAt = canReportPosition && !arrived ? arrivalPlace({ journey, status, returnDestination, travelStage: stage }) : null
  const arrivalName = arrivalAt ? arrivalPlaceName(arrivalAt, journey, awayCity) : null
  const arrivedName = arrived ? (position?.note?.trim() || 'your destination') : null
  // A wrong tap on Arrived would leave the SITREP clock waiting: sending the
  // journey's own call sign again says the Cheetah is moving and ends it.
  const canResume = arrived && ['first_course', 'cocktail', 'dessert'].includes(status)

  let next: CallSignKey | 'complete' | null = isPlanned ? firstSign : nextCallSignFor(status, journey.origin, journey.journey_type, journey.destination)
  if (needsReturnChoice && (status === 'chapman' || status === 'dessert')) next = null
  if ((returnDestination || (selfArrival && hasPapa)) && !isPlanned && !isBrokenArrow) next = 'complete'
  // In another city the movements start again: to the venue, away from it, then the final checkpoint.
  if (awayCity && !isBrokenArrow) next = status === 'chapman' ? 'dessert' : status === 'dessert' ? 'complete' : 'chapman'
  // On the way there the only step is to report arrival.
  if (travelling && !isBrokenArrow) next = null

  // The SOP wording first, so the large button and the list read the same.
  const meaningOf = (key: CallSignKey) => (awayCity ? AWAY_MEANING[key] : undefined) ?? SITREP_CODES.find(s => s.key === key)?.meaning ?? CALL_SIGNS.find(s => s.key === key)?.description ?? ''
  const mapsHref = journey.destination && !travel
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(journey.destination)}`
    : null

  const stages = dutyStages({ journey, status, hasPapa, returnDestination, travel })
  const otherReturn: DOReturnDestination | null = canChooseReturn && returnDestination ? (returnDestination === 'nest' ? 'eagle_square' : 'nest') : null
  const canFinishEarly = next !== 'complete' && !isPlanned && !travelling && (!hasPapa || completionReasons.length > 0)

  // One short line: what this stage asks of the officer.
  const guidance = !hasPapa || isPendingAcknowledge || isBrokenArrow ? null
    : travelling ? `You are on the way to ${travel!.city} with Papa. Report as soon as you arrive.`
    : awayCity ? `On duty with Papa in ${awayCity}. Finish when he is settled at his accommodation, or has boarded his flight after the event.`
    : returnDestination === 'nest' ? 'Stay with Papa until he is settled at the Nest.'
    : returnDestination === 'eagle_square' ? 'Stay with Papa at Eagle Square until he has boarded. The plane does not have to take off first. Going with him? Report it below.'
    : selfArrival ? (isPlanned ? 'Papa is coming in his own transport. Your duty starts when he reaches the Theatre gate.' : 'Stay with Papa through the engagement. Finish after he has left in his own transport.')
    : needsReturnChoice && (status === 'chapman' || status === 'dessert') ? 'Stay with Papa until he finishes on stage. Then record where you are escorting him.'
    : travelOffered ? 'Finish when Papa has boarded. The plane does not have to take off first. Going with him? Report it below.'
    : null

  // Every call sign by its proper name, in the order the SOP lists them.
  // Broken Arrow is the press-and-hold bar under the card, so it is not a row.
  // Vanguard and Arrived have their own buttons above, offered only where they apply.
  const signs = SITREP_CODES.filter(code => code.kind !== 'emergency' && code.kind !== 'position').map(code => {
    const report = EVENT_CALL_SIGNS.includes(code.key)
    return {
      key: code.key,
      name: code.code,
      // The SOP wording; in another city the movements mean something else.
      meaning: (awayCity ? AWAY_MEANING[code.key] : undefined) ?? code.meaning,
      report,
      // At the Theatre with the escort not yet recorded, a bare Cocktail is
      // not offered. Dessert is: it is the call sign for leaving the Theatre,
      // and the escort choice above stays on screen after it is sent.
      blocked: report
        ? !underWay
        : !STATUS_CALL_SIGNS.includes(code.key) || (needsReturnChoice && status === 'chapman' && code.key === 'cocktail'),
    }
  })
  const hasCorrections = Boolean(otherReturn) || travelling

  return (
    <div className="space-y-3">
      <Card className="border-primary/25">
        <CardContent className="space-y-4 p-4 sm:p-5">
          {/* Who + current status */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-muted-foreground">Current mission</p>
              <h2 className="line-clamp-2 break-words text-xl font-bold tracking-tight">{papaName}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                {cheetahName && (
                  <span className="inline-flex items-center gap-1"><Car className="h-4 w-4" aria-hidden />{cheetahName}</span>
                )}
                {isLead && (
                  <Badge className="border border-warning/30 bg-warning/15 text-warning">
                    <Crown className="mr-1 h-3 w-3" aria-hidden />Team Lead
                  </Badge>
                )}
                {!isPendingAcknowledge && !isTerminal && location.enabled && (
                  <span className="inline-flex items-center gap-1 text-success">
                    <MapPin className="h-4 w-4" aria-hidden />Location on
                  </span>
                )}
              </div>
            </div>
            {/* On a phone the status sits on its own row under the name; beside it from `sm` up. */}
            <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 sm:w-auto sm:flex-col sm:items-end sm:gap-1">
              <CallSignChip callSign={status} className="px-3 py-1.5 text-base" />
              {trafficCurrent && <CallSignChip callSign={currentSign} className="px-3 py-1.5 text-base" />}
              {position && <CallSignChip callSign={position.key} variant="soft" className="px-3 py-1.5 text-base" />}
              {updatedAt && (
                <span className="text-sm text-muted-foreground">
                  updated {formatDistanceToNow(new Date(updatedAt), { addSuffix: true })}
                </span>
              )}
            </div>
          </div>

          {/* Where and when */}
          <div className="rounded-lg bg-muted/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 text-base font-medium">
                {travel
                  ? <><Plane className="mr-1.5 inline h-4 w-4 text-primary" aria-hidden />{travelling ? `Eagle Square → ${travel.city}` : `Out of station · ${travel.city}`}</>
                  : <><MapPin className="mr-1.5 inline h-4 w-4 text-primary" aria-hidden />{journey.origin} → {journey.destination}</>}
              </p>
              {mapsHref && (
                <a
                  href={mapsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-primary/30 px-3 text-sm font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Directions to ${journey.destination} in Google Maps`}
                >
                  <Navigation className="h-4 w-4" aria-hidden />Directions
                </a>
              )}
            </div>
            {!travel && (etd || eta) && (
              <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div className="flex items-baseline gap-1.5">
                  <dt className="text-muted-foreground">ETD</dt>
                  <dd className="font-semibold tabular-nums">{etd ? etd.clock : '—'}</dd>
                  {etd && <dd className="text-muted-foreground">{etd.rel}</dd>}
                </div>
                <div className="flex items-baseline gap-1.5">
                  <dt className="text-muted-foreground">ETA</dt>
                  <dd className="font-semibold tabular-nums">{eta ? eta.clock : '—'}</dd>
                  {eta && <dd className="text-muted-foreground">{eta.rel}</dd>}
                </div>
              </dl>
            )}
          </div>

          {/* Where the duty stands */}
          {hasPapa && !isTerminal && stages.length > 1 && (
            <ol className="flex items-start" aria-label="Stages of this duty">
              {stages.map((item, index) => (
                <li key={item.key} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center" aria-current={item.state === 'current' ? 'step' : undefined}>
                  <div className="flex w-full items-center">
                    <span className={cn('h-0.5 flex-1', index === 0 ? 'bg-transparent' : item.state === 'todo' ? 'bg-border' : 'bg-primary')} aria-hidden />
                    <span
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold',
                        item.state === 'done' && 'border-primary bg-primary text-primary-foreground',
                        item.state === 'current' && 'border-primary bg-background text-primary ring-4 ring-primary/15',
                        item.state === 'todo' && 'border-border bg-background text-muted-foreground',
                      )}
                      aria-hidden
                    >
                      {item.state === 'done' ? <Check className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    <span className={cn('h-0.5 flex-1', index === stages.length - 1 ? 'bg-transparent' : item.state === 'done' ? 'bg-primary' : 'bg-border')} aria-hidden />
                  </div>
                  <span className={cn('max-w-full truncate px-0.5 text-xs large-text:whitespace-normal large-text:break-words', item.state === 'current' ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                    {item.label}
                    <span className="sr-only">{item.state === 'done' ? ' (done)' : item.state === 'current' ? ' (now)' : ''}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}

          {/* Who to call */}
          {(contacts.length > 0 || (journey.duty_officers?.length ?? 0) > 1) && (
            <div className="space-y-2">
              {contacts.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {contacts.map(c => (
                    <a
                      key={c.key}
                      href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}
                      className="inline-flex min-h-12 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Call ${c.label}`}
                    >
                      <Phone className="h-4 w-4 text-primary" aria-hidden />{c.label}
                    </a>
                  ))}
                </div>
              )}
              {(journey.duty_officers?.length ?? 0) > 1 && (
                <p className="text-sm text-muted-foreground">
                  DO team: {journey.duty_officers!.map(d => `${d.users?.full_name ?? 'Officer'}${d.is_lead ? ' (lead)' : ''}`).join(', ')}
                </p>
              )}
            </div>
          )}

          {/* Shift handoff — must be accepted before any call sign */}
          {isPendingAcknowledge && (
            <div className="rounded-xl border border-warning/30 bg-warning/10 p-4">
              <p className="text-base font-semibold text-foreground">This assignment is waiting for your answer</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Accept to take responsibility for this journey. You cannot send call signs until you do.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={onAcknowledge}
                  disabled={acknowledging || declining}
                  className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-lg font-bold text-primary-foreground shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
                >
                  {acknowledging ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Shield className="h-5 w-5" aria-hidden />}
                  {acknowledging ? 'Confirming…' : 'Accept assignment'}
                </button>
                <button
                  type="button"
                  onClick={onDecline}
                  disabled={acknowledging || declining}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  {declining ? 'Declining…' : 'Decline'}
                </button>
              </div>
            </div>
          )}

          {unsentDistress && (
            <div role="alert" className="space-y-3 rounded-xl border-2 border-destructive bg-destructive/10 p-4">
              <p className="flex items-start gap-3 text-destructive">
                <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
                <span>
                  <strong className="block text-lg leading-tight">{unsentDistress.state === 'refused' ? 'Broken Arrow NOT SENT.' : 'Broken Arrow NOT SENT YET.'} Command does not know.</strong>
                  <span className="mt-1 block text-sm">
                    {unsentDistress.state === 'refused'
                      ? `${unsentDistress.reason ?? 'The server did not accept it.'} Tell Command by radio or phone now, then try again.`
                      : `Saved on this phone at ${receiptTime(unsentDistress.at)}. It goes as soon as there is a connection. Until then, use the radio or call Command.`}
                  </span>
                </span>
              </p>
              {unsentDistress.state === 'refused' && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => onSend('broken_arrow')}
                  className="min-h-12 w-full rounded-xl bg-destructive px-4 text-base font-bold text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
                >
                  {sending ? 'Sending…' : 'Send Broken Arrow again'}
                </button>
              )}
            </div>
          )}

          {isBrokenArrow && !unsentDistress && (
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
              <p className="text-sm text-destructive">
                <strong>Broken Arrow: incident active.</strong> When the Cheetah is moving again, send Cocktail to resume.
                {emergencyStatus && (
                  <span className="mt-1 block font-medium" role="status">
                    {emergencyStatus.acknowledgedAt
                      ? `Command acknowledged at ${receiptTime(emergencyStatus.acknowledgedAt)}${emergencyStatus.acknowledgedBy ? ` (${emergencyStatus.acknowledgedBy})` : ''}.`
                      : 'Command has not acknowledged yet. If you hear nothing, call Command.'}
                  </span>
                )}
              </p>
            </div>
          )}

          {isTerminal && (
            <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
              Journey is <strong>{status.replace(/_/g, ' ')}</strong>. No further call signs available.
            </p>
          )}

          {/* Command follows the escort on Live Tracking only while location is shared. */}
          {!isPendingAcknowledge && !isTerminal && !location.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
              <p className="flex min-w-0 flex-1 items-start gap-2 text-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                Location is off. Command cannot follow you and Papa.
              </p>
              <button
                type="button"
                disabled={location.pending}
                onClick={location.onEnable}
                className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {location.pending ? 'Turning on…' : 'Turn on location'}
              </button>
            </div>
          )}

          {refused && !unsentDistress && !isTerminal && (
            <p role="status" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-foreground">
              <strong>{getCallSignLabel(refused.callSign)} was not accepted.</strong> {refused.reason}{' '}
              <Link href="/outbox" className="font-medium text-primary underline underline-offset-4">See the Outbox</Link>
            </p>
          )}

          {/* Where the officer's last report stands: on this phone, received by the server, acknowledged by Command. */}
          {lastReport && !unsentDistress && !isTerminal && (() => {
            const received = lastReport.state === 'received'
            const isEmergency = lastReport.callSign === 'broken_arrow'
            const steps: Array<{ key: string; label: string; done: boolean }> = [
              { key: 'phone', label: `On this phone${lastReport.queuedAt || !received ? ` ${receiptTime(lastReport.queuedAt ?? lastReport.at)}` : ''}`, done: true },
              { key: 'server', label: received ? `Server ${receiptTime(lastReport.at)}` : 'Server: waiting for connection', done: received },
            ]
            if (isEmergency && isBrokenArrow) {
              steps.push({
                key: 'command',
                label: emergencyStatus?.acknowledgedAt ? `Command ${receiptTime(emergencyStatus.acknowledgedAt)}` : 'Command: not yet',
                done: Boolean(emergencyStatus?.acknowledgedAt),
              })
            }
            return (
              <div
                role="status"
                className={cn(
                  'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm',
                  received ? 'border-border bg-muted/30' : 'border-warning/40 bg-warning/10',
                )}
              >
                <p className="font-semibold text-foreground">
                  {getCallSignLabel(lastReport.callSign)}
                  <span className="font-normal text-muted-foreground">
                    {received ? ' sent' : ' saved · sends when connected'}
                    {received && lastReport.incidentId ? ' · incident opened' : ''}
                  </span>
                </p>
                <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Where this report has got to">
                  {steps.map(step => (
                    <li key={step.key} className={cn('flex items-center gap-1 tabular-nums', step.done ? 'text-foreground' : 'text-muted-foreground')}>
                      {step.done
                        ? <CheckCircle className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
                        : received ? <Loader2 className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                      <span>{step.label}</span>
                      <span className="sr-only">{step.done ? ' (done)' : ' (waiting)'}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )
          })()}

          {/* SITREP every 3 minutes in transit: the clock and the one-tap check-in */}
          <SitrepTimer
            journeyId={journey.id}
            status={status}
            underWay={underWay}
            returning={sitrepReturning(returnDestination, stage === 'arrived')}
            lastStatusAt={updatedAt}
            travellingTo={travelling && travel ? travel.city : null}
            awayCity={awayCity}
            arrivedAt={arrivedName}
            transport={sitrepTransport}
          />

          {/* The next step */}
          {!isPendingAcknowledge && !isTerminal && (
            <section className="space-y-3" aria-label="Next step">
              {guidance && <p className="text-sm text-muted-foreground">{guidance}</p>}

              {/* Where the officer is standing, while that report stands. */}
              {position && (
                <div role="status" className="space-y-2 rounded-xl border border-info/30 bg-info/10 p-3 text-sm text-foreground">
                  <p className="flex items-start gap-2">
                    <MapPinCheck className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
                    <span>
                      <strong>
                        {waiting ? 'Vanguard' : `Arrived at ${arrivedName}`}
                      </strong>
                      {` · reported ${receiptTime(position.at)}. `}
                      {waiting
                        ? 'Command knows you are at Eagle Square waiting for Papa’s flight. Start the journey when Papa is with you.'
                        : 'Command knows you are there. It stands until your next call sign.'}
                    </span>
                  </p>
                  {canResume && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => onSend(status as CallSignKey)}
                      className="min-h-11 w-full rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:w-auto"
                    >
                      Not there yet: still moving
                    </button>
                  )}
                </div>
              )}

              {/* Waiting at Eagle Square before the pickup starts. */}
              {vanguardReady && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => onSend('vanguard', 'At Eagle Square, waiting for Papa’s flight to land')}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <PlaneLanding className="h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <span className="flex flex-col leading-tight">
                    <span className="text-base font-semibold text-foreground">Vanguard: I am at Eagle Square</span>
                    <span className="text-sm text-muted-foreground">Waiting for Papa’s flight to land. The journey has not started yet.</span>
                  </span>
                </button>
              )}

              {/* Reached the place this trip was going to. */}
              {arrivalName && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => onSend('arrived', arrivalName)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-success/40 bg-success/10 px-4 py-2 text-left hover:bg-success/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <MapPinCheck className="h-5 w-5 shrink-0 text-success" aria-hidden />
                  <span className="flex flex-col leading-tight">
                    <span className="text-base font-semibold text-foreground">Arrived at {arrivalName}</span>
                    <span className="text-sm text-muted-foreground">Tell Command you and Papa are there. SITREPs wait until you move again.</span>
                  </span>
                </button>
              )}

              {/* At the Theatre: where is Papa going next? */}
              {needsReturnChoice && (status === 'chapman' || status === 'dessert') && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => onEscort('nest')}
                    className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-bold text-primary-foreground shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
                  >
                    <Home className="h-5 w-5" aria-hidden />Escort back to Nest
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => onEscort('eagle_square')}
                    className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-bold text-primary-foreground shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
                  >
                    <Plane className="h-5 w-5" aria-hidden />Escort to Eagle Square
                  </button>
                </div>
              )}

              {/* On the way to another city: the one thing to do is report arrival. */}
              {travelling && travel && !isBrokenArrow && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void onTravel('arrive')}
                  className="flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-primary px-4 text-lg font-bold text-primary-foreground shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <PlaneLanding className="h-5 w-5" aria-hidden />}
                  We have arrived in {travel.city}
                </button>
              )}

              {next && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    if (next === 'complete') setCompletionOpen(true)
                    else onSend(next, isPlanned ? 'Journey started' : undefined)
                  }}
                  className={cn(
                    'flex min-h-14 w-full items-center justify-center gap-3 rounded-xl px-4 py-2 text-lg font-bold shadow-md',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                    next === 'complete' || isPlanned ? 'bg-success text-success-foreground' : 'bg-primary text-primary-foreground'
                  )}
                >
                  {sending ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden />
                    : next === 'complete' ? <CheckCircle className="h-5 w-5 shrink-0" aria-hidden />
                    : isPlanned ? <Play className="h-5 w-5 shrink-0" aria-hidden />
                    : <Navigation className="h-5 w-5 shrink-0" aria-hidden />}
                  <span className="flex flex-col items-start text-left leading-tight">
                    <span>
                      {isPlanned
                        ? `Start journey — ${getCallSignLabel(firstSign)}`
                        : next === 'complete' ? 'Confirm final duty checkpoint' : `Next: ${getCallSignLabel(next)}`}
                    </span>
                    {next !== 'complete' && meaningOf(next) && (
                      <span className="text-sm font-medium opacity-90">{meaningOf(next)}</span>
                    )}
                  </span>
                </button>
              )}

              {/* Leaving with Papa for another city: the duty stays open. */}
              {travelOffered && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setTravelOpen(true)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <Plane className="h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <span className="flex flex-col leading-tight">
                    <span className="text-base font-semibold text-foreground">I am travelling with Papa</span>
                    <span className="text-sm text-muted-foreground">To Abuja, Kaduna or another city. Your duty stays open.</span>
                  </span>
                </button>
              )}

              {canFinishEarly && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setCompletionOpen(true)}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-success/40 bg-success/10 px-3 text-base font-semibold text-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <CheckCircle className="h-4 w-4" aria-hidden />{awayCity ? `Finish duty in ${awayCity}` : 'Complete duty'}
                </button>
              )}

              {/* The full set of call signs, by their proper names. */}
              {!isPlanned && !travelling && (
                <div>
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">Call signs</h3>
                    <p className="text-xs text-muted-foreground">Tap one to send it</p>
                  </div>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {signs.map(sign => {
                      const { direction, severity } = getCallSignVisual(sign.key)
                      const Icon = PHASE_ICON[direction]
                      const isActive = currentSign === sign.key
                      const tag = isActive ? 'Current' : next === sign.key ? 'Next' : sign.report ? 'Report' : null
                      return (
                        <li key={sign.key}>
                          <button
                            type="button"
                            disabled={sending || isActive || sign.blocked}
                            aria-pressed={isActive}
                            onClick={() => onSend(sign.key)}
                            className={cn(
                              'flex min-h-14 w-full items-center gap-3 large-text:flex-wrap large-text:gap-y-1 rounded-xl border px-3 py-2 text-left',
                              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed',
                              isActive ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-muted/40',
                              !isActive && (sending || sign.blocked) && 'opacity-60',
                            )}
                          >
                            <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border', SEVERITY_SOFT[severity])} aria-hidden>
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1 leading-tight large-text:basis-24">
                              <span className="block text-base font-semibold text-foreground">{sign.name}</span>
                              <span className="block text-sm text-muted-foreground">{sign.meaning}</span>
                            </span>
                            {tag && (
                              <span className={cn(
                                'shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium',
                                isActive ? 'border-primary/40 bg-primary text-primary-foreground'
                                  : tag === 'Next' ? 'border-primary/40 text-primary'
                                  : 'border-border text-muted-foreground',
                              )}>
                                {tag}
                              </span>
                            )}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {trafficCurrent
                      ? `Command still sees this journey as ${getCallSignLabel(status)}. Tap ${getCallSignLabel(status)} when the traffic clears.`
                      : 'A report does not change the journey status.'}
                    {' '}Broken Arrow is the red bar below: press and hold.
                  </p>
                </div>
              )}

              {/* Changing the escort, or undoing travel. */}
              {hasCorrections && (
                <div className="rounded-xl border border-border">
                  <button
                    type="button"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen(open => !open)}
                    className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Corrections
                    <ChevronDown className={cn('h-4 w-4 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
                  </button>
                  {moreOpen && (
                    <div className="space-y-3 border-t border-border p-3">
                      {otherReturn && (
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => onEscort(otherReturn)}
                          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                        >
                          {otherReturn === 'nest' ? <Home className="h-4 w-4" aria-hidden /> : <Plane className="h-4 w-4" aria-hidden />}
                          Papa is going to {otherReturn === 'nest' ? 'the Nest' : 'Eagle Square'} instead
                        </button>
                      )}
                      {travelling && (
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => void onTravel('cancel')}
                          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                        >
                          Not travelling after all
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </CardContent>
      </Card>

      {!isTerminal && !isPendingAcknowledge && (
        <DistressButton
          active={isBrokenArrow}
          onTrigger={() => onSend('broken_arrow', 'Declared via press-and-hold distress button')}
        />
      )}
      <DutyCompletionDialog
        key={`${journey.id}:${returnDestination}:${travel?.city ?? ''}`}
        open={completionOpen}
        onOpenChange={setCompletionOpen}
        papaName={papaName}
        hasPapa={hasPapa}
        reasons={completionReasons}
        travel={travel}
        onConfirm={onComplete}
      />
      <TravelWithPapaDialog
        open={travelOpen}
        onOpenChange={setTravelOpen}
        papaName={papaName}
        onConfirm={city => onTravel('start', city)}
      />
    </div>
  )
}
