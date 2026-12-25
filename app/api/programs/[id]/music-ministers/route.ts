import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdmin } from '@/lib/utils'
import { callerHeadsProgramme } from '@/lib/programme-head'
import { MUSIC_MINISTERS_NAME, isMusicMinisters } from '@/lib/music-ministers'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The programme's Music Ministers group: the one it has, or a new one.
 *
 * Whoever may plan a journey for the programme may ask: Command and the
 * administrators, or the programme's own Head of Operations. Papas themselves
 * are written only by Command, so the group is created here with the service
 * role, and nothing but its name is taken from the request.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Unknown programme' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Your session expired, please sign in again.' }, { status: 401 })

  const { data: caller } = await supabase
    .from('users')
    .select('role, has_admin_access, activation_status, is_active')
    .eq('id', user.id)
    .maybeSingle()
  if (!caller || caller.activation_status !== 'active' || caller.is_active === false
    || (!isAdmin(caller.role, caller.has_admin_access) && !await callerHeadsProgramme(supabase, id))) {
    return NextResponse.json({ error: 'Only Command or the Head of Operations of this programme can set up its Music Ministers group.' }, { status: 403 })
  }

  // Read as the caller, so a programme they cannot see (another test scope) is not found.
  const { data: programme, error: programmeError } = await (supabase as any).from('programs').select('id, is_test').eq('id', id).maybeSingle()
  if (programmeError) return NextResponse.json({ error: 'The programme could not be read. Try again.' }, { status: 500 })
  if (!programme) return NextResponse.json({ error: 'That programme no longer exists.' }, { status: 404 })

  const db = createAdminClient() as any
  const find = async () => {
    const { data, error } = await db.from('papas').select('id, full_name, title, program_id')
      .eq('program_id', id).eq('is_deleted', false).ilike('full_name', '%music%minister%')
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []).find((papa: { full_name: string | null }) => isMusicMinisters(papa.full_name)) ?? null
  }

  try {
    const existing = await find()
    if (existing) return NextResponse.json({ papa: existing, created: false })

    const { data: papa, error } = await db.from('papas')
      // The group belongs to the same scope as its programme: a service-role
      // insert is stored as live unless it says otherwise.
      .insert({ full_name: MUSIC_MINISTERS_NAME, title: '', program_id: id, created_by: user.id, is_test: programme.is_test === true })
      .select('id, full_name, title, program_id')
      .single()
    if (!error) return NextResponse.json({ papa, created: true })
    // Someone else created it a moment ago: theirs is the group.
    const theirs = error.code === '23505' ? await find() : null
    if (theirs) return NextResponse.json({ papa: theirs, created: false })
    throw error
  } catch (error) {
    console.error('Music Ministers group could not be set up:', error)
    return NextResponse.json({ error: 'The Music Ministers group could not be set up. Try again.' }, { status: 500 })
  }
}
