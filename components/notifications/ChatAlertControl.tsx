'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { ALL_CHATS, useChatAlertChoices } from '@/hooks/useChatAlertChoices'

/** Settings: every chat message, or only mentions and replies. */
export function ChatAlertControl() {
  const { data: me } = useCurrentUser()
  const { choices, choose } = useChatAlertChoices(me?.id)
  const [saving, setSaving] = useState(false)
  if (!choices.supported) return null
  const on = choices.rooms[ALL_CHATS] !== false
  const change = async (value: boolean) => {
    setSaving(true)
    try { await choose(ALL_CHATS, value) } catch { toast.error('Could not save this. Please try again.') } finally { setSaving(false) }
  }
  return <div className="flex items-start justify-between gap-4 border-t pt-5">
    <div className="space-y-1"><Label htmlFor="chat-alerts">Alert me to every chat message</Label>
      <p id="chat-alerts-description" className="text-sm text-muted-foreground">{on ? 'On for the chats you belong to. Each chat sounds once, then stays quiet for ten minutes or until you read it.' : 'Off. Mentions and replies still alert you.'} The bell at the top of a chat sets that chat by itself.</p></div>
    <Switch id="chat-alerts" checked={on} disabled={saving} onCheckedChange={value => void change(value)} aria-describedby="chat-alerts-description" />
  </div>
}
