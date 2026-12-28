"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Rows } from "@/components/route/PageParts"
import { PanelNotice, PanelRow, TickBox } from "@/components/units/panel-parts"
import { OfficerPicker } from "@/components/compliance/OfficerPicker"
import { complianceKeys, useActiveOfficers, useProgrammeOfficerIds } from "@/components/compliance/compliance-queries"
import {
  INSPECTION_ITEMS,
  INSPECTION_VALUES,
  OUTCOME_META,
  allPassChecklist,
  checklistProblem,
  complianceWriteMessage,
  formatScore,
  lagosToday,
  normalizeChecklist,
  orderOfficersForProgramme,
  scoreInspection,
  type InspectionChecklist,
  type InspectionItemKey,
  type InspectionRow,
  type InspectionValue,
} from "@/components/compliance/inspection-logic"

const supabase = createClient()

type Programme = { id: string; name: string }

type Draft = {
  program_id: string
  officer_id: string
  inspected_on: string
  checklist: InspectionChecklist
  notes: string
  follow_up_due: string
}

function draftFrom(row: InspectionRow | null, defaultProgramme: string): Draft {
  if (!row) {
    return { program_id: defaultProgramme, officer_id: "", inspected_on: lagosToday(), checklist: {}, notes: "", follow_up_due: "" }
  }
  return {
    program_id: row.program_id ?? "",
    officer_id: row.officer_id,
    inspected_on: row.inspected_on,
    checklist: normalizeChecklist(row.checklist),
    notes: row.notes ?? "",
    follow_up_due: row.follow_up_due ?? "",
  }
}

/** The chosen answer is filled; a fail is amber, so it stands out down the list. */
const VALUE_TONE: Record<InspectionValue, string> = {
  pass: "border-foreground bg-foreground text-card",
  fail: "border-warning-edge bg-warning-wash text-warning-text",
  na: "border-foreground bg-foreground text-card",
}
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

/**
 * New / edit inspection: programme → officer → TCNP.01.02 checklist rows
 * (pass / fail / n/a), notes, live score. The database recomputes the score
 * and outcome; this only previews them.
 */
