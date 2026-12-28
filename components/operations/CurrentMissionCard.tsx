"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { AlertTriangle, Check, ChevronRight, Eye, House, MapPinOff, Navigation, Phone, Plane } from 'lucide-react'
import { fetchEmergencyStatus, fetchReportHealth, receiptTime, sendSitrep, type EmergencyStatus } from '@/lib/journey-report'
import { callName } from '@/lib/call-name'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { CallSignChip } from '@/components/ui/call-sign-chip'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ActionChoices, ActionSign } from '@/components/route/ActionSign'
import { CallSignGlyph, CallSignLabel } from '@/components/route/CallSignGlyph'
import { ElapsedClock } from '@/components/route/EmergencyBand'
import { Hood } from '@/components/route/Hood'
import { NumberPlate } from '@/components/route/NumberPlate'
import { Fact, Facts, Row, Rows, Section } from '@/components/route/PageParts'
import { EmergencyTrail, Receipt } from '@/components/route/Receipt'
import { RouteLine, routeRunsIntoAction } from '@/components/route/RouteLine'
import { SnappedMark } from '@/components/route/SnappedLine'
import { useNavWide } from '@/components/route/shell'
import { useCelebrate } from '@/components/providers/CelebrateProvider'
import DistressButton from '@/components/operations/DistressButton'
import { sayWhenTold, useJourneyStatus, STATUS_CALL_SIGNS, EVENT_CALL_SIGNS, type LastReport } from '@/hooks/useJourneyStatus'
import type { DutyOfficer, OpsJourney } from '@/hooks/useMyOperations'
import {
  nextCallSignFor, firstCallSignFor, getCallSignLabel, SITREP_CODES, dbEnumToCallSignKey, type CallSignKey,
} from '@/lib/constants/call-signs'
import {
  arrivalPlace, arrivalPlaceName, isPositionCallSign, positionStands, vanguardOffered, type DOPosition,
} from '@/lib/do-position'
import { placeFrom, roadFor } from '@/lib/route/road'
import { routeSign } from '@/lib/route/signs'
import { useRouteForm } from '@/lib/route/use-size'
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
  type DOCompletionReason, type DOReturnDestination, type DOTravel, type DOTravelAction, type DutyStage,
} from '@/lib/duty-workflow'
import { sitrepReturning } from '@/lib/sitrep'
import { SitrepTimer, type SitrepTransport } from '@/components/operations/SitrepTimer'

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
  /** Beside the page title: the connection, and what is still on this phone. */
  live?: React.ReactNode
  /** Another assignment waiting for an answer. It stands first under the hood, never instead of the mission. */
  assignment?: React.ReactNode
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
  return { clock: formatLagosTime(at), rel, past: at.getTime() < now - 60_000 }
}

