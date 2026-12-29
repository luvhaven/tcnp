'use client'

import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { canSendDocumentsAnywhere } from '@/lib/documents/rules'
import { isProgrammeHead } from '@/lib/programme-head'

type Officer = { id: string; role?: string | null; has_admin_access?: boolean | null } | null | undefined

/**
 * Whether to offer documents in this chat: admins, executives and the Head of
 * Operations anywhere, and a programme's own HOP in that programme's chats.
 * This decides what to show; POST /api/documents applies the same rule. No
 * answer means no.
 */
export function useCanSendDocuments(user: Officer, programId: string | null | undefined): boolean {
  const anywhere = canSendDocumentsAnywhere(user)
  const { data } = useQuery({
    queryKey: ['programs', 'documents-hop', programId ?? null, user?.id ?? null],
    queryFn: async (): Promise<boolean> => {
      const { data: programme, error } = await (createClient() as any)
        .from('programs').select('hop_user_id, status').eq('id', programId).maybeSingle()
      if (error) throw error
      return isProgrammeHead(programme, user?.id)
    },
    enabled: Boolean(user?.id && programId) && !anywhere,
    staleTime: 5 * 60_000,
  })
  return anywhere || data === true
}
