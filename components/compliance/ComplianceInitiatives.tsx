"use client"

import { useMemo, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { ChevronDown, MoreHorizontal } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { cn } from "@/lib/utils"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { mustSave } from "@/lib/save-check"
import { isNotProvisioned } from "@/components/compliance/inspection-logic"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow, TickBox, WarningText } from "@/components/units/panel-parts"
import { together } from "@/components/training/combined-query"

const supabase = createClient()

type Unit = { id: string; slug: string }
type Officer = { id: string; full_name: string | null; email: string | null }
type UnitProject = {
  id: string
  unit_id: string
  project_type: "year_end_party" | "team_bonding" | "awards"
  title: string
  description: string | null
  program_id: string | null
  venue_id: string | null
  starts_at: string | null
  ends_at: string | null
  status: string
  priority: string
  metadata: Record<string, unknown> | null
  created_by: string | null
  created_at: string
  updated_at: string
}
type UnitTask = {
  id: string
  project_id: string
  title: string
  description: string | null
  assigned_to: string | null
  due_at: string | null
  status: string
  completed_at: string | null
  created_by: string | null
}

const PROJECT_TYPES = {
  year_end_party: { label: "Year-end party" },
  team_bonding: { label: "Team bonding" },
  awards: { label: "Awards" },
} as const

const INITIATIVE_TYPES = Object.keys(PROJECT_TYPES)
/** A type added later (or by another screen) still gets a row instead of ending the page. */
const OTHER_TYPE = { label: "Initiative" }
const PROJECT_STATUSES = { idea: "Idea", planning: "Planning", approved: "Approved", in_progress: "In progress", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" }
const EMPTY_TASK = { title: "", description: "", assigned_to: "", due_at: "" }

const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ")
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

function formatDate(value: string | null) {
  if (!value) return "Not scheduled"
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))
}

/**
 * Active Compliance members for the task owner picker, sorted by name. Rows
 * whose user is missing or deactivated are dropped, matching the database
 * guard (an active member of the owning unit).
 */
function compliancePickerMembers(rows: unknown): Officer[] {
  const seen = new Set<string>()
  const members: Officer[] = []
  for (const row of (Array.isArray(rows) ? rows : []) as { user_id?: string; user?: (Officer & { is_active?: boolean | null }) | null }[]) {
    const user = row?.user
    if (!user?.id || user.is_active === false || seen.has(user.id)) continue
    seen.add(user.id)
    members.push({ id: user.id, full_name: user.full_name ?? null, email: user.email ?? null })
  }
  return members.sort((a, b) => (a.full_name || a.email || "").localeCompare(b.full_name || b.email || ""))
}

/** The unit-task assignee guard (23514) in plain words; other errors pass through. */
function taskWriteError(error: unknown) {
  if ((error as { code?: string } | null)?.code === "23514") {
    return new UserFacingError("That officer is not an active member of the Compliance unit, so they cannot own this task. Add them to the unit first, or choose someone else.")
  }
  return error
}

