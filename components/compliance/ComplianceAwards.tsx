"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { OfficerPicker } from "@/components/compliance/OfficerPicker"
import { complianceKeys, useActiveOfficers } from "@/components/compliance/compliance-queries"
import { AWARD_CATEGORY_STATUSES, NOMINEE_STATUSES, complianceWriteMessage, isNotProvisioned } from "@/components/compliance/inspection-logic"

const supabase = createClient()

type Category = {
  id: string
  project_id: string
  name: string
  description: string | null
  status: (typeof AWARD_CATEGORY_STATUSES)[number]
  created_at: string
}
type Nominee = {
  id: string
  category_id: string
  nominee_user_id: string | null
  nominee_name: string | null
  reason: string | null
  status: (typeof NOMINEE_STATUSES)[number]
  is_winner: boolean
  nominee?: { full_name: string | null } | null
}
type AwardsProject = { id: string; title: string; status: string }

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", open: "Nominations open", judging: "Judging", announced: "Announced", closed: "Closed",
  nominated: "Nominated", shortlisted: "Shortlisted", winner: "Winner", withdrawn: "Withdrawn",
}

/**
 * Formal award cycles on the existing compliance_award_categories / nominees
 * tables. Compliance members see every category; other officers see only the
 * winners of announced or closed categories (existing RLS). The Compliance
 * head manages them (existing RLS: can_manage_unit('compliance')).
 */
type FormState = "untouched" | "changed" | "saving"
/** Tells the dialog around a form whether closing would lose something, or has to wait for the save. */
function useFormState(saving: boolean, changed: boolean, onState: (state: FormState) => void) {
  const state: FormState = saving ? "saving" : changed ? "changed" : "untouched"
  useEffect(() => { onState(state) }, [state, onState])
  useEffect(() => () => onState("untouched"), [onState])
}

/** Moving a category here makes its winners visible to every officer or ends it: confirm first. */
const CONFIRM_CATEGORY_STATUS: Partial<Record<string, { title: string; message: (name: string) => string; confirmText: string }>> = {
  announced: {
    title: "Announce the winners?",
    message: (name) => `Every officer will see the winners of "${name}".`,
    confirmText: "Announce",
  },
  closed: {
    title: "Close this category?",
    message: (name) => `"${name}" will be closed. Its winners stay visible to every officer.`,
    confirmText: "Close category",
  },
}

