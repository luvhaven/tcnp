"use client"

import { useState, type FormEvent } from "react"
import { AlertTriangle } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { SIGNUP_DECLINE_REASON_MAX, SIGNUP_DECLINE_REASON_MIN } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

export type SignupDecision = "approve" | "decline" | "reopen"

/** A refused decision with its HTTP status (409 = already decided elsewhere). */
export class DecisionError extends UserFacingError {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export async function sendSignupDecision(officerId: string, decision: SignupDecision, reason?: string) {
  const res = await fetch("/api/officers/signup-approvals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ officerId, decision, ...(reason ? { reason } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new DecisionError(body.error || "Couldn't save this decision", res.status)
  return body
}

type Applicant = { id: string; full_name: string | null; email: string }

function DeclineForm({ applicant, pending, onClose, onDecline }: {
  applicant: Applicant
  pending: boolean
  onClose: () => void
  onDecline: (reason: string) => Promise<unknown>
}) {
  const [reason, setReason] = useState("")
  const [touched, setTouched] = useState(false)
  // A refused decline keeps the dialog (and the typed reason) open with the
  // server's message, so the head can fix it or retry without retyping.
  const [error, setError] = useState<string | null>(null)

  const trimmed = reason.trim()
  const reasonError = trimmed.length < SIGNUP_DECLINE_REASON_MIN
    ? `Give a reason of at least ${SIGNUP_DECLINE_REASON_MIN} characters.`
    : trimmed.length > SIGNUP_DECLINE_REASON_MAX
      ? `Keep the reason under ${SIGNUP_DECLINE_REASON_MAX} characters.`
      : null
  const showReasonError = touched && reasonError

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (reasonError || pending) return
    setError(null)
    try {
      await onDecline(trimmed)
      onClose()
    } catch (err) {
      // Someone else already decided it: nothing left to decline here.
      if (err instanceof DecisionError && err.status === 409) {
        onClose()
        notifyError(err, "This signup was already decided")
        return
      }
      setError(err instanceof UserFacingError
        ? err.message
        : "Couldn't decline this signup. Check your connection and try again.")
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>Decline {applicant.full_name || applicant.email}?</DialogTitle>
        <DialogDescription>
          They will not be able to sign in, and they will see &quot;Your sign-up was not approved. Contact your unit head.&quot; The account is kept, and an admin can reopen it.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="decline-reason">Reason<span className="font-normal text-muted-foreground"> (required)</span></Label>
        <Textarea
          id="decline-reason"
          rows={3}
          value={reason}
          maxLength={SIGNUP_DECLINE_REASON_MAX}
          onChange={event => { setReason(event.target.value); setError(null) }}
          onBlur={() => setTouched(true)}
          placeholder="For example: not known to the unit, or a duplicate account"
          aria-invalid={showReasonError ? true : undefined}
          aria-describedby={error ? "decline-reason-help decline-error" : "decline-reason-help"}
          readOnly={pending}
          required
        />
        <p id="decline-reason-help" className={showReasonError ? "text-caption font-semibold text-warning-text" : "text-caption text-muted-foreground"}>
          {showReasonError ? reasonError : `Recorded with your name. ${trimmed.length}/${SIGNUP_DECLINE_REASON_MAX}`}
        </p>
      </div>
      {error && (
        <p id="decline-error" role="alert" className="flex items-start gap-2.5 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" variant="dark" size="lg" pending={pending}>{pending ? "Declining…" : "Decline signup"}</Button>
      </DialogFooter>
    </form>
  )
}

/** Shared by the Approvals page and the Pending tab on Officers. Stays open until the server answers. */
export function DeclineSignupDialog({ applicant, pending, onClose, onDecline }: {
  applicant: Applicant | null
  pending: boolean
  onClose: () => void
  onDecline: (reason: string) => Promise<unknown>
}) {
  return (
    <Dialog open={applicant !== null} onOpenChange={open => { if (!open && !pending) onClose() }}>
      {applicant && (
        <DialogContent className="max-w-md">
          <DeclineForm key={applicant.id} applicant={applicant} pending={pending} onClose={onClose} onDecline={onDecline} />
        </DialogContent>
      )}
    </Dialog>
  )
}
