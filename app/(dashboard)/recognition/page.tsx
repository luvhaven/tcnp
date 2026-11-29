"use client"

import { useState } from "react"
import { Award, BarChart3, Building2, Trophy, UtensilsCrossed } from "lucide-react"
import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { isAdmin, isPlatformAdministrator } from "@/lib/utils"
import AwardsPanel from "@/components/recognition/AwardsPanel"
import ActivityBoard from "@/components/recognition/ActivityBoard"
import DepartmentRatings from "@/components/recognition/DepartmentRatings"
import VendorFeedback from "@/components/recognition/VendorFeedback"

const THIS_YEAR = Number(new Date().toLocaleString("en-GB", { year: "numeric", timeZone: "Africa/Lagos" }))

export default function RecognitionPage() {
  const { data: user, isPending } = useCurrentUser()
  const [year, setYear] = useState(THIS_YEAR)
  // Leadership reads the activity record; platform admins run the awards
  // (the database allows nothing more).
  const leadership = Boolean(user && isAdmin(user.role, user.has_admin_access))
  const runsAwards = Boolean(user && isPlatformAdministrator(user.role, user.has_admin_access))

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Trophy}
        title="Awards & Feedback"
        description="End-of-year awards decided by the record and a secret vote, and feedback on departments and vendors."
        actions={
          <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
            {[THIS_YEAR, THIS_YEAR - 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        }
      />
      {isPending ? <Skeleton className="h-64 w-full" /> : (
        <Tabs defaultValue="awards" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap justify-start">
            <TabsTrigger value="awards" className="gap-2"><Award className="h-4 w-4" aria-hidden="true" />Awards</TabsTrigger>
            {leadership && <TabsTrigger value="activity" className="gap-2"><BarChart3 className="h-4 w-4" aria-hidden="true" />Activity</TabsTrigger>}
            <TabsTrigger value="departments" className="gap-2"><Building2 className="h-4 w-4" aria-hidden="true" />Rate a department</TabsTrigger>
            <TabsTrigger value="vendors" className="gap-2"><UtensilsCrossed className="h-4 w-4" aria-hidden="true" />Rate a vendor</TabsTrigger>
          </TabsList>
          <TabsContent value="awards"><AwardsPanel year={year} userId={user?.id ?? null} canManage={runsAwards} /></TabsContent>
          {leadership && <TabsContent value="activity"><ActivityBoard year={year} canNominate={runsAwards} /></TabsContent>}
          <TabsContent value="departments"><DepartmentRatings year={year} userId={user?.id ?? null} /></TabsContent>
          <TabsContent value="vendors"><VendorFeedback userId={user?.id ?? null} /></TabsContent>
        </Tabs>
      )}
    </div>
  )
}
