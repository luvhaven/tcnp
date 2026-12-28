"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { AlertTriangle, CalendarDays, Check, ChevronRight, Clock } from "lucide-react"
import { toast } from "sonner"
import { RouteLink } from "@/components/route/ActionSign"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ErrorState } from "@/components/ui/error-state"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { DEN_ANALYTICS_KEY, type DenAnalytics } from "@/lib/den-analytics"
import { DEN_PLAN_KEY } from "@/lib/den-plan"
import { ATTENDANCE_LABEL, DEN_MY_WORK_KEY, DEN_ROSTER_KEY, DEN_WORK_KEY, attendanceState, compareDenTasks, isTaskOverdue, type DenTask } from "@/lib/den-work"
import { notifyError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

type MyTask = DenTask & { project: { program_id: string | null; program: { name: string } | null } | null }
type MyShift = { id: string; checked_in_at: string | null; checked_out_at: string | null; shift: { id: string; title: string; starts_at: string; ends_at: string; program: { name: string } | null } | null }

/**
 * An officer's own Den work, wherever they are in the app: open tasks and
 * upcoming shifts. Renders nothing for officers with neither, so it can sit
 * on the Dashboard and My Operations for everyone without adding noise.
 */
export default function MyDenWork({ currentUserId, inDen = false }: { currentUserId: string | null; /** Shown on the Den itself, so it does not link there. */ inDen?: boolean }) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const denUnit = useUnitAccess("november_den")
  // The people who reorder stock and chase reports see what needs them, here
  // on the home page. Admins are not shown another unit's housekeeping.
  const leadsTheDen = denUnit.isHead || denUnit.isSubLead

  const { data: analytics } = useQuery({
    queryKey: DEN_ANALYTICS_KEY,
    enabled: Boolean(currentUserId) && leadsTheDen,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data: result, error } = await db.rpc("den_analytics")
      // Alerts are a convenience: before the function exists there are simply none.
      return error ? null : (result as DenAnalytics | null)
    },
  })

  const work = useQuery({
    queryKey: [...DEN_MY_WORK_KEY, currentUserId],
    enabled: Boolean(currentUserId),
    staleTime: 60 * 1000,
    queryFn: async () => {
      const [tasks, shifts] = await Promise.all([
        db.from("unit_tasks")
          .select("id, project_id, title, description, assigned_to, due_at, status, completed_at, created_at, project:unit_projects!inner(program_id, project_type, program:programs(name), unit:units!inner(slug))")
          .eq("assigned_to", currentUserId)
          .eq("project.project_type", "programme_operation")
          // Every unit has programme projects now; only the Den's belong here.
          .eq("project.unit.slug", "november_den")
          .in("status", ["todo", "in_progress", "blocked"]),
        db.from("den_shift_members")
          .select("*, shift:den_shifts!inner(id, title, starts_at, ends_at, program:programs(name))")
          .eq("user_id", currentUserId)
          .gte("shift.ends_at", new Date().toISOString()),
      ])
      // Before the Den tables exist there is simply nothing to show. Any other
      // failure is one: it used to take a Check in button off the page quietly.
      const failure = [tasks.error, shifts.error].find(error => error && !["42P01", "PGRST205"].includes(error.code))
      if (failure) throw failure
      return {
        tasks: tasks.error ? [] : ((tasks.data ?? []) as MyTask[]).sort((a, b) => compareDenTasks(a, b)),
        shifts: shifts.error ? [] : ((shifts.data ?? []) as MyShift[])
          .filter(row => row.shift)
          .sort((a, b) => new Date(a.shift!.starts_at).getTime() - new Date(b.shift!.starts_at).getTime()),
      }
    },
  })

  const complete = useMutation({
    mutationFn: async (task: MyTask) => {
      const { error } = await db.rpc("den_set_my_task_status", { target_task: task.id, new_status: "done" })
      if (error) throw error
      return task
    },
    onSuccess: (task) => {
      queryClient.invalidateQueries({ queryKey: DEN_MY_WORK_KEY })
      queryClient.invalidateQueries({ queryKey: DEN_WORK_KEY })
      queryClient.invalidateQueries({ queryKey: DEN_PLAN_KEY })
      toast.success(`Done: ${task.title}`)
    },
    onError: (error) => notifyError(error, "Could not complete this task"),
  })

  const attend = useMutation({
    mutationFn: async ({ row, action }: { row: MyShift; action: "in" | "out" }) => {
      const { error } = await db.rpc("den_shift_attendance", { target_member: row.id, action })
      if (error) throw error
      return action
    },
    onSuccess: (action) => {
      queryClient.invalidateQueries({ queryKey: DEN_MY_WORK_KEY })
      queryClient.invalidateQueries({ queryKey: DEN_ROSTER_KEY })
      toast.success(action === "in" ? "Checked in. Have a good shift." : "Checked out. Thank you.")
    },
    onError: (error) => notifyError(error, "Could not update attendance"),
  })

  const tasks = work.data?.tasks ?? []
  const shifts = work.data?.shifts ?? []
  const alerts = leadsTheDen && analytics ? denLeadAlerts(analytics) : []
  // Officers outside the Den are not told about a list they do not have.
  if (work.isError && !work.data && (denUnit.isMember || leadsTheDen)) {
    return (
      <Section title="My Den work">
        <Card className="p-0"><ErrorState title="Could not load your Den tasks and shifts" onRetry={() => void work.refetch()} retrying={work.isRefetching} /></Card>
      </Section>
    )
  }
  if (tasks.length === 0 && shifts.length === 0 && alerts.length === 0) return null

  const overdue = tasks.filter(task => isTaskOverdue(task)).length

  return (
    <Section
      title={<>My Den work{overdue > 0 && <span className="text-body font-bold text-warning-text"> {overdue} overdue</span>}</>}
      actions={!inDen && <RouteLink href="/den?tab=work" className="-my-1.5 inline-flex min-h-11 items-center text-row text-primary-text">Open the Den</RouteLink>}
    >
      <Rows>
        {/* A shift to check in to is now; tasks are for the day. */}
        {shifts.map(row => {
          const state = attendanceState(row.shift!, row)
          return (
            <Row
              key={row.id}
              leading={<CalendarDays className="h-6 w-6 shrink-0" aria-hidden="true" />}
              title={row.shift!.title}
              detail={<>
                <span className="tabular-nums">{format(new Date(row.shift!.starts_at), "EEE d MMM, HH:mm")} to {format(new Date(row.shift!.ends_at), "HH:mm")}</span>
                {row.shift!.program?.name && `, ${row.shift!.program.name}`}
                {state !== "upcoming" && (
                  <span className="flex items-center gap-1 font-bold text-foreground">
                    {state === "checked_in" && <Check className="h-4 w-4 shrink-0 text-success-text" aria-hidden="true" />}
                    {ATTENDANCE_LABEL[state]}
                  </span>
                )}
              </>}
              trailing={(state === "open" || state === "checked_in") && (
                <Button
                  variant={state === "open" ? "dark" : "outline"}
                  pending={attend.isPending && attend.variables?.row.id === row.id}
                  disabled={attend.isPending}
                  onClick={() => attend.mutate({ row, action: state === "open" ? "in" : "out" })}
                >
                  {state === "open" ? "Check in" : "Check out"}
                </Button>
              )}
            />
          )
        })}
        {alerts.map(alert => (
          <Row
            key={alert.tab}
            href={`/den?tab=${alert.tab}`}
            leading={<AlertTriangle className="h-6 w-6 shrink-0 text-warning-text" aria-hidden="true" />}
            title={alert.label}
            detail="Needs the Den lead's attention"
            trailing={<ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" />}
          />
        ))}
        {tasks.map(task => {
          const late = isTaskOverdue(task)
          const due = task.due_at ? format(new Date(task.due_at), "EEE d MMM, HH:mm") : null
          return (
            <Row
              key={task.id}
              title={task.title}
              detail={<span className="flex flex-wrap items-center gap-x-2">
                {late ? <span className="inline-flex items-center gap-1 font-bold text-warning-text"><Clock className="h-4 w-4 shrink-0" aria-hidden="true" />Overdue: {due}</span> : due ? `Due ${due}` : "No deadline"}
                {task.project?.program?.name && <span>{task.project.program.name}</span>}
              </span>}
              trailing={(
                <Button
                  variant="outline"
                  aria-label={`Mark ${task.title} done`}
                  pending={complete.isPending && complete.variables?.id === task.id}
                  disabled={complete.isPending}
                  onClick={() => complete.mutate(task)}
                >
                  <Check aria-hidden="true" />
                  Done
                </Button>
              )}
            />
          )
        })}
      </Rows>
    </Section>
  )
}

/** What the Den head or a sub-lead should act on, most urgent first. */
function denLeadAlerts(analytics: DenAnalytics): { tab: string; label: string }[] {
  const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`
  const alerts: { tab: string; label: string }[] = []
  if (analytics.inventory.out_of_stock > 0) alerts.push({ tab: "inventory", label: `${count(analytics.inventory.out_of_stock, "item", "items")} out of stock` })
  else if (analytics.inventory.low_stock > 0) alerts.push({ tab: "inventory", label: `${count(analytics.inventory.low_stock, "item", "items")} low on stock` })
  if (analytics.operational.overdue_tasks > 0) alerts.push({ tab: "work", label: `${count(analytics.operational.overdue_tasks, "task", "tasks")} overdue` })
  if (analytics.reporting.outstanding.length > 0) alerts.push({ tab: "reports", label: `${count(analytics.reporting.outstanding.length, "report", "reports")} outstanding` })
  return alerts
}
