'use client'

import { createClient } from '@/lib/supabase/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import PapaBriefingCard, { type PapaBriefingPapa } from './PapaBriefingCard'
import { getBriefingConfig, canEditBriefing } from '@/lib/constants/papaBriefingFields'
import { useUnitAccess } from '@/hooks/useUnitAccess'
import {
  canEditPapaPassport,
  canViewPapaPassport,
  fetchPapaPrivateDetailsBatch,
  papaPrivateBatchKey,
  papaPrivateSiblingFilter,
  type PapaPrivateDetails,
} from '@/lib/papa-privacy'

interface PapaBriefingsSectionProps {
  /** The viewing user's role — determines which fields to show */
  role: string
  userId?: string | null
}

export default function PapaBriefingsSection({ role, userId: providedUserId }: PapaBriefingsSectionProps) {
  const supabase = createClient()
  const queryClient = useQueryClient()

  const config = getBriefingConfig(role)
  const canEdit = canEditBriefing(role)
  const papaFields = [...new Set([
    'id', 'program_id', 'title', 'full_name', 'profile_photo_url', 'organization', 'position', 'is_music_minister',
    ...((config?.viewFields ?? []).map((field) => field.key)),
    // One entourage figure is shown from either column (see entourageOf).
    ...(config?.viewFields.some((field) => field.key.startsWith('entourage_')) ? ['entourage_count', 'entourage_size'] : []),
  ])]
  const { data: papas = [], isLoading, isError, isFetching, refetch } = useQuery<PapaBriefingPapa[]>({
    queryKey: ['papa-briefings', providedUserId || 'session-user', role],
    enabled: Boolean(config) && providedUserId !== null,
    queryFn: async () => {
      let userId = providedUserId
      if (!userId) {
        const { data: { user }, error: authError } = await supabase.auth.getUser()
        if (authError) throw authError
        userId = user?.id
      }
      if (!userId) return []
      const { data: assignments, error: assignmentsError } = await (supabase as any)
        .from('current_title_assignments')
        .select('program_id')
        .eq('user_id', userId)
        .eq('is_active', true)
      if (assignmentsError) throw assignmentsError
      const programIds = [...new Set((assignments || []).map((assignment: any) => assignment.program_id).filter(Boolean))]
      if (programIds.length === 0) return [] as PapaBriefingPapa[]

      const { data, error } = await (supabase as any)
        .from('papas')
        .select(papaFields.join(', '))
        .in('program_id', programIds)
        .order('full_name')
      if (error) throw error
      return (data || []) as PapaBriefingPapa[]
    },
    staleTime: 60_000,
    retry: 1,
  })

  // Passports never come with the briefing read. For a config that shows
  // them, Command and Alpha leads get one extra batch read of
  // papa_private_details; everyone else never requests it.
  const alpha = useUnitAccess('alpha')
  const passportAllowed = Boolean(config?.showsPassport) && canViewPapaPassport(alpha)
  const passportEditable = passportAllowed && canEditPapaPassport(alpha)
  const papaIds = papas.map((papa) => papa.id)
  const passportKey = papaPrivateBatchKey(papaIds)
  const passports = useQuery({
    queryKey: passportKey,
    queryFn: () => fetchPapaPrivateDetailsBatch(supabase as any, papaIds),
    enabled: passportAllowed && papaIds.length > 0,
    staleTime: 60_000,
  })
  const savePassport = (papaId: string, details: PapaPrivateDetails) => {
    queryClient.setQueryData(passportKey, (old: Record<string, PapaPrivateDetails> | undefined) => ({ ...(old ?? {}), [papaId]: details }))
    // /papas keeps its own single-Papa copy; mark it (and any other batch)
    // stale so it never shows, or saves over, the older passport.
    void queryClient.invalidateQueries(papaPrivateSiblingFilter(passportKey))
  }

  if (!config) return null // role has no briefing config

  const heading = (
    <div className="px-2 nav:px-0">
      <h2 className="text-title-sm font-extrabold">{config.sectionTitle}</h2>
      {papas.length > 0 && <p className="mt-0.5 text-caption text-muted-foreground">{config.description}</p>}
    </div>
  )

  if (isLoading) {
    return (
      <div className="space-y-2" role="status" aria-busy="true">
        {heading}
        <span className="sr-only">Loading briefings</span>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((card) => (
            <div key={card} className="space-y-3 rounded-xl bg-card p-4">
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {heading}

      {isError && papas.length === 0 ? (
        <div className="rounded-xl bg-card">
          <ErrorState title="Papa briefings did not load" onRetry={() => void refetch()} retrying={isFetching} />
        </div>
      ) : papas.length === 0 ? (
        // One line: with no Papas there is nothing here to hold the rest of the page down for.
        <p className="rounded-xl bg-card px-4 py-3.5 text-body text-muted-foreground">No Papas on your programme yet. Their briefings appear here once they are added.</p>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          {papas.map((papa) => (
            <PapaBriefingCard
              key={papa.id}
              papa={papa}
              config={config}
              canEdit={canEdit}
              passport={passportAllowed ? {
                details: passports.data?.[papa.id] ?? (passports.isSuccess ? null : undefined),
                isLoading: passports.isLoading,
                isError: passports.isError && passports.data === undefined,
                onRetry: () => { void passports.refetch() },
                retrying: passports.isFetching,
              } : undefined}
              canEditPassport={passportEditable}
              onPassportSaved={(details) => savePassport(papa.id, details)}
              onSaved={() => { void queryClient.invalidateQueries({ queryKey: ['papa-briefings'] }) }}
            />
          ))}
        </div>
      )}
    </div>
  )
}
