import { useState } from 'react'
import { Loader2, Pin, PinOff } from 'lucide-react'
import { pinPreview, type ChatPin } from '@/lib/chat-pins'
import { cn } from '@/lib/utils'

type Props = {
  /** Newest first; the bar is not drawn without any. */
  pins: ChatPin[]
  names: ReadonlyMap<string, string>
  /** The message being looked for further back. */
  findingId: string | null
  onOpen: (messageId: string) => void
  /** Absent for officers who may not pin. */
  onUnpin?: (pin: ChatPin) => void
}

/**
 * What everyone in the chat should see first, under its header. A tap goes to
 * the message; with several pins, the bar then offers the next one.
 */
export function ChatPinnedBar({ pins, names, findingId, onOpen, onUnpin }: Props) {
  const [chosen, setChosen] = useState<{ id: string; newest: string } | null>(null)
  if (!pins.length) return null
  // A new pin is shown straight away, wherever the officer had got to.
  const newest = pins[0].message_id
  // The one being looked for stays until it is found; then comes the next.
  const sought = pins.findIndex(pin => pin.message_id === findingId)
  const index = sought >= 0 ? sought : chosen?.newest === newest ? Math.max(0, pins.findIndex(pin => pin.message_id === chosen.id)) : 0
  const pin = pins[index]
  const sender = names.get(pin.sender_id)
  return (
    <section aria-label="Pinned messages" className="flex flex-none items-center border-b bg-card">
      <button type="button" title="Go to this message" aria-busy={sought >= 0}
        onClick={() => { if (sought >= 0) return; onOpen(pin.message_id); setChosen({ id: pins[(index + 1) % pins.length].message_id, newest }) }}
        className="flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-3 px-4 py-1.5 text-left transition-colors hover:bg-muted/50 active:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
        <span aria-hidden="true" className="flex h-9 w-[3px] shrink-0 flex-col gap-[3px]">
          {pins.map((item, place) => <span key={item.message_id} className={cn('w-full flex-1 rounded-full transition-colors', place === index ? 'bg-primary' : 'bg-primary/25')} />)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs leading-[1.125rem]">
            {sought >= 0 ? <Loader2 aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin text-primary" /> : <Pin aria-hidden="true" className="h-3 w-3 shrink-0 text-primary" />}
            <span className="shrink-0 font-semibold text-primary">Pinned{pins.length > 1 && ` ${index + 1} of ${pins.length}`}</span>
            {sender && <span className="truncate text-muted-foreground">{sender}</span>}
          </span>
          <span className="block truncate text-sm leading-5">{pinPreview(pin)}</span>
        </span>
      </button>
      {onUnpin && <button type="button" aria-label="Unpin this message" title="Unpin" onClick={() => onUnpin(pin)} className="mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><PinOff aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>}
    </section>
  )
}
