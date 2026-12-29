import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCommandAuthority } from '@/lib/unit-access'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Delete a programme.
 *
 * title_assignments.program_id is ON DELETE SET NULL, and a NULL programme
 * means a permanent (global) title. Deleting a programme straight from the
 * browser therefore turned every officer's title for that programme into a
 * permanent title, and failed with a duplicate-key error
 * (title_assignments_one_active_global) for any officer who already held the
 * same title permanently: "That already exists". A programme's titles belong
 * to it, so they are removed first, then the programme itself is deleted with
 * the caller's own session, so the programmes admin-only policy still decides.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Unknown programme' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Your session expired, please sign in again.' }, { status: 401 })

  const { data: profile } = await supabase
    .from('users')
    .select('role, has_admin_access, activation_status, is_active')
    .eq('id', user.id)
    .single()
  // The same people the programmes policy admits (SQL is_admin()). The wider
  // isAdmin() let two more roles through, whose delete was then refused after
  // the officers had already lost their titles.
  if (!profile || profile.activation_status !== 'active' || profile.is_active === false || !isCommandAuthority(profile.role, profile.has_admin_access)) {
    return NextResponse.json({ error: "You don't have permission to delete programmes." }, { status: 403 })
  }

  const { data: programme, error: readError } = await supabase.from('programs').select('id').eq('id', id).maybeSingle()
  if (readError) return NextResponse.json({ error: 'The programme could not be read. Try again.' }, { status: 500 })
  if (!programme) return NextResponse.json({ error: 'That programme no longer exists.' }, { status: 404 })

  // The programme's own title assignments go with it (see above). The service
  // role is needed because officers' title rows are not deletable by RLS.
  const admin = createAdminClient()
  const { data: titles, error: titlesError } = await (admin as any).from('title_assignments').delete().eq('program_id', id).select('*')
  if (titlesError) {
    console.error('Programme delete: title assignments could not be removed', titlesError)
    return NextResponse.json({ error: "The programme's title assignments could not be removed, so it was not deleted. Try again." }, { status: 500 })
  }

  /** The programme stays, so its officers get their titles on it back. */
  const restoreTitles = async (): Promise<string> => {
    if (!titles?.length) return ''
    const { error: restoreError } = await (admin as any).from('title_assignments').insert(titles)
    if (!restoreError) return ''
    console.error('Programme delete: title assignments could not be put back', restoreError)
    return ' Its officers lost their titles on it and must be assigned again.'
  }

  const { error, count } = await supabase.from('programs').delete({ count: 'exact' }).eq('id', id)
  if (error) {
    console.error('Programme delete failed', error)
    const titlesLost = await restoreTitles()
    const clash = error.code === '23505'
    return NextResponse.json({
      error: (clash
        ? 'The programme could not be deleted: some of its records clash with existing ones.'
        : error.code === '23503'
          ? 'The programme is still referenced by other records, so it could not be deleted.'
          : 'The programme could not be deleted. Try again.') + titlesLost,
      code: error.code,
    }, { status: clash || error.code === '23503' ? 409 : 500 })
  }
  if (count !== 1) return NextResponse.json({ error: `You don't have permission to delete this programme.${await restoreTitles()}` }, { status: 403 })

  return NextResponse.json({ deleted: id })
}
