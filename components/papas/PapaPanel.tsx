'use client'

import { Camera, MoreVertical, Phone, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Fact, Facts, SidePanel } from '@/components/route/PageParts'
import { arrivalLine } from '@/components/papas/papa-arrivals'
import { assistantNames, entourageLine, papaInitials, papaLine, papaName, stageNeeds, type PapaFacts } from '@/components/papas/papa-facts'
import { entourageOf, speakingDay, speakingSlots } from '@/components/papas/briefing-values'
import { withoutSpeakerDetails } from '@/lib/constants/papaBriefingFields'

type PanelPapa = PapaFacts & {
  id: string
  phone?: string | null
  profile_photo_url?: string | null
  airline?: string | null
  flight_number?: string | null
  flight_arrival_time?: string | null
  arrival_city?: string | null
  mic_preference?: string | null
  entourage_count?: number | null
}

export interface PapaPanelProps {
  papa: PanelPapa
  programName?: string | null
  canManage: boolean
  onClose: () => void
  onOpenProfile: () => void
  onEdit: () => void
  onChangePhoto: () => void
  onDelete: () => void
}

const Missing = ({ children }: { children: string }) => <span className="text-warning-text">{children}</span>

/** The Papa chosen in the list: what an officer asks about first, and the way to the rest. */
export function PapaPanel({ papa: storedPapa, programName, canManage, onClose, onOpenProfile, onEdit, onChangePhoto, onDelete }: PapaPanelProps) {
  const papa = withoutSpeakerDetails(storedPapa)
  const flight = [papa.airline, papa.flight_number].filter(Boolean).join(' ')
  const arrives = arrivalLine(papa)
  const slots = speakingSlots(papa.speaking_schedule)
  const needs = stageNeeds(papa)
  const people = entourageLine(papa, entourageOf(papa))
  // The one thing still to do comes first; with nothing missing, the full profile does.
  const needsFlight = canManage && !flight && !arrives

  return (
    <SidePanel
      title={papaName(papa)}
      detail={papaLine(papa) || undefined}
      leading={(
        <span className="flex h-[76px] w-[76px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-title">
          {papa.profile_photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={papa.profile_photo_url} alt="" className="h-full w-full object-cover object-top" />
          ) : papaInitials(papa)}
        </span>
      )}
      onClose={onClose}
      actions={(
        <>
          {needsFlight
            ? <Button variant="dark" className="!basis-full" onClick={onEdit}>Add flight details</Button>
            : <Button variant="dark" className="!basis-full" onClick={onOpenProfile}>Open profile</Button>}
          {papa.phone && (
            <Button asChild variant="outline" className="h-auto min-h-11 !basis-full whitespace-normal py-2">
              <a href={`tel:${papa.phone}`}><Phone aria-hidden="true" /><span className="min-w-0 break-words">Call {papa.full_name}</span></a>
            </Button>
          )}
          {needsFlight
            ? <Button variant="outline" className="!basis-24" onClick={onOpenProfile}>Open profile</Button>
            : canManage && <Button variant="outline" className="!basis-24" onClick={onEdit} aria-label={`Edit ${papa.full_name}`}>Edit</Button>}
          {canManage && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="!flex-none" aria-label={`More for ${papa.full_name}`}><MoreVertical aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onChangePhoto}><Camera className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{papa.profile_photo_url ? 'Change photo' : 'Add photo'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={onDelete} aria-label={`Delete ${papa.full_name}`} className="text-destructive-text focus:text-destructive-text"><Trash2 className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />Delete Papa</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      )}
    >
      <Facts className="border-y border-border">
        <Fact name="Flight" detail={flight ? arrives || undefined : papa.arrival_city && !arrives ? papa.arrival_city : undefined}>
          {flight || arrives || <Missing>No flight details</Missing>}
          {flight && !arrives && <span className="mt-0.5 block text-caption font-semibold text-warning-text">No arrival time</span>}
        </Fact>
        <Fact name={papa.is_music_minister ? 'Ministers' : 'Speaks'} detail={slots.slice(1).map(slot => [speakingDay(slot.day), slot.time].filter(Boolean).join(' ')).filter(Boolean).join(', ') || undefined}>
          {slots.length ? [speakingDay(slots[0].day), slots[0].time].filter(Boolean).join(' ') || slots[0].topic || 'Time not given' : <span className="font-normal text-muted-foreground">No times given</span>}
        </Fact>
        <Fact name="Stage" detail={needs.join(', ') || undefined}>
          {papa.mic_preference || <span className="font-normal text-muted-foreground">No mic chosen</span>}
        </Fact>
        <Fact name="Entourage" detail={assistantNames(papa) || undefined}>
          {people || <span className="font-normal text-muted-foreground">Nobody recorded</span>}
        </Fact>
        {programName && <Fact name="Programme">{programName}</Fact>}
      </Facts>
    </SidePanel>
  )
}
