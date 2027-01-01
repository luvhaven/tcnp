import type { DenGuest } from '@/lib/den-plan'
import { UserFacingError } from '@/lib/notify'

/**
 * Every Papa on a programme with his needs (app/api/den/guests). Null when this
 * officer is not one of those who may see them: an answer, not a failure.
 */
export async function fetchDenGuests(programmeId: string): Promise<DenGuest[] | null> {
  const response = await fetch(`/api/den/guests?programme=${encodeURIComponent(programmeId)}`, { cache: 'no-store' })
  if (response.status === 403) return null
  if (!response.ok) throw new UserFacingError('We could not load the Papas. Try again.')
  const { guests } = await response.json() as { guests: DenGuest[] }
  return guests
}
