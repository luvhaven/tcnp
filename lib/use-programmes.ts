import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'

export type Programme = {
  id: string
  name: string
  status: string | null
  start_date: string | null
  end_date: string | null
}

/**
 * Under ['programs'], so everything that already refreshes programmes (saving
 * one, a deletion on another phone) refreshes this list too.
 */
export const PROGRAMMES_KEY = ['programs', 'choices'] as const

/** Still being planned or running, so new work can be added to it. */
export const isOpenProgramme = (programme: Pick<Programme, 'status'>) =>
  programme.status === 'planning' || programme.status === 'active'

/**
 * Every programme this officer may see, newest first: one read shared by every
 * programme picker. Pages used to keep their own under one name with different
 * columns, so a page could open on another page's half of the data.
 *
 * `openOnly` leaves out finished programmes; `keep` still lists the one an
 * existing record is already on, so editing it does not blank the field.
 */
export function useProgrammes({ openOnly = false, keep }: { openOnly?: boolean; keep?: string | null } = {}) {
  const query = useQuery<Programme[]>({
    queryKey: PROGRAMMES_KEY,
    queryFn: async () => {
      const { data, error } = await createClient()
        .from('programs')
        .select('id, name, status, start_date, end_date')
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as Programme[]
    },
  })
  const { data } = query
  const programmes = useMemo(
    () => (data ?? []).filter(programme => !openOnly || isOpenProgramme(programme) || programme.id === keep),
    [data, openOnly, keep],
  )
  return { ...query, programmes }
}
