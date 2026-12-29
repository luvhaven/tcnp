import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import type { UnitAccessLevel, UnitSlug } from '@/lib/unit-access'

/** One row of public.oscar_team(unit_slug): an active member and who may change their level. */
export type OscarTeamMember = {
  user_id: string
  full_name: string | null
  photo_url: string | null
  access_level: UnitAccessLevel
  /** An administrator or the Head of Command decided this level; the Team Lead cannot change it. */
  set_by_leadership: boolean
  /** The database's answer for this viewer and this officer. */
  can_change: boolean
}

/** The function is not on the database: the migration has not been applied yet. */
function isMissing(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

/**
 * An Oscar's members with their levels. `data` is null while the database has no
 * oscar_team() (migration 20261229160000).
 */
export function useOscarTeam(unitSlug: UnitSlug, enabled = true) {
  const supabase = createClient()
  return useQuery<OscarTeamMember[] | null>({
    queryKey: ['oscar-team', unitSlug],
    enabled,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('oscar_team', { unit_slug: unitSlug })
      if (isMissing(error)) return null
      if (error) throw error
      return (data ?? []) as OscarTeamMember[]
    },
  })
}

/** Appoints or removes a Sub-Team Lead. The database checks who may, and against leadership's decision. */
export function useSetOscarSubLead(unitSlug: UnitSlug) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, makeSubLead }: { userId: string; makeSubLead: boolean }) => {
      const { error } = await (supabase as any).rpc('set_oscar_sub_lead', {
        unit_slug: unitSlug, target_user: userId, make_sub_lead: makeSubLead,
      })
      if (error) throw error
    },
    // Also after a refusal: someone else may have changed the level meanwhile.
    onSettled: () => {
      for (const queryKey of [['oscar-team', unitSlug], ['den', 'team'], ['unit-access'], ['unit-members'], ['unit-programme-team', unitSlug]]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
