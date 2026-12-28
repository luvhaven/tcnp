"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { Check, MoreHorizontal, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { useDenProgrammeTeam } from "@/hooks/useDenProgrammeTeam"
import { DEN_PLAN_KEY } from "@/lib/den-plan"
import { DEN_MY_TASK_STATUSES, DEN_MY_WORK_KEY, DEN_TASK_STATUS_LABEL, DEN_WORK_KEY, checklistProgress, compareDenTasks, fromLocalInputValue, isTaskOpen, isTaskOverdue, parseChecklistItems, toLocalInputValue, type DenTask, type DenTaskStatus } from "@/lib/den-work"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { Choice, FormWindow, Pair, RecordRow } from "@/components/nests/parts"
import { Rows, Section } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { Field } from "@/components/ui/field"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  /** Head, sub-lead or platform admin. */
  canCoordinate: boolean
  /** Head or platform admin: owns the checklist templates. */
  canManage: boolean
  currentUserId: string | null
}

type Template = { id: string; title: string; description: string | null; items: string[]; is_active: boolean }
type ChecklistItem = { id: string; label: string; position: number; done_at: string | null; done_by: string | null }
type Checklist = { id: string; title: string; template_id: string | null; created_at: string; items: ChecklistItem[] }

const UNASSIGNED = "unassigned"
const EMPTY_TASK = { title: "", description: "", assigned_to: UNASSIGNED, due: "" }
const EMPTY_TEMPLATE = { title: "", description: "", items: "" }

/**
 * A programme's work: tasks with an owner and a deadline, and checklists run
 * from the Team Lead's templates. Assignment is offered only to officers who
 * are on the programme, and the database refuses anyone else.
 */
