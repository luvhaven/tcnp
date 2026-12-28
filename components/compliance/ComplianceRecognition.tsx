"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { format, isValid, parseISO } from "date-fns"
import { MoreHorizontal } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Rows, Section, Segmented } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { OfficerPicker } from "@/components/compliance/OfficerPicker"
import ComplianceAwards from "@/components/compliance/ComplianceAwards"
import { complianceKeys, useActiveOfficers } from "@/components/compliance/compliance-queries"
import {
  AWARD_TYPES,
  awardTypeLabel,
  complianceWriteMessage,
  recognitionTitleProblem,
  isNotProvisioned,
  lagosToday,
  type AwardType,
} from "@/components/compliance/inspection-logic"

const supabase = createClient()

type Programme = { id: string; name: string }
type RecognitionRow = {
  id: string
  officer_id: string
  program_id: string | null
  award_type: AwardType
  title: string
  citation: string | null
  awarded_on: string
  awarded_by: string | null
  visibility: "public" | "private"
  created_at: string
  officer?: { full_name: string | null; photo_url: string | null } | null
  programs?: { name: string } | null
}

function formatDay(value: string) {
  const date = parseISO(value)
  return isValid(date) ? format(date, "d MMM yyyy") : value
}

function initials(name: string | null | undefined) {
  return (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?"
}

/**
 * Recognition wall (public awards for every active officer; private ones only
 * for the officer, coordinators and admin/Command, as RLS decides), the
 * "Give recognition" dialog for Compliance coordinators, and the formal award
 * categories below it.
 */
export default function ComplianceRecognition({
  canRecognise,
  canManageAwards,
  isUnitMember,
  currentUserId,
  programs,
}: {
  canRecognise: boolean
  canManageAwards: boolean
  isUnitMember: boolean
  currentUserId: string | null | undefined
  programs: readonly Programme[]
}) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [scope, setScope] = useState<"all" | "mine">("all")
  const [dialogOpen, setDialogOpen] = useState(false)
  const [formState, setFormState] = useState<RecognitionFormState>("untouched")

  const wallQuery = useQuery({
    queryKey: complianceKeys.recognitions,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("compliance_recognitions")
        .select("*, officer:users!compliance_recognitions_officer_id_fkey(full_name, photo_url), programs(name)")
        .order("awarded_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(120)
      if (error) throw error
      return (data ?? []) as RecognitionRow[]
    },
  })

  const rows = useMemo(() => wallQuery.data ?? [], [wallQuery.data])
  const visible = scope === "mine" ? rows.filter((row) => row.officer_id === currentUserId) : rows

  const visibilityMutation = useMutation({
    mutationFn: async (row: RecognitionRow) => {
      const next = row.visibility === "public" ? "private" : "public"
      const { error } = await (supabase as any).from("compliance_recognitions").update({ visibility: next }).eq("id", row.id)
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not change who sees this"))
      return next
    },
    onSuccess: (next) => {
      toast.success(next === "public" ? "Now on the wall for everyone" : "Now private")
      queryClient.invalidateQueries({ queryKey: complianceKeys.recognitions })
    },
    onError: (error: Error) => notifyError(error, "Could not change who sees this"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (row: RecognitionRow) => {
      const { error } = await (supabase as any).from("compliance_recognitions").delete().eq("id", row.id)
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not remove the recognition"))
    },
    onSuccess: () => {
      toast.success("Recognition removed")
      queryClient.invalidateQueries({ queryKey: complianceKeys.recognitions })
    },
    onError: (error: Error) => notifyError(error, "Could not remove the recognition"),
  })

  const notReady = wallQuery.isError && isNotProvisioned(wallQuery.error)

  return (
    <div className="space-y-6">
      <Section
        title="Recognition wall"
        count={wallQuery.data ? rows.length : null}
        actions={canRecognise && !notReady && <Button variant="dark" onClick={() => setDialogOpen(true)}>Recognise an officer</Button>}
      >
        {notReady ? (
          <EmptyState title="Recognitions are being set up" description="The wall will show here once the Compliance update is live." />
        ) : (
          <ListState
            query={wallQuery}
            isEmpty={rows.length === 0}
            empty={<EmptyState title="No recognitions yet" description="Officers recognised for grooming and conduct show here." />}
            errorTitle="Could not load recognitions"
          >
            <Segmented
              label="Show recognitions"
              value={scope}
              onChange={setScope}
              options={[{ value: "all", label: "Everyone" }, { value: "mine", label: "Mine" }]}
              className="mb-3 max-sm:flex"
            />
            {visible.length === 0 ? <EmptyState title="No recognitions for you yet" /> : (
              <Rows aria-label="Recognition wall">
                {visible.map((row) => {
                  const isMine = row.officer_id === currentUserId
                  const award = awardTypeLabel(row.award_type)
                  return (
                    <PanelRow key={row.id} className="flex items-start gap-3 py-3">
                      <Avatar className="h-12 w-12">
                        {row.officer?.photo_url ? <AvatarImage src={row.officer.photo_url} /> : <AvatarFallback aria-hidden="true">{initials(row.officer?.full_name)}</AvatarFallback>}
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="min-w-0 break-words text-row">{row.officer?.full_name || "Officer"}{isMine && <span className="font-normal text-muted-foreground"> (you)</span>}</h3>
                          {row.visibility === "private" && <Badge variant="outline">Private</Badge>}
                        </div>
                        <p className="mt-0.5 break-words text-body font-semibold">{row.title}</p>
                        <p className="mt-0.5 break-words text-caption text-muted-foreground">
                          {row.title !== award && `${award}, `}<time dateTime={row.awarded_on}>{formatDay(row.awarded_on)}</time>{row.programs?.name ? `, ${row.programs.name}` : ""}
                        </p>
                        {row.citation && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{row.citation}</p>}
                      </div>
                      {canRecognise && !isMine && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="-mr-2 -mt-1.5 shrink-0" aria-label={`More for ${row.title}, ${row.officer?.full_name || "officer"}`}><MoreHorizontal aria-hidden="true" /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem disabled={visibilityMutation.isPending} onSelect={() => visibilityMutation.mutate(row)}>
                              {row.visibility === "public" ? "Make private" : "Show on the wall"}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-destructive-text focus:text-destructive-text"
                              onSelect={async () => {
                                const ok = await confirm({ title: "Remove recognition?", message: `"${row.title}" for ${row.officer?.full_name || "this officer"} will be removed.`, confirmText: "Remove", variant: "destructive" })
                                if (ok) deleteMutation.mutate(row)
                              }}
                            >
                              Remove recognition
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </PanelRow>
                  )
                })}
              </Rows>
            )}
          </ListState>
        )}
      </Section>

      <ComplianceAwards canManage={canManageAwards} isUnitMember={isUnitMember} />

      {canRecognise && (
        <Dialog open={dialogOpen} dirty={formState === "changed"} onOpenChange={(open) => { if (formState !== "saving") setDialogOpen(open) }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Recognise an officer</DialogTitle>
              <DialogDescription>The officer is told.</DialogDescription>
            </DialogHeader>
            {dialogOpen && (
              <RecognitionForm programs={programs} currentUserId={currentUserId} onState={setFormState} onDone={() => setDialogOpen(false)} />
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

type RecognitionFormState = "untouched" | "changed" | "saving"

function RecognitionForm({
  programs,
  currentUserId,
  onState,
  onDone,
}: {
  programs: readonly Programme[]
  currentUserId: string | null | undefined
  onState: (state: RecognitionFormState) => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const officersQuery = useActiveOfficers(true)
  const officers = useMemo(() => (officersQuery.data ?? []).filter((officer) => officer.id !== currentUserId), [officersQuery.data, currentUserId])
  const [form, setForm] = useState({
    officer_id: "",
    award_type: "best_dressed" as AwardType,
    title: "",
    citation: "",
    program_id: "",
    awarded_on: lagosToday(),
    isPublic: true,
  })
  const [started] = useState(form)

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form.officer_id) throw new UserFacingError("Choose the officer")
      const problem = recognitionTitleProblem(form.title)
      if (problem) throw new UserFacingError(problem)
      const title = form.title.trim() || awardTypeLabel(form.award_type)
      const { error } = await (supabase as any).from("compliance_recognitions").insert({
        officer_id: form.officer_id,
        award_type: form.award_type,
        title,
        citation: form.citation.trim() || null,
        program_id: form.program_id || null,
        awarded_on: form.awarded_on || lagosToday(),
        visibility: form.isPublic ? "public" : "private",
      })
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not save the recognition"))
    },
    onSuccess: () => {
      toast.success("Recognition saved")
      queryClient.invalidateQueries({ queryKey: complianceKeys.recognitions })
      onDone()
    },
    onError: (error: Error) => notifyError(error, "Could not save the recognition"),
  })

  const titleProblem = recognitionTitleProblem(form.title)
  const state: RecognitionFormState = saveMutation.isPending ? "saving" : JSON.stringify(form) !== JSON.stringify(started) ? "changed" : "untouched"
  useEffect(() => { onState(state) }, [state, onState])
  useEffect(() => () => onState("untouched"), [onState])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (titleProblem) return
    saveMutation.mutate()
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-caption font-semibold">Officer</legend>
        {officersQuery.isError ? (
          <PanelNotice role="alert" onRetry={() => { void officersQuery.refetch() }} retrying={officersQuery.isFetching}>The officers did not load.</PanelNotice>
        ) : officersQuery.isLoading ? (
          <div role="status" aria-label="Loading officers"><Skeleton className="h-40 rounded-lg" /></div>
        ) : (
          <OfficerPicker id="recognition-officer" officers={officers} value={form.officer_id} onChange={(officerId) => setForm((current) => ({ ...current, officer_id: officerId }))} />
        )}
      </fieldset>
      <div className="grid gap-4 min-[400px]:grid-cols-2">
        <Field id="recognition-type" label="Award">
          {(control) => (
            <Select value={form.award_type} onValueChange={(value) => setForm((current) => ({ ...current, award_type: value as AwardType }))}>
              <SelectTrigger {...control}><SelectValue /></SelectTrigger>
              <SelectContent>
                {AWARD_TYPES.map((type) => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field id="recognition-date" label="Date">
          {(control) => <Input {...control} type="date" value={form.awarded_on} onChange={(event) => setForm((current) => ({ ...current, awarded_on: event.target.value }))} />}
        </Field>
      </div>
      <Field id="recognition-title" label="Title" hint="Leave it blank to use the award name." error={titleProblem ?? undefined}>
        {(control) => <Input {...control} maxLength={120} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder={awardTypeLabel(form.award_type)} />}
      </Field>
      <Field id="recognition-citation" label="What did they do well?">
        {(control) => <Textarea {...control} rows={3} maxLength={1000} value={form.citation} onChange={(event) => setForm((current) => ({ ...current, citation: event.target.value }))} />}
      </Field>
      <Field id="recognition-programme" label="Programme">
        {(control) => (
          <Select value={form.program_id || "none"} onValueChange={(value) => setForm((current) => ({ ...current, program_id: value === "none" ? "" : value }))}>
            <SelectTrigger {...control}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No programme</SelectItem>
              {programs.map((programme) => <SelectItem key={programme.id} value={programme.id}>{programme.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </Field>
      <label htmlFor="recognition-public" className="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-muted px-3.5 py-2.5">
        <span className="min-w-0">
          <span className="block text-row">Show on the wall</span>
          <span className="block text-caption text-muted-foreground">Off: only the officer, Compliance leads and Command see it.</span>
        </span>
        <Switch id="recognition-public" checked={form.isPublic} onCheckedChange={(checked) => setForm((current) => ({ ...current, isPublic: checked }))} />
      </label>
      <DialogFooter>
        <DialogClose size="lg">Cancel</DialogClose>
        <Button type="submit" size="lg" disabled={!form.officer_id || Boolean(titleProblem)} pending={saveMutation.isPending}>Recognise</Button>
      </DialogFooter>
    </form>
  )
}
