import { createClient } from '@supabase/supabase-js'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { checkRateLimit } from '@/lib/security/rate-limit'
import { isPlatformAdministrator, platformAuthorityRank } from '@/lib/utils'
import { isPermanentOwnerEmail } from '@/lib/platform-owner'

type AdminDb = { from: (table: string) => any }
type DbError = { code?: string; message?: string; details?: string | null }

/** What the officer did, which stays without their name. */
const UNLINK: Array<{ table: string; columns: string[] }> = [
    { table: 'journeys', columns: ['assigned_duty_officer_id', 'assigned_do_id', 'created_by', 'deleted_by'] },
    { table: 'journey_events', columns: ['triggered_by'] },
    { table: 'incidents', columns: ['reported_by', 'resolved_by', 'created_by'] },
    { table: 'papas', columns: ['created_by', 'deleted_by'] },
    { table: 'title_assignments', columns: ['assigned_by'] },
    { table: 'users', columns: ['created_by'] },
    { table: 'cheetah_flower_logs', columns: ['performed_by'] },
    { table: 'nest_comfort_logs', columns: ['performed_by'] },
    { table: 'eo_checklist_logs', columns: ['performed_by'] },
    { table: 'den_checklist_logs', columns: ['performed_by'] },
    { table: 'do_feedback_forms', columns: ['submitted_by'] },
]

/** What belongs to the officer and goes with them. */
const REMOVE: Array<{ table: string; column: string }> = [
    { table: 'journey_duty_officers', column: 'user_id' },
    { table: 'journey_assignments', column: 'officer_id' },
    { table: 'title_assignments', column: 'user_id' },
    { table: 'noscar_assignments', column: 'user_id' },
    { table: 'user_locations', column: 'user_id' },
    { table: 'protocol_officer_locations', column: 'user_id' },
    { table: 'vehicle_locations', column: 'user_id' },
    { table: 'push_subscriptions', column: 'user_id' },
    { table: 'message_reactions', column: 'user_id' },
    { table: 'notifications', column: 'user_id' },
    { table: 'chat_messages', column: 'sender_id' },
    { table: 'telemetry_data', column: 'user_id' },
    { table: 'mission_responses', column: 'user_id' },
    { table: 'settings', column: 'user_id' },
]

const LINKS = [
    ...UNLINK.flatMap(({ table, columns }) => columns.map(column => ({ table, column, owned: false }))),
    ...REMOVE.map(({ table, column }) => ({ table, column, owned: true })),
]

/**
 * The one link that still holds on to the officer, by the database's own words.
 * The column matters as much as the table: clearing an officer's own rows does
 * nothing about a different column of that table, and those rows would be lost.
 */
function holdingLink(error: DbError) {
    const message = error.message ?? ''
    // The table refuses to lose the officer; it names the link, like
    // "chat_messages_sender_id_fkey".
    if (error.code === '23503') {
        const [, link, table] = /constraint "([^"]+)" on table "([^"]+)"/.exec(message) ?? []
        return LINKS.find(entry => entry.table === table && link.includes(entry.column))
    }
    // The column would be emptied but may not be empty, so only removing the
    // row helps (chat messages must have a sender).
    if (error.code === '23502') {
        const [, column, table] = /column "([^"]+)" of relation "([^"]+)"/.exec(message) ?? []
        return LINKS.find(entry => entry.owned && entry.table === table && entry.column === column)
    }
    return undefined
}

/** Clears this officer from one table. Returns what the database refused, if anything. */
async function clearTable(db: AdminDb, table: string, userId: string): Promise<DbError | null> {
    for (const column of UNLINK.find(entry => entry.table === table)?.columns ?? []) {
        const { error } = await db.from(table).update({ [column]: null }).eq(column, userId)
        if (error) return error
    }
    const owned = REMOVE.find(entry => entry.table === table)
    if (!owned) return null
    const { error } = await db.from(table).delete().eq(owned.column, userId)
    return error ?? null
}

/**
 * Deletes the officer's profile, and lets the database remove or unlink what
 * hangs on it in the same step: if it refuses, nothing has been lost. Only when
 * a link still holds on to the officer is that one link cleared before the
 * next try. (Clearing them all first left an officer without messages or duty
 * history when the profile itself could not be deleted.)
 */
async function deleteProfile(db: AdminDb, userId: string): Promise<DbError | null> {
    const cleared = new Set<string>()
    for (;;) {
        const { error } = await db.from('users').delete().eq('id', userId)
        if (!error) return null
        const link = holdingLink(error)
        if (!link || cleared.has(`${link.table}.${link.column}`)) return error
        cleared.add(`${link.table}.${link.column}`)
        const { error: refused } = link.owned
            ? await db.from(link.table).delete().eq(link.column, userId)
            : await db.from(link.table).update({ [link.column]: null }).eq(link.column, userId)
        if (refused) return refused
    }
}

