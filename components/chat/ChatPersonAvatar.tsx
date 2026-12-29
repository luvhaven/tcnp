import { useState } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { cn } from '@/lib/utils'

function initials(name?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * An officer's photo in chat. The initials are drawn first and the photo over
 * them, so nothing is blank while it loads and the initials stay when there is
 * no photo or it cannot load. Lists get the small stored copy, fetched only
 * when it comes on screen, and the browser keeps it for every later message.
 */
export function ChatPersonAvatar({ name, photo, className, initialsClassName }: { name?: string | null; photo?: string | null; className?: string; initialsClassName?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <Avatar className={cn('h-9 w-9', className)}>
      <AvatarFallback aria-hidden="true" className={initialsClassName}>{initials(name)}</AvatarFallback>
      {photo && failed !== photo && <AvatarImage src={photo} onError={() => setFailed(photo)} className="absolute inset-0" />}
    </Avatar>
  )
}
