import { NextResponse } from 'next/server'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPlatformAdministrator, isSuperAdmin, platformAuthorityRank } from '@/lib/utils'
import { isPermanentOwnerEmail } from '@/lib/platform-owner'

export async function POST(request: Request) {
  try {
    const supabase = await createServerClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: caller, error: callerError } = await supabase
      .from('users')
      .select('id, full_name, email, role, has_admin_access, activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()

    if (callerError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if (!isPlatformAdministrator(caller.role, caller.has_admin_access)) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const body = await request.json()
    const { requestId } = body

    if (!requestId) {
      return NextResponse.json({ error: 'Missing requestId' }, { status: 400 })
    }

    const adminClient = createAdminClient()
    const db = adminClient as any

    const { data: resetReq, error: reqError } = await db
      .from('password_reset_requests')
      .select('*')
      .eq('id', requestId)
      .single()

    if (reqError || !resetReq) {
      return NextResponse.json({ error: 'Reset request not found' }, { status: 404 })
    }

    if (resetReq.status !== 'pending') {
      return NextResponse.json({ error: `This request is ${resetReq.status} and can no longer be approved.` }, { status: 400 })
    }

    // An approval after expiry could never be used by the officer.
    if (resetReq.expires_at && new Date(resetReq.expires_at).getTime() < Date.now()) {
      await db
        .from('password_reset_requests')
        .update({ status: 'expired', updated_at: new Date().toISOString() })
        .eq('id', requestId)
        .eq('status', 'pending')
      return NextResponse.json({ error: 'This request expired; ask the officer to request again.' }, { status: 400 })
    }

    const { data: target, error: targetError } = await db
      .from('users')
      .select('role, has_admin_access, email')
      .eq('id', resetReq.user_id)
      .maybeSingle()

    if (targetError) {
      console.error('[admin/password-resets/approve] Could not read the account:', targetError)
      return NextResponse.json({ error: "We couldn't check this account, so nothing was approved. Please try again." }, { status: 503 })
    }
    if (!target) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    // Approving a reset hands the account to whoever made the request, so administrator
    // accounts can only be released by a Super Admin, and the platform owner never by anyone.
    if (isPermanentOwnerEmail(target.email)) {
      return NextResponse.json({ error: 'The platform owner account cannot be reset through this workflow.' }, { status: 403 })
    }
    if (platformAuthorityRank(target.role, target.has_admin_access) >= 80 && !isSuperAdmin(caller.role)) {
      return NextResponse.json({ error: 'Only a Super Admin can approve resets for administrator accounts.' }, { status: 403 })
    }
    if (resetReq.user_id === caller.id) {
      return NextResponse.json({ error: 'You cannot approve your own reset request.' }, { status: 403 })
    }

    const nowIso = new Date().toISOString()
    const { data: approvedRows, error: updateError } = await db
      .from('password_reset_requests')
      .update({
        status: 'approved',
        approved_at: nowIso,
        approved_by: caller.id,
        updated_at: nowIso,
      })
      .eq('id', requestId)
      .eq('status', 'pending')
      .select('id')

    if (updateError) {
      console.error('[admin/password-resets/approve] Update error:', updateError)
      return NextResponse.json({ error: 'Failed to approve request' }, { status: 500 })
    }
    if (!approvedRows?.length) {
      return NextResponse.json({ error: 'This request was already handled by another administrator.' }, { status: 409 })
    }

    // Broadcast to the user's waiting screen channel for immediate transition
    try {
      const userChannel = adminClient.channel(`password-reset:${requestId}`)
      await userChannel.subscribe()
      await userChannel.send({
        type: 'broadcast',
        event: 'status_changed',
        payload: {
          requestId,
          status: 'approved',
          approvedAt: nowIso,
        },
      })
      await adminClient.removeChannel(userChannel)
    } catch (broadcastErr) {
      console.warn('[admin/password-resets/approve] User broadcast error:', broadcastErr)
    }

    // Broadcast to admin dashboard channel
    try {
      const adminChannel = adminClient.channel('admin-password-resets')
      await adminChannel.subscribe()
      await adminChannel.send({
        type: 'broadcast',
        event: 'request_updated',
        payload: {
          requestId,
          status: 'approved',
          approvedBy: caller.full_name || caller.email,
        },
      })
      await adminClient.removeChannel(adminChannel)
    } catch (adminBroadcastErr) {
      console.warn('[admin/password-resets/approve] Admin broadcast error:', adminBroadcastErr)
    }

    // Insert audit log
    const { error: auditError } = await db.from('audit_logs').insert({
      user_id: caller.id,
      user_email: caller.email,
      user_role: caller.role,
      action: 'password_reset_approved',
      // Required by the table: without it the entry was refused and never kept.
      target_type: 'users',
      entity_type: 'password_reset_request',
      entity_id: requestId,
      target_id: resetReq.user_id,
      status: 'success',
      description: `Admin approved password reset for ${resetReq.email}`,
    })
    if (auditError) console.error('[admin/password-resets/approve] Audit log not written:', auditError.message)

    return NextResponse.json({
      success: true,
      message: `Password reset request for ${resetReq.email} has been approved.`,
    })
  } catch (err: any) {
    console.error('[admin/password-resets/approve] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
