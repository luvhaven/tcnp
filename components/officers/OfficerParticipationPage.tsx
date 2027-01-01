"use client"

import { PageHood } from "@/components/route/PageHood"
import { OfficerParticipation } from "@/components/officers/OfficerParticipation"

/**
 * The Officers page for the Head of Command: participation only. The full
 * directory (contact details, account management) stays with platform
 * administrators.
 */
export function OfficerParticipationPage() {
  return (
    <>
      <PageHood title="Officers" badge="Participation" description="Who took part in which programme" />
      <OfficerParticipation />
    </>
  )
}
