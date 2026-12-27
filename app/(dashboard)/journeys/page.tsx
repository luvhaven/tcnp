import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { FINISHED_STATUS_LIST, JOURNEY_LIST_SELECT, LIVE_JOURNEY_LIMIT, NOT_DELETED_JOURNEYS, PLANNER_PROGRAMME_COLUMNS } from '@/components/journeys/journey-query'
import JourneysClient from './JourneysClient'

export default async function JourneysPage() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value
        },
      },
    }
  )

  // Only what every officer needs to see the page, read together. Papas and
  // Cheetahs are for planners, who load them when they open the form.
  const [journeys, programmes] = await Promise.all([
    supabase.from('journeys').select(JOURNEY_LIST_SELECT)
      .or(NOT_DELETED_JOURNEYS)
      .not('status', 'in', FINISHED_STATUS_LIST)
      .order('etd', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(LIVE_JOURNEY_LIMIT),
    supabase.from('programs').select(PLANNER_PROGRAMME_COLUMNS).order('name'),
  ])

  // null means "could not be read", so the page loads it itself instead of
  // showing an empty list.
  return (
    <JourneysClient
      initialJourneys={journeys.error ? null : (journeys.data ?? []) as any}
      initialPrograms={programmes.error ? null : programmes.data ?? []}
    />
  )
}
