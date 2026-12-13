import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdmin } from '@/lib/utils'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { activityScore, emptyCounts, rankOfficers, yearRange, type ActivityCounts, type ActivityMetricKey } from '@/lib/officer-activity'
import { testRecordIds } from '@/lib/test-records'

export const runtime = 'nodejs'

/**
 * Each active officer's recorded activity for one year, for leadership to
 * nominate from. Read on request (no background job, no table): a handful of
 * narrow reads, paged, cached for a minute.
 */
const PAGE = 1000
const cache = new Map<number, { at: number; body: unknown }>()

export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: caller } = await supabase.from('users').select('role, has_admin_access, is_active, activation_status').eq('id', user.id).maybeSingle()
  if (!caller || caller.is_active === false || caller.activation_status !== 'active' || !isAdmin(caller.role, caller.has_admin_access)) {
    return NextResponse.json({ error: 'Leadership access required' }, { status: 403 })
  }
  const rate = await checkRateLimit(request, `recognition-activity:${user.id}`, 10, 60_000)
  if (!rate.success) return NextResponse.json({ error: 'Too many refreshes. Try again in a minute.' }, { status: 429 })

  const year = Number(new URL(request.url).searchParams.get('year') ?? new Date().getFullYear())
  if (!Number.isInteger(year) || year < 2024 || year > 2100) return NextResponse.json({ error: 'Choose a year from 2024' }, { status: 400 })
  const hit = cache.get(year)
  if (hit && Date.now() - hit.at < 60_000) return NextResponse.json(hit.body, { headers: { 'Cache-Control': 'private, no-store' } })

  const db = createAdminClient() as any
  const { from, to, fromDate, toDate } = yearRange(year)
  const unavailable: ActivityMetricKey[] = []

  // Reads every row of a filtered query in pages; a failure marks the metric unavailable.
  const readAll = async (metric: ActivityMetricKey | null, build: () => any): Promise<any[]> => {
    const rows: any[] = []
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await build().order('id').range(start, start + PAGE - 1)
      if (error) { if (metric) unavailable.push(metric); return [] }
      rows.push(...(data ?? []))
      if (!data || data.length < PAGE) return rows
    }
  }

  const { data: officers, error: officersError } = await db.from('users')
    .select('id, full_name, oscar, team, photo_url, role, email')
    .eq('is_active', true).eq('activation_status', 'active')
  if (officersError) return NextResponse.json({ error: 'Officers could not be loaded. Try again.' }, { status: 503 })

  const counts = new Map<string, ActivityCounts>()
  const bump = (userId: string | null | undefined, key: ActivityMetricKey, by = 1) => {
    if (!userId) return
    const entry = counts.get(userId) ?? emptyCounts()
    entry[key] += by
    counts.set(userId, entry)
  }

  const [titles, duties, completedJourneys, events, responses, tasks, training, reports, recognitions] = await Promise.all([
    readAll('programmes', () => db.from('title_assignments').select('user_id, program_id').not('program_id', 'is', null).gte('assigned_at', from).lt('assigned_at', to)),
    readAll('duties_assigned', () => db.from('journey_duty_officers').select('user_id, journey_id').neq('status', 'rejected').gte('created_at', from).lt('created_at', to)),
    readAll('duties_completed', () => db.from('journeys').select('id').eq('status', 'completed').gte('completed_at', from).lt('completed_at', to)),
    readAll('call_signs', () => db.from('journey_events').select('triggered_by, journey_id').not('triggered_by', 'is', null).neq('event_type', 'checkpoint_update').gte('triggered_at', from).lt('triggered_at', to)),
    readAll('availability_yes', () => db.from('mission_responses').select('user_id, request_id').eq('response', 'yes').gte('responded_at', from).lt('responded_at', to)),
    readAll('tasks_done', () => db.from('unit_tasks').select('assigned_to').eq('status', 'done').gte('completed_at', from).lt('completed_at', to)),
    readAll('training_attended', () => db.from('training_attendance').select('user_id').in('status', ['present', 'late']).gte('created_at', from).lt('created_at', to)),
    readAll('post_op_reports', () => db.from('do_feedback_forms').select('submitted_by').gte('submitted_at', from).lt('submitted_at', to)),
    readAll('recognitions', () => db.from('compliance_recognitions').select('officer_id').gte('awarded_on', fromDate).lt('awarded_on', toDate)),
  ])

  // Super Admin test records are rehearsals and earn nothing.
  const [testProgrammes, testJourneys, testRequests] = await Promise.all([
    testRecordIds(db, 'programs'), testRecordIds(db, 'journeys'), testRecordIds(db, 'mission_requests'),
  ])

  const programmesByUser = new Map<string, Set<string>>()
  for (const row of titles) {
    if (testProgrammes.has(row.program_id)) continue
    const set = programmesByUser.get(row.user_id) ?? new Set<string>()
    set.add(row.program_id); programmesByUser.set(row.user_id, set)
  }
  for (const [userId, set] of programmesByUser) bump(userId, 'programmes', set.size)
  for (const row of duties) if (!testJourneys.has(row.journey_id)) bump(row.user_id, 'duties_assigned')
  const completedIds: string[] = completedJourneys.map((row: any) => row.id).filter((id: string) => !testJourneys.has(id))
  for (let i = 0; i < completedIds.length; i += 200) {
    const slice = completedIds.slice(i, i + 200)
    const rows = await readAll('duties_completed', () => db.from('journey_duty_officers').select('user_id').in('journey_id', slice).neq('status', 'rejected'))
    for (const row of rows) bump(row.user_id, 'duties_completed')
  }
  for (const row of events) if (!testJourneys.has(row.journey_id)) bump(row.triggered_by, 'call_signs')
  for (const row of responses) if (!testRequests.has(row.request_id)) bump(row.user_id, 'availability_yes')
  for (const row of tasks) bump(row.assigned_to, 'tasks_done')
  for (const row of training) bump(row.user_id, 'training_attended')
  for (const row of reports) bump(row.submitted_by, 'post_op_reports')
  for (const row of recognitions) bump(row.officer_id, 'recognitions')

  // Test accounts are not candidates.
  const rows = rankOfficers((officers ?? [])
    .filter((o: any) => !(o.email ?? '').toLowerCase().endsWith('@tcnp-qa.test'))
    .map((o: any) => {
      const c = counts.get(o.id) ?? emptyCounts()
      return { id: o.id, full_name: o.full_name, oscar: o.oscar, team: o.team, photo_url: o.photo_url, role: o.role, counts: c, score: activityScore(c) }
    }))

  const body = { year, generatedAt: new Date().toISOString(), unavailable: [...new Set(unavailable)], officers: rows }
  cache.set(year, { at: Date.now(), body })
  return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
}
