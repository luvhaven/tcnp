"use client"

import JourneyStatusTable from "@/components/operations/JourneyStatusTable"
import Link from "next/link"
import { Map as MapIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canViewLiveTracking } from "@/lib/utils"

export default function OperationsMonitorPage() {
    const { data: currentUser } = useCurrentUser()
    // Same check the live map applies, so the button never leads to a refusal.
    const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
    return (
        // The monitor draws the title strip itself: only it knows whether it is live.
        <JourneyStatusTable
            hood={{
                actions: canOpenLiveMap ? (
                    <Button asChild variant="outline">
                        <Link href="/command/watch"><MapIcon aria-hidden="true" />Open beside the map</Link>
                    </Button>
                ) : undefined,
                quick: canOpenLiveMap ? (
                    <Button asChild variant="ghost" size="icon">
                        <Link href="/command/watch" aria-label="Open the map"><MapIcon className="!size-[1.375rem]" aria-hidden="true" /></Link>
                    </Button>
                ) : undefined,
            }}
        />
    )
}