export function InspectionDialog({
  open,
  onOpenChange,
  programs,
  editing,
  currentUserId,
  defaultProgramme = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  programs: readonly Programme[]
  editing: InspectionRow | null
  currentUserId: string | null | undefined
  defaultProgramme?: string
}) {
  // What the form below holds: closing asks when something would be lost, and waits for a save.
  const [formState, setFormState] = useState<InspectionFormState>("untouched")
  return (
    <Dialog open={open} dirty={formState === "changed"} onOpenChange={(next) => { if (formState !== "saving") onOpenChange(next) }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit inspection" : "New inspection"}</DialogTitle>
          <DialogDescription>Grooming and dress code, from SOP TCNP.01.02. The officer is told when something needs fixing.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from a fresh draft. */}
        {open && (
          <InspectionForm
            programs={programs}
            editing={editing}
            currentUserId={currentUserId}
            defaultProgramme={defaultProgramme}
            onState={setFormState}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

type InspectionFormState = "untouched" | "changed" | "saving"

function InspectionForm({
  programs,
  editing,
  currentUserId,
  defaultProgramme,
  onState,
  onDone,
}: {
  programs: readonly Programme[]
  editing: InspectionRow | null
  currentUserId: string | null | undefined
  defaultProgramme: string
  onState: (state: InspectionFormState) => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  /** Counts officers recorded without closing: a fresh picker (and an empty search) for each. */
  const [round, setRound] = useState(0)
  const [draft, setDraft] = useState<Draft>(() => draftFrom(editing, defaultProgramme))
  /** The form as it started, for this officer. */
  const [started, setStarted] = useState(draft)

  const officersQuery = useActiveOfficers(true)
  const { ids: onProgramme } = useProgrammeOfficerIds(draft.program_id || null)
  const [onlyProgramme, setOnlyProgramme] = useState(true)

  const pickable = useMemo(() => {
    // Nobody inspects themselves (the database refuses it too).
    const everyone = (officersQuery.data ?? []).filter((officer) => officer.id !== currentUserId)
    const ordered = orderOfficersForProgramme(everyone, onProgramme)
    if (draft.program_id && onlyProgramme && onProgramme.size > 0) {
      return ordered.filter((officer) => onProgramme.has(officer.id) || officer.id === draft.officer_id)
    }
    return ordered
  }, [officersQuery.data, currentUserId, onProgramme, draft.program_id, onlyProgramme, draft.officer_id])

  const result = scoreInspection(draft.checklist)
  const problem = checklistProblem(draft.checklist)
  const officerName = editing?.officer?.full_name ?? (officersQuery.data ?? []).find((officer) => officer.id === draft.officer_id)?.full_name

  const setValue = (key: InspectionItemKey, value: InspectionValue) =>
    setDraft((current) => ({ ...current, checklist: { ...current.checklist, [key]: value } }))

  const saveMutation = useMutation({
    // `next`: keep the form open for the next officer in the line.
    mutationFn: async (_next: boolean) => {
      if (!draft.officer_id) throw new UserFacingError("Choose the officer you inspected")
      if (problem) throw new UserFacingError(problem)
      if (draft.follow_up_due && draft.follow_up_due < draft.inspected_on) {
        throw new UserFacingError("The follow-up date cannot be before the inspection date")
      }
      const payload = {
        program_id: draft.program_id || null,
        inspected_on: draft.inspected_on || lagosToday(),
        checklist: draft.checklist,
        notes: draft.notes.trim() || null,
        follow_up_due: result.fails > 0 && draft.follow_up_due ? draft.follow_up_due : null,
      }
      const table = (supabase as any).from("compliance_inspections")
      const { error } = editing
        ? await table.update(payload).eq("id", editing.id)
        : await table.insert({ ...payload, officer_id: draft.officer_id })
      if (error) throw new UserFacingError(complianceWriteMessage(error, editing ? "Could not save the inspection" : "Could not record the inspection"))
    },
    onSuccess: (_data, another) => {
      toast.success(editing ? "Inspection updated" : another ? `${officerName || "Officer"} recorded. Choose the next officer.` : "Inspection recorded")
      queryClient.invalidateQueries({ queryKey: complianceKeys.inspections })
      if (!another) { onDone(); return }
      const next = { ...draftFrom(null, draft.program_id), inspected_on: draft.inspected_on }
      setDraft(next)
      setStarted(next)
      setRound((current) => current + 1)
      formRef.current?.scrollIntoView({ block: "start" })
    },
    onError: (error: Error) => notifyError(error, "Could not save the inspection"),
  })

  const state: InspectionFormState = saveMutation.isPending ? "saving" : differs(draft, started) ? "changed" : "untouched"
  useEffect(() => { onState(state) }, [state, onState])
  useEffect(() => () => onState("untouched"), [onState])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    saveMutation.mutate(false)
  }

  const groups = ["Grooming", "Dress code"] as const

  const blocked = Boolean(problem) || !draft.officer_id
  const outcome = result.outcome ? OUTCOME_META[result.outcome] : null

  return (
    <form ref={formRef} onSubmit={submit} className="mt-4 scroll-mt-20 space-y-5">
      <div className="grid gap-4 min-[400px]:grid-cols-2">
        <Field id="inspection-programme" label="Programme">
          {(control) => (
            <Select
              value={draft.program_id || "none"}
              onValueChange={(value) => setDraft((current) => ({ ...current, program_id: value === "none" ? "" : value }))}
            >
              <SelectTrigger {...control}><SelectValue placeholder="No programme" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No programme</SelectItem>
                {programs.map((programme) => <SelectItem key={programme.id} value={programme.id}>{programme.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field id="inspection-date" label="Date">
          {(control) => <Input {...control} type="date" value={draft.inspected_on} max={lagosToday()} onChange={(event) => setDraft((current) => ({ ...current, inspected_on: event.target.value }))} />}
        </Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-title-sm">Officer</legend>
        {editing ? (
          <p className="rounded-lg bg-muted px-3.5 py-3 text-row">{officerName || "Officer"}</p>
        ) : officersQuery.isError ? (
          <PanelNotice role="alert" onRetry={() => { void officersQuery.refetch() }} retrying={officersQuery.isFetching}>The officers did not load.</PanelNotice>
        ) : officersQuery.isLoading ? (
          <div role="status" aria-label="Loading officers"><Skeleton className="h-40 rounded-lg" /></div>
        ) : (
          <>
            {draft.program_id && onProgramme.size === 0 && (
              <p className="text-caption text-muted-foreground">No officer is active on this programme yet, so everyone is listed.</p>
            )}
            {draft.program_id && onProgramme.size > 0 && (
              <button type="button" role="checkbox" aria-checked={onlyProgramme} onClick={() => setOnlyProgramme((current) => !current)} className="flex min-h-11 w-full items-center gap-3 text-left text-body font-semibold">
                <TickBox ticked={onlyProgramme} />
                Only officers on this programme
              </button>
            )}
            <OfficerPicker
              key={round}
              id="inspection-officer"
              officers={pickable}
              value={draft.officer_id}
              onChange={(officerId) => setDraft((current) => ({ ...current, officer_id: officerId }))}
              onProgramme={onProgramme}
            />
          </>
        )}
      </fieldset>

      {groups.map((group, groupIndex) => (
        <section key={group} aria-labelledby={`inspection-group-${groupIndex}`}>
          <div className="mb-2 flex min-h-11 items-center justify-between gap-2">
            <h3 id={`inspection-group-${groupIndex}`} className="text-title-sm">{group}</h3>
            {groupIndex === 0 && (
              <Button type="button" variant="outline" onClick={() => setDraft((current) => ({ ...current, checklist: { ...allPassChecklist(), ...current.checklist } }))}>Pass the rest</Button>
            )}
          </div>
          <Rows className="rounded-lg bg-muted [--sf:var(--muted)]">
            {INSPECTION_ITEMS.filter((item) => item.group === group).map((item) => (
              <PanelRow key={item.key} className="py-3">
                <p id={`inspection-item-${item.key}`} className="text-row">{item.label}</p>
                <p className="text-caption text-muted-foreground">{item.hint}</p>
                <div role="radiogroup" aria-labelledby={`inspection-item-${item.key}`} className="mt-2 grid grid-cols-3 gap-1.5">
                  {INSPECTION_VALUES.map((option) => {
                    const selected = draft.checklist[item.key] === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${item.label}: ${option.label}`}
                        onClick={() => setValue(item.key, option.value)}
                        className={cn(
                          "min-h-11 rounded-md border-[1.5px] text-body font-semibold",
                          selected ? VALUE_TONE[option.value] : "border-input bg-card hover:bg-muted active:bg-muted",
                        )}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              </PanelRow>
            ))}
          </Rows>
        </section>
      ))}

      {result.fails > 0 && (
        <Field id="inspection-follow-up" label="Re-check by">
          {(control) => <Input {...control} type="date" min={draft.inspected_on} value={draft.follow_up_due} onChange={(event) => setDraft((current) => ({ ...current, follow_up_due: event.target.value }))} />}
        </Field>
      )}
      <Field id="inspection-notes" label="Notes">
        {(control) => <Textarea {...control} rows={3} maxLength={2000} value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="What to fix, and how" />}
      </Field>

      {/* Stays in view down the checklist: the score so far, what is still missing, and the save. */}
      {/* It sits over the dialog's own bottom padding, so nothing shows under it; the margin has to win over the form's spacing. */}
      <div className="sticky -bottom-4 z-[1] -mx-4 !-mb-4 border-t border-border bg-card px-4 py-3 max-sm:-bottom-[calc(1rem+var(--safe-bottom))] max-sm:!-mb-[calc(1rem+var(--safe-bottom))] max-sm:pb-[calc(0.75rem+var(--safe-bottom))] sm:-bottom-6 sm:-mx-6 sm:!-mb-6 sm:px-6">
        <div className="flex items-center gap-3" aria-live="polite">
          <p className="text-title-lg tabular-nums">{formatScore(result.score)}</p>
          <p className="min-w-0 flex-1 text-caption text-muted-foreground">
            {!draft.officer_id ? "Choose the officer. " : ""}{problem ?? `${result.fails} to fix`}
          </p>
          {outcome && <Badge variant={outcome.badge}>{outcome.label}</Badge>}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2 [&>*]:flex-[1_1_8rem]">
          {editing
            ? <DialogClose size="lg">Cancel</DialogClose>
            : <Button type="button" variant="outline" size="lg" disabled={saveMutation.isPending || blocked} onClick={() => saveMutation.mutate(true)}>Record and next officer</Button>}
          <Button type="submit" size="lg" disabled={blocked} pending={saveMutation.isPending}>{editing ? "Save" : "Record"}</Button>
        </div>
      </div>
    </form>
  )
}
