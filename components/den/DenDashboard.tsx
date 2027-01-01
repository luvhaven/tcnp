"use client"

import { useQuery } from "@tanstack/react-query"
import { format } from "date-fns"
import { ChevronRight } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import type { DenTab } from "@/lib/den"
import { DEN_ANALYTICS_KEY, percentLabel, teamWorkload, usageSeries, usageTrend, type DenAnalytics } from "@/lib/den-analytics"
import { formatQuantity } from "@/lib/den-inventory"
import { DEN_PLAN_STATUS_LABEL, readinessChecks, readinessScore, type DenPlanStatus } from "@/lib/den-plan"
import { friendlyErrorMessage, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { Fact, Facts, Row, Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { useTextSize } from "@/hooks/useTextSize"

type Props = { onNavigate: (tab: DenTab) => void }

const CHART = { done: "hsl(var(--chart-2))", open: "hsl(var(--chart-3))", used: "hsl(var(--chart-2))" }
const tooltipStyle = { borderRadius: 10, border: "1px solid hsl(var(--border))", background: "hsl(var(--card))", color: "hsl(var(--foreground))", fontSize: "0.875rem" }

const CHEVRON = <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />

/** A figure at the end of a row. */
const Figure = ({ children, late = false }: { children: React.ReactNode; late?: boolean }) => (
  <span className={cn("text-title font-extrabold tabular-nums", late && "text-warning-text")}>{children}</span>
)

/**
 * The Den at a glance, for the team and for Protocol Leadership: how
 * operations, the team, stock and reporting stand right now. Everything here
 * is read from live records in one request; nothing on this tab changes data.
 */
export default function DenDashboard({ onNavigate }: Props) {
  const supabase = createClient()
  const textSize = useTextSize()

  const analytics = useQuery({
    queryKey: DEN_ANALYTICS_KEY,
    // Built from records edited in the other tabs, so re-read whenever the tab is opened.
    refetchOnMount: "always",
    queryFn: async () => {
      const { data: result, error } = await (supabase as any).rpc("den_analytics")
      if (error) throw error
      if (!result) throw new UserFacingError("The Den dashboard is not available to you.")
      return result as DenAnalytics
    },
  })

  // Attendance over shifts that have ended. Optional: absent before its migration.
  const { data: attendance } = useQuery({
    queryKey: [...DEN_ANALYTICS_KEY, "attendance"],
    queryFn: async () => {
      const { data: rows, error } = await (supabase as any).rpc("den_attendance")
      if (error) return null
      return (rows ?? []) as { user_id: string; shifts_past: number; attended: number }[]
    },
  })
  const attendedShifts = (attendance ?? []).reduce((sum, row) => sum + Number(row.attended), 0)
  const pastShifts = (attendance ?? []).reduce((sum, row) => sum + Number(row.shifts_past), 0)

  const { data } = analytics
  // Only when there is nothing to show: figures already read stay up if a refresh fails.
  if (!data) {
    return (
      <ListState
        query={analytics}
        isEmpty={false}
        empty={null}
        errorTitle={friendlyErrorMessage(analytics.error, "Could not load the Den dashboard")}
        skeleton={
          <div className="space-y-4" aria-hidden="true">
            <Skeleton className="h-60 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        }
      >{null}</ListState>
    )
  }

  const { operational, team, inventory, reporting } = data
  const workload = teamWorkload(team.officers)
  const usage = usageSeries(inventory.weekly_usage)
  const trend = usageTrend(inventory.weekly_usage)
  const anyUsage = usage.some(point => point.used > 0)

  const tasksAll = operational.tasks_done + operational.open_tasks
  const day = (value: string) => format(new Date(`${value}T00:00:00`), "d MMM yyyy")

  return (
    <div className="space-y-6">
      <Section title="Now">
        <Rows>
          <Row title="Overdue tasks" detail={operational.overdue_tasks ? "Past their deadline" : "None"} onOpen={() => onNavigate("work")} trailing={<Figure late={operational.overdue_tasks > 0}>{operational.overdue_tasks}</Figure>} />
          <Row title="Reports outstanding" detail={reporting.outstanding.length ? "Programmes ended and not reported" : "None"} onOpen={() => onNavigate("reports")} trailing={<Figure late={reporting.outstanding.length > 0}>{reporting.outstanding.length}</Figure>} />
          <Row title="Open tasks" detail={`${operational.tasks_done} done`} onOpen={() => onNavigate("work")} trailing={<Figure>{operational.open_tasks}</Figure>} />
          <Row title="Active programmes" detail={`${operational.programmes_completed} completed`} onOpen={() => onNavigate("plan")} trailing={<Figure>{operational.programmes_active}</Figure>} />
        </Rows>
      </Section>

      <Section title="Programmes" count={operational.programmes.length}>
        {operational.programmes.length === 0 ? (
          <EmptyState title="No Den plans yet" description="Open a plan for a programme under Today, Programme plan, and it will appear here." />
        ) : (
          <Rows>
            {operational.programmes.map(programme => {
              const score = programme.summary ? readinessScore(readinessChecks(programme.summary)) : 0
              const overdue = programme.summary?.tasks_overdue ?? 0
              return (
                <Row
                  key={programme.id}
                  title={programme.name}
                  detail={<>
                    <span className="block">
                      {[
                        programme.start_date ? day(programme.start_date) : "No date",
                        DEN_PLAN_STATUS_LABEL[programme.plan_status as DenPlanStatus] ?? programme.plan_status,
                        programme.summary && `${programme.summary.guests} guests`,
                        programme.summary && `${programme.summary.team_on_programme} officers`,
                      ].filter(Boolean).join(", ")}
                    </span>
                    {overdue > 0 && <span className="block font-semibold text-warning-text">{overdue} overdue</span>}
                  </>}
                  trailing={<span className="text-row tabular-nums">{score}% ready</span>}
                />
              )
            })}
          </Rows>
        )}
      </Section>

      <Section title="Team">
        <Card className="space-y-4 px-3.5 py-1">
          <Facts>
            <Fact name="Officers" detail={`${team.participating} of ${team.members} on a programme, ${percentLabel(team.participating, team.members)}`}>{team.members}</Fact>
            <Fact name="Attendance" detail={attendance ? (pastShifts ? `${attendedShifts} of ${pastShifts} past shifts checked in` : "No shifts have ended yet") : undefined}>{attendance ? percentLabel(attendedShifts, pastShifts) : "Not available"}</Fact>
            <Fact name="Tasks done" detail={`${operational.tasks_done} of ${tasksAll}`}>{percentLabel(operational.tasks_done, tasksAll)}</Fact>
          </Facts>
          {workload.length === 0 ? (
            <p className="pb-3 text-body text-muted-foreground">No tasks or shifts have been given to anyone yet.</p>
          ) : (
            <>
              <div className="h-64 w-full" role="img" aria-label="Tasks done and open for each officer">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={workload.slice(0, 12)} layout="vertical" margin={{ left: 0, right: 12 }}>
                    <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: "0.875rem", fill: "hsl(var(--muted-foreground))" }} />
                    <YAxis
                      type="category" dataKey="name" width={Math.round(1.24 * textSize)}
                      // In the style and in px: the chart remembers how wide each name was, and only the style tells it the text size has changed.
                      tick={{ fill: "hsl(var(--muted-foreground))", style: { fontSize: `${0.14 * textSize}px` }, width: Math.round(1.24 * textSize) - 8 }}
                      // Long names would squeeze the bars off a phone; the table below has them in full.
                      tickFormatter={(name: string) => (name.length > 15 ? `${name.slice(0, 14)}…` : name)}
                    />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Legend wrapperStyle={{ fontSize: "0.875rem" }} />
                    <Bar dataKey="done" name="Done" stackId="tasks" fill={CHART.done} radius={[0, 0, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="open" name="Open" stackId="tasks" fill={CHART.open} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {/* The same figures as a table, for screen readers and for anyone who wants the numbers. */}
              <div className="overflow-x-auto" tabIndex={0} role="group" aria-label="Work of each officer">
                <table className="w-full text-body">
                  <thead className="text-left text-caption text-muted-foreground">
                    <tr>{["Officer", "Done", "Open", "Overdue", "Shifts"].map((name, index) => <th key={name} scope="col" className={cn("py-2 pr-3 font-semibold last:pr-0", index > 0 && "text-right")}>{name}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-border border-t border-border">
                    {workload.map(row => (
                      <tr key={row.name}>
                        <th scope="row" className="py-3 pr-3 text-left font-semibold">{row.name}</th>
                        <td className="py-3 pr-3 text-right tabular-nums">{row.done}</td>
                        <td className="py-3 pr-3 text-right tabular-nums">{row.open}</td>
                        <td className={cn("py-3 pr-3 text-right tabular-nums", row.overdue > 0 && "font-bold text-warning-text")}>{row.overdue}</td>
                        <td className="py-3 text-right tabular-nums">{row.shifts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </Section>

      <Section title="Stock" actions={<Button type="button" variant="outline" size="sm" onClick={() => onNavigate("inventory")}>Open stock</Button>}>
        <div className="grid items-start gap-3 min-[1100px]:grid-cols-2">
          <Card className="min-w-0 px-3.5 py-3">
            <h3 className="text-title-sm">Used each week</h3>
            {trend && trend.direction !== "flat" && (
              <p className="text-caption text-muted-foreground">{trend.change == null ? "Usage has started" : `${Math.abs(trend.change)}% ${trend.direction === "up" ? "more" : "less"} than the four weeks before`}</p>
            )}
            {!anyUsage ? (
              <p className="mt-1 text-body text-muted-foreground">No usage recorded in the last eight weeks.</p>
            ) : (
              <div className="mt-3 h-52 w-full" role="img" aria-label={`Stock used per week: ${usage.map(point => `${point.label} ${formatQuantity(point.used)}`).join(", ")}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={usage} margin={{ left: -16, right: 8 }}>
                    <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="label" tick={{ fontSize: "0.875rem", fill: "hsl(var(--muted-foreground))" }} />
                    <YAxis allowDecimals={false} width={Math.round(0.6 * textSize)} tick={{ fontSize: "0.875rem", fill: "hsl(var(--muted-foreground))" }} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Bar dataKey="used" name="Units used" fill={CHART.used} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            {inventory.top_used.length > 0 && (
              <p className="mt-2 break-words text-caption text-muted-foreground">
                Most used in 30 days: {inventory.top_used.map(row => `${row.name} (${formatQuantity(row.used)} ${row.unit})`).join(", ")}
              </p>
            )}
          </Card>
          <Card className="min-w-0 px-3.5 py-3">
            <h3 className="text-title-sm">To reorder</h3>
            <p className="text-caption text-muted-foreground">{inventory.items} items kept, {inventory.low_stock} low, {inventory.out_of_stock} out of stock</p>
            {inventory.reorder.length === 0 ? (
              <p className="mt-1 text-body text-muted-foreground">Nothing is at or below its reorder level.</p>
            ) : (
              <ul className="mt-1 divide-y divide-border">
                {inventory.reorder.map(row => (
                  <li key={row.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                    <span className="min-w-0 break-words text-row">
                      {row.name}
                      {Number(row.reorder_level) > 0 && <span className="block text-caption font-normal text-muted-foreground">Reorder at {formatQuantity(row.reorder_level)}</span>}
                    </span>
                    <span className="shrink-0 text-row tabular-nums text-warning-text">{Number(row.quantity) <= 0 ? "None left" : `${formatQuantity(row.quantity)} ${row.unit}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </Section>

      <Section title="Reports and knowledge">
        <Rows>
          {reporting.outstanding.map(row => (
            <Row
              key={row.program_id}
              title={row.program_name}
              detail={<>
                {row.end_date ? `Ended ${day(row.end_date)}` : "Ended"}, <span className="font-semibold text-warning-text">{row.has_draft ? "report started" : "report not started"}</span>
              </>}
            />
          ))}
          <Row title="Reports" detail={`${reporting.programmes_reported} ${reporting.programmes_reported === 1 ? "Programme" : "Programmes"} reported, ${reporting.field_reports} field reports`} onOpen={() => onNavigate("reports")} trailing={CHEVRON} />
          <Row title="Repository" detail={`${reporting.repository_items} kept, ${reporting.lessons_logged} lessons in reports and guest notes`} onOpen={() => onNavigate("repository")} trailing={CHEVRON} />
        </Rows>
      </Section>

      <p className="px-2 text-caption text-muted-foreground nav:px-0">As at {format(new Date(data.generated_at), "d MMM yyyy, HH:mm")}</p>
    </div>
  )
}
