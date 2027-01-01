"use client"

import { Suspense, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { useProgrammes } from "@/lib/use-programmes"
import { alarmAudience, alarmProgrammeId, defaultAlarmTarget, type AlarmTarget } from "@/components/welfare/welfare-logic"
import { useCanWorkUnitProgramme, useUnitAccess } from "@/hooks/useUnitAccess"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import {
  canDeleteMenus, canEditMenus, canSeeWelfareDirectory, canSoundFoodAlarm, mayBeFoodAlarmWorker, programmeWorkNotice,
} from "@/lib/site-unit-permissions"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Toolbar } from "@/components/route/PageParts"
import { PanelNotice } from "@/components/units/panel-parts"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import DenMenus from "@/components/den/DenMenus"
import WelfareOfficerDirectory from "@/components/welfare/WelfareOfficerDirectory"
import BirthdayReminder from "@/components/welfare/BirthdayReminder"
import WelfareOperations, { WELFARE_OPERATION_TABS } from "@/components/welfare/WelfareOperations"
import { Skeleton } from "@/components/ui/skeleton"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, useAddressTab } from "@/components/units/unit-work-tabs"
import { BellRing } from "lucide-react"

const WELFARE_LINE = "Meals, prayer and care for the team"

export default function WelfarePage() {
  // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<WelfareSkeleton />}>
      <WelfareContent />
    </Suspense>
  )
}

function WelfareSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading Welfare">
      <PageHood title="Welfare" description={WELFARE_LINE} />
      <Skeleton className="h-11 w-48 max-w-full" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}

