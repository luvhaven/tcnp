"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { Check, Clock } from "lucide-react"
import { toast } from "sonner"
import { RouteLink } from "@/components/route/ActionSign"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { ErrorState } from "@/components/ui/error-state"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { compareDenTasks, isTaskOverdue, type DenTask } from "@/lib/den-work"
import { unitWorkRoute } from "@/lib/notification-route"
import { notifyError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

// ── Pure helpers (exported for tests/unit-tasks.test.cjs) ──

export type MyUnitTask = DenTask & {
  project: {
    title: string
    program_id: string | null
    unit: { slug: string; name: string } | null
    program: { name: string } | null
  } | null
}

export type MyUnitTaskGroup = { slug: string; name: string; route: string; tasks: MyUnitTask[]; overdue: number }

export const MY_UNIT_TASKS_KEY = ["my-unit-tasks"] as const

/**
 * My open tasks, one group per unit, most pressing unit first (the one with
 * the most overdue work, then the one whose first task is most urgent).
 */
export function groupMyTasks(tasks: readonly MyUnitTask[], options: { excludeUnits?: readonly string[]; now?: Date } = {}): MyUnitTaskGroup[] {
  const now = options.now ?? new Date()
  const excluded = new Set(options.excludeUnits ?? [])
  const groups = new Map<string, MyUnitTaskGroup>()
  for (const task of tasks) {
    const unit = task.project?.unit
    if (!unit || excluded.has(unit.slug)) continue
    const group = groups.get(unit.slug) ?? { slug: unit.slug, name: unit.name, route: unitWorkRoute(unit.slug, "tasks") ?? "/my-operations", tasks: [], overdue: 0 }
    group.tasks.push(task)
    if (isTaskOverdue(task, now)) group.overdue += 1
    groups.set(unit.slug, group)
  }
  const list = [...groups.values()]
  for (const group of list) group.tasks.sort((a, b) => compareDenTasks(a, b, now))
  return list.sort((a, b) => b.overdue - a.overdue || compareDenTasks(a.tasks[0], b.tasks[0], now) || a.name.localeCompare(b.name))
}

type Props = {
  /** Defaults to the signed-in officer. */
  currentUserId?: string | null
  /** Units already shown elsewhere on the page (e.g. ['november_den'] beside MyDenWork). */
  excludeUnits?: string[]
  className?: string
}

/**
 * Every open task assigned to me, across all my units, with a one-tap Done.
 * Renders nothing when there is nothing to do, so it can sit on the Dashboard
 * or My Operations for everyone without adding noise.
 */
export default function MyUnitTasksCard({ currentUserId: givenUserId, excludeUnits, className }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const { data: currentUser } = useCurrentUser()
  const userId = givenUserId === undefined ? currentUser?.id ?? null : givenUserId

  const tasks = useQuery({
    queryKey: [...MY_UNIT_TASKS_KEY, userId],
    enabled: Boolean(userId),
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = await db
        .from("unit_tasks")
        .select("id, project_id, title, description, assigned_to, due_at, status, completed_at, created_at, project:unit_projects!inner(title, program_id, unit:units(slug, name), program:programs(name))")
        .eq("assigned_to", userId)
        .in("status", ["todo", "in_progress", "blocked"])
      if (error) throw error
      return (data ?? []) as MyUnitTask[]
    },
  })

  const complete = useMutation({
    mutationFn: async (task: MyUnitTask) => {
      const { error } = await db.rpc("unit_set_my_task_status", { task: task.id, new_status: "done" })
      if (error) throw error
      return task
    },
    onSuccess: (task) => {
      queryClient.invalidateQueries({ queryKey: MY_UNIT_TASKS_KEY })
      queryClient.invalidateQueries({ queryKey: ["unit-tasks"] })
      if (task.project?.unit?.slug === "november_den") queryClient.invalidateQueries({ queryKey: ["den"] })
      toast.success(`Done: ${task.title}`)
    },
    onError: (error) => notifyError(error, "Could not complete this task"),
  })

  if (!userId) return null
  if (tasks.isError && !tasks.data) {
    return (
      <Section title="My tasks" className={className}>
        <Card className="p-0"><ErrorState title="Could not load your tasks" onRetry={() => tasks.refetch()} retrying={tasks.isRefetching} /></Card>
      </Section>
    )
  }

  const groups = groupMyTasks(tasks.data ?? [], { excludeUnits })
  if (groups.length === 0) return null

  return (
    <div className={className}>
      <div className="space-y-6">
        {groups.map(group => (
          <Section
            key={group.slug}
            title={<>My {group.name} tasks{group.overdue > 0 && <span className="text-body font-bold text-warning-text"> {group.overdue} overdue</span>}</>}
            actions={<RouteLink href={group.route} aria-label={`Open ${group.name} tasks`} className="-my-1.5 inline-flex min-h-11 min-w-11 items-center justify-end text-row text-primary-text">Open</RouteLink>}
          >
            <Rows>
              {group.tasks.map(task => {
                const late = isTaskOverdue(task)
                const due = task.due_at ? format(new Date(task.due_at), "EEE d MMM, HH:mm") : null
                return (
                  <Row
                    key={task.id}
                    title={task.title}
                    detail={<span className="flex flex-wrap items-center gap-x-2">
                      {late ? <span className="inline-flex items-center gap-1 font-bold text-warning-text"><Clock className="h-4 w-4 shrink-0" aria-hidden="true" />Overdue: {due}</span> : due ? `Due ${due}` : "No deadline"}
                      {task.status === "blocked" && <span className="font-bold text-warning-text">Blocked</span>}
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
        ))}
      </div>
    </div>
  )
}
