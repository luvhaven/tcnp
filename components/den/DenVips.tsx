"use client"

import { ShieldCheck } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import VIPManagementPanel from "@/components/theatre/VIPManagementPanel"

/**
 * The senior ministers' access list, as the Den needs it to plan: who is
 * expected on the programme, who is checked in right now and who has left.
 *
 * Read only. Victor keeps the list and checks people in and out (Victor page);
 * the Den sees the same list, the same count and the same daily record. It is
 * for the Den lead and sub-leads, the Den members on the programme, and
 * leadership.
 */
export default function DenVips({ programmeId, programName, canSee, checking }: {
  programmeId: string | null
  programName: string | null
  canSee: boolean
  /** Membership or programme standing is still loading: say nothing yet, rather than "not for you". */
  checking: boolean
}) {
  // Allowed and a programme chosen: the list itself, which brings its own heading, count and daily record.
  if (programmeId && !checking && canSee) return <VIPManagementPanel programId={programmeId} />

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          VIPs{programName ? `: ${programName}` : ""}
        </CardTitle>
        <CardDescription>
          The senior ministers expected on a programme, and who is checked in or out right now. Victor checks them in at the door.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!programmeId ? (
          <ChooseProgramme icon={ShieldCheck} description="VIPs are shown one programme at a time." className="py-8" />
        ) : checking ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : (
          <EmptyState
            icon={ShieldCheck}
            title="The VIP list is for the Den team on this programme"
            description="The Den lead, sub-leads and the Den members assigned to this programme can see it. Ask the Den lead to add you to the programme."
            className="py-8"
          />
        )}
      </CardContent>
    </Card>
  )
}
