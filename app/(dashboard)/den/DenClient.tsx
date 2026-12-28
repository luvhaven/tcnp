"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { useSearchParams } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { DenProgrammeProvider } from "@/components/den/ChooseProgramme"
import { HoodActionProvider, type HoodAction } from "@/components/den/hood-action"
import DenFloorAccess from "@/components/den/DenFloorAccess"
import DenGuide from "@/components/den/DenGuide"
import DenLocations from "@/components/den/DenLocations"
import DenMenus from "@/components/den/DenMenus"
import DenGuests from "@/components/den/DenGuests"
import DenInventory from "@/components/den/DenInventory"
import DenOverview from "@/components/den/DenOverview"
import DenPlan from "@/components/den/DenPlan"
import DenReports from "@/components/den/DenReports"
import DenRepository from "@/components/den/DenRepository"
import DenRoster from "@/components/den/DenRoster"
import DenTeam from "@/components/den/DenTeam"
import DenWork from "@/components/den/DenWork"
import PapaMealOrders from "@/components/den/PapaMealOrders"
import VendorDirectory from "@/components/den/VendorDirectory"
import { OfficerProfileDialog, type OfficerProfileData } from "@/components/officers/OfficerProfileDialog"
import PapaBriefingsSection from "@/components/papas/PapaBriefingsSection"
import { Notice } from "@/components/nests/parts"
import { HoodTabs } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Toolbar } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import type { DenTeamMember } from "@/hooks/useDenTeam"
import { useCanWorkUnitProgramme, useUnitAccess } from "@/hooks/useUnitAccess"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import { DEN_GROUPS, DEN_TABS, denGroupOf, resolveDenProgramme, resolveDenTab } from "@/lib/den"
import {
  briefingConfigKey, canDeleteMenus, canDeleteVendors, canEditMenus, canEditVendors, canManageDenLocations,
  canManagePostings, canTakeMealOrders, programmeWorkNotice,
} from "@/lib/site-unit-permissions"
import { createClient } from "@/lib/supabase/client"
import { useProgrammes } from "@/lib/use-programmes"
import { isAdmin } from "@/lib/utils"

// The dashboard is the only tab that draws charts, so its chart library is
// loaded when that tab is first opened rather than with the page.
const DenDashboard = dynamic(() => import("@/components/den/DenDashboard"), {
  ssr: false,
  loading: () => <Skeleton className="h-64 rounded-xl" />,
})

function toProfile(member: DenTeamMember): OfficerProfileData {
  return {
    id: member.id,
    email: member.email ?? "",
    full_name: member.full_name,
    phone: member.phone,
    oscar: member.oscar,
    role: member.role,
    unit: member.unit,
    current_title_id: member.current_title_id,
    is_active: member.is_active,
    activation_status: member.activation_status,
    photo_url: member.photo_url,
    created_at: member.created_at,
  }
}

