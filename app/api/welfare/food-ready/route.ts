import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { fetchActiveUnitMemberships, isCommandAuthority, unitAccess } from '@/lib/unit-access'
import { testModeAudience } from '@/lib/test-records'

/**
 * Who may sound the alarm: Command and administrators (SQL is_admin()), the
 * head or a sub-lead of Welfare or November (Den), or a Welfare / Den member the
 * database says may work this programme (can_work_unit_programme, e.g. a Den
 * floor grant). Unit access comes from memberships, not users.role.
 */
const ALARM_UNITS = ['welfare', 'november_den'] as const

/**
 * Welfare "Food is Ready" alarm.
 * Broadcasts a high-priority notification to every officer assigned to the
 * given programme. A programme with nobody assigned is refused: it never widens
 * to the whole organisation. Only an alarm sent with no programme at all goes
 * to every active officer.
 */
export async function POST(req: NextRequest) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

        const adminClient = createAdminClient()
        const db = adminClient as any

        const { data: profile } = await db.from('users').select('role, has_admin_access, full_name, activation_status, is_active').eq('id', user.id).single()
        if (!profile || profile.activation_status !== 'active' || profile.is_active === false) {
            return NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 })
        }
        const { program_id, note } = await req.json().catch(() => ({} as any))

        let allowed = isCommandAuthority(profile.role, profile.has_admin_access)
        if (!allowed) {
            const viewer = { role: profile.role, hasAdminAccess: profile.has_admin_access }
            const { memberships } = await fetchActiveUnitMemberships(supabase as any, user.id)
            allowed = ALARM_UNITS.some(slug => unitAccess(memberships, slug, viewer).canCoordinate)
            if (!allowed && program_id) {
                for (const slug of ALARM_UNITS) {
                    if (!unitAccess(memberships, slug, viewer).isMember) continue
                    const { data: canWork } = await (supabase as any).rpc('can_work_unit_programme', { unit_slug: slug, target_program: program_id })
                    if (canWork === true) { allowed = true; break }
                }
            }
        }
        if (!allowed) {
            return NextResponse.json({ error: 'Forbidden: Welfare or leadership access required' }, { status: 403 })
        }

        // Recipients: the programme's assigned officers, or every active officer
        // when the alarm is sent with no programme.
        let recipientIds: string[] = []
        let programName: string | null = null

        if (program_id) {
            const { data: program } = await db.from('programs').select('name').eq('id', program_id).single()
            programName = program?.name ?? null

            const { data: assignments, error: assignmentsError } = await db
                .from('current_title_assignments')
                .select('user_id')
                .eq('program_id', program_id)
            // A failed read is not an empty team: say so instead of "nobody is assigned".
            if (assignmentsError) {
                console.error('Food is Ready: programme team could not be read', assignmentsError)
                return NextResponse.json({ error: 'The programme team could not be loaded. Try again in a moment.' }, { status: 503 })
            }
            recipientIds = Array.from(new Set((assignments ?? []).map((a: any) => a.user_id).filter(Boolean)))
        }

        if (program_id && recipientIds.length === 0) {
            return NextResponse.json({
                error: `No officers are assigned to ${programName ?? 'this programme'} yet, so there is nobody to alert. Assign officers to the programme first.`,
            }, { status: 400 })
        }

        if (!program_id) {
            const { data: activeUsers, error: activeError } = await db
                .from('users')
                .select('id')
                .eq('is_active', true)
                .eq('activation_status', 'active')
                .eq('is_directory_hidden', false)
            if (activeError) {
                console.error('Food is Ready: officers could not be read', activeError)
                return NextResponse.json({ error: 'Officers could not be loaded. Try again in a moment.' }, { status: 503 })
            }
            recipientIds = (activeUsers ?? []).map((u: any) => u.id)
        } else {
            const { data: visibleRecipients, error: visibleError } = await db
                .from('users')
                .select('id')
                .in('id', recipientIds)
                .eq('is_active', true)
                .eq('activation_status', 'active')
                .eq('is_directory_hidden', false)
            if (visibleError) {
                console.error('Food is Ready: programme team could not be read', visibleError)
                return NextResponse.json({ error: 'The programme team could not be loaded. Try again in a moment.' }, { status: 503 })
            }
            const visibleIds = new Set((visibleRecipients ?? []).map((u: any) => u.id))
            recipientIds = recipientIds.filter((id) => visibleIds.has(id))
        }

        // Sent by the Super Admin in test mode: the alarm stays inside the test.
        const testAudience = await testModeAudience(supabase, db, user.id)
        if (testAudience) recipientIds = recipientIds.filter((id) => testAudience.has(id))

        if (recipientIds.length === 0) {
            return NextResponse.json({ error: 'No recipients found' }, { status: 400 })
        }

        // One alarm per two minutes per sender: this is a loud broadcast. Counted
        // only when there is somebody to alert, so an attempt that was refused
        // (no permission, or a programme with no officers) cannot hold up the
        // real alarm. Keyed on the sender, not the shared venue Wi-Fi.
        const limitCheck = await checkRateLimit(req, `welfare-food-ready:${user.id}`, 1, 2 * 60 * 1000)
        if (!limitCheck.success) {
            return NextResponse.json({ error: 'Food alarm was just sent. Please wait before sending again.' }, { status: 429 })
        }

        const title = 'Food is ready'
        const message = [
            programName ? `${programName}:` : null,
            'Meals are now being served at the Lounge.',
            note ? `— ${note}` : null,
        ].filter(Boolean).join(' ')

        const rows = recipientIds.map((id) => ({
            user_id: id,
            title,
            message,
            type: 'alert',
            channel: 'push',
            metadata: { kind: 'food_ready', program_id: program_id ?? null, sent_by: user.id },
            is_read: false,
        }))

        // Insert in chunks to stay well under payload limits
        for (let i = 0; i < rows.length; i += 200) {
            const { error } = await db.from('notifications').insert(rows.slice(i, i + 200))
            if (error) throw error
        }

        return NextResponse.json({ success: true, recipients: recipientIds.length })
    } catch (err: any) {
        console.error('Error in welfare/food-ready route:', err)
        return NextResponse.json({ error: 'The alarm could not be sent to everyone. Check the connection and try again.' }, { status: 500 })
    }
}
