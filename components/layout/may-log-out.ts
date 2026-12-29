import type { ConfirmFn } from '@/components/providers/ConfirmProvider'
import { unsentReportsBeforeSignOut } from '@/lib/sign-out'

/**
 * Asked by every Log out control before it signs out. Reports saved on this
 * phone are sent only while their owner is signed in here, and Log out used to
 * say nothing about them: Command never heard, and the officer never knew.
 * One last attempt to send is made first. True means go ahead.
 */
export async function mayLogOut(confirm: ConfirmFn): Promise<boolean> {
  const { count, emergency } = await unsentReportsBeforeSignOut()
  if (count === 0) return true
  const reports = count === 1 ? '1 report is' : `${count} reports are`
  return confirm(emergency
    ? {
        title: 'Your Broken Arrow has not been sent',
        message: `Command has not received your distress call. ${reports} still on this phone and will not go out while you are logged out. Stay logged in, and phone Command now.`,
        confirmText: 'Log out anyway',
        cancelText: 'Stay logged in',
        variant: 'destructive',
      }
    : {
        title: 'You have unsent reports',
        message: `${reports} still on this phone. Command will not get ${count === 1 ? 'it' : 'them'} until you log in here again. Stay logged in to send ${count === 1 ? 'it' : 'them'}.`,
        confirmText: 'Log out anyway',
        cancelText: 'Stay logged in',
        variant: 'destructive',
      })
}
