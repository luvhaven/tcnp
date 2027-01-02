import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { DEFAULT_PROGRAMME_KEY, fetchDefaultProgrammeId } from '@/lib/default-programme'

/** The default programme's id, or null. Never throws: a failed read means "no default". */
export function useDefaultProgrammeId(): string | null {
  const { data } = useQuery<string | null>({
    queryKey: DEFAULT_PROGRAMME_KEY,
    queryFn: () => fetchDefaultProgrammeId(createClient() as any),
    staleTime: 5 * 60_000,
    retry: 1,
  })
  return data ?? null
}