function toLocalInput(value: string | null) {
  if (!value) return ""
  const date = new Date(value)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

export default function ComplianceInitiatives() {
  const { data: currentUser } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [activeType, setActiveType] = useState("all")
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)
  const [taskDialogOpen, setTaskDialogOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<UnitProject | null>(null)
  const [projectForm, setProjectForm] = useState({
    project_type: "year_end_party" as UnitProject["project_type"],
    title: "",
    description: "",
    starts_at: "",
    ends_at: "",
    status: "planning",
    priority: "normal",
  })
  /** The initiative form as it opened, so closing it asks only when something changed. */
  const [openedProjectForm, setOpenedProjectForm] = useState(projectForm)
  const [taskForm, setTaskForm] = useState(EMPTY_TASK)

  const unitQuery = useQuery({
    queryKey: ["unit-by-slug", "compliance"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("units").select("id, slug").eq("slug", "compliance").maybeSingle()
      if (error) throw error
      return data as Unit | null
    },
  })

  // Initiatives and their tasks are written by the unit head, its sub-leads and
  // platform admins (RLS on unit_projects / unit_tasks, can_coordinate_unit).
  const compliance = useUnitAccess("compliance")
  const canManage = compliance.canCoordinate

  const projectsQuery = useQuery({
    queryKey: ["compliance-unit-projects", unitQuery.data?.id],
    enabled: Boolean(unitQuery.data?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("unit_projects")
        .select("*")
        .eq("unit_id", unitQuery.data!.id)
        // The same table holds each programme's task list (programme_operation),
        // which has its own Tasks tab and once crashed this one.
        .in("project_type", INITIATIVE_TYPES)
        .order("starts_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as UnitProject[]
    },
  })

  const projectIds = useMemo(() => (projectsQuery.data ?? []).map((project) => project.id), [projectsQuery.data])
  const tasksQuery = useQuery({
    queryKey: ["compliance-unit-tasks", projectIds.join(",")],
    enabled: projectIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("unit_tasks")
        .select("*")
        .in("project_id", projectIds)
        .order("due_at", { ascending: true, nullsFirst: false })
      if (error) throw error
      return (data ?? []) as UnitTask[]
    },
  })

  // Owner picker: only active Compliance members can hold a Compliance task
  // (the database guard refuses anyone else with 23514), so list just them.
  const officersQuery = useQuery({
    queryKey: ["compliance-active-members", unitQuery.data?.id],
    enabled: canManage && Boolean(unitQuery.data?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("unit_memberships")
        .select("user_id, user:users!unit_memberships_user_id_fkey(id, full_name, email, is_active)")
        .eq("unit_id", unitQuery.data!.id)
        .eq("status", "active")
      if (error) throw error
      return compliancePickerMembers(data)
    },
  })

  const projects = projectsQuery.data ?? []
  const tasks = tasksQuery.data ?? []
  const officers = officersQuery.data ?? []

  // Owner names for display, for everyone. The full officer list above stays
  // manager-only (it feeds the assignee picker); this only reads the people
  // who already own a task.
  const assigneeIds = useMemo(
    () => Array.from(new Set((tasksQuery.data ?? []).map((task) => task.assigned_to).filter((id): id is string => Boolean(id)))).sort(),
    [tasksQuery.data],
  )
  const assigneeNamesQuery = useQuery({
    queryKey: ["compliance-unit-task-owners", assigneeIds.join(",")],
    enabled: assigneeIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("users").select("id, full_name").in("id", assigneeIds)
      if (error) throw error
      return (data ?? []) as { id: string; full_name: string | null }[]
    },
  })
  const ownerName = (userId: string | null) => {
    if (!userId) return null
    const officer = officers.find((item) => item.id === userId)
    if (officer) return officer.full_name || officer.email
    return assigneeNamesQuery.data?.find((item) => item.id === userId)?.full_name ?? null
  }
  const filteredProjects = activeType === "all" ? projects : projects.filter((project) => project.project_type === activeType)
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null
  const completedTaskCount = tasks.filter((task) => task.status === "done").length
  const activeProjectCount = projects.filter((project) => ["planning", "approved", "in_progress"].includes(project.status)).length

  const invalidateOperations = () => {
    queryClient.invalidateQueries({ queryKey: ["compliance-unit-projects"] })
    queryClient.invalidateQueries({ queryKey: ["compliance-unit-tasks"] })
  }

  const saveProjectMutation = useMutation({
    mutationFn: async () => {
      if (!unitQuery.data?.id || !currentUser?.id) throw new UserFacingError("Compliance unit is not available")
      const payload = {
        unit_id: unitQuery.data.id,
        project_type: projectForm.project_type,
        title: projectForm.title.trim(),
        description: projectForm.description.trim() || null,
        starts_at: projectForm.starts_at ? new Date(projectForm.starts_at).toISOString() : null,
        ends_at: projectForm.ends_at ? new Date(projectForm.ends_at).toISOString() : null,
        status: projectForm.status,
        priority: projectForm.priority,
        updated_at: new Date().toISOString(),
      }
      if (editingProject) {
        await mustSave((supabase as any).from("unit_projects").update(payload).eq("id", editingProject.id).select("id"))
      } else {
        const { error } = await (supabase as any).from("unit_projects").insert({ ...payload, metadata: {}, created_by: currentUser.id })
        if (error) throw error
      }
    },
    onSuccess: () => {
      toast.success(editingProject ? "Initiative updated" : "Initiative created")
      setProjectDialogOpen(false)
      setEditingProject(null)
      invalidateOperations()
    },
    onError: (error: Error) => notifyError(error, "Could not save initiative"),
  })

  const createTaskMutation = useMutation({
    mutationFn: async () => {
      if (!selectedProject || !currentUser?.id) throw new UserFacingError("Choose an initiative first")
      const { error } = await (supabase as any).from("unit_tasks").insert({
        project_id: selectedProject.id,
        title: taskForm.title.trim(),
        description: taskForm.description.trim() || null,
        assigned_to: taskForm.assigned_to || null,
        due_at: taskForm.due_at ? new Date(taskForm.due_at).toISOString() : null,
        status: "todo",
        created_by: currentUser.id,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Task added")
      setTaskDialogOpen(false)
      setTaskForm(EMPTY_TASK)
      invalidateOperations()
    },
    onError: (error: Error) => notifyError(taskWriteError(error), "Could not add task"),
  })

  const toggleTaskMutation = useMutation({
    mutationFn: async (task: UnitTask) => {
      const complete = task.status !== "done"
      if (canManage) {
        await mustSave((supabase as any)
          .from("unit_tasks")
          .update({ status: complete ? "done" : "todo", completed_at: complete ? new Date().toISOString() : null })
          .eq("id", task.id)
          .select("id"))
        return
      }
      // A member moves only their own task, through the shared status RPC
      // (assignee only; it cannot retitle, reassign or re-date the task).
      const { error } = await (supabase as any).rpc("unit_set_my_task_status", {
        task: task.id,
        new_status: complete ? "done" : "todo",
      })
      if (error) {
        if (isNotProvisioned(error)) throw new UserFacingError("Marking your own task is not switched on yet. Ask the unit head to update it.")
        if (error.code === "42501") throw new UserFacingError("This task is not assigned to you, or you are no longer in the Compliance unit")
        throw error
      }
    },
    onSuccess: invalidateOperations,
    onError: (error: Error) => notifyError(error, "Could not update task"),
  })

  const openNewProject = (type: UnitProject["project_type"] = "year_end_party") => {
    setEditingProject(null)
    const blank = { project_type: type, title: "", description: "", starts_at: "", ends_at: "", status: "planning", priority: "normal" }
    setProjectForm(blank)
    setOpenedProjectForm(blank)
    setProjectDialogOpen(true)
  }

  const openEditProject = (project: UnitProject) => {
    setEditingProject(project)
    const values = {
      project_type: project.project_type,
      title: project.title,
      description: project.description ?? "",
      starts_at: toLocalInput(project.starts_at),
      ends_at: toLocalInput(project.ends_at),
      status: project.status,
      priority: project.priority,
    }
    setProjectForm(values)
    setOpenedProjectForm(values)
    setProjectDialogOpen(true)
  }

  const deleteProject = async (project: UnitProject) => {
    const approved = await confirm({
      title: "Archive initiative?",
      message: "The initiative will be cancelled while its task history stays available for review.",
      confirmText: "Archive initiative",
      // Archiving cancels; it deletes nothing, so it must not wear the delete styling.
      variant: "default",
    })
    if (!approved) return
    try {
      await mustSave((supabase as any).from("unit_projects").update({ status: "cancelled" }).eq("id", project.id).select("id"))
      if (selectedProjectId === project.id) setSelectedProjectId(null)
      toast.success("Initiative archived")
      invalidateOperations()
    } catch (error) {
      notifyError(error, "Could not archive initiative")
    }
  }

  const submitProject = (event: FormEvent) => {
    event.preventDefault()
    if (!projectForm.title.trim()) return toast.error("Add an initiative title")
    if (projectForm.starts_at && projectForm.ends_at && new Date(projectForm.ends_at) < new Date(projectForm.starts_at)) {
      return toast.error("End time must be after the start time")
    }
    saveProjectMutation.mutate()
  }

  const submitTask = (event: FormEvent) => {
    event.preventDefault()
    if (!taskForm.title.trim()) return toast.error("Add a task title")
    createTaskMutation.mutate()
  }

  // "Being set up" is only for a unit or planning tables that have not been
  // provisioned yet; any other failure can be tried again.
  const loadError = unitQuery.isError ? unitQuery.error : projectsQuery.isError ? projectsQuery.error : null
  if ((loadError && isNotProvisioned(loadError)) || (unitQuery.isSuccess && !unitQuery.data)) {
    return <EmptyState title="Initiatives are being set up" description="The rest of Compliance works as before." />
  }

  const newType = activeType === "all" ? "year_end_party" : activeType as UnitProject["project_type"]
  const facts = [
    `${activeProjectCount} in motion`,
    tasksQuery.data && `${completedTaskCount} of ${tasks.length} task${tasks.length === 1 ? "" : "s"} done`,
  ].filter(Boolean).join(", ")

  return (
    <>
      <Section
        title="Initiatives"
        count={projectsQuery.data ? projects.length : null}
        actions={canManage && Boolean(unitQuery.data) && <Button variant="dark" onClick={() => openNewProject(newType)}>New initiative</Button>}
      >
        <ListState
          query={together(unitQuery, projectsQuery)}
          isEmpty={projects.length === 0}
          empty={<EmptyState title="No initiatives yet" description="The year-end party, team bonding and awards are planned here, each with its own tasks." />}
          errorTitle="Could not load unit initiatives"
          skeleton={<div className="space-y-2" aria-hidden="true"><Skeleton className="h-20 w-full rounded-xl" /><Skeleton className="h-20 w-full rounded-xl" /></div>}
        >
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Select value={activeType} onValueChange={setActiveType}>
              <SelectTrigger className="w-full sm:w-56" aria-label="Show initiatives"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All initiatives</SelectItem>
                {Object.entries(PROJECT_TYPES).map(([value, config]) => <SelectItem key={value} value={value}>{config.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="px-2 text-caption text-muted-foreground nav:px-0">{facts}</p>
          </div>
          {tasksQuery.isError && !tasksQuery.data && (
            <PanelNotice role="alert" className="mb-3" onRetry={() => { void tasksQuery.refetch() }} retrying={tasksQuery.isRefetching}>The task lists did not load, so their counts are not known.</PanelNotice>
          )}
          {filteredProjects.length === 0 ? (
            <EmptyState title="No initiatives of this kind yet" action={<Button variant="outline" onClick={() => setActiveType("all")}>Show all initiatives</Button>} />
          ) : (
            <Rows>
              {filteredProjects.map((project) => {
                const config = PROJECT_TYPES[project.project_type] ?? OTHER_TYPE
                const projectTasks = tasks.filter((task) => task.project_id === project.id)
                const done = projectTasks.filter((task) => task.status === "done").length
                const isSelected = selectedProjectId === project.id
                const pressing = project.priority === "high" || project.priority === "urgent"
                return (
                  <PanelRow key={project.id} className="px-0">
                    <button type="button" onClick={() => setSelectedProjectId(isSelected ? null : project.id)} aria-expanded={isSelected} className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]">
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-row">{project.title}</span>
                        <span className="mt-0.5 block break-words text-caption text-muted-foreground">
                          {[config.label, PROJECT_STATUSES[project.status as keyof typeof PROJECT_STATUSES] ?? sentence(project.status), project.starts_at ? formatDate(project.starts_at) : "no date yet"].join(", ")}
                          {pressing && <span className="font-semibold text-foreground">, {project.priority} priority</span>}
                        </span>
                      </span>
                      <span className="shrink-0 text-row tabular-nums">
                        {tasksQuery.data ? <>{done}/{projectTasks.length}<span className="sr-only"> tasks done</span></> : null}
                      </span>
                      <ChevronDown className={cn("h-5 w-5 shrink-0", isSelected && "rotate-180")} aria-hidden="true" />
                    </button>

                    {isSelected && (
                      <div className="px-3.5 pb-4">
                        {project.description && <p className="mb-3 max-w-prose whitespace-pre-line break-words text-body">{project.description}</p>}
                        {!tasksQuery.data ? (
                          <p className="rounded-lg bg-muted px-3.5 py-3 text-body">{tasksQuery.isError ? "The task list could not be loaded." : "Loading tasks"}</p>
                        ) : projectTasks.length === 0 ? (
                          <p className="rounded-lg bg-muted px-3.5 py-3 text-body">No tasks yet.</p>
                        ) : (
                          <ul role="list" aria-label={`Tasks for ${project.title}`} className="rounded-lg bg-muted [--sf:var(--muted)]">
                            {projectTasks.map((task) => {
                              const assigneeName = ownerName(task.assigned_to)
                              const completed = task.status === "done"
                              const isMine = Boolean(currentUser?.id) && task.assigned_to === currentUser?.id
                              // Managers move any task; a member moves only their own (not a cancelled one).
                              const canToggle = canManage || (isMine && task.status !== "cancelled")
                              const late = Boolean(task.due_at) && !completed && task.status !== "cancelled" && new Date(task.due_at!) < new Date()
                              return (
                                <PanelRow key={task.id} className="flex items-start gap-1.5 py-1.5 pl-1">
                                  <button
                                    type="button"
                                    disabled={!canToggle || toggleTaskMutation.isPending}
                                    onClick={() => toggleTaskMutation.mutate(task)}
                                    className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-md", !canToggle && "cursor-default opacity-60")}
                                    aria-label={`${completed ? "Mark task pending" : "Mark task complete"}: ${task.title}`}
                                  >
                                    <TickBox ticked={completed} />
                                  </button>
                                  <div className="min-w-0 flex-1 py-2.5">
                                    <p className={cn("break-words text-row", completed && "font-normal text-muted-foreground")}>{task.title}</p>
                                    {task.description && <p className="mt-0.5 whitespace-pre-line break-words text-caption">{task.description}</p>}
                                    <p className="mt-0.5 break-words text-caption text-muted-foreground">
                                      {[
                                        isMine ? "Yours" : task.assigned_to ? assigneeName : "No owner yet",
                                        task.status === "cancelled" && "cancelled",
                                        task.due_at && !late && `due ${formatDate(task.due_at)}`,
                                      ].filter(Boolean).join(", ")}
                                    </p>
                                    {late && <WarningText className="mt-0.5">Was due {formatDate(task.due_at)}</WarningText>}
                                  </div>
                                </PanelRow>
                              )
                            })}
                          </ul>
                        )}
                        {canManage && (
                          <div className="mt-3 flex items-center gap-2">
                            <Button variant="outline" onClick={() => { setTaskForm(EMPTY_TASK); setTaskDialogOpen(true) }}>Add task</Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="ml-auto" aria-label={`More for initiative ${project.title}`}><MoreHorizontal aria-hidden="true" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => openEditProject(project)}>Edit initiative</DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => { void deleteProject(project) }}>Archive initiative</DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        )}
                      </div>
                    )}
                  </PanelRow>
                )
              })}
            </Rows>
          )}
        </ListState>
      </Section>

      <Dialog open={projectDialogOpen} dirty={differs(projectForm, openedProjectForm)} onOpenChange={(open) => { if (!saveProjectMutation.isPending) setProjectDialogOpen(open) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingProject ? "Edit initiative" : "New initiative"}</DialogTitle>
            <DialogDescription>What it is, when it happens and how pressing it is.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitProject} className="mt-4 space-y-4">
            <Field id="initiative-title" label="Title" required>
              {(control) => <Input {...control} required value={projectForm.title} onChange={(event) => setProjectForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. TCNP year-end celebration 2026" maxLength={160} />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="initiative-type" label="Kind">
                {(control) => (
                  <Select value={projectForm.project_type} onValueChange={(value: UnitProject["project_type"]) => setProjectForm((current) => ({ ...current, project_type: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(PROJECT_TYPES).map(([value, config]) => <SelectItem key={value} value={value}>{config.label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="initiative-status" label="Status">
                {(control) => (
                  <Select value={projectForm.status} onValueChange={(value) => setProjectForm((current) => ({ ...current, status: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(PROJECT_STATUSES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="initiative-start" label="Starts">
                {(control) => <Input {...control} type="datetime-local" value={projectForm.starts_at} onChange={(event) => setProjectForm((current) => ({ ...current, starts_at: event.target.value }))} />}
              </Field>
              <Field id="initiative-end" label="Ends">
                {(control) => <Input {...control} type="datetime-local" value={projectForm.ends_at} onChange={(event) => setProjectForm((current) => ({ ...current, ends_at: event.target.value }))} />}
              </Field>
              <Field id="initiative-priority" label="Priority">
                {(control) => (
                  <Select value={projectForm.priority} onValueChange={(value) => setProjectForm((current) => ({ ...current, priority: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="normal">Normal</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="initiative-description" label="Purpose and notes">
              {(control) => <Textarea {...control} rows={3} value={projectForm.description} onChange={(event) => setProjectForm((current) => ({ ...current, description: event.target.value }))} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveProjectMutation.isPending}>{editingProject ? "Save changes" : "Create initiative"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={taskDialogOpen} dirty={differs(taskForm, EMPTY_TASK)} onOpenChange={(open) => { if (!createTaskMutation.isPending) setTaskDialogOpen(open) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add task</DialogTitle>
            <DialogDescription>{selectedProject?.title}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitTask} className="mt-4 space-y-4">
            <Field id="initiative-task-title" label="Task" required>
              {(control) => <Input {...control} required value={taskForm.title} onChange={(event) => setTaskForm((current) => ({ ...current, title: event.target.value }))} placeholder="What needs to be done?" maxLength={180} />}
            </Field>
            <Field
              id="initiative-task-owner"
              label="Owner"
              hint={officersQuery.isError ? "Could not load the Compliance team. You can still add the task without an owner."
                : officersQuery.isPending && canManage ? "Loading the Compliance team"
                  : officers.length === 0 ? "No active Compliance members yet. Add the task without an owner for now."
                    : "Only active Compliance members can own a task."}
            >
              {(control) => (
                <Select value={taskForm.assigned_to || "unassigned"} onValueChange={(value) => setTaskForm((current) => ({ ...current, assigned_to: value === "unassigned" ? "" : value }))}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">No owner yet</SelectItem>
                    {officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email || "Unnamed officer"}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field id="initiative-task-due" label="Due">
              {(control) => <Input {...control} type="datetime-local" value={taskForm.due_at} onChange={(event) => setTaskForm((current) => ({ ...current, due_at: event.target.value }))} />}
            </Field>
            <Field id="initiative-task-notes" label="Notes">
              {(control) => <Textarea {...control} rows={3} value={taskForm.description} onChange={(event) => setTaskForm((current) => ({ ...current, description: event.target.value }))} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createTaskMutation.isPending}>Add task</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
