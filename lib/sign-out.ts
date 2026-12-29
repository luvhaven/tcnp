import { createClient } from '@/lib/supabase/client'
import { forgetRememberedUser } from '@/lib/remembered-user'

/**
 * Why the session is ending, for AuthProvider: supabase-js reports only that it
 * ended. Nothing set means the officer did not ask for it (an expired session,
 * or one ended from another device).
 */
export type SignOutReason = 'deliberate' | 'inactive'
let signingOutBecause: SignOutReason | null = null

/**
 * The sign-in page's address after a sign-out. Someone who asked to leave gets
 * the plain page; someone whose session ended is told so and returned to the
 * page they were on (the sign-in page reads `next` and `reason`).
 */
export function signInPathAfterSignOut(currentPath: string): string {
  const reason = signingOutBecause
  signingOutBecause = null
  if (reason === 'deliberate') return '/login'
  if (reason === 'inactive') return '/login?reason=inactive'
  if (/^\/(?:login|signup|install)?(?:[?#/]|$)/.test(currentPath)) return '/login'
  return `/login?${new URLSearchParams({ next: currentPath, reason: 'expired' })}`
}

/** Forgets the session when the library could not: with it the device would open signed in. */
function dropStoredSession() {
  for (const piece of document.cookie.split(';')) {
    const name = piece.split('=')[0].trim()
    if (/^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i.test(name)) document.cookie = `${name}=; path=/; max-age=0`
  }
  forgetRememberedUser()
}

/**
 * Ends the session on this device and nowhere else. supabase-js signs the
 * officer out of every device unless told otherwise, so logging out on a
 * borrowed laptop silently cut off the phone in their pocket, with it its call
 * signs, alerts and live location.
 *
 * It also gives up without removing the session when the server cannot be
 * reached, and reports that only in its answer. Then the session is removed
 * here and the sign-in page is loaded afresh, which drops everything in memory.
 *
 * Returns true when AuthProvider is taking the officer to the sign-in page, and
 * false when this function is already loading it.
 */
export async function endSessionOnThisDevice(reason: SignOutReason = 'deliberate'): Promise<boolean> {
  signingOutBecause = reason
  const failed = await createClient().auth.signOut({ scope: 'local' }).then(({ error }) => !!error, () => true)
  if (!failed) return true
  dropStoredSession()
  // The previous officer's unsent routine-check notes live in this tab too.
  await import('@/components/theatre/DenChecklist').then(m => m.clearRoutineDrafts()).catch(() => undefined)
  window.location.replace(signInPathAfterSignOut(window.location.pathname))
  return false
}

/** What this phone has saved but not sent. It is sent only while its owner is signed in here. */
export type UnsentReports = { count: number; emergency: boolean }

/**
 * Tries once to send what is waiting, then says what is left, so a "Log out"
 * control can warn first. `{ count: 0 }` means it is safe to sign out.
 */
export async function unsentReportsBeforeSignOut(): Promise<UnsentReports> {
  try {
    const { syncService } = await import('@/lib/sync-service')
    if (!await syncService.getPendingCount()) return { count: 0, emergency: false }
    // A weak line must not hold the officer on the button.
    await Promise.race([syncService.syncAll({ quiet: true }).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 8000))])
    return { count: await syncService.getPendingCount(), emergency: await syncService.hasPendingEmergency() }
  } catch {
    return { count: 0, emergency: false }
  }
}

/**
 * Signs this device out. One routine for every "Log out" control (the header's
 * profile menu and the phone "More" menu), so none of them can forget a step:
 * mark the officer offline, drop this device's push subscription, stop the
 * native app's background location, then end the session.
 *
 * Nothing before the sign-out itself is allowed to block it.
 */
export async function signOutOfTcnp(userId: string | null | undefined): Promise<void> {
  const supabase = createClient()
  if (userId) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 1500)
    try {
      await supabase.from('users').update({ is_online: false, last_seen: new Date().toISOString() }).eq('id', userId).abortSignal(controller.signal)
    } catch { /* Presence must never prevent signing out. */ }
    finally { clearTimeout(timeout) }
  }
  await import('@/lib/device-push').then(m => m.disconnectDevicePush(false)).catch(() => undefined)
  // A tracker app paired from this phone must not keep reporting for an officer who has signed out here.
  await import('@/lib/companion-tracker').then(m => m.disconnectCompanionOnSignOut(userId)).catch(() => undefined)
  // Native app: stop background location for this officer before the session ends.
  await import('@/lib/native-shell').then(m => m.stopNativeTracking()).catch(() => undefined)
  await endSessionOnThisDevice()
}

/** Window events that let the phone "More" menu drive the notification inbox. */
export const OPEN_NOTIFICATIONS_EVENT = 'tcnp-open-notifications'
export const UNREAD_NOTIFICATIONS_EVENT = 'tcnp-unread-notifications'
