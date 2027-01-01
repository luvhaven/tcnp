'use client'

import { Phone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCallOfficer } from '@/components/command/useCallOfficer'

/**
 * Calls a journey's duty officer. Shown to Command and admins only: the number is read
 * on the tap, from a route that refuses everyone else.
 */
export function CallDutyOfficer({ officerId, name }: { officerId: string; name: string }) {
  const { call, callingId } = useCallOfficer()
  const calling = callingId !== null
  return (
    <Button
      type="button"
      variant="outline"
      className="h-auto min-h-11 !basis-full whitespace-normal py-2"
      pending={calling}
      onClick={() => { void call(officerId, name) }}
    >
      {!calling && <Phone aria-hidden="true" />}
      <span className="min-w-0 break-words">{calling ? 'Calling…' : `Call ${name}`}</span>
    </Button>
  )
}
