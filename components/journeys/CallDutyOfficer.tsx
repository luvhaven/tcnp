'use client'

import { Phone } from 'lucide-react'
import { useCallOfficer } from '@/components/command/useCallOfficer'

/**
 * Calls a journey's duty officer. Shown to Command and admins only: the number is read
 * on the tap, from a route that refuses everyone else.
 */
export function CallDutyOfficer({ officerId, name }: { officerId: string; name: string }) {
  const { call, callingId } = useCallOfficer()
  return (
    <button
      type="button"
      disabled={callingId !== null}
      // The card around it opens the call-sign dialog.
      onClick={event => { event.stopPropagation(); void call(officerId, name) }}
      className="flex min-h-11 items-center gap-1.5 rounded text-left text-sm font-medium text-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:min-h-0"
    >
      <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {callingId ? 'Calling…' : `Call ${name}`}
    </button>
  )
}
