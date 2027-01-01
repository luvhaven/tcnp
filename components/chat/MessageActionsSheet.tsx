'use client'

import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Copy, CornerUpLeft, Eye, Pencil, Pin, PinOff, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useBrowserSnapshot } from '@/hooks/useBrowserSnapshot'
import { chatDocumentCaption, chatDocumentsOf } from '@/lib/chat-documents'
import { chatPhotoCaption, chatPhotoOf } from '@/lib/chat-photos'
import { cn } from '@/lib/utils'
import { QUICK_REACTIONS, type Message, type Reaction } from './MessageBubble'

/** The words of a message, without what stands in for a photo or documents sent with none. */
function wordsOf(message: Message): string {
  if (message.deleted_at) return ''
  if (chatPhotoOf(message.attachments)) return chatPhotoCaption(message.content)
  if (chatDocumentsOf(message.attachments).length) return chatDocumentCaption(message.content)
  return message.content
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* Older phones: the way below. */ }
  const box = document.createElement('textarea')
  box.value = text
  box.readOnly = true
  box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'
  document.body.appendChild(box)
  try { box.select(); box.setSelectionRange(0, text.length); return document.execCommand('copy') }
  catch { return false }
  finally { box.remove() }
}

type Props = {
  /** The message that was tapped or held; null while the sheet is closed. */
  message: Message | null
  reactions: Reaction[]
  myId: string | undefined
  isPinned: boolean
  canDelete: boolean
  onClose: () => void
  onReact: (id: string, emoji: string) => void
  onReply: (message: Message) => void
  /** Each of these is absent when this officer may not do it. */
  onSeenBy?: (id: string) => void
  onEdit?: (message: Message) => void
  onTogglePin?: (message: Message, pinned: boolean) => void
  onDelete: (message: Message) => void
}

/**
 * What can be done with a message, for a finger: the emojis and a list of
 * large rows at the bottom of the screen, always in reach and never cut off
 * the way the small bar above a long message was.
 */
export function MessageActionsSheet({ message, reactions, myId, isPinned, canDelete, onClose, onReact, onReply, onSeenBy, onEdit, onTogglePin, onDelete }: Props) {
  // Closed first, within the same tap: the phone then lets Reply and Edit open the keyboard.
  const then = (action: () => void) => () => { flushSync(onClose); action() }
  const words = message ? wordsOf(message) : ''
  const preview = (message?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)

  return (
    <Dialog open={Boolean(message)} onOpenChange={open => { if (!open) onClose() }}>
      {message && (
        <DialogContent showClose={false} className="max-w-sm">
          <button type="button" onClick={onClose} aria-label="Close and return to the chat" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button>
          <DialogHeader className="px-1 pr-11 text-left">
            <DialogTitle className="text-sm">{message.deleted_at ? 'Deleted message' : message.users.full_name}</DialogTitle>
            <DialogDescription className="truncate text-[13px]">{message.deleted_at ? 'Only its place in the chat is left.' : preview}</DialogDescription>
          </DialogHeader>
          {!message.deleted_at && (
            <div role="group" aria-label="React to this message" className="mt-3 grid grid-cols-6 gap-1 rounded-2xl bg-muted/60 p-1">
              {QUICK_REACTIONS.map(emoji => {
                const mine = reactions.some(reaction => reaction.emoji === emoji && reaction.userIds.includes(myId ?? ''))
                return (
                  <button key={emoji} type="button" aria-pressed={mine} aria-label={mine ? `Take back ${emoji}` : `React ${emoji}`} onClick={then(() => onReact(message.id, emoji))}
                    className={cn('flex h-12 items-center justify-center rounded-xl text-2xl transition-transform active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', mine && 'bg-primary/15 ring-1 ring-inset ring-primary/40')}>
                    {emoji}
                  </button>
                )
              })}
            </div>
          )}
          <div className="mt-2">
            {!message.deleted_at && <>
              <Row icon={CornerUpLeft} label="Reply" onClick={then(() => onReply(message))} />
              {words && <Row icon={Copy} label="Copy" onClick={then(() => { void copyText(words).then(copied => { if (copied) toast.success('Copied'); else toast.error('This message could not be copied.') }) })} />}
              {onSeenBy && <Row icon={Eye} label="Seen by" onClick={then(() => onSeenBy(message.id))} />}
              {onEdit && <Row icon={Pencil} label="Edit" onClick={then(() => onEdit(message))} />}
              {onTogglePin && <Row icon={isPinned ? PinOff : Pin} label={isPinned ? 'Unpin' : 'Pin for everyone'} onClick={then(() => onTogglePin(message, !isPinned))} />}
            </>}
            {canDelete && <Row icon={Trash2} label={message.deleted_at ? 'Remove permanently' : 'Delete'} danger onClick={then(() => onDelete(message))} />}
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}

function Row({ icon: Icon, label, danger = false, onClick }: { icon: typeof Copy; label: string; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn('flex min-h-12 w-full items-center gap-4 rounded-xl px-3 text-left text-[15px] font-medium transition-colors hover:bg-muted active:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', danger && 'text-destructive')}>
      <Icon aria-hidden="true" className={cn('h-5 w-5 shrink-0', !danger && 'text-muted-foreground')} />{label}
    </button>
  )
}

const HINT_KEY = 'tcnp-chat-actions-known'
/** The officer has found the actions: the hint is not shown again on this phone. */
export function rememberChatActions() {
  try { localStorage.setItem(HINT_KEY, '1') } catch { /* Storage may be disabled. */ }
}
const needsHint = () => {
  try { return window.matchMedia('(pointer: coarse)').matches && !localStorage.getItem(HINT_KEY) } catch { return false }
}

/** Said once on a phone: nothing on a message shows that it can be tapped. */
export function ChatActionsHint({ known }: { known: boolean }) {
  const needed = useBrowserSnapshot(needsHint, false)
  const [closed, setClosed] = useState(false)
  if (!needed || known || closed) return null
  return (
    <div role="note" className="flex flex-none items-center gap-2 border-b bg-primary/5 py-1 pl-4 pr-1 text-[13px] leading-5">
      <span className="min-w-0 flex-1">Tap a message to reply, like or copy it. Slide it right to reply.</span>
      <button type="button" onClick={() => { rememberChatActions(); setClosed(true) }} className="h-11 shrink-0 rounded-full px-3 font-semibold text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Got it</button>
    </div>
  )
}
