"use client"

import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import MyDenWork from "@/components/den/MyDenWork"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { useDenTeam } from "@/hooks/useDenTeam"
import type { DenTab } from "@/lib/den"
import { createClient } from "@/lib/supabase/client"
import { todayInLagos } from "@/lib/lagos-date"

type Props = {
  /** Undefined until the locations have been read. */
  dens: any[] | undefined
  densFailed: boolean
  selectedProgram: string // 'all' or a program id
  onNavigate: (tab: DenTab) => void
  currentUserId: string | null
}

async function countRows(build: () => PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await build()
  if (error) throw error
  return count ?? 0
}

/**
 * Where the Den stands right now. Each line opens the tab behind its number.
 * The count keys start with the same prefix the owning tab invalidates
 * ("program-menus", "papa-meal-orders", "vendors"), so a change made in a tab
 * refreshes its line without any wiring between the two.
 */
export default function DenOverview({ dens, densFailed, selectedProgram, onNavigate, currentUserId }: Props) {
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
  const line = (query: { data?: number; isError: boolean }, words: (count: number) => React.ReactNode) =>
    query.data !== undefined ? words(query.data) : query.isError ? "Could not be checked" : "Checking"
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

  const lines: { title: string; tab: DenTab; detail: React.ReactNode }[] = [
    {
      title: "Meal orders", tab: "service",
      detail: line(openOrders, count => count > 0
        ? <span className="font-semibold text-foreground">{plural(count, "order", "orders")} today not served yet</span>
        : "Nothing waiting today"),
    },
    { title: "Menus", tab: "service", detail: line(menusToday, count => count > 0 ? `${plural(count, "menu", "menus")} for today` : "No menu for today yet") },
    {
      title: "Officers", tab: "team",
      detail: line({ data: teamQuery.data?.members.length, isError: teamQuery.isError }, count => count > 0 ? `${count} in the Den, ${leads} leading` : "No officers yet"),
    },
    { title: "Vendors", tab: "vendors", detail: line(activeVendors, count => `${plural(count, "caterer", "caterers")} on file`) },
    { title: "Dens", tab: "locations", detail: line({ data: locationCount, isError: densFailed }, count => plural(count, "location", "locations")) },
  ]

  return (
    <div className="space-y-6">
      {/* The officer's own shift (with Check in) and tasks come before the counts. */}
      <MyDenWork currentUserId={currentUserId} inDen />

      <Section title="The Den today">
        <Rows>
          {lines.map(({ title, tab, detail }) => (
            <Row key={title} title={title} detail={detail} onOpen={() => onNavigate(tab)} trailing={<ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />} />
          ))}
        </Rows>
      </Section>
    </div>
  )
}
