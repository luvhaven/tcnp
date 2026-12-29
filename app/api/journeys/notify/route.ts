import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdmin } from '@/lib/utils'
import { callerHeadsProgramme } from '@/lib/programme-head'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { formatLagosTime } from '@/lib/lagos-date'
import {
  journeyUpdateAudience,
  journeyUpdateMessage,
  type JourneyUpdateEvent,
} from '@/lib/journey-updates'

export const runtime = 'nodejs'

/**
 * Tells everyone who follows a journey that it moved: Command and the
 * administrators, the other duty officers on it, and the unit waiting at the
 * other end (Alpha at Eagle Square, November at the Nest, Victor at the
 * Theatre gate).
 *
 * The screen has already written the change with the officer's own session
 * (row-level security decides whether it was allowed). This route only checks
 * that the journey really is in the state being announced, so nobody can
 * broadcast a status that did not happen, then fans the notice out with the
 * service role, because officers cannot write each other's inbox.
 */
const EVENTS = new Set<JourneyUpdateEvent>(['call_sign', 'broken_arrow', 'return_started', 'travel_started', 'travel_arrived', 'travel_cancelled', 'completed', 'acknowledged', 'declined', 'cancelled'])
const STATUS_SIGNS = new Set(['first_course', 'cocktail', 'chapman', 'dessert'])
// Reports that leave the journey status alone: the proof is the timeline entry.
const TRAFFIC_SIGNS: Record<string, string> = { blue_cocktail: 'Blue Cocktail', red_cocktail: 'Red Cocktail', re_order: 'Re-order', vanguard: 'Vanguard', arrived: 'Arrived' }
const LEADERSHIP_ROLES = ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_operations', 'head_of_command', 'command']
// Demo and QA accounts (scripts/qa-accounts.cjs). Their journeys are rehearsals:
// alerts they trigger reach other test accounts only, never a real officer's phone.
const TEST_ACCOUNT_DOMAIN = '@tcnp-qa.test'
const isTestAccount = (email: string | null | undefined) => (email ?? '').toLowerCase().endsWith(TEST_ACCOUNT_DOMAIN)

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null) as { journey_id?: string; event?: JourneyUpdateEvent; call_sign?: string } | null
  const journeyId = body?.journey_id
  const event = body?.event
  if (!journeyId || !/^[0-9a-f-]{36}$/i.test(journeyId) || !event || !EVENTS.has(event)) {
    return NextResponse.json({ error: 'Invalid journey update' }, { status: 400 })
  }
  const rate = await checkRateLimit(request, `journey-notify:${user.id}`, 30, 60_000)
  if (!rate.success) return NextResponse.json({ error: 'Too many updates. Try again shortly.' }, { status: 429 })

  const db = createAdminClient() as any
  const unavailable = () => NextResponse.json({ error: 'The alert could not be sent right now. Try again in a moment.' }, { status: 503 })
  const [{ data: caller, error: callerError }, { data: journeyRow, error: journeyError }, { data: duty, error: dutyError }, { data: travelRow }] = await Promise.all([
    db.from('users').select('id, email, full_name, role, has_admin_access, is_active, activation_status').eq('id', user.id).maybeSingle(),
    db.from('journeys').select('id, papa_id, program_id, status, journey_type, origin, destination, assigned_theatre_id, assigned_nest_id, assigned_eagle_square_id, do_return_destination, do_completion_reason, completed_by, is_deleted').eq('id', journeyId).maybeSingle(),
    db.from('journey_duty_officers').select('user_id, is_lead, status').eq('journey_id', journeyId),
    // Travel with the Papa to another city (20261213140000). Read on its own
    // and allowed to fail, so alerts keep working on a database that does not
    // have the columns yet: the journey is then treated as not travelling.
    db.from('journeys').select('do_travel_city, do_travel_started_at, do_travel_arrived_at').eq('id', journeyId).maybeSingle(),
  ])
  if (callerError || journeyError || dutyError) return unavailable()
  if (!caller || caller.is_active === false || caller.activation_status !== 'active') {
    return NextResponse.json({ error: 'Active account required' }, { status: 403 })
  }
  if (!journeyRow || journeyRow.is_deleted) return NextResponse.json({ error: 'Journey not found' }, { status: 404 })
  const journey = {
    ...journeyRow,
    do_travel_city: travelRow?.do_travel_city ?? null,
    do_travel_started_at: travelRow?.do_travel_started_at ?? null,
    do_travel_arrived_at: travelRow?.do_travel_arrived_at ?? null,
  }
  const officers = (duty ?? []) as Array<{ user_id: string; is_lead: boolean; status: string }>
  const onDuty = officers.some((row) => row.user_id === user.id && row.status !== 'rejected')
  // The one thing an officer who declined may announce is that they declined.
  const declinedIt = event === 'declined' && officers.some((row) => row.user_id === user.id && row.status === 'rejected')
  if (!onDuty && !declinedIt && !isAdmin(caller.role, caller.has_admin_access)
    && !await callerHeadsProgramme(supabase, journeyRow.program_id)) {
    return NextResponse.json({ error: 'Only the duty officers or Command can announce this journey' }, { status: 403 })
  }

  // The announced state must be the journey's real state.
  const callSign = String(body?.call_sign ?? '')
  // For Arrived the entry also says where: the place the officer sent with it.
  let reportNote: string | null = null
  // When the officer sent it, for a report that waited on the phone.
  let reportedLate: string | null = null
  const recentEvent = async (label: string) => {
    // By when the server received it, not when it was tapped: a report saved
    // without signal keeps its tap time, and was announced to nobody.
    const { data } = await db.from('journey_events').select('id, description, triggered_at')
      .eq('journey_id', journeyId).eq('event_type', label)
      .gte('created_at', new Date(Date.now() - 5 * 60_000).toISOString())
      .order('created_at', { ascending: false }).limit(1)
    reportNote = typeof data?.[0]?.description === 'string' ? data[0].description : null
    const tappedAt = Date.parse(data?.[0]?.triggered_at ?? '')
    if (tappedAt < Date.now() - 5 * 60_000) reportedLate = formatLagosTime(tappedAt)
    return Boolean(data?.length)
  }
  const recentTravelCancel = async () => {
    const { data } = await db.from('journey_events').select('id')
      .eq('journey_id', journeyId).eq('metadata->>kind', 'do_travel').eq('metadata->>action', 'cancel')
      .gte('triggered_at', new Date(Date.now() - 5 * 60_000).toISOString()).limit(1)
    return Boolean(data?.length)
  }
  let truthful = false
  if (event === 'call_sign') {
    truthful = STATUS_SIGNS.has(callSign) ? journey.status === callSign
      : callSign in TRAFFIC_SIGNS ? await recentEvent(TRAFFIC_SIGNS[callSign]) : false
  } else if (event === 'broken_arrow') truthful = journey.status === 'broken_arrow'
  else if (event === 'return_started') truthful = Boolean(journey.do_return_destination) && journey.status !== 'completed'
  else if (event === 'completed') truthful = journey.status === 'completed'
  else if (event === 'travel_started') truthful = Boolean(journey.do_travel_started_at) && !journey.do_travel_arrived_at && journey.status !== 'completed'
  else if (event === 'travel_arrived') truthful = Boolean(journey.do_travel_arrived_at) && journey.status !== 'completed'
  // Cancelling clears the record, so the proof is the timeline entry it leaves.
  else if (event === 'travel_cancelled') truthful = !journey.do_travel_started_at && journey.status !== 'completed' && await recentTravelCancel()
  else if (event === 'acknowledged') truthful = officers.some((row) => row.user_id === user.id && row.status === 'acknowledged')
  else if (event === 'declined') truthful = declinedIt
  else if (event === 'cancelled') truthful = journey.status === 'cancelled'
  if (!truthful) return NextResponse.json({ error: 'The journey is not in that state' }, { status: 409 })

  // A Broken Arrow is announced once per incident, so a second emergency on
  // the same journey is never mistaken for a repeat of the first. The database
  // already announces it with the report, under this same key
  // (20261222120000_offline_reports_and_emergency_alerts.sql); this request
  // then finds that notice and stops. It still sends when that one failed.
  let incidentId: string | null = null
  if (event === 'broken_arrow') {
    const { data: incident } = await db.from('incidents').select('id')
      .eq('journey_id', journeyId).eq('type', 'BROKEN ARROW').not('status', 'in', '(resolved,closed)')
      .order('created_at', { ascending: false }).limit(1)
    incidentId = incident?.[0]?.id ?? null
  }

  // One notice per change: a repeated tap or a retry does not notify twice.
  const isTravelEvent = event === 'travel_started' || event === 'travel_arrived' || event === 'travel_cancelled'
  const eventKey = `${journeyId}:${event}:${event === 'call_sign' ? (callSign === 'arrived' ? `arrived:${(reportNote ?? '').slice(0, 60)}` : callSign) : event === 'acknowledged' || event === 'declined' ? user.id : isTravelEvent ? journey.do_travel_city ?? '' : event === 'broken_arrow' ? incidentId ?? '' : journey.do_return_destination ?? ''}`
  const { data: already } = await db.from('notifications').select('id')
    .eq('journey_id', journeyId).eq('metadata->>event_key', eventKey)
    .gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString()).limit(1)
  if (already?.length) return NextResponse.json({ notified: 0, duplicate: true })

  const [{ data: papa }, { data: leaders, error: leadersError }, { data: programmeTeam, error: teamError }, { data: unitRows, error: unitError }] = await Promise.all([
    journey.papa_id ? db.from('papas').select('title, full_name').eq('id', journey.papa_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('users').select('id').eq('is_active', true).eq('activation_status', 'active')
      .or(`role.in.(${LEADERSHIP_ROLES.join(',')}),has_admin_access.eq.true`),
    journey.program_id
      ? db.from('current_title_assignments').select('user_id').eq('program_id', journey.program_id).eq('is_active', true)
      : Promise.resolve({ data: [] }),
    db.from('unit_memberships').select('user_id, access_level, units!inner(slug, is_active)')
      .eq('status', 'active').eq('units.is_active', true).in('units.slug', ['alpha', 'november_nest', 'victor']),
  ])

  // The programme's HOP hears what leadership hears. Read on its own and
  // allowed to fail, so alerts keep working on a database without the column.
  const { data: programme } = journey.program_id
    ? await db.from('programs').select('hop_user_id').eq('id', journey.program_id).maybeSingle()
    : { data: null }

  // A failed read must not quietly shrink who is told.
  if (leadersError || teamError || unitError) return unavailable()

  const audience = journeyUpdateAudience({
    event,
    callSign,
    journey,
    note: reportNote,
    actorId: user.id,
    leaderIds: [...(leaders ?? []).map((row: { id: string }) => row.id), ...(programme?.hop_user_id ? [programme.hop_user_id] : [])],
    dutyOfficerIds: officers.filter((row) => row.status !== 'rejected').map((row) => row.user_id),
    programmeTeamIds: (programmeTeam ?? []).map((row: { user_id: string }) => row.user_id).filter(Boolean),
    unitMembers: (unitRows ?? []).map((row: any) => ({ userId: row.user_id, unit: row.units?.slug, isHead: row.access_level === 'head' })),
  })
  if (!audience.length) return NextResponse.json({ notified: 0 })

  // Only active accounts receive it.
  const { data: activeRows, error: activeError } = await db.from('users').select('id, email').in('id', audience.map((entry) => entry.userId))
    .eq('is_active', true).eq('activation_status', 'active')
  if (activeError) return unavailable()
  const rehearsal = isTestAccount(caller.email)
  const active = new Set((activeRows ?? [])
    .filter((row: { email: string | null }) => !rehearsal || isTestAccount(row.email))
    .map((row: { id: string }) => row.id))

  const papaName = papa ? [papa.title, papa.full_name].filter(Boolean).join(' ') : 'the Papa'
  const { title, message: said, kind, type } = journeyUpdateMessage({ event, callSign, journey, papaName, actorName: caller.full_name || 'A duty officer', note: reportNote })
  const message = reportedLate ? `${said} Reported at ${reportedLate}, received late.` : said
  const rows = audience.filter((entry) => active.has(entry.userId)).map((entry) => ({
    user_id: entry.userId,
    title,
    message,
    type,
    channel: 'push',
    journey_id: journeyId,
    metadata: { kind, event, call_sign: callSign || null, event_key: eventKey, url: entry.url, program_id: journey.program_id, sent_by: user.id, ...(incidentId ? { incident_id: incidentId } : {}) },
  }))
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('notifications').insert(rows.slice(i, i + 200))
    if (error) {
      console.error('Journey update notification failed:', error)
      return NextResponse.json({ error: 'The update was saved but the alert could not be sent' }, { status: 502 })
    }
  }

  // complete_do_journey records no timeline entry; add one so Command's
  // timeline shows how the duty ended.
  if (event === 'completed') {
    await db.from('journey_events').insert({
      journey_id: journeyId,
      event_type: 'checkpoint_update',
      description: message,
      triggered_by: journey.completed_by ?? user.id,
      triggered_at: new Date().toISOString(),
      metadata: { kind: 'duty_completed', reason: journey.do_completion_reason },
    })
  }

  return NextResponse.json({ notified: rows.length })
}
