import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { ROLE_BRIEFING_CONFIG, briefingConfigFor, type RoleBriefingConfig } from '@/lib/constants/papaBriefingFields'
import { checkBriefingValue, withOneEntourage } from '@/components/papas/briefing-values'
import { withMusicMinisterMark } from '@/lib/music-ministers'
import { fetchActiveUnitMemberships, isPlatformAdminAuthority, unitAccess } from '@/lib/unit-access'

/**
 * Which unit owns which briefing section. Editing a section is programme work
 * in that unit: head or sub-lead of the unit (can_coordinate_unit), or a member
 * the database says may work the Papa's programme (can_work_unit_programme,
 * e.g. a Den floor grant). Platform administrators may edit every section.
 */
const BRIEFING_UNITS: Record<string, string> = {
  alpha: 'head_alpha_oscar',
  victor: 'head_victor_oscar',
  november_nest: 'head_noscar_nest',
  november_den: 'head_noscar_den',
  echo: 'head_echo_oscar',
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: papaId } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // Get requesting user's role
    const { data: userData, error: userError } = await supabase
      .from('users')
      .select('role, has_admin_access, oscar, full_name, activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()

    if (userError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!userData) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (userData.activation_status !== 'active' || userData.is_active === false) {
      return NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 })
    }

    const role = userData.role as string
    const viewer = { role, hasAdminAccess: userData.has_admin_access }
    const isPlatformAdmin = isPlatformAdminAuthority(role, userData.has_admin_access)

    // Unit access comes from the caller's own memberships (their session, so RLS applies).
    const { memberships, error: membershipError } = await fetchActiveUnitMemberships(supabase as any, user.id)
    if (membershipError) {
      return NextResponse.json({ error: 'Could not check your unit access. Try again.' }, { status: 503 })
    }
    const candidateUnits = Object.keys(BRIEFING_UNITS).filter(slug => isPlatformAdmin || unitAccess(memberships, slug, viewer).isMember)
    if (candidateUnits.length === 0) {
      return NextResponse.json(
        { error: 'Your unit does not have edit permissions for Papa briefing fields.' },
        { status: 403 }
      )
    }

    const adminClient = createAdminClient()
    const { data: targetPapa, error: targetError } = await withMusicMinisterMark<any>(hasMark => (adminClient as any)
      .from('papas')
      .select(`id, program_id, is_deleted${hasMark ? ', is_music_minister' : ''}`)
      .eq('id', papaId)
      .maybeSingle())

    if (targetError || !targetPapa || targetPapa.is_deleted) {
      return NextResponse.json({ error: 'Papa not found' }, { status: 404 })
    }

    const editableUnits: string[] = []
    for (const slug of candidateUnits) {
      const access = unitAccess(memberships, slug, viewer)
      let allowed = access.canCoordinate
      if (!allowed && targetPapa.program_id) {
        const { data: canWork } = await (supabase as any).rpc('can_work_unit_programme', {
          unit_slug: slug,
          target_program: targetPapa.program_id,
        })
        allowed = canWork === true
      }
      if (allowed) editableUnits.push(slug)
    }

    const configs = editableUnits
      .map(slug => ROLE_BRIEFING_CONFIG[BRIEFING_UNITS[slug]])
      .filter((config): config is RoleBriefingConfig => Boolean(config) && config.editableFields.length > 0)
      // A music minister's briefing has no speaker-only fields to edit.
      .map(config => withOneEntourage(briefingConfigFor(config, targetPapa)))

    if (configs.length === 0) {
      return NextResponse.json(
        { error: 'You do not have authority for this Papa or Programme.' },
        { status: 403 }
      )
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'No permitted fields in request' }, { status: 400 })
    }

    // Strictly filter: only allow keys the caller's units may edit
    const allowedKeys = new Set(configs.flatMap(config => config.editableFields))
    const fields = new Map(configs.flatMap(config => config.viewFields.map(field => [field.key, field] as const)))
    const filteredUpdate: Record<string, any> = {}

    for (const [key, value] of Object.entries(body)) {
      const field = fields.get(key)
      if (!field || !allowedKeys.has(key)) continue
      // Saved with the service role, so a wrong type is stopped here: text over
      // the speaking list once broke that Papa's form for everyone.
      const checked = checkBriefingValue(field, value)
      if ('problem' in checked) return NextResponse.json({ error: checked.problem }, { status: 400 })
      filteredUpdate[key] = checked.value
    }

    if (Object.keys(filteredUpdate).length === 0) {
      return NextResponse.json({ error: 'No permitted fields in request' }, { status: 400 })
    }

    // Apply update via admin client (bypasses RLS for audit-safe write)
    const { error: updateError } = await (adminClient as any)
      .from('papas')
      .update({
        ...filteredUpdate,
        // The older column is kept the same, so the two can no longer disagree.
        ...('entourage_count' in filteredUpdate ? { entourage_size: filteredUpdate.entourage_count } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', papaId)

    if (updateError) throw updateError

    // Write explicit audit log entry (supplements the DB trigger)
    await (adminClient as any).from('audit_logs').insert({
      user_id: user.id,
      user_role: role,
      action: 'PAPA_BRIEFING_UPDATE',
      entity_type: 'papa',
      entity_id: papaId,
      target_type: 'papa',
      target_id: papaId,
      description: `${userData.full_name} (${role}) updated Papa briefing fields: ${Object.keys(filteredUpdate).join(', ')}`,
      changes: {
        updated_fields: Object.keys(filteredUpdate),
        values: filteredUpdate,
        role_section: configs.map(config => config.sectionTitle).join(', '),
        units: editableUnits,
      },
      status: 'success',
    })

    return NextResponse.json({ success: true, updated: Object.keys(filteredUpdate) })
  } catch (err) {
    console.error('role-update error:', err)
    return NextResponse.json({ error: 'We could not save this briefing. Try again.' }, { status: 500 })
  }
}
