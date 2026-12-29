"use client"

import { useQuery } from "@tanstack/react-query"
import { ClipboardList, Home, Store, Users, UtensilsCrossed } from "lucide-react"
import { CountUp } from "@/components/ui/count-up"
import { StatCard } from "@/components/ui/stat-card"
import DenFloorAccess from "@/components/den/DenFloorAccess"
import DenTeam from "@/components/den/DenTeam"
import MyDenWork from "@/components/den/MyDenWork"
import { useDenTeam, type DenTeamMember } from "@/hooks/useDenTeam"
import type { DenTab } from "@/lib/den"
import { createClient } from "@/lib/supabase/client"
import { todayInLagos } from "@/lib/lagos-date"

type Props = {
  /** Undefined until the locations have been read. */
  dens: any[] | undefined
  densFailed: boolean
  selectedProgram: string // 'all' or a program id
  programName: string | null
  canManageTeam: boolean
  onNavigate: (tab: DenTab) => void
  onOpenProfile: (member: DenTeamMember) => void
  currentUserId: string | null
}

async function countRows(build: () => PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await build()
  if (error) throw error
  return count ?? 0
}

/**
 * Where the Den stands right now. Each tile opens the tab behind its number.
 * The count keys start with the same prefix the owning tab invalidates
 * ("program-menus", "papa-meal-orders", "vendors"), so a change made in a tab
 * refreshes its tile without any wiring between the two.
 */
export default function DenOverview({ dens, densFailed, selectedProgram, programName, canManageTeam, onNavigate, onOpenProfile, currentUserId }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const today = todayInLagos()
  const scoped = selectedProgram !== "all"
  const teamQuery = useDenTeam()

  const menusToday = useQuery({
    queryKey: ["program-menus", "den-count", selectedProgram, today],
    queryFn: () => countRows(() => {
      const query = db.from("program_menus").select("id", { count: "exact", head: true }).eq("menu_date", today)
      // A general menu (no programme) is served on every programme.
      return scoped ? query.or(`program_id.eq.${selectedProgram},program_id.is.null`) : query
    }),
  })

  const openOrders = useQuery({
    queryKey: ["papa-meal-orders", "den-count", selectedProgram, today],
    queryFn: () => countRows(() => {
      const query = db.from("papa_meal_orders").select("id", { count: "exact", head: true })
        .eq("order_date", today)
        .in("status", ["draft", "submitted"])
      return scoped ? query.eq("program_id", selectedProgram) : query
    }),
  })

  const activeVendors = useQuery({
    queryKey: ["vendors", "den-count"],
    queryFn: () => countRows(() => db.from("vendors").select("id", { count: "exact", head: true }).eq("is_active", true)),
  })

  const locationCount = dens
    ?.filter(den => den.type === "den")
    .filter(den => !scoped || den.program_id === selectedProgram)
    .length
  const members = teamQuery.data?.members ?? []
  const leads = members.filter(member => member.level !== "member").length

  // Until the first answer there is no figure: a 0 would read as real information.
  const figure = (query: { data?: number; isError: boolean }) =>
    query.data !== undefined ? <CountUp value={query.data} />
      : query.isError ? "—"
        : <><span className="skeleton inline-block h-7 w-10 rounded-md" aria-hidden="true" /><span className="sr-only">Loading</span></>

  return (
    <div className="space-y-6">
      {/* The officer's own shift (with Check in) and tasks come before the counts. */}
      <MyDenWork currentUserId={currentUserId} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Team"
          value={figure({ data: teamQuery.data?.members.length, isError: teamQuery.isError })}
          hint={teamQuery.data ? (members.length ? `${leads} leading` : "No officers yet") : teamQuery.isError ? "Could not check" : undefined}
          icon={Users}
          tone="primary"
        />
        <StatCard
          label="Menus today"
          value={figure(menusToday)}
          hint={menusToday.isError && menusToday.data === undefined ? "Could not check" : programName ?? "All programmes"}
          icon={UtensilsCrossed}
          tone="info"
          onClick={() => onNavigate("service")}
        />
        <StatCard
          label="Open meal orders"
          value={figure(openOrders)}
          hint={openOrders.isError && openOrders.data === undefined ? "Could not check" : "Today, not yet served"}
          icon={ClipboardList}
          tone={openOrders.data ? "warning" : "neutral"}
          onClick={() => onNavigate("service")}
        />
        <StatCard
          label="Active vendors"
          value={figure(activeVendors)}
          hint={activeVendors.isError && activeVendors.data === undefined ? "Could not check" : "Caterers on file"}
          icon={Store}
          tone="success"
          onClick={() => onNavigate("vendors")}
        />
        <StatCard
          label="Den locations"
          value={figure({ data: locationCount, isError: densFailed })}
          hint={locationCount === undefined && densFailed ? "Could not check" : programName ?? "All programmes"}
          icon={Home}
          onClick={() => onNavigate("locations")}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      <DenTeam canManage={canManageTeam} onOpenProfile={onOpenProfile} />

      {canManageTeam && (
        <DenFloorAccess selectedProgram={selectedProgram} programName={programName} currentUserId={currentUserId} />
      )}
    </div>
  )
}
