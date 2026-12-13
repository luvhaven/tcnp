"use client"

import JourneyStatusTable from "@/components/operations/JourneyStatusTable"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
    // Same check the live map applies, so the button never leads to "Access Restricted".
    const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
    return (
        <div className="space-y-6">
            <PageHeader
                icon={Activity}
                title="Operations Monitor"
                description="Real-time tracking of all active journeys and Papa movements."
                actions={canOpenLiveMap ? (
                    <Button asChild variant="outline">
                        <Link href="/command/watch"><Columns2 aria-hidden="true" />Open beside the map</Link>
                    </Button>
                ) : undefined}
            />

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Activity className="h-5 w-5 text-primary" aria-hidden="true" />
                        Live Journey Status
                    </CardTitle>
                    <CardDescription>
                        Updates automatically in real-time as DOs report status changes
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <JourneyStatusTable />
                </CardContent>
            </Card>
        </div>
    )
}
