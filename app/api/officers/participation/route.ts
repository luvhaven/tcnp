import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { todayInLagos } from '@/lib/lagos-date'
import { testRecordIds } from '@/lib/test-records'
import {
  PARTICIPATION_START,
  buildParticipationRecords,
  canViewOfficerParticipation,
  type DutyRow,
  type ParticipationData,
  type ParticipationOfficer,
  type ParticipationProgram,
  type RosterRow,
  type UnitWorkRow,
} from '@/lib/officer-participation'

export const dynamic = 'force-dynamic'

const PAGE = 1000

/** Reads every row of a query, a page at a time (PostgREST caps one response). */
async function readAll<T>(build: () => any): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await build().range(offset, offset + PAGE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return rows
  }
}

/** The table is not in this database yet: PostgreSQL's and PostgREST's answers. */
const TABLE_MISSING = new Set(['42P01', 'PGRST205'])

/**
 * Which programmes each officer took part in, from WOFBEC 2027 onwards.
 * Read-only. Returns names, units and teams only: no contact details, so the
 * Head of Command can be given it without the full directory.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: caller, error: callerError } = await supabase
      .from('users')
      .select('role, has_admin_access, activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()
    if (callerError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (!canViewOfficerParticipation(caller.role, caller.has_admin_access)) {
      return NextResponse.json({ error: 'Forbidden: leadership access required' }, { status: 403 })
    }

    const db = createAdminClient() as any
    const today = todayInLagos()

    // Super Admin test programmes are rehearsals, not participation.
    const testProgrammes = await testRecordIds(db, 'programs')
    const programs = (await readAll<ParticipationProgram>(() => db
      .from('programs')
      .select('id, name, start_date, end_date, status')
      .gte('start_date', PARTICIPATION_START)
      .order('start_date')
      .order('id'))).filter(program => !testProgrammes.has(program.id))

    const officerRows = await readAll<any>(() => db
      .from('users')
      .select('id, full_name, email, role, oscar, team, photo_url, is_active, activation_status')
      .eq('is_directory_hidden', false)
      // Pending and declined sign-ups are not officers yet.
      .in('activation_status', ['active', 'deactivated'])
      .order('full_name')
      .order('id'))
    const officers: ParticipationOfficer[] = officerRows.map(row => ({
      id: row.id,
      full_name: row.full_name || row.email || 'Officer',
      role: row.role ?? null,
      oscar: row.oscar ?? null,
      team: row.team ?? null,
      photo_url: row.photo_url ?? null,
      is_active: row.activation_status === 'active' && row.is_active !== false,
    }))

    const programIds = programs.map(program => program.id)
    if (programIds.length === 0) {
      const empty: ParticipationData = { since: PARTICIPATION_START, today, programs: [], officers, records: [] }
      return NextResponse.json(empty)
    }

    // The roster is the core record: without it there is nothing to report,
    // so a failure here fails the request instead of showing zeros.
    const rosterRows = await readAll<any>(() => db
      .from('title_assignments')
      .select('id, user_id, program_id, official_titles:title_id(name)')
      .in('program_id', programIds)
      .eq('is_active', true)
      .order('id'))
    const roster: RosterRow[] = rosterRows.map(row => ({ user_id: row.user_id, program_id: row.program_id, title: row.official_titles?.name ?? null }))

    // A source this database does not have yet counts as empty. Any other
    // failure would make the counts silently low, so it is named in the answer.
    const incomplete: string[] = []
    const optional = async <T,>(label: string, read: () => Promise<T[]>): Promise<T[]> => {
      try { return await read() } catch (error) {
        const { code, message } = (error ?? {}) as { code?: string; message?: string }
        console.warn(`[officers/participation] ${label} not read:`, message ?? error)
        if (!TABLE_MISSING.has(code ?? '')) incomplete.push(label)
        return []
      }
    }

    const [duty, unitWork, denShifts] = await Promise.all([
      optional<DutyRow>('duty officer work', async () => {
        const journeys = await readAll<any>(() => db
          .from('journeys')
          .select('id, program_id, status, assigned_do_id, assigned_duty_officer_id')
          .in('program_id', programIds)
          .or('is_deleted.is.null,is_deleted.eq.false')
          .neq('status', 'cancelled')
          .order('id'))
        if (journeys.length === 0) return []
        const programOf = new Map<string, string>(journeys.map(journey => [journey.id, journey.program_id]))
        const assigned: any[] = []
        const journeyIds = journeys.map(journey => journey.id)
        for (let index = 0; index < journeyIds.length; index += 200) {
          const chunk = journeyIds.slice(index, index + 200)
          assigned.push(...await readAll<any>(() => db
            .from('journey_duty_officers')
            .select('id, journey_id, user_id, status')
            .in('journey_id', chunk)
            .order('id')))
        }
        // One per officer per journey: the team rows, plus a lead recorded
        // only on the journey itself (older journeys).
        const seen = new Set<string>()
        const rows: DutyRow[] = []
        const add = (userId: string | null, journeyId: string) => {
          if (!userId || seen.has(`${userId}|${journeyId}`)) return
          seen.add(`${userId}|${journeyId}`)
          rows.push({ user_id: userId, program_id: programOf.get(journeyId) ?? null })
        }
        const declined = new Set<string>()
        for (const row of assigned) {
          if (row.status === 'rejected') declined.add(`${row.user_id}|${row.journey_id}`)
          else add(row.user_id, row.journey_id)
        }
        for (const journey of journeys) {
          for (const lead of [journey.assigned_duty_officer_id, journey.assigned_do_id]) {
            if (lead && !declined.has(`${lead}|${journey.id}`)) add(lead, journey.id)
          }
        }
        return rows
      }),
      optional<UnitWorkRow>('unit programme work', async () => {
        const grants = await readAll<any>(() => db
          .from('unit_programme_grants')
          .select('id, user_id, program_id, units:unit_id(name)')
          .in('program_id', programIds)
          .is('revoked_at', null)
          .order('id'))
        return grants.map(row => ({ user_id: row.user_id, program_id: row.program_id, unit: row.units?.name ?? null }))
      }),
      optional<DutyRow>('Den shifts', async () => {
        const shifts = await readAll<any>(() => db
          .from('den_shift_members')
          .select('id, user_id, shift:den_shifts!inner(program_id)')
          .in('shift.program_id', programIds)
          .order('id'))
        return shifts.map(row => ({ user_id: row.user_id, program_id: row.shift?.program_id ?? null }))
      }),
    ])

    const known = new Set(officers.map(officer => officer.id))
    const records = buildParticipationRecords({ roster, duty, unitWork, denShifts }).filter(record => known.has(record.user_id))
    const body: ParticipationData & { incomplete: string[] } = { since: PARTICIPATION_START, today, programs, officers, records, incomplete }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[officers/participation] failed:', error)
    return NextResponse.json({ error: 'Participation could not be loaded. Please try again.' }, { status: 500 })
  }
}
