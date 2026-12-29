"use client"

import JourneyStatusTable from "@/components/operations/JourneyStatusTable"
import { Card, CardContent } from "@/components/ui/card"
import Link from "next/link"
import { Activity, Columns2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canViewLiveTracking } from "@/lib/utils"
import { PageHeader } from "@/components/ui/page-header"

export default function OperationsMonitorPage() {
    // The table renders its own skeleton while journeys load; the page frame
    // has nothing to wait for, so it appears immediately.
    const { data: currentUser } = useCurrentUser()
    // Same check the live map applies, so the button never leads to a refusal.
    const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
    return (
        <div className="space-y-6">
            <PageHeader
                icon={Activity}
                title="Operations Monitor"
                description="Every active journey, updated as duty officers report."
                actions={canOpenLiveMap ? (
                    <Button asChild variant="outline">
                        <Link href="/command/watch"><Columns2 aria-hidden="true" />Open beside the map</Link>
                    </Button>
                ) : undefined}
            />

            <Card>
                <CardContent className="pt-6 max-sm:p-3">
                    <JourneyStatusTable />
                </CardContent>
            </Card>
        </div>
    )
}
