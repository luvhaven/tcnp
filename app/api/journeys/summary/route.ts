import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import { buildJourneySummary, canReadJourneySummary, type JourneySummary } from '@/lib/journey-summary'

export const dynamic = 'force-dynamic'

const JOURNEY_COLUMNS = `
  id, status, origin, destination, notes, journey_type, program_id, papa_id, assigned_cheetah_id, assigned_theatre_id,
  assigned_do_id, assigned_duty_officer_id, etd, eta, scheduled_departure, scheduled_arrival, created_at,
  status_updated_at, completed_at, completed_by, do_completion_reason, do_return_destination,
  do_travel_city, do_travel_started_at, do_travel_arrived_at
`

/**
 * How one journey went, for the people in canReadJourneySummary. Read-only.
 *
 * The journey and its programme are read as the caller, so a journey they
 * cannot open stays closed to them here too. The record behind it is then read
 * by the server: the database shows a HOP the timeline only while the programme
 * runs, and a summary is mostly read after it has ended.
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient() as any
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const journeyId = new URL(request.url).searchParams.get('journey_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(journeyId)) return NextResponse.json({ error: 'Which journey?' }, { status: 400 })

  try {
    const [caller, journeyRead] = await Promise.all([
      supabase.from('users').select('id, role, has_admin_access, activation_status, is_active').eq('id', user.id).maybeSingle(),
      supabase.from('journeys').select(JOURNEY_COLUMNS).eq('id', journeyId).or('is_deleted.is.null,is_deleted.eq.false').maybeSingle(),
    ])
    if (caller.error) throw caller.error
    if (!caller.data || caller.data.activation_status !== 'active' || caller.data.is_active === false) {
      return NextResponse.json({ error: 'Active account required' }, { status: 403 })
    }
    if (journeyRead.error) throw journeyRead.error
    const journey = journeyRead.data

    let programme = null
    if (journey?.program_id) {
      const { data, error } = await supabase.from('programs').select('id, name, status, end_date, hop_user_id').eq('id', journey.program_id).maybeSingle()
      if (error) throw error
      programme = data
    }
    // Asked before "not found", so the answer never tells an officer which journeys exist.
    if (!canReadJourneySummary(caller.data, programme)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    if (!journey) return NextResponse.json({ error: 'That journey was not found' }, { status: 404 })

    const db = createAdminClient() as any
    const none = Promise.resolve({ data: null, error: null })
    const [papa, cheetah, team, events, incidents, checkIns] = await Promise.all([
      journey.papa_id ? db.from('papas').select('title, full_name').eq('id', journey.papa_id).maybeSingle() : none,
      journey.assigned_cheetah_id ? db.from('cheetahs').select('call_sign, registration_number, driver_name').eq('id', journey.assigned_cheetah_id).maybeSingle() : none,
      db.from('journey_duty_officers').select('user_id, is_lead, status').eq('journey_id', journeyId),
      db.from('journey_events').select('id, event_type, description, triggered_at, created_at, triggered_by, metadata').eq('journey_id', journeyId).order('triggered_at', { ascending: true }).limit(500),
      db.from('incidents').select('id, type, severity, status, description, reported_at, created_at, reported_by, created_by, acknowledged_at, resolved_at').eq('journey_id', journeyId).limit(100),
      db.from('journey_sitreps').select('id', { count: 'exact', head: true }).eq('journey_id', journeyId),
    ])

    const ids = new Set<string>([journey.assigned_duty_officer_id, journey.assigned_do_id, journey.completed_by].filter(Boolean))
    for (const row of team.data ?? []) if (row.user_id) ids.add(row.user_id)
    for (const row of events.data ?? []) if (row.triggered_by) ids.add(row.triggered_by)
    for (const row of incidents.data ?? []) if (row.reported_by ?? row.created_by) ids.add(row.reported_by ?? row.created_by)
    const people = ids.size > 0
      ? await db.from('users').select('id, full_name, is_directory_hidden').in('id', [...ids])
      : { data: [], error: null }

    // One part that failed is named on the page; the rest is still worth reading.
    const incomplete: JourneySummary['incomplete'] = []
    if (events.error) incomplete.push('timeline')
    if (incidents.error) incomplete.push('incidents')
    if (checkIns.error) incomplete.push('checkIns')
    if (team.error || people.error) incomplete.push('officers')
    for (const read of [papa, cheetah, team, events, incidents, checkIns, people]) {
      if (read.error) console.error('Journey summary: a part could not be read:', read.error)
    }

    return NextResponse.json({
      summary: buildJourneySummary({
        journey,
        programme,
        papa: papa.data,
        cheetah: cheetah.data,
        team: team.data ?? [],
        events: events.data ?? [],
        incidents: incidents.data ?? [],
        checkIns: checkIns.count ?? 0,
        names: new Map((people.data ?? []).map((row: any) => [row.id, row.is_directory_hidden ? 'An administrator' : row.full_name ?? 'Name not available'])),
        incomplete,
        now: Date.now(),
      }),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    reportServerError(error, { tags: { feature: 'journeys', operation: 'journey_summary' } })
    return NextResponse.json({ error: 'The summary could not be loaded. Try again.' }, { status: 503 })
  }
}
