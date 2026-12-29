"use client"

import { useRef, useState } from "react"
import { ShieldCheck, Lock, Loader2, KeyRound, ArrowLeft, Eye, EyeOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { useRouter } from "next/navigation"
import { startForgotPasswordFlow } from '@/lib/password-reset-handoff'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { PASSWORD_HINT, passwordProblem } from '@/app/api/auth/password-rule'

/** A password input with a lock icon and a show/hide toggle. */
function PasswordField({
    id, label, value, onChange, autoComplete, placeholder, hint, error, labelAction, inputRef,
}: {
    id: string
    label: string
    value: string
    onChange: (value: string) => void
    autoComplete: string
    placeholder?: string
    hint?: string
    /** Replaces the hint while there is something to correct. */
    error?: string
    labelAction?: React.ReactNode
    inputRef?: React.Ref<HTMLInputElement>
}) {
    const [visible, setVisible] = useState(false)
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor={id}>{label}</Label>
                {labelAction}
            </div>
            <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                    ref={inputRef}
                    id={id}
                    type={visible ? "text" : "password"}
                    autoComplete={autoComplete}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    className="pl-9 pr-11"
                    placeholder={placeholder}
                    aria-describedby={error || hint ? `${id}-note` : undefined}
                    aria-invalid={error ? true : undefined}
                    required
                />
                <button
                    type="button"
                    onClick={() => setVisible(v => !v)}
                    aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
                    aria-pressed={visible}
                    aria-controls={id}
                    className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                    {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                </button>
            </div>
            {(error || hint) && (
                <p id={`${id}-note`} role={error ? "alert" : undefined} className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                    {error || hint}
                </p>
            )}
        </div>
    )
}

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
        <div className="space-y-6 max-w-lg mx-auto">
            <PageHeader
                title="Change Password"
                description="Update your account credentials."
                leading={
                    <Button aria-label="Go back" variant="ghost" size="icon" onClick={goBack} className="h-10 w-10 shrink-0">
                        <ArrowLeft aria-hidden="true" />
                    </Button>
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
                        Set New Password
                    </CardTitle>
                    <CardDescription>
                        You stay signed in on this device after changing it.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handlePasswordChange} className="space-y-5">
                        <PasswordField
                            id="current-password"
                            label="Current Password"
                            value={currentPassword}
                            onChange={value => { setCurrentPassword(value); setCurrentError("") }}
                            error={currentError || undefined}
                            inputRef={currentRef}
                            autoComplete="current-password"
                            labelAction={
                                <button
                                    type="button"
                                    disabled={askingForReset}
                                    onClick={() => void forgotPassword()}
                                    className="-mr-2 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                                >
                                    Forgot password?
                                </button>
                            }
                        />

                        <PasswordField
                            id="new-password"
                            label="New Password"
                            value={password}
                            onChange={setPassword}
                            autoComplete="new-password"
                            hint={PASSWORD_HINT}
                            error={weak ?? undefined}
                        />

                        <PasswordField
                            id="confirm-password"
                            label="Confirm Password"
                            value={confirmPassword}
                            onChange={setConfirmPassword}
                            autoComplete="new-password"
                            placeholder="Re-type your new password"
                            error={mismatch ? "Passwords do not match" : undefined}
                        />

                        <Button
                            type="submit"
                            disabled={loading || !currentPassword || !password || !confirmPassword || password !== confirmPassword || !!weak}
                            className="w-full"
                        >
                            {loading ? (
                                <><Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" /> Updating...</>
                            ) : (
                                <><KeyRound className="h-4 w-4 mr-2" aria-hidden="true" /> Update Password</>
                            )}
                        </Button>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
