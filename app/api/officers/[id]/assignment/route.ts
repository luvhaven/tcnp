import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPlatformAdministrator } from '@/lib/utils'
import { officerOscars, planSecondOscar, unitSlugForOscarLabel, type OscarMembershipRow } from '@/lib/second-oscar'

const OSCAR_UNITS = [
  'Command',
  'Alpha Oscar',
  'Compliance Oscar',
  'November (Den)',
  'November (Nest)',
  'Serial Oscar',
  'Tango Oscar',
  'Training Oscar',
  'Victor Oscar',
  'Welfare Oscar',
]
const PROTOCOL_TEAMS = ['strength', 'wisdom', 'swift']

async function readOscarRows(db: any, userId: string): Promise<{ rows: OscarMembershipRow[]; error: unknown }> {
  const { data, error } = await db
    .from('unit_memberships')
    .select('id, access_level, status, managed_by_legacy, units!inner(slug)')
    .eq('user_id', userId)
  if (error) return { rows: [], error }
  const rows = ((data ?? []) as any[])
    .filter(row => row.units?.slug)
    .map(row => ({ id: row.id, slug: row.units.slug, access_level: row.access_level, status: row.status, managed_by_legacy: row.managed_by_legacy === true }))
  return { rows, error: null }
}

/**
 * Makes `want` the officer's second Oscar (null removes it). Returns the
 * second Oscar as it now stands, or a message for the administrator.
 */
async function saveSecondOscar(db: any, userId: string, accountOscar: string, want: string | null, actorId: string):
  Promise<{ second: string | null } | { status: number; error: string }> {
  const { rows, error: readError } = await readOscarRows(db, userId)
  if (readError) {
    console.error('Second Oscar: membership read failed:', readError)
    return { status: 500, error: 'The second Oscar could not be read. Try again.' }
  }
  const plan = planSecondOscar({ accountOscar, rows, want })
  if (!plan.ok) return { status: plan.status, error: plan.error }

  // Add before removing, so a failure part-way never leaves the officer with less than before.
  if (plan.reactivate) {
    const { error } = await db.from('unit_memberships')
      .update({ status: 'active', access_level: 'member', assigned_by: actorId, updated_at: new Date().toISOString() })
      .eq('id', plan.reactivate).eq('user_id', userId)
    if (error) { console.error('Second Oscar: reactivate failed:', error); return { status: 500, error: 'The second Oscar could not be saved. Try again.' } }
  }
  if (plan.add) {
    const { data: unit, error: unitError } = await db.from('units').select('id').eq('slug', plan.add).eq('is_active', true).maybeSingle()
    if (unitError || !unit) return { status: 409, error: 'That Oscar is not set up yet.' }
    const { error } = await db.from('unit_memberships')
      .insert({ unit_id: unit.id, user_id: userId, access_level: 'member', status: 'active', managed_by_legacy: false, assigned_by: actorId })
    if (error) { console.error('Second Oscar: insert failed:', error); return { status: 500, error: 'The second Oscar could not be saved. Try again.' } }
  }
  if (plan.remove.length > 0) {
    const { error } = await db.from('unit_memberships').delete().in('id', plan.remove).eq('user_id', userId)
    if (error) { console.error('Second Oscar: remove failed:', error); return { status: 500, error: 'The earlier second Oscar could not be removed. Try again.' } }
  }
  return { second: want }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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
    if (!isPlatformAdministrator(caller.role, caller.has_admin_access)) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const body = await request.json()
    const { oscar, team } = body
    // Optional. Left out: the second Oscar is not touched. null: remove it.
    const secondOscar: string | null | undefined = body.second_oscar
    if (secondOscar !== undefined && secondOscar !== null && typeof secondOscar !== 'string') {
      return NextResponse.json({ error: 'Invalid second Oscar' }, { status: 400 })
    }
    if (typeof secondOscar === 'string' && typeof oscar === 'string' && secondOscar === unitSlugForOscarLabel(oscar)) {
      return NextResponse.json({ error: 'The second Oscar must be different from the first.' }, { status: 400 })
    }
    if (typeof oscar !== 'string' || !OSCAR_UNITS.includes(oscar)) {
      return NextResponse.json({ error: 'Invalid Oscar unit' }, { status: 400 })
    }
    if (team !== null && (typeof team !== 'string' || !PROTOCOL_TEAMS.includes(team))) {
      return NextResponse.json({ error: 'Invalid Protocol team' }, { status: 400 })
    }

    const { id } = await context.params
    const adminClient = createAdminClient()
    const { data: target, error: targetError } = await adminClient
      .from('users')
      .select('id, is_directory_hidden')
      .eq('id', id)
      .maybeSingle()
    if (targetError || !target || (target.is_directory_hidden && id !== user.id)) {
      return NextResponse.json({ error: 'Officer not found' }, { status: 404 })
    }
    const { data: officer, error } = await adminClient
      .from('users')
      .update({ oscar, team, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id, oscar, team')
      .maybeSingle()

    if (error) {
      console.error('Officer assignment update failed:', error)
      return NextResponse.json({ error: 'Failed to update officer assignment' }, { status: 500 })
    }
    if (!officer) return NextResponse.json({ error: 'Officer not found' }, { status: 404 })

    // After the account is saved: its own Oscar rows have been rebuilt by then.
    if (secondOscar !== undefined) {
      const saved = await saveSecondOscar(adminClient as any, id, oscar, secondOscar, user.id)
      if ('error' in saved) {
        return NextResponse.json({ error: `Oscar and team are saved. The second Oscar was not changed: ${saved.error}`, officer }, { status: saved.status })
      }
      return NextResponse.json({ officer: { ...officer, second_oscar: saved.second } })
    }
    const { rows } = await readOscarRows(adminClient as any, id)
    return NextResponse.json({ officer: { ...officer, second_oscar: officerOscars(officer.oscar, rows).second[0]?.slug ?? null } })
  } catch (error) {
    console.error('Unexpected error updating officer assignment:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
