"use client"

import { useState } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Segmented } from "@/components/route/PageParts"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { isAdmin, isPlatformAdministrator } from "@/lib/utils"
import AwardsPanel from "@/components/recognition/AwardsPanel"
import ActivityBoard from "@/components/recognition/ActivityBoard"
import DepartmentRatings from "@/components/recognition/DepartmentRatings"
import VendorFeedback from "@/components/recognition/VendorFeedback"

const THIS_YEAR = Number(new Date().toLocaleString("en-GB", { year: "numeric", timeZone: "Africa/Lagos" }))
const YEARS = [THIS_YEAR, THIS_YEAR - 1].map((y) => ({ value: String(y), label: String(y) }))

/** What each tab is for, in the hood's one line. */
const LINES: Record<string, string> = {
  awards: "One secret vote for each award",
  activity: "What officers did in the app",
  departments: "How other departments served you",
  vendors: "How the caterers served you",
}

export default function RecognitionPage() {
  const { data: user, isPending } = useCurrentUser()
  const [year, setYear] = useState(THIS_YEAR)
  const [tab, setTab] = useState("awards")
  const [adding, setAdding] = useState(false)
  // Leadership reads the activity record; platform admins run the awards
  // (the database allows nothing more).
  const leadership = Boolean(user && isAdmin(user.role, user.has_admin_access))
  const runsAwards = Boolean(user && isPlatformAdministrator(user.role, user.has_admin_access))
  const canAddHere = runsAwards && tab === "awards"
  const yearPicker = <Segmented label="Year" value={String(year)} onChange={(value) => setYear(Number(value))} options={YEARS} />

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-6">
      <PageHood
        title="Awards & Feedback"
        description={LINES[tab]}
        actions={canAddHere && <Button onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add award</Button>}
        quick={canAddHere && <Button size="icon" aria-label="Add award" onClick={() => setAdding(true)}><Plus aria-hidden="true" /></Button>}
        tabs={!isPending && (
          <HoodTabsList aria-label="Awards and feedback sections">
            <HoodTab value="awards">Awards</HoodTab>
            {leadership && <HoodTab value="activity">Activity</HoodTab>}
            <HoodTab value="departments">Rate a department</HoodTab>
            <HoodTab value="vendors">Rate a vendor</HoodTab>
          </HoodTabsList>
        )}
      />
      {isPending ? (
        <div role="status"><span className="sr-only">Loading</span><Skeleton className="h-64 w-full rounded-xl" /></div>
      ) : (
        <>
          <TabsContent value="awards" className="mt-0 space-y-6">
            {yearPicker}
            <AwardsPanel year={year} userId={user?.id ?? null} canManage={runsAwards} adding={adding} onAddingChange={setAdding} />
          </TabsContent>
          {leadership && <TabsContent value="activity" className="mt-0 space-y-6">{yearPicker}<ActivityBoard year={year} canNominate={runsAwards} /></TabsContent>}
          <TabsContent value="departments" className="mt-0 space-y-6">{yearPicker}<DepartmentRatings year={year} userId={user?.id ?? null} /></TabsContent>
          <TabsContent value="vendors" className="mt-0"><VendorFeedback userId={user?.id ?? null} /></TabsContent>
        </>
      )}
    </Tabs>
  )
}
