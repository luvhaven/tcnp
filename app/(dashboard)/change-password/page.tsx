"use client"

import { useRef, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { Card, CardContent } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { PasswordInput } from "@/components/profile/PasswordInput"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { useRouter } from "next/navigation"
import { startForgotPasswordFlow } from '@/lib/password-reset-handoff'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { PASSWORD_HINT, passwordProblem } from '@/app/api/auth/password-rule'

export default function ChangePasswordPage() {
    const router = useRouter()
    const confirm = useConfirm()
    const [loading, setLoading] = useState(false)
    const [askingForReset, setAskingForReset] = useState(false)
    const [currentError, setCurrentError] = useState("")
    const currentRef = useRef<HTMLInputElement>(null)
    const [currentPassword, setCurrentPassword] = useState("")
    const [password, setPassword] = useState("")
    const [confirmPassword, setConfirmPassword] = useState("")

    const weak = password ? passwordProblem(password) : null
    const mismatch = Boolean(password && confirmPassword && password !== confirmPassword)

    // Opened directly (a bookmark, a new tab) there is nothing to go back to,
    // so "back" goes to Settings, where this page is linked from.
    const goBack = () => {
        if (window.history.length > 1) router.back()
        else router.push("/settings")
    }

    const handlePasswordChange = async (e: React.FormEvent) => {
        e.preventDefault()

        if (!currentPassword) {
            toast.error("Enter your current password")
            return
        }

        const problem = passwordProblem(password)
        if (problem) {
            toast.error(problem)
            return
        }

        if (password !== confirmPassword) {
            toast.error("Passwords do not match")
            return
        }

        setLoading(true)
        setCurrentError("")

        try {
            const res = await fetch("/api/auth/change-password", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ current_password: currentPassword, new_password: password })
            })
            const data = await res.json().catch(() => ({}))
            // The route's replies are written for the officer: a wrong password, too
            // many tries and a weak password are three different things to do next.
            if (!res.ok) throw data.error ? new UserFacingError(data.error) : new Error("Password change failed")

            toast.success("Password updated. You are still signed in.")
            setCurrentPassword("")
            setPassword("")
            setConfirmPassword("")
        } catch (error) {
            const message = notifyError(error, "Your password could not be updated. Please try again.")
            if (message === "Current password is incorrect") {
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
        if (!await startForgotPasswordFlow(confirm).catch(error => { notifyError(error, "Your request could not be sent. Please try again."); return false })) setAskingForReset(false)
    }

    return (
        <div className="space-y-6">
            <PageHeader
                title="Change password"
                description="You stay signed in on this device"
                leading={
                    <Button aria-label="Go back" variant="ghost" size="icon" onClick={goBack} className="h-11 w-11 shrink-0">
                        <ArrowLeft aria-hidden="true" />
                    </Button>
                }
            />

            <Card className="max-w-xl">
                <CardContent>
                    <form onSubmit={handlePasswordChange} className="space-y-5">
                        <div>
                            <Field id="current-password" label="Current password" error={currentError || undefined}>
                                {control => (
                                    <PasswordInput
                                        {...control}
                                        ref={currentRef}
                                        name="current password"
                                        autoComplete="current-password"
                                        value={currentPassword}
                                        onChange={e => { setCurrentPassword(e.target.value); setCurrentError("") }}
                                        required
                                    />
                                )}
                            </Field>
                            <Button type="button" variant="link" disabled={askingForReset} onClick={() => void forgotPassword()} className="min-h-11 px-0">
                                Forgot password?
                            </Button>
                        </div>

                        <Field id="new-password" label="New password" hint={PASSWORD_HINT} error={weak ?? undefined}>
                            {control => (
                                <PasswordInput
                                    {...control}
                                    name="new password"
                                    autoComplete="new-password"
                                    value={password}
                                    onChange={e => setPassword(e.target.value)}
                                    required
                                />
                            )}
                        </Field>

                        <Field id="confirm-password" label="New password again" error={mismatch ? "Passwords do not match" : undefined}>
                            {control => (
                                <PasswordInput
                                    {...control}
                                    name="the second password"
                                    autoComplete="new-password"
                                    value={confirmPassword}
                                    onChange={e => setConfirmPassword(e.target.value)}
                                    required
                                />
                            )}
                        </Field>

                        <Button
                            type="submit"
                            size="lg"
                            pending={loading}
                            disabled={!currentPassword || !password || !confirmPassword || password !== confirmPassword || !!weak}
                            className="w-full"
                        >
                            {loading ? "Saving" : "Save new password"}
                        </Button>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
