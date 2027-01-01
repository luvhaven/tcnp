import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit, checkValueRateLimit, getClientIp } from '@/lib/security/rate-limit'
import { clearResetCookie, hashResetToken, readResetToken } from '@/lib/security/reset-token'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/app/api/auth/password-rule'
import { isPermanentOwnerEmail } from '@/lib/platform-owner'
import { isSuperAdmin, platformAuthorityRank } from '@/lib/utils'
import { reportServerError } from '@/lib/monitoring/report-server-error'

const confirmSchema = z.object({
  newPassword: z.string()
    .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
    .max(PASSWORD_MAX, `Password must be at most ${PASSWORD_MAX} characters`),
})

export async function POST(request: NextRequest) {
  try {
    let payload: unknown
    try {
      payload = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const parsed = confirmSchema.safeParse(payload)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid input.' }, { status: 400 })
    }

    const token = readResetToken(request)
    if (!token) {
      return NextResponse.json(
        { error: 'No reset request was started in this browser. Please submit a new request.' },
        { status: 400 }
      )
    }

    // Counted only once the form is right, and tightly for this reset alone:
    // other officers on the same Wi-Fi share only the wide limit.
    const windowMs = 5 * 60 * 1000
    if (!(await checkValueRateLimit(token, 'auth-reset-confirm', 6, windowMs)).success
      || !(await checkRateLimit(request, 'auth-reset-confirm', 40, windowMs)).success) {
      return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes.' }, { status: 429 })
    }

    const { newPassword } = parsed.data
    const adminClient = createAdminClient()
    const db = adminClient as any

    // 1. Fetch reset request
    const { data: resetReq, error: reqError } = await db
      .from('password_reset_requests')
      .select('id, user_id, email, status, expires_at, approved_by')
      .eq('reset_token', hashResetToken(token))
      .maybeSingle()

    if (reqError) {
      return NextResponse.json({ error: 'Your reset request could not be checked, so nothing was changed. Please try again.' }, { status: 503 })
    }

    if (resetReq?.status === 'completed') {
      return NextResponse.json(
        { error: 'This reset request has already been used. Please sign in or request a new reset.' },
        { status: 400 }
      )
    }

    // One answer for both, like the request and status routes.
    if (!resetReq || resetReq.status !== 'approved') {
      return NextResponse.json(
        { error: 'This reset request has not been approved. Ask an administrator to approve it, or send a new request.' },
        { status: 403 }
      )
    }

    if (new Date(resetReq.expires_at) < new Date()) {
      await db
        .from('password_reset_requests')
        .update({ status: 'expired' })
        .eq('id', resetReq.id)

      return NextResponse.json(
        { error: 'This reset request has expired. Please submit a new request.' },
        { status: 410 }
      )
    }

    const { data: targetUser, error: targetError } = await db
      .from('users')
      .select('email, role, has_admin_access, is_active, activation_status')
      .eq('id', resetReq.user_id)
      .maybeSingle()
    if (targetError) {
      return NextResponse.json({ error: 'Your account could not be checked, so nothing was changed. Please try again.' }, { status: 503 })
    }

    // The approve route never releases the platform owner's account; hold the same
    // line here, in case a request was marked approved some other way.
    if (!targetUser || targetUser.is_active === false || targetUser.activation_status !== 'active' || isPermanentOwnerEmail(targetUser.email)) {
      return NextResponse.json({ error: 'This account cannot be reset. Please contact an administrator.' }, { status: 403 })
    }

    // An administrator's account is released by another Super Admin only, however
    // the request came to be marked approved.
    if (platformAuthorityRank(targetUser.role, targetUser.has_admin_access) >= 80) {
      const { data: approver } = resetReq.approved_by && resetReq.approved_by !== resetReq.user_id
        ? await db.from('users').select('role').eq('id', resetReq.approved_by).maybeSingle()
        : { data: null }
      if (!isSuperAdmin(approver?.role)) {
        return NextResponse.json({ error: 'A Super Admin must approve this reset. Please contact one.' }, { status: 403 })
      }
    }

    // 2. Claim the request atomically so two submits with the same token can't
    // both set a password.
    const nowIso = new Date().toISOString()
    const { data: claimed } = await db
      .from('password_reset_requests')
      .update({ status: 'completed', completed_at: nowIso, updated_at: nowIso })
      .eq('id', resetReq.id)
      .eq('status', 'approved')
      .select('id')
    if (!claimed?.length) {
      return NextResponse.json(
        { error: 'This reset request has already been used. Please sign in or request a new reset.' },
        { status: 409 }
      )
    }

    // 3. Update user's password in Supabase Auth
    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(resetReq.user_id, {
      password: newPassword,
    })

    if (authUpdateError) {
      // Release the claim so the officer can retry with the same approval.
      await db.from('password_reset_requests').update({ status: 'approved', completed_at: null }).eq('id', resetReq.id)
      console.error('[reset-password/confirm] Supabase auth update error:', authUpdateError)
      return NextResponse.json(
        { error: 'Failed to update password. Please try again.' },
        { status: 500 }
      )
    }

    // 4. End every existing session: whoever held the old password is signed out.
    // auth.admin.signOut() takes the user's own JWT, not a user id, so that call
    // always failed and old sessions survived a reset. revoke_user_sessions is
    // the service-role function toggle-activation already uses for this.
    const { error: signOutError } = await (adminClient as any).rpc('revoke_user_sessions', { target_user: resetReq.user_id })
    if (signOutError) console.warn('[reset-password/confirm] Could not revoke sessions:', signOutError.message)

    await db
      .from('users')
      .update({
        password_last_changed: nowIso,
        updated_at: nowIso,
      })
      .eq('id', resetReq.user_id)

    // 4. Log in audit_logs
    try {
      const ip = getClientIp(request.headers)
      const userAgent = request.headers.get('user-agent') || null

      const { error: auditError } = await db.from('audit_logs').insert({
        // Required by the table: without it the entry was refused and never kept.
        target_type: 'users',
        target_id: resetReq.user_id,
        user_id: resetReq.user_id,
        user_email: resetReq.email,
        action: 'password_reset_completed',
        entity_type: 'user',
        entity_id: resetReq.user_id,
        status: 'success',
        description: 'User successfully completed password reset with administrator approval.',
        ip_address: ip,
        user_agent: userAgent,
      })
      if (auditError) console.error('[reset-password/confirm] Audit log not written:', auditError.message)
    } catch (auditErr) {
      console.warn('[reset-password/confirm] Failed to log audit event:', auditErr)
    }

    const response = NextResponse.json({
      success: true,
      message: 'Password reset successfully. You can now sign in with your new password.',
    })
    clearResetCookie(response)
    return response
  } catch (err: any) {
    console.error('[reset-password/confirm] Unexpected error:', err)
    reportServerError(err)
    return NextResponse.json({ error: 'Your password could not be updated. Please try again.' }, { status: 500 })
  }
}
