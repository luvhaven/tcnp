"use client"

import { useState } from "react"
import { createPortal } from "react-dom"
import { usePathname, useRouter } from "next/navigation"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { computeProfileCompletion } from "@/lib/profile-completion"
import { todayInLagos } from "@/lib/lagos-date"
import { FLOATING_STACK_ID } from "@/components/layout/FloatingStack"
import { Button } from "@/components/ui/button"
import { UserCog } from "lucide-react"

const SNOOZE_KEY = "profile-prompt-answered"

const readAnswered = () => {
  try { return localStorage.getItem(SNOOZE_KEY) } catch { return null }
}

/**
 * Asks the officer for the profile details only they can fill in. A card on the
 * Dashboard, once a day: it used to be a sheet that opened three seconds after
 * every launch, on any page, just as the officer reached for a call sign.
 *
 * It sits in the shared column of floating notices, which shows one request at
 * a time (components/layout/FloatingStack).
 */
export function ProfileCompletionEnforcer() {
  const { data: currentUser } = useCurrentUser()
  const router = useRouter()
  const pathname = usePathname()
  const [answered, setAnswered] = useState(readAnswered)

  if (!currentUser || currentUser.profile_completed_at || pathname !== "/dashboard") return null
  const today = `${currentUser.id}:${todayInLagos()}`
  if (answered === today) return null
  // A unit or team still to be assigned is not theirs to add.
  const missing = computeProfileCompletion(currentUser).toFill.filter(field => field.required)
  const column = document.getElementById(FLOATING_STACK_ID)
  if (missing.length === 0 || !column) return null

  const answer = () => {
    try { localStorage.setItem(SNOOZE_KEY, today) } catch { /* It asks again on the next launch. */ }
    setAnswered(today)
  }

  return createPortal(
    <section aria-label="Complete your profile" className="profile-prompt pointer-events-auto w-full rounded-xl border bg-card p-4 text-card-foreground shadow-elevation-lg">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <UserCog className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Complete your profile
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Still needed: {missing.map(field => field.label.toLowerCase()).join(", ")}. Command uses this to reach you.
      </p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => { answer(); router.push("/profile") }}>Complete now</Button>
        <Button size="sm" variant="ghost" onClick={answer}>Ask me tomorrow</Button>
      </div>
    </section>,
    column
  )
}
