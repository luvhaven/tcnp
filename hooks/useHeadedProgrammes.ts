"use client"

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { HOP_PROGRAMME_STATUSES } from '@/lib/programme-head'
import { isAdmin } from '@/lib/utils'

/**
 * The open programmes the signed-in officer is HOP of. Leadership already
 * manages every programme, so nothing is read for them.
 */
export function useHeadedProgrammes(): ReadonlySet<string> {
  const { data: currentUser } = useCurrentUser()
  const userId = currentUser?.id ?? null
  const { data } = useQuery({
    queryKey: ['programs', 'headed', userId],
    queryFn: async (): Promise<string[]> => {
      const { data: rows, error } = await (createClient() as any)
        .from('programs')
        .select('id')
        .eq('hop_user_id', userId)
        .in('status', [...HOP_PROGRAMME_STATUSES])
      // 42703: the database does not have the HOP column yet.
      if (error?.code === '42703') return []
      if (error) throw error
      return ((rows ?? []) as Array<{ id: string }>).map(row => row.id)
    },
    enabled: Boolean(userId) && !isAdmin(currentUser?.role, currentUser?.has_admin_access),
    staleTime: 5 * 60_000,
  })
  return useMemo(() => new Set(data ?? []), [data])
}
