import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isSupabaseRequestTimeout } from '@/lib/supabase/request-timeout'
import { isPermanentOwnerEmail } from '@/lib/platform-owner'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import { supabaseErrorCodeTag } from '@/lib/monitoring/sentry-shared'
import { SIGNUP_DECLINED_MESSAGE } from '@/lib/utils'

const loginSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(4096),
})

const LOGIN_SUPABASE_DEADLINE_MS = 7_000

export async function POST(request: Request) {
  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const parsed = loginSchema.safeParse(payload)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Enter a valid email address and password.' }, { status: 400 })
  }

  let stage = 'password_auth'
  try {
    // A single deadline covers password auth, profile verification, and any
    // cleanup call so a stalled Supabase request cannot leave the UI spinning.
    const supabase = await createClient({ requestTimeoutMs: LOGIN_SUPABASE_DEADLINE_MS })
    const { data, error } = await supabase.auth.signInWithPassword(parsed.data)

    if (error || !data.user) {
      if (error && (!error.status || error.status >= 500)) {
        reportServerError(error, {
          tags: { feature: 'auth', auth_stage: 'password_auth' },
        })
        const timedOut = isSupabaseRequestTimeout(error)
        if (timedOut) console.error('[auth/login] Supabase request timed out', { stage })
        return NextResponse.json(
          { error: timedOut ? 'The sign-in service took too long to respond. Please retry.' : 'Authentication is temporarily unavailable. Please retry.' },
          { status: timedOut ? 504 : 503 }
        )
      }
      // Sign-in runs on the server, so the sign-in service sees every officer
      // as coming from a few addresses and can rate-limit a morning rush. That
      // is not a wrong password and must not be reported as one.
      if (error && (error.status === 429 || error.code === 'over_request_rate_limit')) {
        console.warn('[auth/login] Sign-in rate limit reached')
        reportServerError(error, {
          level: 'warning',
          tags: { feature: 'auth', auth_stage: 'password_auth', auth_outcome: 'rate_limited' },
        })
        return NextResponse.json(
          { error: 'Many officers are signing in right now. Your details were not checked. Please wait a minute and try again.' },
          { status: 429, headers: { 'Retry-After': '60' } }
        )
      }
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 })
    }

    stage = 'profile_read'
    // The authenticated user can read their own profile under users_select_visible_profiles.
    // Keep this check scoped to the signed-in session so login does not depend on a
    // service-role secret and can never read another user's activation state.
    const { data: profile, error: profileError } = await supabase
      .from('users')
      .select('activation_status, role, is_active')
      .eq('id', data.user.id)
      .single()

    if (profileError) {
      const isPermanentOwner = isPermanentOwnerEmail(data.user.email)
      reportServerError(profileError, {
        level: isPermanentOwner ? 'warning' : 'error',
        tags: {
          feature: 'auth',
          auth_stage: 'profile_read',
          supabase_error_code: supabaseErrorCodeTag(profileError.code),
        },
      })

      // Password authentication has already verified this fixed owner identity.
      // Keep the owner out of a lockout loop if the profile table's grants or
      // migration state are broken; the dashboard has the same narrow fallback.
      if (isPermanentOwner) {
        console.error('[auth/login] Permanent owner profile read failed', {
          code: supabaseErrorCodeTag(profileError.code),
        })
        return NextResponse.json({ ok: true })
      }

      // This session only: the default ends the officer's other devices too, so
      // a slow sign-in on a laptop cut off the phone they were on duty with.
      await supabase.auth.signOut({ scope: 'local' })
      const timedOut = isSupabaseRequestTimeout(profileError)
      if (timedOut) console.error('[auth/login] Supabase request timed out', { stage })
      return NextResponse.json(
        { error: timedOut ? 'Account verification took too long to respond. Please retry.' : 'We could not verify your account right now. Please try again shortly.' },
        { status: timedOut ? 504 : 503 }
      )
    }

    // The permanent owner remains active even if their profile row has stale
    // activation flags; this is the app's fixed platform-owner invariant.
    const isPermanentOwner = isPermanentOwnerEmail(data.user.email)
    const isActive = isPermanentOwner || (
      profile?.activation_status === 'active' && profile?.is_active !== false
    )
    if (!profile || !isActive) {
      await supabase.auth.signOut({ scope: 'local' })
      const status = profile?.activation_status
      const message = status === 'pending'
        ? 'Your account is awaiting admin approval.'
        : status === 'declined'
          ? SIGNUP_DECLINED_MESSAGE
          : 'This account is inactive or restricted. Contact an administrator.'
      return NextResponse.json({ error: message }, { status: 403 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[auth/login] Authentication service failure:', error)
    reportServerError(error, {
      tags: { feature: 'auth', auth_stage: stage },
    })
    return NextResponse.json(
      { error: 'The authentication service is temporarily unavailable. Please try again shortly.' },
      { status: 503 }
    )
  }
}