/** "8 min ago", short enough to stand beside a call sign. */
function ago(iso: string, now: number) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (Number.isNaN(minutes)) return ''
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min ago` : formatDistanceToNow(new Date(iso), { addSuffix: true })
}

const papaOf = (journey: OpsJourney) => (journey.papas ? `${journey.papas.title ?? ''} ${journey.papas.full_name}`.trim() : 'Unassigned Papa')
const telephone = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/** Whether a name fills more than two lines beside the number plate. The plate then stands on the call sign's row. */
function nameNeedsTheRow(name: string) {
  const PER_LINE = 15
  let lines = 1, used = 0
  for (const word of name.replace(/-/g, '- ').trim().split(/\s+/)) {
    if (word.length > PER_LINE) return true
    if (used && used + 1 + word.length > PER_LINE) { lines += 1; used = word.length } else used += (used ? 1 : 0) + word.length
  }
  return lines > 2
}

/** This officer's answer to an assignment. The mission card and the card for a second assignment share it. */
function useAssignmentAnswer({ journey, currentUserId, onChanged, onAcknowledged }: Pick<CurrentMissionCardProps, 'journey' | 'currentUserId' | 'onChanged' | 'onAcknowledged'>) {
  const supabase = createClient()
  const celebrate = useCelebrate()
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const [acknowledging, setAcknowledging] = useState(false)
  const [declining, setDeclining] = useState(false)
  const ackInFlight = useRef(false)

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
      variant: 'dark',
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

  return { acknowledging, declining, accept: () => void handleAcknowledge(), decline: () => void handleDecline() }
}

/** A second assignment, answered where it stands: the mission under way keeps the screen. */
export function NewAssignmentCard(props: Pick<CurrentMissionCardProps, 'journey' | 'currentUserId' | 'onChanged' | 'onAcknowledged'>) {
  const { journey } = props
  const { acknowledging, declining, accept, decline } = useAssignmentAnswer(props)
  const cheetah = journey.cheetahs?.call_sign ?? journey.cheetahs?.registration_number ?? null
  const leaves = journey.etd ?? journey.scheduled_departure
  const leavesAt = leaves && !Number.isNaN(Date.parse(leaves)) ? formatLagosTime(new Date(leaves)) : null
  return (
    <section aria-label="New assignment" role="status" className="rounded-xl bg-card px-4 pb-3 pt-3 text-card-foreground [@media(max-height:749px)]:pb-2.5 [@media(max-height:749px)]:pt-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h2 className="text-title-sm">New assignment</h2>
        <NumberPlate callSign={cheetah} />
      </div>
      <p className="mt-1.5 break-words text-row">{papaOf(journey)}</p>
      <p className="break-words text-body tabular-nums text-muted-foreground">{journey.origin} to {journey.destination}{leavesAt ? `, leaves ${leavesAt}` : ', no time planned'}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="dark" className="h-auto min-h-[3.125rem] flex-[1.4_1_8rem] text-[1.0625rem] font-bold" pending={acknowledging} disabled={declining} onClick={accept}>
          {!acknowledging && <Check aria-hidden="true" />}{acknowledging ? 'Accepting' : 'Accept'}
        </Button>
        <Button variant="outline" className="h-auto min-h-[3.125rem] flex-[1_1_6rem] text-[1.0625rem] font-bold" pending={declining} disabled={acknowledging} onClick={decline}>
          {declining ? 'Declining' : 'Decline'}
        </Button>
      </div>
    </section>
  )
}

/**
 * What a Duty Officer needs in the field: who, where, when, who to call, and
 * the next step as a single large button in the hood. Routine signs are one
 * tap with a 5s Undo; only Complete (confirm dialog) and Broken Arrow
 * (press-and-hold) ask for deliberate confirmation.
 *
 * This component owns the data: the journey's live status, the reports and
 * the assignment answer. MissionCardView below draws it.
 */
export default function CurrentMissionCard({
  journey, currentUserId, onChanged, onStatusPatched, onAcknowledged, live, assignment,
}: CurrentMissionCardProps) {
  const confirm = useConfirm()
  const { acknowledging, declining, accept, decline } = useAssignmentAnswer({ journey, currentUserId, onChanged, onAcknowledged })
  // Kept with a report saved without signal, so the Outbox can say what it is.
  const about = `${[journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(' ') || 'Papa'}: ${journey.origin} → ${journey.destination}`
  const {
    status: liveStatus, lastUpdated, rowUpdatedAt, sending, lastReport: ownReport, updateStatus, completeJourney,
    returnDestination: liveReturnDestination, startReturn, travel, recordTravel,
  } = useJourneyStatus(journey.id, { onChanged, about })
  // A refused report never happened: it says nothing about where the officer is.
  const lastReport = ownReport?.state === 'refused' ? null : ownReport
  const queryClient = useQueryClient()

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
      variant: 'dark',
    })) return false
    const recorded = await recordTravel(action, city)
    // Arrival puts the journey back in transit.
    if (recorded && action === 'arrive' && !isBrokenArrow) onStatusPatched('cocktail')
    return recorded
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
      onAcknowledge={accept}
      onDecline={decline}
      onSend={(key, notes) => void send(key, notes)}
      onEscort={destination => void escortReturn(destination)}
      onTravel={reportTravel}
      onComplete={completeJourney}
      position={position}
      sitrepTransport={sitrepTransport}
      live={live}
      assignment={assignment}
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
  /** Beside the page title: the connection, and what is still on this phone. */
  live?: React.ReactNode
  /** Another assignment waiting for an answer. */
  assignment?: React.ReactNode
}

const TRAFFIC: CallSignKey[] = ['blue_cocktail', 'red_cocktail', 're_order']

/** The small line in the orange action: the situation, then the verb. */
const SITUATION: Partial<Record<CallSignKey, string>> = {
  first_course: 'Leaving the Nest? Report',
  cocktail: 'On the road with Papa? Report',
  chapman: 'At the Theatre gate? Report',
  dessert: 'Leaving the Theatre? Report',
}
const AWAY_SITUATION: Partial<Record<CallSignKey, string>> = {
  first_course: 'Leaving the accommodation? Report',
  cocktail: 'On the road with Papa? Report',
  chapman: 'At the venue? Report',
  dessert: 'Leaving the venue? Report',
}

/**
 * The mission as the officer sees it. The hood holds who, the last call sign,
 * the route and the one next step; it puts itself at the top of the page. Under
 * it, in the order they are needed: a second assignment, the SITREP clock, what
 * can be reported now, who to call, then the rest.
 */
export function MissionCardView({
  journey, currentUserId, status, updatedAt, sending, lastReport: ownReport, emergencyStatus, returnDestination, travel,
  location, acknowledging, declining, onAcknowledge, onDecline, onSend: send, onEscort, onTravel, onComplete, position = null, sitrepTransport,
  live, assignment,
}: MissionCardViewProps) {
  const now = useNow(30_000)
  const wide = useNavWide()
  const [completionOpen, setCompletionOpen] = useState(false)
  const [travelOpen, setTravelOpen] = useState(false)
  const [trafficOpen, setTrafficOpen] = useState(false)
  // Where the SITREP clock is repeated in the hood while an assignment takes its place on a short phone.
  const [clockSlot, setClockSlot] = useState<HTMLElement | null>(null)

  // Which call sign was pressed here last, so that another report on its way is never called a Broken Arrow.
  const [pressed, setPressed] = useState<CallSignKey | null>(null)
  const onSend: typeof send = (callSign, notes) => { setPressed(callSign); return send(callSign, notes) }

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

  const papaName = papaOf(journey)
  const cheetahName = journey.cheetahs?.call_sign ?? journey.cheetahs?.registration_number ?? null
  const etd = timeWithCountdown(journey.etd ?? journey.scheduled_departure, now)
  const eta = timeWithCountdown(journey.eta ?? journey.scheduled_arrival, now)

  const lead = journey.duty_officers?.find(d => d.is_lead && d.user_id !== currentUserId)
  // Command is not here: the app holds no telephone number for it.
  const contacts = [
    // The Cheetah's driver stays behind when the DO travels on with Papa.
    journey.driver?.driver_phone && !travel
      ? { key: 'driver', role: 'Driver', name: journey.driver.driver_name, phone: journey.driver.driver_phone }
      : null,
    lead?.users?.phone
      ? { key: 'lead', role: 'Lead DO', name: lead.users.full_name, phone: lead.users.phone }
      : null,
  ].filter((c): c is { key: string; role: string; name: string | null; phone: string } => !!c)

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
    : returnDestination === 'eagle_square' ? 'Stay with Papa at Eagle Square until he has boarded. The plane does not have to take off first. Going with him? Report it under “If plans change”.'
    : selfArrival ? (isPlanned ? 'Papa is coming in his own transport. Your duty starts when he reaches the Theatre gate.' : 'Stay with Papa through the engagement. Finish after he has left in his own transport.')
    : needsReturnChoice && (status === 'chapman' || status === 'dessert') ? 'Stay with Papa until he finishes on stage. Then record where you are escorting him.'
    : travelOffered ? 'Finish when Papa has boarded. The plane does not have to take off first. Going with him? Report it under “If plans change”.'
    : null

  // Every call sign by its proper name, in the order the SOP lists them.
  // Broken Arrow is the press-and-hold button, so it is not a row.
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

  // The road is drawn from what the server has: a call sign still on its way,
  // or saved on this phone, moves the marker only once it has been received.
  const standing = position?.key ?? currentSign
  const [routed, setRouted] = useState({ status, sign: standing as string })
  if (!sending && lastReport?.state !== 'queued' && (routed.status !== status || routed.sign !== standing)) setRouted({ status, sign: standing })
  const road = roadFor({ ...journey, status: routed.status, do_return_destination: returnDestination, travel: travel ? { city: travel.city, arrivedAt: travel.arrivedAt } : null })
  const leaves = journey.etd ?? journey.scheduled_departure
  // The planned time is for the end of this journey, so it is shown only on the stretch that goes there.
  const endOfJourney = placeFrom(journey.destination, Boolean(journey.assigned_theatre_id))
  const planned = eta && !travel && !returnDestination && road.to?.name === endOfJourney?.name ? eta.clock : null
  const reportedAt = position?.at ?? (trafficCurrent && lastReport ? lastReport.at : updatedAt)
  const intoAction = routeRunsIntoAction(routed.sign, Boolean(next) && next !== 'complete' && !isPlanned && !isPendingAcknowledge)
  const emergency = isBrokenArrow || Boolean(unsentDistress)
  // Another officer may have sent it, or this phone may have been reloaded since. Then the page does not say it was sent from here.
  const distressReport = lastReport?.callSign === 'broken_arrow' ? lastReport : null
  const sendingDistress = sending && pressed === 'broken_arrow' && !distressReport
  const locationOff = !isPendingAcknowledge && !isTerminal && !location.enabled
  const routeForm = useRouteForm(wide || Boolean(assignment) || isPendingAcknowledge || Boolean(vanguardReady || position) || locationOff || Boolean(refused))

  const plateBelow = nameNeedsTheRow(papaName)
  const plate = journey.cheetahs && !travel ? { callSign: cheetahName, registration: journey.cheetahs.call_sign ? journey.cheetahs.registration_number : null } : null

  const finishSituation = !hasPapa ? 'Is the journey over?'
    : completionReasons.includes('papa_departed') ? 'Papa has left the Theatre?'
    : completionReasons.includes('nest_settled') && completionReasons.length > 1 ? 'Papa is settled, or has boarded?'
    : completionReasons.includes('nest_settled') ? 'Papa is settled at the Nest?'
    : completionReasons.length > 0 ? 'Papa has boarded his flight?' : 'Is your duty over?'

  // The one next step. It stands in the hood, and on the page itself only while the hood is red.
  const action = !isTerminal && !isPendingAcknowledge && !isBrokenArrow && (
    <>
      {/* At the Theatre: where is Papa going next? */}
      {needsReturnChoice && (status === 'chapman' || status === 'dessert') && (
        <ActionChoices
          label="Where are you escorting Papa?"
          disabled={sending}
          choices={[
            { key: 'nest', label: 'Escort back to Nest', icon: House, onClick: () => onEscort('nest') },
            { key: 'eagle_square', label: 'Escort to Eagle Square', icon: Plane, onClick: () => onEscort('eagle_square') },
          ]}
        />
      )}
      {/* On the way to another city: the one thing to do is report arrival. */}
      {travelling && travel && (
        <ActionSign situation="Landed with Papa? Report" label={`We have arrived in ${travel.city}`} busy={sending} onClick={() => void onTravel('arrive')} />
      )}
      {next && (
        <ActionSign
          situation={next === 'complete' ? finishSituation
            : isPlanned ? (selfArrival ? 'Papa is at the Theatre gate? Start journey' : 'Papa is in the car? Start journey')
            : (awayCity ? AWAY_SITUATION : SITUATION)[next] ?? 'Next, report'}
          label={next === 'complete' ? 'Complete duty' : getCallSignLabel(next)}
          end={intoAction && !emergency ? 'ring' : 'chevron'}
          busy={sending}
          onClick={() => {
            if (next === 'complete') setCompletionOpen(true)
            else onSend(next, isPlanned ? 'Journey started' : undefined)
          }}
        />
      )}
    </>
  )

  const calls = contacts.length > 0 && (
    <div className="flex rounded-xl bg-card text-card-foreground">
      {contacts.map(({ key, role, name, phone }) => (
        <a
          key={key}
          href={telephone(phone)}
          aria-label={`Call ${role}${name ? `, ${name}` : ''}`}
          className="relative flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3.5 py-2 before:absolute before:bottom-2.5 before:left-0 before:top-2.5 before:w-px before:bg-border first:before:hidden hover:bg-muted/50 active:bg-muted [@media(max-height:749px)]:min-h-[3.25rem]"
        >
          <Phone className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-caption text-muted-foreground">{role}</span>
            <span className="line-clamp-2 break-words text-row">{name || phone}</span>
          </span>
        </a>
      ))}
    </div>
  )

  const statusLine = isPendingAcknowledge || isPlanned
    ? etd ? (etd.past ? <span className="font-semibold text-warning-text">due out {etd.rel}</span> : `leaves ${etd.rel}`) : 'no time planned'
    : lastReport?.state === 'queued' ? 'saved, sends when connected'
    : sending ? 'sending'
    : updatedAt ? `${lastReport && !trafficCurrent && !position ? 'sent' : 'reported'} ${ago(reportedAt ?? updatedAt, now)}` : null

  return (
    <div className="space-y-3 [@media(max-height:749px)]:space-y-2.5">
      <Hood title="My Ops" status={live} tone={emergency ? 'emergency' : 'hood'}>
        {emergency ? (
          <div role="alert" className="px-5 pt-1 nav:grid nav:grid-cols-2 nav:items-start nav:gap-x-10 nav:px-7">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-3">
                <div className="-ml-5 min-w-0 max-w-[15rem] flex-1 nav:-ml-7"><SnappedMark /></div>
                <ElapsedClock since={unsentDistress?.at ?? updatedAt} className="text-clock-sm [@media(max-height:749px)]:text-clock-xs" />
              </div>
              <h2 className="mt-3.5 break-words text-[2rem] font-extrabold leading-9 tracking-[-0.022em] [@media(max-height:749px)]:mt-1.5 [@media(max-height:749px)]:text-[1.75rem] [@media(max-height:749px)]:leading-8">
                {unsentDistress ? <>{unsentDistress.state === 'refused' ? 'Broken Arrow NOT SENT.' : 'Broken Arrow NOT SENT YET.'} Command does not know.</>
                  : sendingDistress ? 'Sending Broken Arrow' : distressReport ? 'Broken Arrow sent' : 'Broken Arrow is active'}
              </h2>
              {unsentDistress && (
                <p className="mt-2 text-body-lg">
                  {unsentDistress.state === 'refused'
                    ? `${unsentDistress.reason ?? 'The server did not accept it.'} Tell Command by radio or phone now, then try again.`
                    : `Saved on this phone at ${receiptTime(unsentDistress.at)}. It goes as soon as there is a connection. Until then, use the radio or call Command.`}
                </p>
              )}
            </div>
            <div className="min-w-0">
              {!unsentDistress && !sendingDistress && !distressReport && (
                <div role="status" className="mt-3 space-y-2.5 [@media(max-height:749px)]:mt-2 nav:mt-1">
                  <p className="text-body-lg tabular-nums">
                    {updatedAt && <>Reported {receiptTime(updatedAt)}. </>}
                    {/* Said only when the record has been read. */}
                    {emergencyStatus && (emergencyStatus.acknowledgedAt
                      ? `Command acknowledged at ${receiptTime(emergencyStatus.acknowledgedAt)}.`
                      : 'If you hear nothing, call Command.')}
                  </p>
                  {emergencyStatus && (
                    <EmergencyTrail
                      reportedTime={updatedAt ? receiptTime(updatedAt) : null}
                      acknowledged={emergencyStatus.acknowledgedAt ? { by: emergencyStatus.acknowledgedBy, time: receiptTime(emergencyStatus.acknowledgedAt) } : null}
                    />
                  )}
                </div>
              )}
              {!unsentDistress && (sendingDistress || distressReport) && (
                <Receipt
                  kind="broken_arrow"
                  className="mt-4 [@media(max-height:749px)]:mt-2.5 nav:mt-1"
                  phoneTime={distressReport ? receiptTime(distressReport.queuedAt ?? distressReport.at) : null}
                  serverTime={distressReport ? receiptTime(distressReport.at) : null}
                  incidentOpened={Boolean(!sendingDistress && (emergencyStatus || distressReport?.incidentId))}
                  acknowledged={!sendingDistress && emergencyStatus?.acknowledgedAt ? { by: emergencyStatus.acknowledgedBy, time: receiptTime(emergencyStatus.acknowledgedAt) } : null}
                />
              )}
              {(contacts.length > 0 || unsentDistress?.state === 'refused') && (
                <div className="mt-5 flex flex-wrap gap-2 pb-1 [@media(max-height:749px)]:mt-3">
                  {unsentDistress?.state === 'refused' && (
                    <Button variant="dark" className="h-auto min-h-[3.75rem] flex-[1.5_1_12rem] whitespace-normal rounded-lg text-[1.125rem] font-bold hover:bg-foreground active:bg-foreground" pending={sending} onClick={() => onSend('broken_arrow')}>
                      {sending ? 'Sending' : 'Send Broken Arrow again'}
                    </Button>
                  )}
                  {contacts.map(({ key, role, name, phone }, index) => (
                    <Button
                      key={key} asChild variant={index === 0 && unsentDistress?.state !== 'refused' ? 'dark' : 'outline'}
                      className={cn('h-auto min-h-[3.75rem] whitespace-normal rounded-lg text-center', index === 0 && unsentDistress?.state !== 'refused' ? 'flex-[1.5_1_9rem] text-[1.125rem] font-bold hover:bg-foreground active:bg-foreground' : 'flex-[1_1_7rem] text-body-lg font-bold')}
                    >
                      <a href={telephone(phone)} aria-label={`Call ${role}${name ? `, ${name}` : ''}`}>
                        {index === 0 && <Phone aria-hidden="true" />}
                        <span className="min-w-0 break-words">Call {name ? callName(name) : role.toLowerCase()}</span>
                      </a>
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="nav:grid nav:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] nav:items-end nav:gap-x-6 nav:pb-2 nav:pr-4">
            <div className="min-w-0 nav:self-start nav:pt-2">
              <div className="flex items-start justify-between gap-3 px-5 pt-1 nav:px-7">
                <h2 className="min-w-0 text-papa [overflow-wrap:anywhere] [@media(max-height:749px)]:text-papa-sm">{papaName}</h2>
                {plate && !plateBelow && <NumberPlate {...plate} stacked className="pt-1" />}
              </div>
              <div className={cn('px-5 nav:px-7 nav:pt-3.5', routeForm === 'tall' ? 'pt-3.5' : 'pt-2.5 [@media(max-height:749px)]:pt-2')}>
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <h3 className="text-title-lg">{position ? getCallSignLabel(position.key) : routeSign(status).word}</h3>
                  {statusLine && <span className="min-w-0 flex-1 text-body tabular-nums text-muted-foreground">{statusLine}</span>}
                  {plate && plateBelow && <NumberPlate callSign={plate.callSign} className="self-center" />}
                  {assignment && <span ref={setClockSlot} aria-hidden="true" className="hidden whitespace-nowrap text-body tabular-nums text-muted-foreground [@media(max-height:749px)]:inline" />}
                </div>
                {/* A traffic report or a position stands beside the status, which it does not change. */}
                {trafficCurrent && <CallSignChip callSign={currentSign} className="mt-1" />}
                {position && !isPlanned && <CallSignChip callSign={status} className="mt-1" />}
                {lastReport && !isTerminal ? (
                  <Receipt className="mt-[5px]" serverTime={lastReport.state === 'received' ? receiptTime(lastReport.at) : null} />
                ) : underWay && updatedAt && !sending ? (
                  <p className="mt-[5px] flex items-center gap-[5px] text-caption font-semibold leading-5 tabular-nums">
                    <Eye className="h-[17px] w-[17px] shrink-0 text-success-text" strokeWidth={2.4} aria-hidden="true" />
                    Command can see it, since {receiptTime(reportedAt ?? updatedAt)}
                  </p>
                ) : null}
              </div>
            </div>
            <div className={cn('min-w-0 nav:pt-2', routeForm === 'tall' ? 'pt-[26px]' : 'pt-3 [@media(max-height:749px)]:pt-3.5')}>
              {road.to && (
                <RouteLine
                  form={routeForm}
                  sign={routed.sign}
                  stops={[...road.before, ...(road.from ? [road.from] : [])].map((place, index, all) => ({
                    name: place.name,
                    // Only the time he is due to leave is on record here, not when he left each stop.
                    time: isPlanned && index === all.length - 1 && etd ? etd.clock : null,
                  }))}
                  destination={{ name: road.to.name, planned }}
                  reportedAt={reportedAt && !isPlanned ? receiptTime(reportedAt) : position ? receiptTime(position.at) : null}
                  intoAction={intoAction}
                />
              )}
              <div className="px-3">
                {isPendingAcknowledge ? (
                  <>
                    <ActionSign situation="Waiting for your answer" label="Accept assignment" busy={acknowledging} busyLabel="Accepting" disabled={declining} onClick={onAcknowledge} />
                    <Button variant="outline" className="mt-2 h-auto min-h-[3.125rem] w-full text-[1.0625rem] font-bold" pending={declining} disabled={acknowledging} onClick={onDecline}>
                      {declining ? 'Declining' : 'Decline'}
                    </Button>
                  </>
                ) : action}
              </div>
            </div>
          </div>
        )}
      </Hood>

      <div className="space-y-3 [@media(max-height:749px)]:space-y-2.5 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-6 xl:space-y-0">
        {/* What is needed while driving. */}
        <div className="min-w-0 space-y-3 [@media(max-height:749px)]:space-y-2.5">
          {assignment}

          {emergency && (
            <div className="flex min-h-14 items-center gap-3 rounded-xl bg-card px-3.5 py-2.5 text-card-foreground">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-row">{papaName}</span>
                <span className="block break-words text-caption tabular-nums text-muted-foreground">{journey.origin} to {journey.destination}{eta ? `, planned ${eta.clock}` : ''}</span>
              </span>
              {plate && <NumberPlate callSign={plate.callSign} />}
            </div>
          )}
          {emergency && action}

          {/* The red hood has no place for the answer, but the journey can still be accepted. */}
          {emergency && isPendingAcknowledge && (
            <div className="flex flex-wrap gap-2">
              <Button variant="dark" className="h-auto min-h-14 flex-[1.5_1_11rem] whitespace-normal text-[1.0625rem] font-bold" pending={acknowledging} disabled={declining} onClick={onAcknowledge}>
                {acknowledging ? 'Accepting' : 'Accept assignment'}
              </Button>
              <Button variant="outline" className="h-auto min-h-14 flex-[1_1_7rem] text-[1.0625rem] font-bold" pending={declining} disabled={acknowledging} onClick={onDecline}>
                {declining ? 'Declining' : 'Decline'}
              </Button>
            </div>
          )}
          {isPendingAcknowledge && (
            <p className="px-2 text-body text-muted-foreground">Accept to take responsibility for this journey. You cannot send call signs until you do.</p>
          )}
          {isTerminal && <p className="rounded-xl bg-card p-4 text-body text-card-foreground">This journey is {status}. No further call signs can be sent.</p>}

          {refused && !unsentDistress && !isTerminal && (
            <p role="status" className="flex items-start gap-2.5 rounded-lg bg-destructive-wash px-3.5 py-2.5 text-body text-foreground">
              <AlertTriangle className="h-5 w-5 shrink-0 text-destructive-text" aria-hidden="true" />
              <span className="min-w-0"><strong>{getCallSignLabel(refused.callSign)} was not accepted.</strong> {refused.reason}{' '}
                <Link href="/outbox" className="-my-3 inline-block py-3 font-bold underline underline-offset-4">See the Outbox</Link></span>
            </p>
          )}

          {/* Command follows the escort on Live Tracking only while location is shared. */}
          {locationOff && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
              <MapPinOff className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
              <p className="min-w-0 flex-[1_1_10rem]">Location is off. Command cannot follow you and Papa.</p>
              <Button variant="outline" pending={location.pending} onClick={location.onEnable}>{location.pending ? 'Turning on' : 'Turn on location'}</Button>
            </div>
          )}

          {/* SITREP every 3 minutes in transit: the clock, the one-tap check-in and traffic. */}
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
            onTraffic={() => setTrafficOpen(true)}
            clockSlot={clockSlot}
          />

          {!emergency && calls}

          {!isPendingAcknowledge && !isTerminal && (vanguardReady || arrivalName || position) && (
            <Rows>
              {/* Waiting at Eagle Square before the pickup starts. */}
              {vanguardReady && (
                <ReportRow sign="vanguard" title="Vanguard: I am at Eagle Square" detail="Waiting for Papa’s flight. The journey has not started." disabled={sending} onClick={() => onSend('vanguard', 'At Eagle Square, waiting for Papa’s flight to land')} />
              )}
              {/* Reached the place this trip was going to. */}
              {arrivalName && (
                <ReportRow sign="arrived" title={`Arrived at ${arrivalName}`} detail="Tell Command. SITREPs wait until you move again." disabled={sending} onClick={() => onSend('arrived', arrivalName)} />
              )}
              {/* Where the officer is standing, while that report stands. */}
              {position && (
                <li role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
                  <CallSignGlyph sign={position.key} />
                  <span className="min-w-0 flex-[1_1_12rem]">
                    <span className="block text-row tabular-nums">{waiting ? 'Vanguard' : `Arrived at ${arrivedName}`}, reported {receiptTime(position.at)}</span>
                    <span className="block text-caption text-muted-foreground">
                      {waiting
                        ? 'Command knows you are at Eagle Square waiting for Papa’s flight. Start the journey when Papa is with you.'
                        : 'Command knows you are there. It stands until your next call sign.'}
                    </span>
                  </span>
                  {canResume && <Button variant="outline" disabled={sending} onClick={() => onSend(status as CallSignKey)}>Not there yet: still moving</Button>}
                </li>
              )}
            </Rows>
          )}

          {!isTerminal && !isPendingAcknowledge && (
            <DistressButton
              active={isBrokenArrow}
              // Never held up by another call sign: on a dead network that send takes 15 seconds to give up.
              sending={sending && emergency}
              onResume={() => onSend('cocktail')}
              onTrigger={() => onSend('broken_arrow', 'Declared via press-and-hold distress button')}
            />
          )}
        </div>

        {/* What is looked up at a stop. Beside the rest on a wide screen. */}
        <div className="min-w-0 space-y-3">
          {/* The full set of call signs, by their proper names. */}
          {!isPendingAcknowledge && !isTerminal && !isPlanned && !travelling && (
            <section aria-label="Call signs" className="pt-2 xl:pt-0">
              <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-3 px-2 nav:px-0">
                <h3 className="text-title-sm">Call signs</h3>
                <p className="text-caption text-muted-foreground">Tap one to send it</p>
              </div>
              <ul role="list" className="overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)] nav:grid nav:grid-cols-2 nav:gap-x-4 xl:block">
                {signs.map(sign => {
                  const isActive = currentSign === sign.key
                  const tag = isActive ? 'Current' : next === sign.key ? 'Next' : sign.report ? 'Report' : null
                  return (
                    <li key={sign.key} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                      <button
                        type="button"
                        disabled={sending || isActive || sign.blocked}
                        aria-pressed={isActive}
                        onClick={() => onSend(sign.key)}
                        className={cn(
                          'flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] active:bg-muted disabled:cursor-not-allowed disabled:bg-transparent',
                          isActive && 'shadow-[inset_4px_0_0_hsl(var(--marker))] disabled:bg-primary-wash [--sf:var(--primary-wash)]',
                        )}
                      >
                        <CallSignLabel sign={sign.key} meaning={sign.meaning} className={cn('flex-1', !isActive && sign.blocked && '[&_span]:text-muted-foreground')} />
                        {tag && <span className={cn('shrink-0 text-caption', isActive || tag === 'Next' ? 'font-bold' : 'text-muted-foreground')}>{!isActive && sign.blocked ? 'Not yet' : tag}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-2 px-2 text-caption text-muted-foreground nav:px-0">
                {trafficCurrent
                  ? `Command still sees this journey as ${getCallSignLabel(status)}. Tap ${getCallSignLabel(status)} when the traffic clears.`
                  : 'A report does not change the journey status.'}
                {' '}Broken Arrow has its own button: press and hold.
              </p>
            </section>
          )}

          {/* Leaving with Papa for another city, finishing early, and changing what was recorded. */}
          {!isPendingAcknowledge && !isTerminal && (travelOffered || canFinishEarly || hasCorrections) && (
            <Section title="If plans change" className="pt-2 xl:pt-0">
              <Rows>
                {travelOffered && <Row title="I am travelling with Papa" detail="To Abuja, Kaduna or another city. Your duty stays open." trailing={ROW_END} onOpen={() => setTravelOpen(true)} />}
                {otherReturn && <Row title={`Papa is going to ${otherReturn === 'nest' ? 'the Nest' : 'Eagle Square'} instead`} detail="Changes the escort you recorded." trailing={ROW_END} onOpen={() => { if (!sending) onEscort(otherReturn) }} />}
                {travelling && <Row title="Not travelling after all" detail="Removes the report. Your duty continues at Eagle Square." trailing={ROW_END} onOpen={() => { if (!sending) void onTravel('cancel') }} />}
                {canFinishEarly && <Row title={awayCity ? `Finish duty in ${awayCity}` : 'Complete duty'} detail={awayCity ? 'When he is settled, or has boarded.' : 'If it ends before the next call sign.'} trailing={ROW_END} onOpen={() => setCompletionOpen(true)} />}
              </Rows>
            </Section>
          )}

          <Section title="This duty" className="pt-2 xl:pt-0">
            <div className="rounded-xl bg-card px-4 text-card-foreground [--sf:var(--card)]">
              {guidance && <p className="pt-3.5 text-body">{guidance}</p>}
              {hasPapa && !isTerminal && stages.length > 1 && <DutyStages stages={stages} />}
              <Facts>
                <div className="flex min-h-[56px] items-center gap-3 py-2">
                  <dt className="w-24 shrink-0 text-caption text-muted-foreground">Route</dt>
                  <dd className="min-w-0 flex-1 break-words text-row">
                    {travel ? (travelling ? `Eagle Square to ${travel.city}` : `Out of station, ${travel.city}`) : `${journey.origin} to ${journey.destination}`}
                  </dd>
                  {mapsHref && (
                    <dd>
                      <Button asChild variant="outline" size="icon">
                        <a href={mapsHref} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${journey.destination} in Google Maps`}>
                          <Navigation aria-hidden="true" />
                        </a>
                      </Button>
                    </dd>
                  )}
                </div>
                {!travel && (
                  <Fact name="Times" detail={[etd && `Departure ${etd.rel}`, eta && `arrival ${eta.rel}`].filter(Boolean).join(', ')}>
                    <span className="tabular-nums">{leaves && etd ? `Leaves ${etd.clock}` : 'No departure time'}, {eta ? `arrives ${eta.clock}` : 'no arrival time'}</span>
                  </Fact>
                )}
                {((journey.duty_officers?.length ?? 0) > 1 || isLead) && (
                  <Fact name="Officers" detail={isLead ? 'You are the Team Lead' : null}>
                    {(journey.duty_officers?.length ?? 0) > 1 ? journey.duty_officers!.map(d => `${d.users?.full_name ?? 'Officer'}${d.is_lead ? ' (lead)' : ''}`).join(', ') : 'You'}
                  </Fact>
                )}
                {!isPendingAcknowledge && !isTerminal && location.enabled && <Fact name="Location" detail="Command can follow you and Papa">On</Fact>}
              </Facts>
            </div>
          </Section>
        </div>
      </div>

      <Dialog open={trafficOpen} onOpenChange={setTrafficOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report traffic</DialogTitle>
            <DialogDescription>Command sees it at once. The journey stays at {getCallSignLabel(status)}.</DialogDescription>
          </DialogHeader>
          <ul role="list" className="mt-3 overflow-hidden rounded-lg bg-muted [--sf:var(--muted)]">
            {signs.filter(sign => TRAFFIC.includes(sign.key)).map(sign => (
              <li key={sign.key} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                <button
                  type="button" disabled={sending || sign.blocked || currentSign === sign.key}
                  onClick={() => { setTrafficOpen(false); onSend(sign.key) }}
                  className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left focus-visible:outline-offset-[-3px] active:bg-accent disabled:cursor-not-allowed"
                >
                  <CallSignLabel sign={sign.key} meaning={sign.meaning} className="flex-1" />
                  {currentSign === sign.key ? <span className="text-caption font-bold">Current</span> : ROW_END}
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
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

const ROW_END = <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" />

/** One report the officer can send now: its drawing, what it says, and what it does. */
function ReportRow({ sign, title, detail, disabled, onClick }: { sign: CallSignKey; title: string; detail: string; disabled: boolean; onClick: () => void }) {
  return (
    <li className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
      <button
        type="button" disabled={disabled} onClick={onClick}
        className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] active:bg-muted disabled:cursor-not-allowed disabled:text-muted-foreground"
      >
        <CallSignGlyph sign={sign} />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-row">{title}</span>
          <span className="block text-caption text-muted-foreground">{detail}</span>
        </span>
        {ROW_END}
      </button>
    </li>
  )
}

/** The stages of the duty as a road: covered, where he is, still ahead. */
function DutyStages({ stages }: { stages: DutyStage[] }) {
  return (
    <ol className="-mx-1 flex items-start py-3.5" aria-label="Stages of this duty">
      {stages.map((item, index) => (
        <li key={item.key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center" aria-current={item.state === 'current' ? 'step' : undefined}>
          <span className="flex h-4 w-full items-center" aria-hidden="true">
            <span className={cn('h-0 flex-1 border-t-[3px]', index === 0 ? 'border-transparent' : item.state === 'todo' ? 'border-dashed border-input' : 'border-foreground')} />
            <span className={cn('shrink-0 rounded-full', item.state === 'done' ? 'h-3 w-3 bg-foreground' : item.state === 'current' ? 'h-4 w-4 bg-marker' : 'h-3 w-3 border-[2.5px] border-input')} />
            <span className={cn('h-0 flex-1 border-t-[3px]', index === stages.length - 1 ? 'border-transparent' : item.state === 'done' ? 'border-foreground' : 'border-dashed border-input')} />
          </span>
          <span className={cn('max-w-full break-words px-0.5 text-caption', item.state === 'current' ? 'font-bold text-foreground' : 'text-muted-foreground')}>
            {item.label}
            <span className="sr-only">{item.state === 'done' ? ' (done)' : item.state === 'current' ? ' (now)' : ''}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}