export default function ComplianceAwards({ canManage, isUnitMember }: { canManage: boolean; isUnitMember: boolean }) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [categoryDialog, setCategoryDialog] = useState(false)
  const [nomineeFor, setNomineeFor] = useState<Category | null>(null)
  const [formState, setFormState] = useState<FormState>("untouched")

  const awardsQuery = useQuery({
    queryKey: [...complianceKeys.awards, "board", canManage],
    queryFn: async () => {
      const [categoriesResult, projectsResult] = await Promise.all([
        (supabase as any).from("compliance_award_categories").select("*").order("created_at", { ascending: false }),
        (supabase as any)
          .from("unit_projects")
          .select("id, title, status, units!inner(slug)")
          .eq("project_type", "awards")
          .eq("units.slug", "compliance")
          .neq("status", "cancelled"),
      ])
      if (categoriesResult.error) throw categoriesResult.error
      const categories = (categoriesResult.data ?? []) as Category[]
      const ids = categories.map((category) => category.id)
      let nominees: Nominee[] = []
      if (ids.length > 0) {
        const { data, error } = await (supabase as any)
          .from("compliance_award_nominees")
          .select("*, nominee:users!compliance_award_nominees_nominee_user_id_fkey(full_name)")
          .in("category_id", ids)
          .order("created_at", { ascending: true })
        if (error) throw error
        nominees = (data ?? []) as Nominee[]
      }
      // Winners already on the recognition wall (managers read every recognition).
      let onWall: string[] = []
      const winnerIds = nominees.filter((nominee) => nominee.is_winner).map((nominee) => nominee.id)
      if (canManage && winnerIds.length > 0) {
        const { data, error } = await (supabase as any)
          .from("compliance_recognitions")
          .select("nominee_id")
          .in("nominee_id", winnerIds)
        // A failure here only means the button may show for a winner already on the wall.
        if (!error) onWall = ((data ?? []) as { nominee_id: string | null }[]).flatMap((row) => (row.nominee_id ? [row.nominee_id] : []))
      }
      // Projects are only readable by unit members; a failure there only hides "New category".
      const projects = projectsResult.error ? [] : ((projectsResult.data ?? []) as AwardsProject[])
      return { categories, nominees, projects, onWall }
    },
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: complianceKeys.awards })

  const categoryStatusMutation = useMutation({
    mutationFn: async ({ category, status }: { category: Category; status: string }) => {
      const { error } = await (supabase as any).from("compliance_award_categories").update({ status, updated_at: new Date().toISOString() }).eq("id", category.id)
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not change the category"))
    },
    onSuccess: (_data, { category, status }) => {
      toast.success(`${category.name}: ${STATUS_LABEL[status] ?? status}`)
      return invalidate()
    },
    onError: (error: Error) => notifyError(error, "Could not change the category"),
  })

  const nomineeStatusMutation = useMutation({
    mutationFn: async ({ nominee, status }: { nominee: Nominee; status: string }) => {
      const { error } = await (supabase as any)
        .from("compliance_award_nominees")
        .update({ status, is_winner: status === "winner", updated_at: new Date().toISOString() })
        .eq("id", nominee.id)
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not update the nominee"))
    },
    onSuccess: (_data, { nominee, status }) => {
      toast.success(`${nominee.nominee?.full_name || nominee.nominee_name || "Nominee"}: ${STATUS_LABEL[status] ?? status}`)
      return invalidate()
    },
    onError: (error: Error) => notifyError(error, "Could not update the nominee"),
  })

  const toWallMutation = useMutation({
    mutationFn: async ({ nominee, category }: { nominee: Nominee; category: Category }) => {
      if (!nominee.nominee_user_id) throw new UserFacingError("Only an officer with an account can go on the wall")
      const { error } = await (supabase as any).from("compliance_recognitions").insert({
        officer_id: nominee.nominee_user_id,
        award_type: "excellence",
        title: category.name,
        citation: nominee.reason,
        nominee_id: nominee.id,
        visibility: "public",
      })
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not add the winner to the wall"))
    },
    onSuccess: () => {
      toast.success("Added to the recognition wall")
      void queryClient.invalidateQueries({ queryKey: complianceKeys.recognitions })
    },
    // Either way, refresh so an "On the wall" badge replaces the button
    // (also when it was already added, for example from another phone).
    onSettled: () => {
      void invalidate()
    },
    onError: (error: Error) => notifyError(error, "Could not add the winner to the wall"),
  })

  const data = awardsQuery.data
  const categories = data?.categories ?? []
  const onWall = useMemo(() => new Set(data?.onWall ?? []), [data?.onWall])
  const pendingCategoryId = categoryStatusMutation.isPending ? categoryStatusMutation.variables?.category.id : undefined
  const pendingNomineeId = nomineeStatusMutation.isPending ? nomineeStatusMutation.variables?.nominee.id : undefined

  const changeCategoryStatus = async (category: Category, status: string) => {
    if (status === category.status) return
    const ask = CONFIRM_CATEGORY_STATUS[status]
    if (ask) {
      const ok = await confirm({ title: ask.title, message: ask.message(category.name), confirmText: ask.confirmText })
      if (!ok) return
    }
    categoryStatusMutation.mutate({ category, status })
  }
  const nomineesByCategory = useMemo(() => {
    const map = new Map<string, Nominee[]>()
    for (const nominee of data?.nominees ?? []) {
      const list = map.get(nominee.category_id) ?? []
      list.push(nominee)
      map.set(nominee.category_id, list)
    }
    return map
  }, [data?.nominees])

  if (awardsQuery.isError && isNotProvisioned(awardsQuery.error)) return null
  // Officers outside Compliance only see announced winners; with none, the section stays out of the way.
  if (!canManage && !isUnitMember && !awardsQuery.isLoading && !awardsQuery.isError && categories.length === 0) return null

  return (
    <Section
      title="Formal awards"
      count={data ? categories.length : null}
      actions={canManage && Boolean(data?.projects.length) && <Button variant="outline" onClick={() => setCategoryDialog(true)}>New category</Button>}
    >
      {canManage && data && data.projects.length === 0 && (
        <p className="mb-3 px-2 text-caption text-muted-foreground nav:px-0">To add a category, first create an Awards initiative on the Initiatives tab.</p>
      )}

      <ListState
        query={awardsQuery}
        isEmpty={categories.length === 0}
        empty={<EmptyState title="No award categories yet" />}
        errorTitle="Could not load awards"
        skeleton={<div aria-hidden="true"><Skeleton className="h-28 w-full rounded-xl" /></div>}
      >
        <ul role="list" className="space-y-3">
          {categories.map((category) => {
            const nominees = nomineesByCategory.get(category.id) ?? []
            const changing = pendingCategoryId === category.id
            return (
              <li key={category.id} className="overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border p-3.5">
                  <div className="min-w-0 flex-[1_1_12rem]">
                    <h3 className="break-words text-title-sm">{category.name}</h3>
                    {category.description && <p className="mt-0.5 break-words text-caption text-muted-foreground">{category.description}</p>}
                  </div>
                  {canManage ? (
                    <Select
                      value={changing ? categoryStatusMutation.variables?.status ?? category.status : category.status}
                      onValueChange={(status) => void changeCategoryStatus(category, status)}
                      disabled={changing}
                    >
                      <SelectTrigger className="h-11 w-full min-[400px]:w-48" aria-label={`Status of ${category.name}`} aria-busy={changing}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {AWARD_CATEGORY_STATUSES.map((status) => <SelectItem key={status} value={status}>{STATUS_LABEL[status]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge variant="outline">{STATUS_LABEL[category.status] ?? category.status}</Badge>
                  )}
                </div>
                {nominees.length === 0 ? <p className="px-3.5 py-4 text-body text-muted-foreground">No nominees yet.</p> : (
                  <Rows className="rounded-none">
                    {nominees.map((nominee) => {
                      const name = nominee.nominee?.full_name || nominee.nominee_name || "Nominee"
                      const saving = pendingNomineeId === nominee.id
                      const canShow = canManage && nominee.is_winner && Boolean(nominee.nominee_user_id)
                      return (
                        <PanelRow key={nominee.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                          <div className="min-w-0 flex-[1_1_12rem]">
                            <p className="break-words text-row">{name}</p>
                            {nominee.reason && <p className="mt-0.5 break-words text-caption text-muted-foreground">{nominee.reason}</p>}
                          </div>
                          {canShow && (onWall.has(nominee.id)
                            ? <Badge variant="success">On the wall</Badge>
                            : <Button variant="outline" aria-label={`Add ${name} to the recognition wall`} disabled={toWallMutation.isPending} onClick={() => toWallMutation.mutate({ nominee, category })}>Add to wall</Button>)}
                          {canManage ? (
                            <Select
                              value={saving ? nomineeStatusMutation.variables?.status ?? nominee.status : nominee.status}
                              onValueChange={(status) => { if (status !== nominee.status) nomineeStatusMutation.mutate({ nominee, status }) }}
                              disabled={saving}
                            >
                              <SelectTrigger className="h-11 w-full min-[400px]:w-40" aria-label={`Status of ${name}`} aria-busy={saving}><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {NOMINEE_STATUSES.map((status) => <SelectItem key={status} value={status}>{STATUS_LABEL[status]}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Badge variant={nominee.is_winner ? "success" : "outline"}>{STATUS_LABEL[nominee.status] ?? nominee.status}</Badge>
                          )}
                        </PanelRow>
                      )
                    })}
                  </Rows>
                )}
                {canManage && (
                  <div className="border-t border-border p-3.5">
                    <Button variant="outline" aria-label={`Add nominee to ${category.name}`} onClick={() => setNomineeFor(category)}>Add nominee</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </ListState>

      {canManage && (
        <>
          <Dialog open={categoryDialog} dirty={formState === "changed"} onOpenChange={(open) => { if (formState !== "saving") setCategoryDialog(open) }}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>New award category</DialogTitle>
                <DialogDescription>For example, Best dressed officer of the year.</DialogDescription>
              </DialogHeader>
              {categoryDialog && <CategoryForm projects={data?.projects ?? []} onState={setFormState} onDone={() => { setCategoryDialog(false); void invalidate() }} />}
            </DialogContent>
          </Dialog>
          <Dialog open={Boolean(nomineeFor)} dirty={formState === "changed"} onOpenChange={(open) => { if (!open && formState !== "saving") setNomineeFor(null) }}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Add nominee</DialogTitle>
                <DialogDescription>{nomineeFor?.name}</DialogDescription>
              </DialogHeader>
              {nomineeFor && <NomineeForm category={nomineeFor} onState={setFormState} onDone={() => { setNomineeFor(null); void invalidate() }} />}
            </DialogContent>
          </Dialog>
        </>
      )}
    </Section>
  )
}

function CategoryForm({ projects, onState, onDone }: { projects: readonly AwardsProject[]; onState: (state: FormState) => void; onDone: () => void }) {
  const [form, setForm] = useState({ project_id: projects[0]?.id ?? "", name: "", description: "", status: "open" })
  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.project_id) throw new UserFacingError("Choose the Awards initiative")
      if (form.name.trim().length < 2) throw new UserFacingError("Name the category")
      const { error } = await (supabase as any).from("compliance_award_categories").insert({
        project_id: form.project_id,
        name: form.name.trim(),
        description: form.description.trim() || null,
        status: form.status,
      })
      if (error) {
        if (error.code === "23505") throw new UserFacingError("That initiative already has a category with this name")
        throw new UserFacingError(complianceWriteMessage(error, "Could not create the category"))
      }
    },
    onSuccess: () => { toast.success("Category created"); onDone() },
    onError: (error: Error) => notifyError(error, "Could not create the category"),
  })
  useFormState(mutation.isPending, Boolean(form.name.trim() || form.description.trim()), onState)
  const submit = (event: FormEvent) => { event.preventDefault(); mutation.mutate() }
  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <Field id="award-category-name" label="Name" required>
        {(control) => <Input {...control} required maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />}
      </Field>
      <Field id="award-category-project" label="Awards initiative">
        {(control) => (
          <Select value={form.project_id} onValueChange={(value) => setForm((current) => ({ ...current, project_id: value }))}>
            <SelectTrigger {...control}><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>{projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.title}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </Field>
      <Field id="award-category-description" label="Description">
        {(control) => <Textarea {...control} rows={2} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} />}
      </Field>
      <Field id="award-category-status" label="Status">
        {(control) => (
          <Select value={form.status} onValueChange={(value) => setForm((current) => ({ ...current, status: value }))}>
            <SelectTrigger {...control}><SelectValue /></SelectTrigger>
            <SelectContent>{AWARD_CATEGORY_STATUSES.map((status) => <SelectItem key={status} value={status}>{STATUS_LABEL[status]}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </Field>
      <DialogFooter>
        <DialogClose size="lg">Cancel</DialogClose>
        <Button type="submit" size="lg" pending={mutation.isPending}>Create category</Button>
      </DialogFooter>
    </form>
  )
}

function NomineeForm({ category, onState, onDone }: { category: Category; onState: (state: FormState) => void; onDone: () => void }) {
  const officersQuery = useActiveOfficers(true)
  const [form, setForm] = useState({ officer_id: "", other_name: "", reason: "" })
  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.officer_id && form.other_name.trim().length < 2) throw new UserFacingError("Choose an officer or type a name")
      const { error } = await (supabase as any).from("compliance_award_nominees").insert({
        category_id: category.id,
        nominee_user_id: form.officer_id || null,
        nominee_name: form.officer_id ? null : form.other_name.trim(),
        reason: form.reason.trim() || null,
      })
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not add the nominee"))
    },
    onSuccess: () => { toast.success("Nominee added"); onDone() },
    onError: (error: Error) => notifyError(error, "Could not add the nominee"),
  })
  useFormState(mutation.isPending, Boolean(form.officer_id || form.other_name.trim() || form.reason.trim()), onState)
  const submit = (event: FormEvent) => { event.preventDefault(); mutation.mutate() }
  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-caption font-semibold">Officer</legend>
        {officersQuery.isLoading ? (
          <div role="status" aria-label="Loading officers"><Skeleton className="h-40 rounded-lg" /></div>
        ) : officersQuery.isError ? (
          <PanelNotice role="alert" onRetry={() => { void officersQuery.refetch() }} retrying={officersQuery.isFetching}>The officers did not load. You can type a name instead.</PanelNotice>
        ) : (
          <OfficerPicker id="award-nominee" officers={officersQuery.data ?? []} value={form.officer_id} onChange={(officerId) => setForm((current) => ({ ...current, officer_id: current.officer_id === officerId ? "" : officerId }))} />
        )}
      </fieldset>
      {!form.officer_id && (
        <Field id="award-nominee-name" label="Or a name" hint="For someone without an account.">
          {(control) => <Input {...control} maxLength={120} value={form.other_name} onChange={(event) => setForm((current) => ({ ...current, other_name: event.target.value }))} />}
        </Field>
      )}
      <Field id="award-nominee-reason" label="Reason">
        {(control) => <Textarea {...control} rows={3} value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} />}
      </Field>
      <DialogFooter>
        <DialogClose size="lg">Cancel</DialogClose>
        <Button type="submit" size="lg" pending={mutation.isPending}>Add nominee</Button>
      </DialogFooter>
    </form>
  )
}
