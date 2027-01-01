import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { fetchActiveUnitMemberships, unitAccess, type UnitMembership, type UnitSlug } from '@/lib/unit-access'

export type { UnitSlug, UnitMembership } from '@/lib/unit-access'

const supabase = createClient()
const NO_MEMBERSHIPS: UnitMembership[] = []
const NO_PROGRAMMES: string[] = []

/**
 * One cached query for all of the signed-in officer's active memberships, so
 * the sidebar, the bottom bar and every unit page share a single request.
 * The key starts with 'unit-access' so the existing invalidations
 * (DenTeam, useDashboardDeletions) refresh it too.
 */
export const myUnitMembershipsKey = (userId: string | null | undefined) =>
  ['unit-access', 'my-memberships', userId ?? null] as const

export function useMyUnitMemberships() {
  const { data: currentUser, isLoading: userLoading, isError: userError, refetch: refetchUser } = useCurrentUser()
  // A profile read that never succeeded leaves the membership query disabled,
  // which would look like "member of nothing". Report it as a failed load.
  const userFailed = userError && !currentUser

  // Unit pages retry with invalidateQueries({ queryKey: ['unit-access'] }).
  // This entry sits under that prefix so the same retry re-reads the profile
  // when the profile is what failed.
  useQuery({
    queryKey: ['unit-access', 'profile-retry'] as const,
    queryFn: async () => {
      await refetchUser()
      return Date.now()
    },
    enabled: userFailed,
    retry: false,
  })

  const query = useQuery({
    queryKey: myUnitMembershipsKey(currentUser?.id),
    queryFn: async (): Promise<UnitMembership[]> => {
      const { memberships, error } = await fetchActiveUnitMemberships(supabase as any, currentUser!.id)
      if (error) throw error
      return memberships
    },
    enabled: Boolean(currentUser?.id),
    staleTime: 5 * 60 * 1000,
    // No retry override: the provider's retryTransientReads policy applies.
  })

  return {
    currentUser,
    // A failed background refetch keeps the last good rows (React Query keeps
    // data on error), so a flaky connection does not strip the nav. Only a read
    // that never succeeded grants no unit access (platform / Command still apply).
    memberships: query.data ?? NO_MEMBERSHIPS,
    loadFailed: (query.isError && query.data === undefined) || userFailed,
    isLoading: userLoading || query.isLoading,
  }
}

/**
 * Unit permissions for the signed-in officer, from membership only. There is
 * no role or Oscar fallback: if the membership read fails, the officer gets
 * nothing beyond platform admin / Command and `loadFailed` is true so the page
 * can say so. RLS remains the final authority for every write.
 */
export function useUnitAccess(unit: UnitSlug) {
  const { currentUser, memberships, loadFailed, isLoading } = useMyUnitMemberships()
  const access = unitAccess(memberships, unit, {
    role: currentUser?.role,
    hasAdminAccess: currentUser?.has_admin_access,
  })

  // A programme's Tango Team Lead manages the Tango page while that programme
  // is open, without being the unit head (is_tango_programme_lead). Asked of
  // the database, only for Tango members who are not already head.
  const leadQuery = useQuery({
    queryKey: ['unit-access', 'tango-programme-lead', currentUser?.id ?? null] as const,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('is_tango_programme_lead')
      if (error) throw error
      return data === true
    },
    enabled: unit === 'tango' && Boolean(currentUser?.id) && access.isMember && !access.canManage,
    staleTime: 60 * 1000,
  })
  const programmeLead = unit === 'tango' && access.isMember && leadQuery.data === true

  // A Tango member who is active on an open programme may add drivers and
  // Cheetahs, and so may the HOP of one (is_tango_programme_member). A member is
  // asked about only once the lead check has said no, anyone else once their
  // memberships are known. Before the database has the function the answer is no.
  const outsideTango = unit === 'tango' && !isLoading && !loadFailed && !access.isMember && !access.isCommand
  const addQuery = useQuery({
    queryKey: ['unit-access', 'tango-programme-member', currentUser?.id ?? null] as const,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('is_tango_programme_member')
      if (error) return false
      return data === true
    },
    enabled: Boolean(currentUser?.id)
      && (outsideTango || (unit === 'tango' && access.isMember && !access.canManage && leadQuery.data === false)),
    staleTime: 60 * 1000,
    retry: false,
  })
  const isProgrammeHop = outsideTango && addQuery.data === true
  const canAddRecords = isProgrammeHop || (unit === 'tango' && access.isMember && addQuery.data === true)

  // The open programmes they are on, and so may put existing Cheetahs and
  // drivers on (tango_programmes_to_add_to). Before the database has the
  // function the answer is none, and they keep the plain "add new" form.
  const programmesQuery = useQuery({
    queryKey: ['unit-access', 'tango-programmes-to-add-to', currentUser?.id ?? null] as const,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await (supabase as any).rpc('tango_programmes_to_add_to')
      if (error) return []
      return (data ?? []) as string[]
    },
    enabled: canAddRecords && Boolean(currentUser?.id),
    staleTime: 60 * 1000,
    retry: false,
  })

  return {
    currentUser,
    ...access,
    canCoordinate: access.canCoordinate || programmeLead,
    canManage: access.canManage || programmeLead,
    isProgrammeLead: programmeLead,
    /** Tango only: may add (not edit or delete) drivers and Cheetahs while on an open programme. */
    canAddRecords,
    /** Tango only: not in Tango, but the HOP of an open programme, so they add to it. */
    isProgrammeHop,
    /** Tango only: programmes a plain member or a HOP may put existing Cheetahs and drivers on. Empty for everyone else. */
    addToProgrammeIds: canAddRecords ? programmesQuery.data ?? NO_PROGRAMMES : NO_PROGRAMMES,
    loadFailed,
    isLoading: isLoading || (leadQuery.isLoading && leadQuery.fetchStatus !== 'idle')
      || (outsideTango && addQuery.isLoading && addQuery.fetchStatus !== 'idle'),
  }
}

/**
 * Programme work in a unit for one programme, asked of the database
 * (can_work_unit_programme): member AND active on the programme AND
 * (head/sub_lead OR a head-issued grant such as a Den floor grant).
 */
export function useCanWorkUnitProgramme(unit: UnitSlug, programId: string | null | undefined) {
  const { data: currentUser, isLoading: userLoading } = useCurrentUser()
  const query = useQuery({
    queryKey: ['unit-access', 'programme-work', currentUser?.id ?? null, unit, programId ?? null] as const,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('can_work_unit_programme', {
        unit_slug: unit,
        target_program: programId,
      })
      if (error) throw error
      return data === true
    },
    enabled: Boolean(currentUser?.id && programId),
    staleTime: 60 * 1000,
  })

  return {
    canWork: query.data === true,
    loadFailed: query.isError && query.data === undefined,
    isLoading: userLoading || query.isLoading,
  }
}
