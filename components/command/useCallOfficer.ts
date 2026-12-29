'use client'

import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'

/**
 * Calls an officer from a screen that does not carry phone numbers. The number
 * is read when Call is tapped, from the route the officer profile uses (and its
 * cache), so it is only ever sent to someone allowed to see that profile.
 */
export function useCallOfficer() {
  const queryClient = useQueryClient()
  const [callingId, setCallingId] = useState<string | null>(null)

  const call = useCallback(async (officerId: string, name: string | null | undefined) => {
    const who = name || 'This officer'
    setCallingId(officerId)
    try {
      const details = await queryClient.fetchQuery({
        queryKey: ['officer-details', officerId],
        queryFn: async () => {
          const response = await fetch(`/api/officers/${officerId}/details`)
          if (!response.ok) throw new UserFacingError(response.status === 403
            ? 'You cannot see this officer’s phone number.'
            : 'The phone number could not be loaded. Try again.')
          return response.json()
        },
        staleTime: 5 * 60_000,
      })
      const phone: string | null | undefined = details?.officer?.phone
      if (!phone) throw new UserFacingError(`${who} has no phone number on record.`)
      const dial = () => {
        const link = document.createElement('a')
        link.href = `tel:${phone.replace(/\s+/g, '')}`
        link.click()
      }
      dial()
      // Shown as well: a computer has nothing to dial with, and a phone may
      // refuse a call that starts after a wait instead of on the tap itself.
      toast(`${who}: ${phone}`, { duration: 20_000, action: { label: 'Call', onClick: dial } })
    } catch (error) {
      notifyError(error, 'The phone number could not be loaded. Try again.')
    } finally {
      setCallingId(null)
    }
  }, [queryClient])

  return { call, callingId }
}
