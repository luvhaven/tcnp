import { createClient } from '@/lib/supabase/client'
import { notifyError, UserFacingError } from '@/lib/notify'
import { endSessionOnThisDevice, unsentReportsBeforeSignOut } from '@/lib/sign-out'

/**
 * Hand a signed-in officer who has forgotten their current password over to
 * the sign-in page's admin-approved reset flow. The email travels in
 * sessionStorage (never the URL) and is consumed once by the login page.
 */
export const RESET_PREFILL_KEY = 'tcnp_reset_prefill'

/** The sign-in page opens on "waiting for approval" while this is set (login/page.tsx). */
const RESET_PENDING_KEY = 'tcnp_reset_session'

/** What an officer must agree to first: an administrator has to approve before they can get back in. */
export const FORGOT_PASSWORD_CONFIRM = {
  title: 'Ask for a password reset?',
  message: 'An administrator has to approve the reset. You will be signed out on this device and cannot use the app here until they do. If you remember your password, stay signed in instead.',
  confirmText: 'Ask and sign out',
  cancelText: 'Stay signed in',
}

const remember = (key: string, email: string) => {
  try { sessionStorage.setItem(key, JSON.stringify({ email, timestamp: Date.now() })) }
  catch { /* The officer can still type their email on the reset form. */ }
}

/**
 * Pass `useConfirm()`'s function. The officer is asked first, and the request is
 * sent while they are still signed in: if it cannot be sent they stay signed in
 * and are told, instead of being left outside with nothing for anyone to approve.
 *
 * Without it this only opens the pre-filled reset form, signed out here.
 * Returns true when the officer is on their way to the sign-in page.
 */
export async function startForgotPasswordFlow(
  confirm?: (options: { title: string; message: string; confirmText: string; cancelText: string }) => Promise<boolean>,
): Promise<boolean> {
  if (confirm) {
    const { count } = await unsentReportsBeforeSignOut()
    const held = count ? ` ${count === 1 ? '1 report is' : `${count} reports are`} still on this phone and will not reach Command until you can sign in here again.` : ''
    if (!await confirm({ ...FORGOT_PASSWORD_CONFIRM, message: FORGOT_PASSWORD_CONFIRM.message + held })) return false
  }
  // The session's own copy: a slow connection must not lose the address.
  const { data: { session } } = await createClient().auth.getSession()
  const email = session?.user.email ?? ''
  if (confirm && email) {
    try {
      const response = await fetch('/api/auth/reset-password/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}))
        throw new UserFacingError(typeof error === 'string' ? error : 'Your request could not be sent. Please try again.')
      }
    } catch (error) {
      notifyError(error, 'Your request could not be sent. Please try again.')
      return false
    }
    remember(RESET_PENDING_KEY, email)
  } else {
    remember(RESET_PREFILL_KEY, email)
  }
  if (await endSessionOnThisDevice()) window.location.replace('/login')
  return true
}

/** Returns the pre-filled reset email once (and clears it), or null. */
export function consumeResetPrefill(): string | null {
  try {
    const raw = sessionStorage.getItem(RESET_PREFILL_KEY)
    if (!raw) return null
    sessionStorage.removeItem(RESET_PREFILL_KEY)
    const parsed = JSON.parse(raw)
    if (!parsed?.timestamp || Date.now() - parsed.timestamp > 10 * 60 * 1000) return null
    return typeof parsed.email === 'string' ? parsed.email : ''
  } catch {
    return null
  }
}
