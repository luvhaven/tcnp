'use client'

import { Phone, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { papaAssistants, speakingDay, speakingSlots, type PapaAssistant, type SpeakingSlot } from '@/components/papas/briefing-values'

/** A Papa's speaking times and assistants, shown and edited the same way everywhere. */

export function SpeakingSlotList({ value }: { value: unknown }) {
  return (
    <ul role="list" className="divide-y divide-border">
      {speakingSlots(value).map((slot, index) => (
        <li key={index} className="py-2.5 text-body">
          <span className="font-bold">{[speakingDay(slot.day), slot.time].filter(Boolean).join(' ') || 'Time not given'}</span>
          {slot.topic && <span className="mt-0.5 block break-words text-caption text-muted-foreground">{slot.topic}</span>}
        </li>
      ))}
    </ul>
  )
}

export function PapaAssistantList({ value }: { value: unknown }) {
  return (
    <ul role="list" className="divide-y divide-border">
      {papaAssistants(value).map((assistant, index) => (
        <li key={index} className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 py-1 text-body">
          <span className="min-w-0 break-words">
            <span className="font-bold">{assistant.name || 'Unnamed'}</span>
            {assistant.role && <span className="text-muted-foreground">, {assistant.role}</span>}
          </span>
          {assistant.phone && (
            <a href={`tel:${assistant.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${assistant.name || 'assistant'}`} className="inline-flex min-h-11 items-center gap-2 font-semibold tabular-nums underline-offset-4 hover:underline">
              <Phone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{assistant.phone}
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

function RemoveRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={label} onClick={onClick}>
      <X aria-hidden="true" />
    </Button>
  )
}

/** The speaking rows of the Papa form and of Victor's briefing. */
export function SpeakingSlotEditor({ slots, onChange, isMusicMinister = false }: { slots: SpeakingSlot[]; onChange: (slots: SpeakingSlot[]) => void; isMusicMinister?: boolean }) {
  const set = (index: number, change: Partial<SpeakingSlot>) => onChange(slots.map((slot, i) => i === index ? { ...slot, ...change } : slot))
  // The placeholder goes when typing starts, so each box carries its own name.
  const name = (index: number) => `${isMusicMinister ? 'Ministration' : 'Speaking'} time ${index + 1}`
  return (
    <div className="space-y-3">
      {slots.map((slot, index) => (
        <div key={index} className="flex items-start gap-1 rounded-lg bg-muted py-3 pl-3 pr-1">
          <div className={`grid min-w-0 flex-1 gap-3 ${isMusicMinister ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
            <Input placeholder="Day (e.g., Monday)" aria-label={`${name(index)}, day`} value={slot.day} onChange={event => set(index, { day: event.target.value })} />
            <Input placeholder="Time (e.g., 10:00 AM)" aria-label={`${name(index)}, time`} value={slot.time} onChange={event => set(index, { time: event.target.value })} />
            {!isMusicMinister && <Input placeholder="Topic" aria-label={`${name(index)}, topic`} value={slot.topic} onChange={event => set(index, { topic: event.target.value })} />}
          </div>
          <RemoveRow label={`Remove ${name(index).toLowerCase()}`} onClick={() => onChange(slots.filter((_, i) => i !== index))} />
        </div>
      ))}
      <Button type="button" variant="outline" onClick={() => onChange([...slots, { day: '', time: '', topic: '' }])}>
        <Plus aria-hidden="true" />
        {isMusicMinister ? 'Add time' : 'Add speaking time'}
      </Button>
    </div>
  )
}

export function AssistantEditor({ assistants, onChange, isMusicMinister = false }: { assistants: PapaAssistant[]; onChange: (assistants: PapaAssistant[]) => void; isMusicMinister?: boolean }) {
  const set = (index: number, change: Partial<PapaAssistant>) => onChange(assistants.map((row, i) => i === index ? { ...row, ...change } : row))
  const name = (index: number) => `${isMusicMinister ? 'Person' : 'Assistant'} ${index + 1}`
  return (
    <div className="space-y-3">
      {assistants.map((assistant, index) => (
        <div key={index} className="flex items-start gap-1 rounded-lg bg-muted py-3 pl-3 pr-1">
          <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-3">
            <Input placeholder="Name" aria-label={`${name(index)} name`} value={assistant.name} onChange={event => set(index, { name: event.target.value })} />
            <Input placeholder={isMusicMinister ? 'Role (e.g., PA, Keyboardist)' : 'Role'} aria-label={`${name(index)} role`} value={assistant.role} onChange={event => set(index, { role: event.target.value })} />
            <Input type="tel" placeholder="Phone" aria-label={`${name(index)} phone`} value={assistant.phone} onChange={event => set(index, { phone: event.target.value })} />
          </div>
          <RemoveRow label={`Remove ${name(index).toLowerCase()}`} onClick={() => onChange(assistants.filter((_, i) => i !== index))} />
        </div>
      ))}
      <Button type="button" variant="outline" onClick={() => onChange([...assistants, { name: '', role: '', phone: '' }])}>
        <Plus aria-hidden="true" />
        {isMusicMinister ? 'Add person' : 'Add PA'}
      </Button>
    </div>
  )
}