export default function DenWork({ selectedProgram, programName, canCoordinate, canManage, currentUserId }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const scoped = selectedProgram !== "all"
  const programId = scoped ? selectedProgram : null
  const team = useDenProgrammeTeam(programId)

  const [taskDialog, setTaskDialog] = useState<{ editing: DenTask | null } | null>(null)
  const [taskForm, setTaskForm] = useState(EMPTY_TASK)
  // What each form opened with, to tell whether closing it would lose anything.
  const [openedTask, setOpenedTask] = useState(EMPTY_TASK)
  const [startOpen, setStartOpen] = useState(false)
  const [startForm, setStartForm] = useState({ template: "blank", title: "" })
  const [templateDialog, setTemplateDialog] = useState<{ editing: Template | null } | null>(null)
  const [templateForm, setTemplateForm] = useState(EMPTY_TEMPLATE)
  const [openedTemplate, setOpenedTemplate] = useState(EMPTY_TEMPLATE)
  const [newItem, setNewItem] = useState<Record<string, string>>({})

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: DEN_WORK_KEY })
    queryClient.invalidateQueries({ queryKey: DEN_PLAN_KEY })
    queryClient.invalidateQueries({ queryKey: DEN_MY_WORK_KEY })
  }

  const tasks = useQuery({
    queryKey: [...DEN_WORK_KEY, "tasks", programId],
    enabled: scoped,
    queryFn: async () => {
      const { data, error } = await db
        .from("unit_tasks")
        .select("id, project_id, title, description, assigned_to, due_at, status, completed_at, created_at, project:unit_projects!inner(program_id, project_type, unit:units!inner(slug))")
        .eq("project.program_id", programId)
        .eq("project.project_type", "programme_operation")
        // Other units keep programme tasks too; the Den lists only its own.
        .eq("project.unit.slug", "november_den")
        .neq("status", "cancelled")
      if (error) throw error
      return ((data ?? []) as DenTask[]).sort((a, b) => compareDenTasks(a, b))
    },
  })

  const checklists = useQuery({
    queryKey: [...DEN_WORK_KEY, "checklists", programId],
    enabled: scoped,
    queryFn: async () => {
      const { data, error } = await db
        .from("den_checklists")
        .select("id, title, template_id, created_at, items:den_checklist_items(id, label, position, done_at, done_by)")
        .eq("program_id", programId)
        .order("created_at")
      if (error) throw error
      return ((data ?? []) as Checklist[]).map(list => ({ ...list, items: [...list.items].sort((a, b) => a.position - b.position) }))
    },
  })

  const templates = useQuery({
    queryKey: [...DEN_WORK_KEY, "templates"],
    queryFn: async () => {
      const { data, error } = await db.from("den_checklist_templates").select("id, title, description, items, is_active").order("title")
      if (error) throw error
      return (data ?? []) as Template[]
    },
  })

  const nameOf = (userId: string | null) => {
    if (!userId) return "Unassigned"
    if (userId === currentUserId) return "You"
    return team.data?.find(member => member.user_id === userId)?.full_name ?? "A Den officer"
  }

  const saveTask = useMutation({
    mutationFn: async () => {
      const values = {
        title: taskForm.title.trim(),
        description: taskForm.description.trim() || null,
        assigned_to: taskForm.assigned_to === UNASSIGNED ? null : taskForm.assigned_to,
        due_at: fromLocalInputValue(taskForm.due),
      }
      if (taskDialog?.editing) {
        const { data, error } = await db.from("unit_tasks").update(values).eq("id", taskDialog.editing.id).select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this task.")
        return true
      }
      const { data: projectId, error: projectError } = await db.rpc("den_ensure_programme_project", { target_program: programId })
      if (projectError) throw projectError
      const { error } = await db.from("unit_tasks").insert([{ ...values, project_id: projectId, status: "todo", created_by: currentUserId }])
      if (error) throw error
      return false
    },
    onSuccess: (wasEdit) => {
      refresh()
      setTaskDialog(null)
      toast.success(wasEdit ? "Task updated" : taskForm.assigned_to === UNASSIGNED ? "Task added" : `Task assigned to ${nameOf(taskForm.assigned_to)}`)
    },
    onError: (error) => notifyError(error, "Could not save this task"),
  })

  const setStatus = useMutation({
    mutationFn: async ({ task, status }: { task: DenTask; status: DenTaskStatus }) => {
      if (canCoordinate) {
        const { data, error } = await db.from("unit_tasks")
          .update({ status, completed_at: status === "done" ? new Date().toISOString() : null })
          .eq("id", task.id).select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this task.")
      } else {
        const { error } = await db.rpc("den_set_my_task_status", { target_task: task.id, new_status: status })
        if (error) throw error
      }
      return status
    },
    onSuccess: (status) => { refresh(); toast.success(status === "done" ? "Task completed" : status === "cancelled" ? "Task removed" : "Task updated") },
    onError: (error) => notifyError(error, "Could not update this task"),
  })

  const startChecklist = useMutation({
    mutationFn: async () => {
      const { error } = await db.rpc("den_start_checklist", {
        target_program: programId,
        target_template: startForm.template === "blank" ? null : startForm.template,
        checklist_title: startForm.title.trim() || null,
      })
      if (error) throw error
    },
    onSuccess: () => { refresh(); setStartOpen(false); toast.success("Checklist started") },
    onError: (error) => notifyError(error, "Could not start this checklist"),
  })

  const tick = useMutation({
    mutationFn: async ({ item, done }: { item: ChecklistItem; done: boolean }) => {
      const { error } = await db.rpc("den_tick_checklist_item", { target_item: item.id, is_done: done })
      if (error) throw error
    },
    // Optimistic: a tick should feel instant on the floor, and is rolled back if refused.
    onMutate: async ({ item, done }) => {
      const key = [...DEN_WORK_KEY, "checklists", programId]
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<Checklist[]>(key)
      queryClient.setQueryData<Checklist[]>(key, lists => lists?.map(list => ({
        ...list,
        items: list.items.map(entry => entry.id === item.id ? { ...entry, done_at: done ? new Date().toISOString() : null, done_by: done ? currentUserId : null } : entry),
      })))
      return { previous, key }
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous)
      notifyError(error, "Could not update this item")
    },
    onSettled: refresh,
  })

  const addItem = useMutation({
    mutationFn: async ({ checklist, label }: { checklist: Checklist; label: string }) => {
      const position = checklist.items.reduce((max, item) => Math.max(max, item.position), 0) + 1
      const { error } = await db.from("den_checklist_items").insert([{ checklist_id: checklist.id, label, position }])
      if (error) throw error
      return checklist.id
    },
    onSuccess: (checklistId) => { refresh(); setNewItem(current => ({ ...current, [checklistId]: "" })) },
    onError: (error) => notifyError(error, "Could not add this item"),
  })

  const removeRow = useMutation({
    mutationFn: async ({ table, id }: { table: "den_checklists" | "den_checklist_templates"; id: string }) => {
      const { data, error } = await db.from(table).delete().eq("id", id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to remove this.")
    },
    onSuccess: () => { refresh(); toast.success("Removed") },
    onError: (error) => notifyError(error, "Could not remove this"),
  })

  // One tap removes an item, so the message offers it back where it was, tick included.
  const removeItem = useMutation({
    mutationFn: async ({ item }: { item: ChecklistItem; checklistId: string }) => {
      const { data, error } = await db.from("den_checklist_items").delete().eq("id", item.id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to remove this.")
    },
    onSuccess: (_result, { item, checklistId }) => {
      refresh()
      toast.success(`"${item.label}" removed`, { action: { label: "Undo", onClick: () => restoreItem.mutate({ item, checklistId }) } })
    },
    onError: (error) => notifyError(error, "Could not remove this"),
  })
  const restoreItem = useMutation({
    mutationFn: async ({ item, checklistId }: { item: ChecklistItem; checklistId: string }) => {
      const { error } = await db.from("den_checklist_items").insert([{
        checklist_id: checklistId, label: item.label, position: item.position, done_at: item.done_at, done_by: item.done_by,
      }])
      if (error) throw error
    },
    onSuccess: () => { refresh(); toast.success("Item put back") },
    onError: (error) => notifyError(error, "Could not put this item back"),
  })

  const saveTemplate = useMutation({
    mutationFn: async () => {
      const values = {
        title: templateForm.title.trim(),
        description: templateForm.description.trim() || null,
        items: parseChecklistItems(templateForm.items),
      }
      if (values.items.length === 0) throw new UserFacingError("Add at least one item, one per line.")
      if (templateDialog?.editing) {
        const { data, error } = await db.from("den_checklist_templates").update(values).eq("id", templateDialog.editing.id).select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this template.")
      } else {
        const { error } = await db.from("den_checklist_templates").insert([{ ...values, created_by: currentUserId }])
        if (error) throw error
      }
    },
    onSuccess: () => { refresh(); setTemplateDialog(null); toast.success("Template saved") },
    onError: (error) => notifyError(error, "Could not save this template"),
  })

  const openTask = (task: DenTask | null) => {
    const values = task
      ? { title: task.title, description: task.description ?? "", assigned_to: task.assigned_to ?? UNASSIGNED, due: toLocalInputValue(task.due_at) }
      : EMPTY_TASK
    setTaskForm(values)
    setOpenedTask(values)
    setTaskDialog({ editing: task })
  }
  const openTemplate = (template: Template | null) => {
    const values = template
      ? { title: template.title, description: template.description ?? "", items: template.items.join("\n") }
      : EMPTY_TEMPLATE
    setTemplateForm(values)
    setOpenedTemplate(values)
    setTemplateDialog({ editing: template })
  }

  const taskList = tasks.data ?? []
  const openTasks = taskList.filter(isTaskOpen)
  const overdue = taskList.filter(task => isTaskOverdue(task)).length
  const activeTemplates = (templates.data ?? []).filter(template => template.is_active)

  useHoodAction(canCoordinate && scoped ? "Add task" : null, () => openTask(null))

  if (!scoped) {
    return (
      <div className="space-y-6">
        <ChooseProgramme description="Tasks and checklists belong to a programme." className="rounded-xl bg-card" />
        {templateSection()}
        {templateDialogNode()}
      </div>
    )
  }

  const taskRow = (task: DenTask) => {
    const late = isTaskOverdue(task)
    const mine = task.assigned_to === currentUserId
    return (
      <RecordRow
        key={task.id}
        title={task.title}
        actions={(
          <>
            {canCoordinate || mine ? (
              <Select value={task.status} disabled={setStatus.isPending} onValueChange={(value) => setStatus.mutate({ task, status: value as DenTaskStatus })}>
                <SelectTrigger className="h-11 w-40" aria-label={`Status of ${task.title}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DEN_MY_TASK_STATUSES.map(status => <SelectItem key={status} value={status}>{DEN_TASK_STATUS_LABEL[status]}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : <Badge variant={task.status === "done" ? "success" : "secondary"}>{DEN_TASK_STATUS_LABEL[task.status]}</Badge>}
            {canCoordinate && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" aria-label={`More for task ${task.title}`} variant="ghost" size="icon"><MoreHorizontal aria-hidden="true" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => openTask(task)}>Edit task</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive-text"
                    onSelect={async () => { if (await confirm({ message: `Remove the task "${task.title}"?`, variant: "destructive" })) setStatus.mutate({ task, status: "cancelled" }) }}
                  >
                    Remove task
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        )}
      >
        <p>
          {mine ? <span className="font-semibold text-foreground">You</span> : nameOf(task.assigned_to)}
          {task.due_at && (
            <span className={late ? "font-semibold text-warning-text" : undefined}>
              , {late ? "overdue since " : "due "}{format(new Date(task.due_at), "EEE d MMM, HH:mm")}
            </span>
          )}
        </p>
        {task.description && <p className="whitespace-pre-line">{task.description}</p>}
      </RecordRow>
    )
  }
  const finished = taskList.filter(task => !isTaskOpen(task))

  return (
    <div className="space-y-6">
      <Section
        title="Tasks to do"
        count={tasks.data ? openTasks.length : undefined}
        actions={overdue > 0 && <span className="text-caption font-semibold text-warning-text">{overdue} overdue</span>}
      >
        <ListState
          query={tasks}
          isEmpty={openTasks.length === 0}
          errorTitle="The tasks did not load"
          empty={taskList.length > 0
            ? <EmptyState road="finished" title="Every task is done" />
            : <EmptyState title="No tasks for this programme yet" description={canCoordinate ? "Add the first task and give it an owner and a deadline." : undefined} />}
        >
          <Rows>{openTasks.map(taskRow)}</Rows>
        </ListState>
      </Section>

      <Section
        title="Checklists"
        count={checklists.data ? checklists.data.length : undefined}
        actions={canCoordinate && (
          <Button type="button" variant="outline" onClick={() => { setStartForm({ template: activeTemplates[0]?.id ?? "blank", title: "" }); setStartOpen(true) }}><Plus aria-hidden="true" />Start checklist</Button>
        )}
      >
        <ListState
          query={checklists}
          isEmpty={(checklists.data ?? []).length === 0}
          errorTitle="The checklists did not load"
          skeleton={<Skeleton className="h-32 rounded-xl" />}
          empty={<EmptyState title="No checklists running" description={canCoordinate ? "Start one from a template, or blank. Any officer on the programme can tick it." : undefined} />}
        >
          <div className="grid items-start gap-3 min-[1100px]:grid-cols-2">
            {(checklists.data ?? []).map(list => {
              const progress = checklistProgress(list.items)
              return (
                <Card key={list.id} className="min-w-0 px-3.5 py-3">
                  <header className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-title-sm">{list.title}</h3>
                      <p className="flex items-center gap-1.5 text-caption tabular-nums text-muted-foreground">
                        {progress.complete && <Check className="h-4 w-4 text-success-text" strokeWidth={3} aria-hidden="true" />}
                        {progress.done} of {progress.total} done
                      </p>
                    </div>
                    {canCoordinate && (
                      <Button
                        type="button" aria-label={`Delete checklist ${list.title}`}
                        variant="ghost" size="icon" className="-mr-1.5 -mt-1 text-destructive-text"
                        onClick={async () => { if (await confirm({ message: `Delete the checklist "${list.title}" and its ticks?`, variant: "destructive" })) removeRow.mutate({ table: "den_checklists", id: list.id }) }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    )}
                  </header>
                  <ul className="mt-2 divide-y divide-border">
                    {list.items.map(item => (
                      <li key={item.id} className="flex items-center gap-1">
                        <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 text-body">
                          <input
                            type="checkbox"
                            className="h-6 w-6 shrink-0 accent-[hsl(var(--foreground))]"
                            checked={Boolean(item.done_at)}
                            onChange={(event) => tick.mutate({ item, done: event.target.checked })}
                          />
                          <span className={cn("min-w-0 break-words", item.done_at && "text-muted-foreground")}>{item.label}</span>
                        </label>
                        {canCoordinate && (
                          <Button type="button" aria-label={`Remove item ${item.label}`} variant="ghost" size="icon" className="-mr-1.5" disabled={removeItem.isPending} onClick={() => removeItem.mutate({ item, checklistId: list.id })}>
                            <X aria-hidden="true" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {canCoordinate && (
                    <form
                      className="mt-2 flex gap-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        const label = (newItem[list.id] ?? "").trim()
                        if (label && !addItem.isPending) addItem.mutate({ checklist: list, label })
                      }}
                    >
                      <Input
                        aria-label={`Add an item to ${list.title}`}
                        placeholder="Add an item"
                        className="h-11"
                        value={newItem[list.id] ?? ""}
                        onChange={(event) => setNewItem(current => ({ ...current, [list.id]: event.target.value }))}
                      />
                      <Button type="submit" variant="outline" className="shrink-0" disabled={!(newItem[list.id] ?? "").trim()}>Add</Button>
                    </form>
                  )}
                </Card>
              )
            })}
          </div>
        </ListState>
      </Section>

      {finished.length > 0 && <Section title="Finished tasks" count={finished.length}><Rows>{finished.map(taskRow)}</Rows></Section>}

      {templateSection()}

      <FormWindow
        open={Boolean(taskDialog)}
        onClose={() => setTaskDialog(null)}
        dirty={JSON.stringify(taskForm) !== JSON.stringify(openedTask)}
        title={taskDialog?.editing ? "Edit task" : "Add a task"}
        description="The officer you assign is notified. Only officers on this programme can be chosen."
        onSubmit={() => { if (taskForm.title.trim()) saveTask.mutate() }}
        pending={saveTask.isPending}
        disabled={!taskForm.title.trim()}
        submitLabel={taskDialog?.editing ? "Save task" : "Add task"}
      >
        <Field id="den-task-title" label="Task" required>{control => <Input {...control} required maxLength={200} placeholder="Confirm the caterer's delivery time" value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} />}</Field>
        <Pair>
          <Choice
            id="den-task-owner" label="Assigned to" none="Nobody yet"
            value={taskForm.assigned_to === UNASSIGNED ? "" : taskForm.assigned_to}
            onChange={(value) => setTaskForm({ ...taskForm, assigned_to: value || UNASSIGNED })}
            options={(team.data ?? []).map(member => ({ value: member.user_id, label: member.full_name ?? "Officer" }))}
            hint={team.data?.length === 0 ? "No Den officer is on this programme yet. Add officers under Team, Officers." : undefined}
          />
          <Field id="den-task-due" label="Deadline">{control => <Input {...control} type="datetime-local" value={taskForm.due} onChange={(event) => setTaskForm({ ...taskForm, due: event.target.value })} />}</Field>
        </Pair>
        <Field id="den-task-notes" label="Details">{control => <Textarea {...control} rows={3} maxLength={2000} value={taskForm.description} onChange={(event) => setTaskForm({ ...taskForm, description: event.target.value })} />}</Field>
      </FormWindow>

      <FormWindow
        open={startOpen}
        onClose={() => setStartOpen(false)}
        title="Start a checklist"
        description={`For ${programName ?? "this programme"}. A template brings its items with it.`}
        onSubmit={() => startChecklist.mutate()}
        pending={startChecklist.isPending}
        disabled={startForm.template === "blank" && !startForm.title.trim()}
        submitLabel="Start checklist"
      >
        <Choice
          id="den-checklist-template" label="Template" value={startForm.template} onChange={(template) => setStartForm({ ...startForm, template })}
          options={[...activeTemplates.map(template => ({ value: template.id, label: `${template.title} (${template.items.length})` })), { value: "blank", label: "Blank checklist" }]}
        />
        <Field id="den-checklist-title" label="Title" required={startForm.template === "blank"} hint={startForm.template === "blank" ? undefined : "Leave it empty to use the template's title."}>
          {control => <Input {...control} required={startForm.template === "blank"} maxLength={150} placeholder="Saturday evening set-up" value={startForm.title} onChange={(event) => setStartForm({ ...startForm, title: event.target.value })} />}
        </Field>
      </FormWindow>

      {templateDialogNode()}
    </div>
  )

  function templateSection() {
    const list = templates.data ?? []
    if (!canManage && list.length === 0) return null
    return (
      <Section
        title="Checklist templates"
        count={templates.data ? list.length : undefined}
        actions={canManage && <Button type="button" variant="outline" onClick={() => openTemplate(null)}><Plus aria-hidden="true" />New template</Button>}
      >
        <ListState
          query={templates}
          isEmpty={list.length === 0}
          errorTitle="The templates did not load"
          empty={<EmptyState title="No templates yet" description="Write down a routine once, such as Den set-up or close-down, and reuse it." />}
        >
          <Rows>
            {list.map(template => (
              <RecordRow
                key={template.id}
                title={template.title}
                actions={canManage && (
                  <>
                    <Button type="button" variant="outline" size="sm" aria-label={`Edit template ${template.title}`} onClick={() => openTemplate(template)}>Edit</Button>
                    <Button
                      type="button" aria-label={`Delete template ${template.title}`}
                      variant="ghost" size="icon" className="text-destructive-text"
                      onClick={async () => { if (await confirm({ message: `Delete the template "${template.title}"? Checklists already started from it are kept.`, variant: "destructive" })) removeRow.mutate({ table: "den_checklist_templates", id: template.id }) }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </>
                )}
              >
                <p>{template.items.length} {template.items.length === 1 ? "item" : "items"}{template.description && `. ${template.description}`}</p>
              </RecordRow>
            ))}
          </Rows>
        </ListState>
      </Section>
    )
  }

  function templateDialogNode() {
    return (
      <FormWindow
        open={Boolean(templateDialog)}
        onClose={() => setTemplateDialog(null)}
        dirty={JSON.stringify(templateForm) !== JSON.stringify(openedTemplate)}
        title={templateDialog?.editing ? "Edit template" : "New checklist template"}
        description="Changing a template does not change checklists already started from it."
        onSubmit={() => { if (templateForm.title.trim()) saveTemplate.mutate() }}
        pending={saveTemplate.isPending}
        disabled={!templateForm.title.trim() || parseChecklistItems(templateForm.items).length === 0}
        submitLabel="Save template"
      >
        <Field id="den-template-title" label="Name" required>{control => <Input {...control} required maxLength={150} placeholder="Den set-up before service" value={templateForm.title} onChange={(event) => setTemplateForm({ ...templateForm, title: event.target.value })} />}</Field>
        <Field id="den-template-description" label="When to use it">{control => <Input {...control} maxLength={300} value={templateForm.description} onChange={(event) => setTemplateForm({ ...templateForm, description: event.target.value })} />}</Field>
        <Field id="den-template-items" label="Items" required hint={`One on each line, ${parseChecklistItems(templateForm.items).length} so far.`}>{control => <Textarea {...control} required rows={8} placeholder={"Water and glasses set out\nFace towels folded\nMenu cards on the table"} value={templateForm.items} onChange={(event) => setTemplateForm({ ...templateForm, items: event.target.value })} />}</Field>
      </FormWindow>
    )
  }
}
