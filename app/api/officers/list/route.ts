import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPlatformAdministrator } from '@/lib/utils'
import { isOfficerOnline } from '@/lib/presence'
import { HOP_PROGRAMME_STATUSES } from '@/lib/programme-head'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Directory data includes contact and profile information. Keep the
    // service-role read behind an active platform-administrator check.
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
      // The HOP of an open programme picks its officers by name. They get who
      // is active and what they do, never the contact and profile details,
      // read with their own access.
      const { data: headed } = await (supabase as any)
        .from('programs').select('id').eq('hop_user_id', user.id).in('status', [...HOP_PROGRAMME_STATUSES]).limit(1)
      if (!headed?.length) {
        return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 })
      }
      const { data: names, error: namesError } = await supabase
        .from('users')
        .select('id, full_name, role, oscar, activation_status, is_active')
        .eq('is_directory_hidden', false)
        .eq('is_active', true)
        .eq('activation_status', 'active')
        .order('full_name')
      if (namesError) {
        console.error('Error loading officers for a HOP:', namesError)
        return NextResponse.json({ error: 'Failed to load officers' }, { status: 500 })
      }
      return NextResponse.json({ officers: names || [] }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    const adminClient = createAdminClient()

    // Fetch all officers via admin client (bypasses RLS). Birthday, address and
    // bio are left out: only the profile dialog shows them, and it reads its own.
    const { data: officers, error } = await adminClient
      .from('users')
      .select('id, full_name, email, phone, role, has_admin_access, oscar, activation_status, is_active, is_online, unit, current_title_id, last_seen, created_at, photo_url, team, is_team_head, profile_completed_at, updated_at')
      .eq('is_directory_hidden', false)
      .order('full_name')

    if (error) {
      console.error('Error loading officers (admin client):', error)
      return NextResponse.json({ error: 'Failed to load officers' }, { status: 500 })
    }

    const now = Date.now()

    // Account activation is stored on the user; program assignments must not replace it.
    const enrichedOfficers = (officers || []).map((officer: any) => ({
      ...officer,
      is_online: isOfficerOnline(officer, now),
    }))

    return NextResponse.json({ officers: enrichedOfficers }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error: any) {
    console.error('Unexpected error in /api/officers/list:', error)
    return NextResponse.json({ error: 'Failed to load officers' }, { status: 500 })
  }
}