function WelfareContent() {
  const queryClient = useQueryClient()
  // One rule: unit access comes from membership only. Each flag mirrors the
  // policy (or API rule) that judges the write. Admin and Command keep all of it.
  const welfare = useUnitAccess("welfare")
  const den = useUnitAccess("november_den")
  const nest = useUnitAccess("november_nest")
  const currentUser = welfare.currentUser

  const [alarmOpen, setAlarmOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [alarmProgram, setAlarmProgram] = useState<AlarmTarget>("")
  const [alarmNote, setAlarmNote] = useState("")
  const [filterProgram, setFilterProgram] = useState("all")

  const programmesQuery = useProgrammes()
  const { programmes } = programmesQuery

  // Menus: program_menus insert/update for the programme in the filter.
  const menuProgramme = filterProgram === "all" ? null : filterProgram
  const welfareMenuWork = useCanWorkUnitProgramme("welfare", welfare.isMember ? menuProgramme : null)
  const denMenuWork = useCanWorkUnitProgramme("november_den", den.isMember ? menuProgramme : null)
  const menuUnits = { den, nest, welfare }
  const canEdit = canEditMenus(menuUnits, { welfare: welfareMenuWork.canWork, den: denMenuWork.canWork })
  const canDelete = canDeleteMenus(menuUnits)
  const canSeeDirectory = canSeeWelfareDirectory(welfare)
  // Tasks and Programme team: Welfare members and Command (the components decide who edits).
  const canSeeWork = canSeeUnitWork(welfare)
  const pageTabs = (["menus", ...WELFARE_OPERATION_TABS] as string[]).concat(canSeeDirectory ? ["directory"] : [], canSeeWork ? ["tasks", "team"] : [])
  const [pageTab, selectPageTab] = useAddressTab(pageTabs)

  // Food alarm: the API allows Command, Welfare / Den coordinators, and Welfare
  // or Den members who may work the programme the alarm is sent for.
  const alarmUnits = { den, welfare }
  const alarmCoordinator = canSoundFoodAlarm(alarmUnits, {})
  // Exactly what the dialog shows and what is sent. "All active officers" used
  // to fall back to the running programme here, so it reached only that team.
  const alarmTarget = alarmProgrammeId(alarmProgram) ?? ""
  const audience = alarmAudience(alarmProgram, programmes)
  const welfareAlarmWork = useCanWorkUnitProgramme("welfare", !alarmCoordinator && welfare.isMember ? alarmTarget || null : null)
  const denAlarmWork = useCanWorkUnitProgramme("november_den", !alarmCoordinator && den.isMember ? alarmTarget || null : null)
  const canSendAlarm = canSoundFoodAlarm(alarmUnits, { welfare: welfareAlarmWork.canWork, den: denAlarmWork.canWork })
  // A member who may be given programme work sees the button, and the dialog
  // says why sending is off for a programme they cannot work.
  const showAlarmButton = alarmCoordinator || mayBeFoodAlarmWorker(alarmUnits)
  const alarmMemberAccess = welfare.isMember ? welfare : den
  const { activeOnProgramme: activeOnAlarmProgramme } = useProgrammeStanding(alarmTarget || null, !alarmCoordinator && showAlarmButton)
  const alarmNotice = alarmCoordinator ? null : programmeWorkNotice({
    access: alarmMemberAccess,
    programmeSelected: Boolean(alarmTarget),
    activeOnProgramme: activeOnAlarmProgramme,
    workLoading: welfareAlarmWork.isLoading || denAlarmWork.isLoading,
    workFailed: welfareAlarmWork.loadFailed || denAlarmWork.loadFailed,
    canWork: canSendAlarm,
    work: "sound the food alarm",
    granter: "your unit head",
  })

  const sendFoodAlarm = async () => {
    if (!alarmProgram) return
    setSending(true)
    try {
      const res = await fetch("/api/welfare/food-ready", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ program_id: alarmTarget || null, note: alarmNote.trim() || null }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(data.error || "Failed to send alarm")
      toast.success(`Food alarm sent to ${data.recipients} officer${data.recipients === 1 ? "" : "s"}`)
      setAlarmOpen(false)
      setAlarmNote("")
    } catch (err: any) {
      notifyError(err, "Failed to send alarm")
    } finally {
      setSending(false)
    }
  }

  const openAlarm = () => { setAlarmProgram(defaultAlarmTarget(programmesQuery.data)); setAlarmOpen(true) }

  return (
    <Tabs value={pageTab} onValueChange={selectPageTab} className="space-y-6">
      {/* Modal only: renders nothing inline until a birthday prompt opens. */}
      <BirthdayReminder />

      <PageHood
        title="Welfare"
        description={WELFARE_LINE}
        actions={showAlarmButton && (
          <Button onClick={openAlarm} disabled={programmesQuery.isLoading}>
            <BellRing aria-hidden="true" /> Food is Ready
          </Button>
        )}
        tabs={(
          <HoodTabsList aria-label="Welfare sections">
            <HoodTab value="menus">Menus</HoodTab>
            <HoodTab value="prayer">Prayer</HoodTab>
            <HoodTab value="care">Care</HoodTab>
            <HoodTab value="celebrations">Celebrations</HoodTab>
            {canSeeDirectory && <HoodTab value="directory">Officer Directory</HoodTab>}
            {canSeeWork && (
              <>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="team">Programme team</TabsTrigger>
              </>
            )}
          </HoodTabsList>
        )}
      />

      {welfare.loadFailed && (
        <PanelNotice role="alert" onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}>
          Your unit access could not be checked. Welfare controls stay hidden until it loads.
        </PanelNotice>
      )}

      {/* The officer's next prayer watch, then the Prayer, Care and Celebrations tabs.
          It stays on the page behind the other tabs, so what it loaded is kept. */}
      <WelfareOperations tab={pageTab} onTabChange={selectPageTab} />

      {/* The meal of the day is what most officers open this page for. */}
      <TabsContent value="menus" className="mt-0 space-y-4">
        <Toolbar>
          <Select value={filterProgram} onValueChange={setFilterProgram}>
            <SelectTrigger id="welfare-menu-program" aria-label="Menus for programme" className="h-11 w-full sm:w-auto sm:min-w-[14rem]"><SelectValue placeholder="All programmes" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All programmes</SelectItem>
              {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Toolbar>
        {programmesQuery.isError && !programmesQuery.data && (
          <PanelNotice onRetry={() => { void programmesQuery.refetch() }} retrying={programmesQuery.isFetching}>Could not load programmes.</PanelNotice>
        )}
        {/* Menus (shared with November (Den)) */}
        <DenMenus canEdit={canEdit} canDelete={canDelete} selectedProgram={filterProgram} currentUserId={currentUser?.id ?? null} />
      </TabsContent>

      {canSeeDirectory && (
        <TabsContent value="directory" className="mt-0">
          <WelfareOfficerDirectory />
        </TabsContent>
      )}

      {canSeeWork && (
        <>
          <TabsContent value="tasks" className="mt-0">
            <UnitTasks unitSlug="welfare" />
          </TabsContent>
          <TabsContent value="team" className="mt-0 space-y-6">
            <UnitTeam unitSlug="welfare" />
            <UnitProgrammeTeam unitSlug="welfare" />
          </TabsContent>
        </>
      )}

      {/* Food alarm dialog */}
      <Dialog open={alarmOpen} onOpenChange={(open) => { if (!sending) setAlarmOpen(open) }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Sound the Food Alarm</DialogTitle>
            <DialogDescription>
              Sends a loud alert to the phones of everyone you choose below.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            {programmesQuery.isError && !programmesQuery.data && (
              <PanelNotice onRetry={() => { void programmesQuery.refetch() }} retrying={programmesQuery.isFetching}>Could not load programmes.</PanelNotice>
            )}
            <Field label="Who to alert" required>
              {(control) => (
                <Select value={alarmProgram} onValueChange={setAlarmProgram}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose who to alert" /></SelectTrigger>
                  <SelectContent>
                    {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    {/* Every active officer: only the units' leaders and Command may (the API refuses anyone else). */}
                    {alarmCoordinator && <SelectItem value="all">All active officers</SelectItem>}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field id="food-alarm-note" label="Note">
              {(control) => <Textarea {...control} rows={2} value={alarmNote} onChange={(e) => setAlarmNote(e.target.value)} placeholder="e.g. Serving at the Den, west wing" />}
            </Field>
            {alarmNotice && <PanelNotice>{alarmNotice}</PanelNotice>}
            <div className="flex flex-col gap-2">
              <Button className="h-auto min-h-14 whitespace-normal py-2" onClick={sendFoodAlarm} disabled={!audience || !canSendAlarm} pending={sending}>
                {!sending && <BellRing aria-hidden="true" />}
                {sending ? "Sending…" : audience ? `Alert ${audience}` : "Choose who to alert"}
              </Button>
              <Button variant="outline" disabled={sending} onClick={() => setAlarmOpen(false)}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
