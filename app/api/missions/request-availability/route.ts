import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { checkRateLimit, checkUserRateLimit } from '@/lib/security/rate-limit'
import { isMissionAudience } from '@/lib/mission-audiences'
import { isCommandAuthority } from '@/lib/unit-access'
import { callerHeadsProgramme } from '@/lib/programme-head'

/**
 * The deadline as officers read it: Lagos time, day-month order. The server
 * runs in UTC, so a bare toLocaleString() printed it an hour early and in
 * US order.
 */
function formatLagosDeadline(date: Date): string {
    return date.toLocaleString('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TEST_OFFICERS = 20

/**
 * A test request (Super Admin, test mode) goes to the officers the Super
 * Admin named and to nobody else. It is a test record, so only they and the
 * Super Admin can see it, and the database delivers its alert to them alone.
 *
 * This writes the same three sets of rows the
 * send_mission_availability_request RPC writes. The officers join the test
 * first, because the alert is only delivered to officers who are in it.
 * Returns null when none of the named officers is active.
 */
async function sendTestRequest(db: any, input: {
    programId: string
    title: string
    message: string | null
    deadline: string
    senderId: string
    officerIds: string[]
    notificationMessage: string
}): Promise<{ request_id: string; recipients: number } | null> {
    const { data: officers, error: officersError } = await db
        .from('users')
        .select('id')
        .in('id', input.officerIds)
        .eq('is_active', true)
        .eq('activation_status', 'active')
    if (officersError) throw officersError
    const recipientIds: string[] = (officers ?? []).map((officer: any) => officer.id)
    if (recipientIds.length === 0) return null

    const joining = recipientIds.filter(id => id !== input.senderId)
    if (joining.length) {
        const { error: joinError } = await db
            .from('test_participants')
            .upsert(joining.map(id => ({ user_id: id, added_by: input.senderId })), { onConflict: 'user_id', ignoreDuplicates: true })
        if (joinError) throw joinError
    }

    const { data: created, error: createError } = await db
        .from('mission_requests')
        .insert({
            program_id: input.programId,
            title: input.title,
            message: input.message,
            deadline: input.deadline,
            created_by: input.senderId,
            audience: 'all',
            is_test: true,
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
            title: input.title,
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
        const supabase = await createClient()
        const { data: { user }, error: authError } = await supabase.auth.getUser()
        if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

        const adminClient = createAdminClient()
        const db = adminClient as any

        const { data: profile, error: profileError } = await db.from('users').select('role, has_admin_access, full_name, activation_status, is_active').eq('id', user.id).maybeSingle()
        if (profileError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
        if (!profile || profile.activation_status !== 'active' || profile.is_active === false) {
            return NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 })
        }
        const { program_id, title, message, deadline, audience = 'all', include_unset_gender = false, officer_ids } = await req.json()
        // Command and administrators (mirrors SQL is_admin()), or the HOP of this
        // programme; no unit role grants this.
        if (!isCommandAuthority(profile.role, profile.has_admin_access) && !await callerHeadsProgramme(supabase, program_id)) {
            return NextResponse.json({ error: 'Forbidden: Command or Admin access required' }, { status: 403 })
        }
        if (!program_id || !deadline) {
            return NextResponse.json({ error: 'Choose a programme and a deadline' }, { status: 400 })
        }
        if (!isMissionAudience(audience)) {
            return NextResponse.json({ error: 'Select a valid audience' }, { status: 400 })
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

        // Who the caller is to the test sandbox: 'test' (the Super Admin in
        // test mode), 'both' (an officer in the test) or 'live'. A database
        // without the sandbox answers with an error, which means 'live'.
        const { data: scopeAnswer } = await (supabase as any).rpc('test_scope')
        const testScope: string = typeof scopeAnswer === 'string' ? scopeAnswer : 'live'

        const { data: program } = await db.from('programs').select('*').eq('id', program_id).maybeSingle()
        // A test programme does not exist for anyone outside the test.
        if (!program || (program.is_test === true && testScope === 'live')) {
            return NextResponse.json({ error: 'Programme not found' }, { status: 404 })
        }
        const testRequest = program.is_test === true
        if (testScope === 'test' && !testRequest) {
            return NextResponse.json({ error: 'In test mode a request can only be sent for a test programme.' }, { status: 400 })
        }

        const officerIds = testRequest && Array.isArray(officer_ids)
            ? Array.from(new Set(officer_ids.filter((id: unknown): id is string => typeof id === 'string' && UUID.test(id))))
            : []
        if (testRequest && officerIds.length === 0) {
            return NextResponse.json({ error: 'Choose the officer to ask. A test request is sent only to the officers you pick.' }, { status: 400 })
        }
        if (testRequest && officerIds.length > MAX_TEST_OFFICERS) {
            return NextResponse.json({ error: `A test request can go to at most ${MAX_TEST_OFFICERS} officers.` }, { status: 400 })
        }

        // Counted only once the request is right, so correcting a deadline costs
        // nothing. Leaders on one Wi-Fi share an address: that limit is wide.
        const windowMs = 5 * 60 * 1000
        if (!(await checkUserRateLimit(user.id, 'mission-request', 3, windowMs)).success
            || !(await checkRateLimit(req, 'mission-request', 40, windowMs)).success) {
            return NextResponse.json({ error: 'Too many mission requests. Please wait a few minutes.' }, { status: 429 })
        }

        const requestTitle = title?.trim() || `Mission request: ${program.name}`
        const notificationMessage = `${program.name}: please confirm your availability to serve before ${formatLagosDeadline(deadlineDate)}. Respond from your dashboard.`

        if (testRequest) {
            const sent = await sendTestRequest(db, {
                programId: program_id,
                title: requestTitle,
                message: message?.trim() || null,
                deadline: deadlineDate.toISOString(),
                senderId: user.id,
                officerIds,
                notificationMessage,
            })
            if (!sent) return NextResponse.json({ error: 'None of the officers you picked has an active account' }, { status: 400 })
            return NextResponse.json({ success: true, test: true, ...sent })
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
        return NextResponse.json({ error: 'The request could not be sent. Try again in a moment.' }, { status: 500 })
    }
}
