"use client"

import { UserCircle } from "lucide-react"
import { PageHeader } from "@/components/ui/page-header"
import { OfficerParticipation } from "@/components/officers/OfficerParticipation"

/**
 * The Officers page for the Head of Command: participation only. The full
 * directory (contact details, account management) stays with platform
 * administrators.
 */
export function OfficerParticipationPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserCircle}
        title="Officers"
        badge="Participation"
        description="Which programmes each Protocol Officer has taken part in."
      />
      <OfficerParticipation />
    </div>
  )
}
