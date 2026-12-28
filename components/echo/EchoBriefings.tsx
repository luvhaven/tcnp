'use client'

import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { PanelNotice } from '@/components/units/panel-parts'
import { Section } from '@/components/route/PageParts'
import { EmptyState } from '@/components/ui/empty-state'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import PapaBriefingCard, { type PapaBriefingPapa } from '@/components/papas/PapaBriefingCard'
import { ROLE_BRIEFING_CONFIG } from '@/lib/constants/papaBriefingFields'

const supabase = createClient()

/**
 * The Echo (AV) briefing config. Views and edits share one field list; who may
 * edit is decided per Papa below, never from the role. The keys name the
 * config, not a permission.
 */
const ECHO_CONFIG = ROLE_BRIEFING_CONFIG['head_echo_oscar']
const ECHO_VIEW_ONLY = ROLE_BRIEFING_CONFIG['echo_oscar']

type ProgrammeWork = {
    canWork: (programId: string | null | undefined) => boolean
    loadFailed: boolean
    isLoading: boolean
    retry: () => void
}

/**
 * Papa AV briefings for Echo members, for the programmes the officer is active
 * on. Editing a Papa's AV fields is Echo programme work on that Papa's
 * programme: an Echo head/sub-lead, or a member `can_work_unit_programme('echo',
 * papa.program_id)` admits. This mirrors `PATCH /api/papas/[id]/role-update`,
 * which checks the same thing on the server.
 */
export default function EchoBriefings({
    userId,
    canCoordinate,
    work,
}: {
    userId: string | null | undefined
    canCoordinate: boolean
    work: ProgrammeWork
}) {
    const fields = [...new Set([
        'id', 'program_id', 'title', 'full_name', 'profile_photo_url', 'organization', 'position', 'is_music_minister',
        ...ECHO_CONFIG.viewFields.map(field => field.key),
    ])]

    const papasQuery = useQuery<PapaBriefingPapa[]>({
        queryKey: ['echo-briefings', userId ?? null],
        enabled: Boolean(userId),
        queryFn: async () => {
            const { data: assignments, error: assignmentsError } = await (supabase as any)
                .from('current_title_assignments')
                .select('program_id')
                .eq('user_id', userId)
                .eq('is_active', true)
            if (assignmentsError) throw assignmentsError
            const programIds = [...new Set((assignments || []).map((row: any) => row.program_id).filter(Boolean))]
            if (programIds.length === 0) return []

            const { data, error } = await (supabase as any)
                .from('papas')
                .select(fields.join(', '))
                .in('program_id', programIds)
                .order('full_name')
            if (error) throw error
            return (data || []) as PapaBriefingPapa[]
        },
        staleTime: 60_000,
    })

    const papas = papasQuery.data ?? []
    const editableCount = papas.filter(papa => work.canWork(papa.program_id)).length

    let editNote: string | null = null
    if (canCoordinate) {
        editNote = 'Echo lead: you can edit every briefing.'
    } else if (work.isLoading) {
        editNote = null
    } else if (editableCount > 0) {
        editNote = editableCount === papas.length
            ? 'You are on the Echo programme team: you can edit these briefings.'
            : 'You can edit briefings for the programmes your Echo head added you to.'
    } else if (papas.length > 0) {
        // These Papas come from programmes the officer is active on, so what is
        // missing is the head's grant (same wording as programmeWorkNotice).
        editNote = 'Read only. You are active on these programmes, but your Echo head has not given you this work yet.'
    }

    return (
        <Section title={ECHO_CONFIG.sectionTitle} count={papas.length > 0 ? papas.length : undefined}>
            <p className="mb-3 px-2 text-caption text-muted-foreground nav:px-0">
                {ECHO_CONFIG.description}
                {editNote && <span className="block">{editNote}</span>}
            </p>

            {work.loadFailed && !canCoordinate && (
                <PanelNotice role="alert" className="mb-3" retryLabel="Try again" onRetry={work.retry}>
                    Could not check which programmes you can work on. Briefings are read only for now.
                </PanelNotice>
            )}

            {papasQuery.isLoading ? (
                <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading briefings">
                    <Skeleton className="h-32 w-full rounded-xl" />
                    <Skeleton className="h-32 w-full rounded-xl" />
                </div>
            ) : papasQuery.isError && papasQuery.data === undefined ? (
                <ErrorState
                    title="Could not load Papa briefings"
                    onRetry={() => { void papasQuery.refetch() }}
                    retrying={papasQuery.isFetching}
                />
            ) : papas.length === 0 ? (
                <EmptyState
                    title="No Papas on your programmes yet"
                    description="Briefings appear here once you are active on a programme with Papas."
                />
            ) : (
                <div className="grid gap-4">
                    {papas.map(papa => {
                        const canEdit = work.canWork(papa.program_id)
                        return (
                            <PapaBriefingCard
                                key={papa.id}
                                papa={papa}
                                config={canEdit ? ECHO_CONFIG : ECHO_VIEW_ONLY}
                                canEdit={canEdit}
                            />
                        )
                    })}
                </div>
            )}
        </Section>
    )
}
