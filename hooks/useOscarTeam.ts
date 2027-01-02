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
      for (const queryKey of [['oscar-team', unitSlug], ['oscar-sub-leads'], ['den', 'team'], ['unit-access'], ['unit-members'], ['unit-programme-team', unitSlug]]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}

/** One row of public.oscar_sub_leads(): a Sub-Team Lead the viewer may remove. */
export type OscarSubLead = {
  user_id: string
  full_name: string | null
  photo_url: string | null
  unit_slug: string
  unit_name: string | null
  set_by_leadership: boolean
}

/**
 * Every Sub-Team Lead the viewer may remove: all of them for leadership and
 * the HOP of an open programme. `data` is null while the database has no
 * oscar_sub_leads() (migration 20270102120000).
 */
export function useOscarSubLeads(enabled = true) {
  const supabase = createClient()
  return useQuery<OscarSubLead[] | null>({
    queryKey: ['oscar-sub-leads'],
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('oscar_sub_leads')
      if (isMissing(error)) return null
      if (error) throw error
      return (data ?? []) as OscarSubLead[]
    },
  })
}

/** Makes a Sub-Team Lead of any Oscar a Team Member again. The database checks who may. */
export function useRemoveOscarSubLead() {
  const supabase = createClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ unitSlug, userId }: { unitSlug: string; userId: string }) => {
      const { error } = await (supabase as any).rpc('set_oscar_sub_lead', {
        unit_slug: unitSlug, target_user: userId, make_sub_lead: false,
      })
      if (error) throw error
    },
    onSettled: (_data, _error, variables) => {
      for (const queryKey of [['oscar-sub-leads'], ['oscar-team', variables.unitSlug], ['den', 'team'], ['unit-access'], ['unit-members'], ['unit-programme-team', variables.unitSlug], ['program-officers']]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
