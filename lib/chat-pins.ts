/** Messages pinned at the top of a chat. Mirrors supabase/migrations/20261229200000_chat_pins.sql. */

import { CHAT_DOCUMENT_PLACEHOLDER, chatDocumentsOf } from '@/lib/chat-documents'

/** Most pins a chat holds; pinning another replaces the oldest. */
export const MAX_CHAT_PINS = 3

export type ChatPin = {
  message_id: string
  sender_id: string
  /** The first 300 characters. */
  content: string
  attachments?: unknown
  created_at: string
  pinned_by: string | null
  pinned_at: string
}

/** Where a room's pins are held, for this officer. */
export const chatPinsKey = (userId: string | undefined, roomKey: string) => ['chat-pins', userId, roomKey] as const

type Pinnable = { id: string; sender_id: string; content: string; attachments?: unknown; created_at: string }

export function pinOf(message: Pinnable, userId: string | null): ChatPin {
  return {
    message_id: message.id, sender_id: message.sender_id, content: message.content, attachments: message.attachments,
    created_at: message.created_at, pinned_by: userId, pinned_at: new Date().toISOString(),
  }
}

/** The pins after pinning or unpinning one, newest first. */
export function changePins(pins: readonly ChatPin[], pin: ChatPin, pinned: boolean): ChatPin[] {
  const others = pins.filter(item => item.message_id !== pin.message_id)
  return pinned ? [pin, ...others].slice(0, MAX_CHAT_PINS) : others
}

/** One line for the bar. A document sent without words shows its name. */
export function pinPreview(pin: Pick<ChatPin, 'content' | 'attachments'>): string {
  const text = pin.content.replace(/\s+/g, ' ').trim()
  if (text !== CHAT_DOCUMENT_PLACEHOLDER) return text
  const name = chatDocumentsOf(pin.attachments)[0]?.name
  return name ? `📄 ${name}` : text
}
