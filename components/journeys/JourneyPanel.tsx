'use client'

import { formatDistanceToNow } from 'date-fns'
import { FileText, History, MoreVertical, Pencil, Phone, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { RouteLink } from '@/components/route/ActionSign'
import { CallSignLabel } from '@/components/route/CallSignGlyph'
import { RouteTrack } from '@/components/route/JourneyRow'
import { NumberPlate } from '@/components/route/NumberPlate'
import { Fact, Facts, SidePanel } from '@/components/route/PageParts'
import { CallDutyOfficer } from '@/components/journeys/CallDutyOfficer'
import { dayAndTime, inWords, papaNameOf, phaseOf } from '@/components/journeys/journey-facts'
import { useNow } from '@/hooks/useNow'
import { journeyTime } from '@/lib/journey-time'
import { trackPlan } from '@/lib/route/geometry'
import { roadFor, STOP_NAMES, STOPS } from '@/lib/route/road'
import { routeSign } from '@/lib/route/signs'

export type PanelJourney = {
  id: string
  status: string
  origin: string
  destination: string
  journey_type?: string | null
  assigned_theatre_id?: string | null
  do_return_destination?: string | null
  notes: string | null
  created_at: string
  updated_at?: string | null
  eta: string | null
  etd: string | null
  papas: { full_name: string; title: string } | null
  cheetahs: { call_sign: string | null; registration_number: string; driver_name?: string; driver_phone?: string } | null
  assigned_do?: { full_name: string } | null
  journey_duty_officers?: { user_id: string; status: string }[] | null
  nests?: { name: string } | null
  eagle_squares?: { name: string } | null
}

export interface JourneyPanelProps {
  journey: PanelJourney
  programName?: string | null
  finished: boolean
  /** What became of a journey that never ran. It can still be edited, to move it to another programme. */
  outcome?: string
  /** The duty officer, for those allowed to ring him. */
  callOfficerId?: string | null
  /** How a finished journey went, for those who may read it. */
  onSummary?: () => void
  /** Whether the call-sign dialog would accept this officer. */
  canUpdate: boolean
  canEdit: boolean
  /** Only those who plan journeys can open the Ops Monitor from here. */
  showMonitor: boolean
  onClose: () => void
  onUpdateStatus: () => void
  onTimeline: () => void
  onEdit: () => void
  onDelete: () => void
}

/** The width of the road, so that it also fits a phone 320 wide. */
const ROAD = 280
const Missing = ({ children }: { children: string }) => <span className="text-warning-text">{children}</span>

/** The journey chosen in the list: where it is on the road, who is on it, and the one next thing to do. */
export function JourneyPanel({
  journey, programName, finished, outcome, callOfficerId, onSummary, canUpdate, canEdit, showMonitor, onClose, onUpdateStatus, onTimeline, onEdit, onDelete,
}: JourneyPanelProps) {
  const name = papaNameOf(journey)
  const sign = routeSign(journey.status)
  const road = roadFor(journey)
  const drawn = trackPlan(road, sign.glyph, ROAD) !== null
  const leaves = dayAndTime(journey.etd), arrives = dayAndTime(journey.eta)
  const car = journey.cheetahs
  const team = (journey.journey_duty_officers ?? []).filter(row => row.status !== 'rejected').length
  const driver = car?.driver_name?.trim()
  // Without an officer nobody can be told, so that comes before a call sign.
  const mayEdit = canEdit && (!finished || Boolean(outcome))
  // The countdown is on the time still to come: the departure until he leaves, then the arrival.
  const now = useNow(30_000)
  const waiting = !finished && phaseOf(journey.status) === 'planned'
  const leaving = waiting ? journeyTime(journey.etd, now, true) : null
  const arriving = !finished && !waiting ? journeyTime(journey.eta, now, false) : null
  const needsOfficer = canEdit && !finished && !journey.assigned_do && phaseOf(journey.status) === 'planned'

  return (
    <SidePanel
      title={name}
      detail={`${journey.origin} to ${journey.destination}`}
      onClose={onClose}
      actions={(
        <>
          {needsOfficer && <Button variant="dark" className="!basis-full" onClick={onEdit}>Choose a duty officer</Button>}
          {canUpdate && !finished && (
            <Button variant={needsOfficer ? 'outline' : 'dark'} className="!basis-full" aria-label={`Update status of ${name}`} onClick={onUpdateStatus}>Update status</Button>
          )}
          {journey.status === 'broken_arrow' && showMonitor && (
            <Button asChild variant="outline" className="!basis-full"><RouteLink href="/operations-monitor">Open Ops Monitor</RouteLink></Button>
          )}
          {onSummary && <Button variant="dark" className="!basis-full" aria-label={`Summary of the journey for ${name}`} onClick={onSummary}><FileText aria-hidden="true" />Journey summary</Button>}
          {callOfficerId && journey.assigned_do && !finished && <CallDutyOfficer officerId={callOfficerId} name={journey.assigned_do.full_name || 'the duty officer'} />}
          {car?.driver_phone && !finished && (
            <Button asChild variant="outline" className="h-auto min-h-11 !basis-full whitespace-normal py-2">
              <a href={`tel:${car.driver_phone}`} aria-label={driver ? `Call ${driver}, the driver` : 'Call the driver'}><Phone aria-hidden="true" /><span className="min-w-0 break-words">Call {driver || 'the driver'}</span></a>
            </Button>
          )}
          {mayEdit
            ? <Button variant="outline" className="!basis-20" aria-label={`Edit journey for ${name}`} onClick={onEdit}><Pencil aria-hidden="true" />Edit</Button>
            : <Button variant="outline" className="!basis-28" aria-label={`Timeline of ${name}`} onClick={onTimeline}><History aria-hidden="true" />Timeline</Button>}
          {canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="!flex-none" aria-label={`More for ${name}`}><MoreVertical aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {mayEdit && <DropdownMenuItem onSelect={onTimeline} aria-label={`Timeline of ${name}`}><History className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Timeline</DropdownMenuItem>}
                <DropdownMenuItem onSelect={onDelete} aria-label={`Delete journey for ${name}`} className="text-destructive-text focus:text-destructive-text"><Trash2 className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Delete journey</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      )}
    >
      {drawn && (
        <div className="mb-4" style={{ width: ROAD }}>
          <RouteTrack road={road} sign={sign} width={ROAD} />
          <div aria-hidden="true" className="mt-1.5 flex justify-between text-caption text-muted-foreground">
            {STOPS.map(stop => <span key={stop}>{STOP_NAMES[stop]}</span>)}
          </div>
        </div>
      )}
      <Facts className="border-y border-border">
        {outcome && <Fact name="Outcome">{outcome}</Fact>}
        <Fact name="Call sign" detail={`Updated ${formatDistanceToNow(new Date(journey.updated_at ?? journey.created_at), { addSuffix: true })}`}>
          <CallSignLabel sign={journey.status} meaning className="max-w-full flex-wrap gap-y-1 font-normal" />
        </Fact>
        <Fact name="Leaves" detail={leaving?.countdown ? <span className={leaving.late ? 'font-semibold text-warning-text' : undefined}>{leaving.countdown}</span> : undefined}>{inWords(leaves) || <span className="font-normal text-muted-foreground">No time given</span>}</Fact>
        <Fact name="Arrives" detail={arriving?.countdown ?? undefined}>{inWords(arrives) || <span className="font-normal text-muted-foreground">No time given</span>}</Fact>
        <Fact name="Duty officer" detail={team > 1 ? `and ${team - 1} more` : undefined}>
          {journey.assigned_do?.full_name || (finished ? 'None recorded' : <Missing>No duty officer</Missing>)}
        </Fact>
        <Fact name="Cheetah" detail={driver ? `Driver ${driver}` : undefined}>
          {car?.call_sign ? <NumberPlate className="max-w-full flex-wrap" callSign={car.call_sign} registration={car.registration_number} />
            : car?.registration_number || (/self[-\s]?driven/i.test(`${journey.origin} ${journey.destination}`) ? 'His own transport' : finished ? 'None recorded' : <Missing>No Cheetah</Missing>)}
        </Fact>
        {(journey.nests?.name || journey.eagle_squares?.name) && (
          <Fact name={journey.nests?.name ? 'Nest' : 'Eagle Square'}>{journey.nests?.name || journey.eagle_squares?.name}</Fact>
        )}
        {programName && <Fact name="Programme">{programName}</Fact>}
        {journey.notes && <Fact name="Notes"><span className="whitespace-pre-line font-normal">{journey.notes}</span></Fact>}
      </Facts>
    </SidePanel>
  )
}
