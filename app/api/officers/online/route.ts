import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { isOfficerOnline, OFFICER_ONLINE_WINDOW_MS } from '@/lib/presence'

// Enough for the dashboard card; a larger body is never needed there.
const MAX_ONLINE = 300

/**
 * Who is online right now, for every active officer's dashboard.
 *
 * Most officers cannot read other officers' rows, so this reads with the
 * service role and returns only what the card shows: name, photo, unit and
 * team. No contact details, roles or last-seen times leave the server.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: caller, error: callerError } = await supabase
      .from('users')
      .select('activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()
    if (callerError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const now = Date.now()
    const { data, error } = await (createAdminClient() as any)
      .from('users')
      .select('id, full_name, photo_url, oscar, team, is_online, last_seen, activation_status, is_active')
      .eq('is_online', true)
      .gte('last_seen', new Date(now - OFFICER_ONLINE_WINDOW_MS).toISOString())
      .eq('is_active', true)
      .eq('activation_status', 'active')
      .eq('is_directory_hidden', false)
      .order('full_name')
      .limit(MAX_ONLINE)
    if (error) {
      console.error('Error loading online officers:', error)
      return NextResponse.json({ error: 'Failed to load online officers' }, { status: 500 })
    }

    const officers = (data ?? [])
      .filter((officer: any) => isOfficerOnline(officer, now))
      .map((officer: any) => ({
        id: officer.id,
        full_name: officer.full_name,
        photo_url: officer.photo_url,
        oscar: officer.oscar,
        team: officer.team,
      }))

    return NextResponse.json({ officers }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error: any) {
    console.error('Unexpected error in /api/officers/online:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
