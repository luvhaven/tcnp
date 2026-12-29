'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { Eye, EyeOff } from 'lucide-react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { startForgotPasswordFlow } from '@/lib/password-reset-handoff'
import { PASSWORD_HINT, passwordProblem } from '@/app/api/auth/password-rule'
import { onDutyNow, passwordAge, type DutyJourney } from '@/components/security/password-policy'

/** While a change is put off, coming back to the app asks again at most this often. */
const RECHECK_GAP_MS = 10 * 60 * 1000
const WRONG_PASSWORD = 'Current password is incorrect'

/**
 * Asks for a new password after 180 days. An officer on duty is only reminded:
 * this sheet cannot be closed, and it used to stand between them and their call
 * signs and distress button. It opens once the duty is over.
 */
export function PasswordEnforcer() {
    const [mustChange, setMustChange] = useState(false)
    const [currentPassword, setCurrentPassword] = useState('')
    const [newPassword, setNewPassword] = useState('')
    const [currentError, setCurrentError] = useState('')
    const [newError, setNewError] = useState('')
    const [loading, setLoading] = useState(false)
    const [askingForReset, setAskingForReset] = useState(false)
    const [showPassword, setShowPassword] = useState(false)
    const currentRef = useRef<HTMLInputElement>(null)

    const router = useRouter()
    const confirm = useConfirm()
    const userId = useCurrentUser().data?.id ?? null

    useEffect(() => {
        if (!userId) return
        const supabase = createClient()
        let live = true
        let reminded = false
        let putOffAt = 0

        const check = async () => {
            const { data: account } = await (supabase as any)
                .from('users')
                .select('password_last_changed, password_last_notified')
                .eq('id', userId)
                .maybeSingle()
            if (!live || !account) return

            const age = passwordAge(account.password_last_changed, account.password_last_notified)
            putOffAt = 0
            if (age.state === 'warn') {
                toast.warning(`Your password expires in ${age.daysLeft} days`, {
                    description: 'Change it when you have a quiet moment.',
                    action: { label: 'Change it', onClick: () => router.push('/change-password') },
                    duration: 10000,
                })
                await (supabase as any).from('users').update({ password_last_notified: new Date().toISOString() }).eq('id', userId)
                return
            }
            if (age.state !== 'expired') return

            const { data: duties, error } = await (supabase as any)
                .from('journey_duty_officers')
                .select('id, journeys(status, etd, scheduled_departure)')
                .eq('user_id', userId)
                .in('status', ['pending', 'acknowledged'])
            if (!live) return
            // Not knowing counts as on duty: asking later costs little, locking
            // out an officer who is with a Papa costs a lot.
            if (error || !duties || onDutyNow((duties as { journeys: DutyJourney | null }[]).map(row => row.journeys))) {
                putOffAt = Date.now()
                if (!reminded) {
                    reminded = true
                    toast.warning('Your password has expired', {
                        description: 'You can finish your duty first. You will be asked to change it afterwards.',
                        action: { label: 'Change it now', onClick: () => router.push('/change-password') },
                        duration: 10000,
                    })
                }
                return
            }
            setMustChange(true)
        }

        const onVisible = () => {
            if (document.visibilityState === 'visible' && putOffAt && Date.now() - putOffAt > RECHECK_GAP_MS) void check()
        }
        void check()
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            live = false
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [userId, router])

    const handleChangePassword = async (e: React.FormEvent) => {
        e.preventDefault()
        const problem = passwordProblem(newPassword)
        setCurrentError(currentPassword ? '' : 'Enter your current password')
        setNewError(problem ?? '')
        if (!currentPassword || problem) return

        setLoading(true)
        try {
            const res = await fetch('/api/auth/change-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw data.error ? new UserFacingError(data.error) : new Error('Password change failed')

            // As on the Change Password page: signing out here only meant another
            // sign-in, and phone alerts and live location off until it was done.
            toast.success('Password updated. You are still signed in.')
            setMustChange(false)
            setCurrentPassword('')
            setNewPassword('')
        } catch (error) {
            const message = notifyError(error, 'Your password could not be updated. Please try again.')
            if (message === WRONG_PASSWORD) {
                setCurrentError(message)
                currentRef.current?.focus()
            }
        } finally {
            setLoading(false)
        }
    }

    const forgotPassword = async () => {
        setAskingForReset(true)
        // True means the sign-in page is on its way: keep the button off until then.
        const leaving = await startForgotPasswordFlow(confirm)
            .catch(error => { notifyError(error, 'Your request could not be sent. Please try again.'); return false })
        if (!leaving) setAskingForReset(false)
    }

    return (
        <Dialog open={mustChange} onOpenChange={() => { }}>
            {/* No Close button: it could not close anything. */}
            <DialogContent className="sm:max-w-md" showClose={false}>
                <DialogHeader>
                    <DialogTitle>Change your password to continue</DialogTitle>
                    <DialogDescription>
                        Your password is more than 180 days old, so it has expired. You stay signed in on this device after changing it.
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleChangePassword} className="mt-4 space-y-5" noValidate>
                    <div>
                        <Field label="Current password" error={currentError}>
                            {control => (
                                <Input
                                    {...control}
                                    ref={currentRef}
                                    type="password"
                                    autoComplete="current-password"
                                    value={currentPassword}
                                    onChange={(e) => { setCurrentPassword(e.target.value); setCurrentError('') }}
                                />
                            )}
                        </Field>
                        <button
                            type="button"
                            disabled={askingForReset}
                            onClick={() => void forgotPassword()}
                            className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                        >
                            Forgot password?
                        </button>
                    </div>

                    <Field label="New password" hint={PASSWORD_HINT} error={newError}>
                        {control => (
                            <div className="relative">
                                <Input
                                    {...control}
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    value={newPassword}
                                    onChange={(e) => { setNewPassword(e.target.value); setNewError('') }}
                                    className="pr-12"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(shown => !shown)}
                                    aria-label={showPassword ? 'Hide new password' : 'Show new password'}
                                    aria-pressed={showPassword}
                                    className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                                </button>
                            </div>
                        )}
                    </Field>

                    <Button type="submit" className="w-full" pending={loading}>
                        {loading ? 'Updating…' : 'Update password'}
                    </Button>
                </form>
            </DialogContent>
        </Dialog>
    )
}