export async function DELETE(request: Request) {
    // Enforce strict rate limit (20 deletes per IP per minute)
    const limitCheck = await checkRateLimit(request, 'admin-delete', 20, 60000)
    if (!limitCheck.success) {
        return NextResponse.json({ error: 'Too many deletions at once. Wait a minute and try again.' }, { status: 429 })
    }

    const cookieStore = await cookies()

    // 1. Create authenticated client to check caller's permissions
    const supabaseAuth = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                get(name: string) { return cookieStore.get(name)?.value },
                set(name: string, value: string, options: CookieOptions) { cookieStore.set({ name, value, ...options }) },
                remove(name: string, options: CookieOptions) { cookieStore.set({ name, value: '', ...options }) },
            },
        }
    )

    // 2. Get caller identity
    const { data: { user } } = await supabaseAuth.auth.getUser()
    if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 3. Check caller has sufficient permissions
    const { data: callerData } = await supabaseAuth
        .from('users')
        .select('role, has_admin_access, oscar')
        .eq('id', user.id)
        .eq('activation_status', 'active')
        .or('is_active.is.null,is_active.eq.true')
        .single()

    const isAllowed = callerData && isPlatformAdministrator(callerData.role, callerData.has_admin_access)
    if (!isAllowed) {
        return NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const targetUserId = searchParams.get('id')
    if (!targetUserId) {
        return NextResponse.json({ error: 'User ID is required' }, { status: 400 })
    }

    if (targetUserId === user.id) {
        return NextResponse.json({ error: 'Cannot delete your own account' }, { status: 400 })
    }

    // 4. Service role client — bypasses all RLS + can delete auth users
    const supabaseAdmin = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    // 5. Get target user details before deletion (for the audit log)
    const { data: targetUser, error: targetError } = await supabaseAdmin
      .from('users')
      .select('email, full_name, role, has_admin_access, oscar, is_directory_hidden')
      .eq('id', targetUserId)
      .maybeSingle()

    // The owner and administrator checks below need this row. A failed read is
    // not "no such officer"; only a row that is really gone may continue, so a
    // left-over login can still be removed.
    if (targetError) {
        console.error('[delete-user] Could not read the officer:', targetError)
        return NextResponse.json({ error: "We couldn't check this account, so nothing was deleted. Please try again." }, { status: 503 })
    }
    if (targetUser?.is_directory_hidden) {
        return NextResponse.json({ error: 'Officer not found' }, { status: 404 })
    }
    if (targetUser && (isPermanentOwnerEmail(targetUser.email) || targetUser.role === 'super_admin')) {
        return NextResponse.json({ error: 'The permanent platform owner account cannot be deleted' }, { status: 403 })
    }

    // Only Super Admin can remove any administrator-tier account. A regular
    // Admin can remove lower-authority accounts only.
    if (platformAuthorityRank(targetUser?.role, targetUser?.has_admin_access) >= 80 && callerData.role !== 'super_admin') {
        return NextResponse.json({ error: 'Only Super Admin can delete administrator accounts' }, { status: 403 })
    }

    // 6. Delete the profile, and with it what belongs to the officer
    const profileError = await deleteProfile(supabaseAdmin as unknown as AdminDb, targetUserId)
    if (profileError) {
        console.error('[delete-user] Profile delete refused:', profileError)
        const stillNeeded = profileError.code === '23503' || profileError.code === '23502'
        return NextResponse.json({
            error: stillNeeded
                ? "Other records still depend on this officer, so the profile was not deleted. Deactivate the officer instead."
                : 'The officer could not be deleted. Try again, or deactivate the officer instead.',
        }, { status: stillNeeded ? 409 : 500 })
    }

    // 7. Tables that hold the officer's id without a link to the profile. The
    // officer is already gone, so a table that refuses is noted, not reported.
    for (const table of new Set([...UNLINK, ...REMOVE].map(entry => entry.table))) {
        const leftOver = await clearTable(supabaseAdmin as unknown as AdminDb, table, targetUserId)
        if (leftOver) console.warn(`[delete-user] ${table} not tidied:`, leftOver.message)
    }

    // 8. Delete the auth user (Supabase Auth)
    const { error: authDeleteError } = await supabaseAdmin.auth.admin.deleteUser(targetUserId)

    if (authDeleteError) {
        // If user already didn't exist in Auth, treat as successful cleanup
        if (!authDeleteError.message?.toLowerCase().includes('not found') && !authDeleteError.message?.toLowerCase().includes('does not exist')) {
            console.error('[delete-user] Auth delete failed:', authDeleteError)
            return NextResponse.json({ error: 'The profile was deleted, but the sign-in account was not. Delete this officer again to finish.' }, { status: 500 })
        }
    }

    // 9. Write audit log (the client returns errors, it does not throw them)
    const { error: auditError } = await supabaseAdmin.from('audit_logs').insert({
        user_id: user.id,
        action: 'delete',
        target_type: 'users',
        target_id: targetUserId,
        description: `Deleted officer ${targetUser?.full_name || targetUser?.email || targetUserId}`,
        changes: { before: targetUser, after: null },
        metadata: { method: 'api', endpoint: '/api/admin/delete-user' }
    })
    if (auditError) console.warn('[delete-user] Audit log not written:', auditError.message)

    return NextResponse.json({ success: true })
}