export default function DenClient({ initialDens, initialDensError = false, initialTab, initialProgramme }: { initialDens: any[]; initialDensError?: boolean; initialTab: string | null; initialProgramme: string | null }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const { data: currentUser } = useCurrentUser()
  const denUnit = useUnitAccess("november_den")
  const nestUnit = useUnitAccess("november_nest")
  const welfareUnit = useUnitAccess("welfare")

  const [chosenProgram, setChosenProgram] = useState<string | null>(initialProgramme)
  const [requestedTab, setRequestedTab] = useState<string | null>(initialTab)

  // A link opened while the page is already up (a notification for the
  // roster, a programme grant) changes ?tab= / ?programme= without remounting
  // this component. Follow the address bar when it changes. Our own
  // replaceState writes below keep it equal to the state, so they are no-ops.
  const searchParams = useSearchParams()
  const urlTab = searchParams?.get("tab") ?? null
  const urlProgramme = searchParams?.get("programme") ?? null
  const [seenUrl, setSeenUrl] = useState({ tab: urlTab, programme: urlProgramme })
  if (seenUrl.tab !== urlTab || seenUrl.programme !== urlProgramme) {
    if (seenUrl.tab !== urlTab) setRequestedTab(urlTab)
    if (seenUrl.programme !== urlProgramme && urlProgramme) setChosenProgram(urlProgramme)
    setSeenUrl({ tab: urlTab, programme: urlProgramme })
  }
  const [action, setAction] = useState<HoodAction | null>(null)
  const [profile, setProfile] = useState<OfficerProfileData | null>(null)

  const programsQuery = useProgrammes()
  const { programmes: programs } = programsQuery
  const programsLoaded = programsQuery.data !== undefined
  const selectedProgram = resolveDenProgramme(chosenProgram, programs, programsLoaded)

  const role = currentUser?.role ?? null

  // One rule: unit access comes from membership only (useUnitAccess), and
  // every flag below mirrors the RLS policy that judges the write, so a button
  // only shows when the database will accept it. Admin and Command keep
  // everything those policies give them.
  const units = { den: denUnit, nest: nestUnit, welfare: welfareUnit }
  // Programme work (publishing menus, taking a Papa's order, posting officers)
  // reaches other members one programme at a time: active on the programme
  // AND a head-issued grant (Den floor access or a unit programme grant). Only
  // the database knows both, so ask it (can_work_unit_programme).
  const programmeId = selectedProgram === "all" ? null : selectedProgram
  const denWork = useCanWorkUnitProgramme("november_den", denUnit.isMember ? programmeId : null)
  const nestWork = useCanWorkUnitProgramme("november_nest", nestUnit.isMember ? programmeId : null)
  const welfareWork = useCanWorkUnitProgramme("welfare", welfareUnit.isMember ? programmeId : null)
  const work = { den: denWork.canWork, nest: nestWork.canWork, welfare: welfareWork.canWork }
  const { activeOnProgramme } = useProgrammeStanding(programmeId, denUnit.isMember && !denUnit.canCoordinate && !denUnit.isCommand)

  const canManage = canManageDenLocations(denUnit)
  const canManageVendors = canEditVendors(units)
  const canRemoveVendors = canDeleteVendors(units)
  const canEditProgrammeMenus = canEditMenus(units, work)
  const canRemoveMenus = canDeleteMenus(units)
  const canTakeOrders = canTakeMealOrders(units, work)
  // Den lounges are staffed by Den coordinators and Den programme workers
  // only; Nest access never reaches them.
  const canPostOfficersFor = (programId: string | null) =>
    canManagePostings(role, denUnit, Boolean(programId) && programId === programmeId && work.den)
  const canManageTeam = denUnit.canManage
  const briefingKey = briefingConfigKey("november_den", denUnit)
  const floorNotice = programmeWorkNotice({
    access: denUnit,
    programmeSelected: Boolean(programmeId),
    activeOnProgramme,
    workLoading: denWork.isLoading || nestWork.isLoading || welfareWork.isLoading,
    workFailed: denWork.loadFailed || nestWork.loadFailed || welfareWork.loadFailed,
    canWork: canEditProgrammeMenus || canTakeOrders,
    work: "take orders or publish menus",
    granter: "the Den head",
  })

  const tabs = DEN_TABS
  const tab = resolveDenTab(requestedTab, tabs)

  // The tab and the programme live in the address bar, so a link, a refresh or
  // a notification lands on exactly this view — without a navigation (and
  // without re-running the server component).
  const writeAddress = (name: "tab" | "programme", value: string | null) => {
    const url = new URL(window.location.href)
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
    window.history.replaceState(null, "", url)
  }
  const selectTab = (next: string) => {
    setRequestedTab(next)
    writeAddress("tab", next === "overview" ? null : next)
  }
  const selectProgram = (next: string) => {
    setChosenProgram(next)
    writeAddress("programme", next)
  }

  // Den lounges only, under their own key: sharing ['nests'] with the Nests
  // page seeded that page with this (den-only) list. A failed server read is
  // not a fresh empty list, so it seeds nothing and the client fetches.
  const densQuery = useQuery({
    queryKey: ["nests", "den"],
    queryFn: async () => {
      const { data, error } = await supabase.from("nests").select("*, programs(name)").eq("type", "den").order("name").limit(100)
      if (error) throw error
      return data as any[]
    },
    initialData: initialDensError ? undefined : initialDens,
  })
  const dens = densQuery.data ?? []

  const programName = selectedProgram === "all"
    ? null
    : programs.find(program => program.id === selectedProgram)?.name ?? null
  const openProfile = (member: DenTeamMember) => setProfile(toProfile(member))

  const userId = currentUser?.id ?? null
  const group = denGroupOf(tab)

  const panel = () => {
    switch (tab) {
      case "service": return (
        <div className="space-y-6">
          {floorNotice && <Notice>{floorNotice}</Notice>}
          <PapaMealOrders canOrder={canTakeOrders} selectedProgram={selectedProgram} currentUserId={userId} />
          <DenMenus canEdit={canEditProgrammeMenus} canDelete={canRemoveMenus} selectedProgram={selectedProgram} currentUserId={userId} />
        </div>
      )
      case "vendors": return (
        <VendorDirectory canEdit={canManageVendors} canDelete={canRemoveVendors} canRate={denUnit.isMember} currentUserId={userId} programs={programs} selectedProgram={selectedProgram} />
      )
      case "inventory": return (
        <DenInventory selectedProgram={selectedProgram} programName={programName} canManage={denUnit.canManage} canCoordinate={denUnit.canCoordinate} isMember={denUnit.isMember} currentUserId={userId} />
      )
      case "locations": return (
        <DenLocations densQuery={densQuery} programs={programs} selectedProgram={selectedProgram} canManage={canManage} canPostOfficersFor={canPostOfficersFor} onOpenProfile={openProfile} />
      )
      case "dashboard": return <DenDashboard onNavigate={selectTab} />
      case "plan": return (
        <DenPlan selectedProgram={selectedProgram} programName={programName} canCoordinate={denUnit.canCoordinate} canArchive={denUnit.canManage} currentUserId={userId} onNavigate={selectTab} />
      )
      case "repository": return <DenRepository canManage={denUnit.canManage} currentUserId={userId} selectedProgram={selectedProgram} programName={programName} />
      case "reports": return (
        <DenReports selectedProgram={selectedProgram} programName={programName} programs={programs} canCoordinate={denUnit.canCoordinate} canManage={denUnit.canManage} isMember={denUnit.isMember} currentUserId={userId} />
      )
      case "work": return <DenWork selectedProgram={selectedProgram} programName={programName} canCoordinate={denUnit.canCoordinate} canManage={denUnit.canManage} currentUserId={userId} />
      case "roster": return <DenRoster selectedProgram={selectedProgram} programName={programName} dens={dens} canCoordinate={denUnit.canCoordinate} currentUserId={userId} />
      case "team": return (
        <div className="space-y-6">
          {canManageTeam && <DenFloorAccess selectedProgram={selectedProgram} programName={programName} currentUserId={userId} />}
          <DenTeam canManage={canManageTeam} onOpenProfile={openProfile} />
        </div>
      )
      case "guests": return (
        <div className="space-y-6">
          <DenGuests selectedProgram={selectedProgram} currentUserId={userId} canManage={denUnit.canManage} />
          {briefingKey && <PapaBriefingsSection role={briefingKey} />}
        </div>
      )
      default: return (
        <DenOverview dens={densQuery.data} densFailed={densQuery.isError} selectedProgram={selectedProgram} onNavigate={selectTab} currentUserId={userId} />
      )
    }
  }

  return (
    <DenProgrammeProvider value={{ programs, loaded: programsLoaded, failed: programsQuery.isError, retry: () => { void programsQuery.refetch() }, select: selectProgram }}>
    <HoodActionProvider value={setAction}>
    <Tabs value={group.value} onValueChange={(next) => selectTab(DEN_GROUPS.find(entry => entry.value === next)?.tabs[0].value ?? "overview")} className="space-y-4">
      <PageHood
        title="Den"
        description={programName ?? (selectedProgram === "all" ? "All programmes" : "Guest hospitality")}
        actions={action && <Button type="button" onClick={action.open}><Plus aria-hidden="true" />{action.label}</Button>}
        quick={action && <Button type="button" size="icon" aria-label={action.label} onClick={action.open}><Plus aria-hidden="true" /></Button>}
        tabs={<HoodTabs label="Den sections" items={DEN_GROUPS.map(({ value, label }) => ({ value, label }))} />}
      />

      {/* The programme is the page's one global control. */}
      <Toolbar className="flex-nowrap gap-x-2">
        <div className="min-w-0 flex-1 nav:w-[19rem] nav:flex-none">
          <Select value={selectedProgram} onValueChange={selectProgram}>
            <SelectTrigger id="den-program-filter" aria-label="Programme" className="h-11">
              {/* The address names the programme before its name is read: never an empty box. */}
              <SelectValue placeholder="All programmes">{selectedProgram !== "all" && !programName ? (programsQuery.isError ? "Programme not known" : "Loading programme") : undefined}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All programmes</SelectItem>
              {programs.map(program => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <DenGuide isLead={denUnit.canCoordinate} />
      </Toolbar>

      {/* Without a chosen programme each tab says so itself. */}
      {programsQuery.isError && !programsLoaded && selectedProgram !== "all" && (
        <Notice onRetry={() => { void programsQuery.refetch() }} retrying={programsQuery.isFetching}>The programmes could not be loaded.</Notice>
      )}
      {/* The Dens tab says so itself. */}
      {densQuery.isError && tab !== "locations" && (
        <Notice onRetry={() => { void densQuery.refetch() }} retrying={densQuery.isFetching}>The Den locations could not be loaded.</Notice>
      )}
      {denUnit.loadFailed && (
        <Notice onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}>Your unit access could not be checked. Den controls stay hidden until it loads.</Notice>
      )}

      <TabsContent value={group.value}>
        {group.tabs.length > 1 ? (
          <Tabs value={tab} onValueChange={selectTab}>
            <HoodTabs flush label={group.label} items={group.tabs.map(({ value, label }) => ({ value, label }))} />
            <TabsContent value={tab}>{panel()}</TabsContent>
          </Tabs>
        ) : panel()}
      </TabsContent>

      <OfficerProfileDialog
        officer={profile}
        open={Boolean(profile)}
        onOpenChange={(open) => { if (!open) setProfile(null) }}
        canManage={Boolean(currentUser && isAdmin(currentUser.role, currentUser.has_admin_access))}
      />
    </Tabs>
    </HoodActionProvider>
    </DenProgrammeProvider>
  )
}
