import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { COMMAND_TEST_AUDIENCE, COMMAND_TEST_TITLE_MARK, isCommandTestOpen, isRequestAudience } from '@/lib/mission-audiences'
import { isCommandAuthority } from '@/lib/unit-access'

/**
 * The deadline as officers read it: Lagos time, day-month order. The server
 * runs in UTC, so a bare toLocaleString() printed it an hour early and in
 * US order.
 */
function formatLagosDeadline(date: Date): string {
    return date.toLocaleString('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * Temporary Command-only test send (see lib/mission-audiences). The database
 * has no 'command' audience, so this writes the same three sets of rows the
 * send_mission_availability_request RPC writes, addressed to active Command
 * and administrators only. Returns null when nobody matches.
 */
async function sendCommandTestRequest(db: any, input: {
    programId: string
    title: string
    message: string | null
    deadline: string
    senderId: string
    notificationMessage: string
}): Promise<{ request_id: string; recipients: number } | null> {
    const { data: officers, error: officersError } = await db
        .from('users')
        .select('id, role, has_admin_access')
        .eq('is_active', true)
        .eq('activation_status', 'active')
        .eq('is_directory_hidden', false)
    if (officersError) throw officersError
    const recipientIds: string[] = (officers ?? [])
        .filter((officer: any) => isCommandAuthority(officer.role, officer.has_admin_access))
        .map((officer: any) => officer.id)
    if (recipientIds.length === 0) return null

    const { data: created, error: createError } = await db
        .from('mission_requests')
        .insert({
            program_id: input.programId,
            title: input.title,
            message: input.message,
            deadline: input.deadline,
            created_by: input.senderId,
            audience: 'all',
        })
        .select('id')
        .single()
    if (createError) throw createError

    try {
        const { error: recipientsError } = await db
            .from('mission_request_recipients')
            .insert(recipientIds.map(id => ({ request_id: created.id, user_id: id })))
        if (recipientsError) throw recipientsError

        const { error: notifyError } = await db.from('notifications').insert(recipientIds.map(id => ({
            user_id: id,
            title: `🎖️ ${input.title}`,
            message: input.notificationMessage,
            type: 'alert',
            channel: 'push',
            metadata: { kind: 'mission_request', request_id: created.id, program_id: input.programId },
            is_read: false,
        })))
        if (notifyError) throw notifyError
    } catch (err) {
        // Never leave a half-addressed request behind (recipients cascade).
        await db.from('mission_requests').delete().eq('id', created.id)
        throw err
    }

    return { request_id: created.id, recipients: recipientIds.length }
}

/**
 * Creates a mission availability request for a program and broadcasts a
 * high-priority notification to the selected audience, asking them to
 * confirm availability before the deadline.
 */
export async function POST(req: NextRequest) {
    try {
        const limitCheck = await checkRateLimit(req, 'mission-request', 3, 5 * 60 * 1000)
        if (!limitCheck.success) {
            return NextResponse.json({ error: 'Too many mission requests. Please wait a few minutes.' }, { status: 429 })
        }

        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

        const adminClient = createAdminClient()
        const db = adminClient as any

        const { data: profile } = await db.from('users').select('role, has_admin_access, full_name, activation_status, is_active').eq('id', user.id).single()
        if (!profile || profile.activation_status !== 'active' || profile.is_active === false) {
            return NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 })
        }
        // Command and administrators only (mirrors SQL is_admin()); no unit role grants this.
        if (!isCommandAuthority(profile.role, profile.has_admin_access)) {
            return NextResponse.json({ error: 'Forbidden: Command or Admin access required' }, { status: 403 })
        }

        const { program_id, title, message, deadline, audience = 'all', include_unset_gender = false } = await req.json()
        if (!program_id || !deadline) {
            return NextResponse.json({ error: 'program_id and deadline are required' }, { status: 400 })
        }
        if (!isRequestAudience(audience)) {
            return NextResponse.json({ error: 'Select a valid audience' }, { status: 400 })
        }
        const commandTest = audience === COMMAND_TEST_AUDIENCE
        if (commandTest && !isCommandTestOpen()) {
            return NextResponse.json({ error: 'The Command test audience has closed. Select another audience.' }, { status: 400 })
        }
        if (typeof include_unset_gender !== 'boolean') {
            return NextResponse.json({ error: 'include_unset_gender must be true or false' }, { status: 400 })
        }
        // Only a Males / Females request can widen to officers with no gender
        // set. The parameter is sent only when used, so this route keeps
        // working against a database that predates it.
        const includeUnsetGender = include_unset_gender && (audience === 'male' || audience === 'female')
        const deadlineDate = new Date(deadline)
        if (isNaN(deadlineDate.getTime()) || deadlineDate <= new Date()) {
            return NextResponse.json({ error: 'Deadline must be a valid future date/time' }, { status: 400 })
        }

        const { data: program } = await db.from('programs').select('name').eq('id', program_id).single()
        if (!program) return NextResponse.json({ error: 'Program not found' }, { status: 404 })

        const requestTitle = title?.trim() || `Mission Request — ${program.name}`
        const notificationMessage = `${program.name}: please confirm your availability to serve before ${formatLagosDeadline(deadlineDate)}. Respond from your dashboard.`

        if (commandTest) {
            const sent = await sendCommandTestRequest(db, {
                programId: program_id,
                title: `${requestTitle} ${COMMAND_TEST_TITLE_MARK}`,
                message: message?.trim() || null,
                deadline: deadlineDate.toISOString(),
                senderId: user.id,
                notificationMessage,
            })
            if (!sent) return NextResponse.json({ error: 'No active officers match this audience' }, { status: 400 })
            return NextResponse.json({ success: true, ...sent })
        }

        const { data: request, error: reqError } = await db
            .rpc('send_mission_availability_request', {
                target_program_id: program_id,
                request_title: requestTitle,
                request_message: message?.trim() || null,
                request_deadline: deadlineDate.toISOString(),
                sender_id: user.id,
                request_audience: audience,
                ...(includeUnsetGender ? { include_unset_gender: true } : {}),
                notification_message: notificationMessage,
            })
            .single()
        if (reqError) throw reqError
        if (!request.request_id) {
            return NextResponse.json({ error: 'No active officers match this audience' }, { status: 400 })
        }

        return NextResponse.json({ success: true, request_id: request.request_id, recipients: request.recipients })
    } catch (err: any) {
        console.error('Error in missions/request-availability route:', err)
        return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
    }
}
