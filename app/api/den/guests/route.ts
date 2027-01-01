import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { filledRows, papaAssistants } from '@/components/papas/briefing-values'
import type { DenGuest } from '@/lib/den-plan'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

type NeedsRow = {
  id: string
  needs_water_on_stage: boolean | null
  needs_face_towels: boolean | null
  personal_assistants: unknown
}

/**
 * Every Papa on one programme with what the Den must prepare for him, and how
 * many people come with him.
 *
 * Who may ask is the database's answer, given to the caller's own session
 * (can_view_den_program): the Den's Team Lead and Sub-Team Leads, Den members
 * who are on this programme, and leadership. The papas table itself shows a
 * Papa to the units only once he has a Nest, so the needs that
 * den_guest_profiles does not carry are read here with the service role, for
 * the Papas that function returned and no others. Only hospitality needs leave
 * this route: no contact, flight or passport details, and the assistants as a
 * number.
 */
export async function GET(req: NextRequest) {
  try {
    const programme = req.nextUrl.searchParams.get('programme') ?? ''
    if (!UUID.test(programme)) return NextResponse.json({ error: 'Choose a programme first.' }, { status: 400 })

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const db = supabase as any
    const { data: allowed, error: accessError } = await db.rpc('can_view_den_program', { target_program: programme })
    if (accessError) throw accessError
    if (allowed !== true) {
      return NextResponse.json({ error: 'Only the Den team on this programme can see its Papas and their needs.' }, { status: 403 })
    }

    const { data: profiles, error: profilesError } = await db.rpc('den_guest_profiles', { target_program: programme })
    if (profilesError) throw profilesError
    const listed = (profiles ?? []) as Omit<DenGuest, 'needs_water_on_stage' | 'needs_face_towels'>[]
    if (listed.length === 0) return NextResponse.json({ guests: [] })

    const { data: needs, error: needsError } = await (createAdminClient() as any)
      .from('papas')
      .select('id, needs_water_on_stage, needs_face_towels, personal_assistants')
      .eq('program_id', programme)
    // Said, not skipped: a list without the face towels would look complete.
    if (needsError) throw needsError
    const needsOf = new Map(((needs ?? []) as NeedsRow[]).map(row => [row.id, row]))

    const guests: DenGuest[] = listed.map(profile => {
      const need = needsOf.get(profile.id)
      return {
        ...profile,
        // Assistants named on the profile are people to cater for even when
        // nobody filled in the entourage figure.
        entourage: Math.max(profile.entourage ?? 0, filledRows(papaAssistants(need?.personal_assistants)).length),
        needs_water_on_stage: need?.needs_water_on_stage ?? null,
        needs_face_towels: need?.needs_face_towels ?? null,
      }
    })
    return NextResponse.json({ guests })
  } catch (err) {
    console.error('den guests error:', err)
    return NextResponse.json({ error: 'We could not load the Papas. Try again.' }, { status: 500 })
  }
}
