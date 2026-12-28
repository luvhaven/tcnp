"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ChevronRight, Download } from "lucide-react"
import { toast } from "sonner"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import DenCopySetup from "@/components/den/DenCopySetup"
import { formatMoney, parseAmount } from "@/lib/den-inventory"
import { Choice, Notice, Pair } from "@/components/nests/parts"
import { Fact, Facts, Row, Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import type { DenTab } from "@/lib/den"
import { DEN_PLAN_KEY, DEN_PLAN_STATUS_LABEL, budgetStatus, denPlanStatusOptions, readinessChecks, readinessScore, type DenPlanStatus, type DenProgrammeSummary } from "@/lib/den-plan"
import { friendlyErrorMessage, notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  /** Head, sub-lead or platform admin: may open and edit the plan. */
  canCoordinate: boolean
  /** Head or platform admin: may archive it. */
  canArchive: boolean
  currentUserId: string | null
  onNavigate: (tab: DenTab) => void
}

/**
 * The Den's plan for one programme: how ready the Den is and exactly what is
 * still missing. Every line of the score is a real record elsewhere on the
 * page, so the way to raise it is to do the work, not to tick a box.
 */
export default function DenPlan({ selectedProgram, programName, canCoordinate, canArchive, currentUserId, onNavigate }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const scoped = selectedProgram !== "all"

  const summary = useQuery({
    queryKey: [...DEN_PLAN_KEY, selectedProgram],
    enabled: scoped,
    // The score is built from records edited in the other tabs, so it is
    // re-read every time this tab is opened.
    refetchOnMount: "always",
    queryFn: async () => {
      const { data, error } = await db.rpc("den_programme_summary", { target_program: selectedProgram })
      if (error) throw error
      if (!data) throw new UserFacingError("You do not have access to this programme's Den plan.")
      return data as DenProgrammeSummary
    },
  })

  const plan = summary.data?.plan ?? null
  // Form state follows the saved plan until the user starts typing. From then on
  // their text stays, even if a colleague saves the plan underneath it.
  const [draft, setDraft] = useState<{ programme: string; basedOn: string; status: DenPlanStatus; expected: string; budget: string; notes: string } | null>(null)
  const [printing, setPrinting] = useState(false)
  const planStamp = plan?.updated_at ?? "none"
  const dirty = draft?.programme === selectedProgram
  const changedByOthers = dirty && draft.basedOn !== planStamp
  const form = dirty
    ? draft
    : { programme: selectedProgram, basedOn: planStamp, status: plan?.status ?? "planning", expected: plan?.expected_guests?.toString() ?? "", budget: plan?.budget != null ? String(Number(plan.budget)) : "", notes: plan?.service_notes ?? "" }

  const savePlan = useMutation({
    mutationFn: async () => {
      const expected = form.expected.trim() === "" ? null : Math.max(0, parseInt(form.expected, 10) || 0)
      const budget = form.budget.trim() === "" ? null : parseAmount(form.budget, { allowZero: true })
      if (form.budget.trim() !== "" && budget == null) throw new UserFacingError("The budget must be an amount in naira, such as 250000.")
      const values = {
        status: form.status, expected_guests: expected, service_notes: form.notes.trim() || null, updated_by: currentUserId,
        // Only sent once the plan has the column, so saving still works on an older database.
        ...(plan && "budget" in plan ? { budget } : {}),
      }
      if (plan) {
        const { data, error } = await db.from("den_operations").update(values).eq("id", plan.id).select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this Den plan.")
      } else {
        const { error } = await db.from("den_operations").insert([{ ...values, program_id: selectedProgram, created_by: currentUserId }])
        if (error) throw error
      }
      return Boolean(plan)
    },
    onSuccess: (existed) => {
      queryClient.invalidateQueries({ queryKey: DEN_PLAN_KEY })
      setDraft(null)
      toast.success(existed ? "Den plan saved" : `Den plan opened for ${programName ?? "this programme"}`)
    },
    onError: (error) => notifyError(error, "Could not save the Den plan"),
  })

  if (!scoped) {
    return <ChooseProgramme className="rounded-xl bg-card" description="Each programme has its own Den plan and readiness score." />
  }
  // Only when there is no plan to show: a refresh that fails must not take away the form being filled in.
  if (!summary.data) {
    return (
      <ListState
        query={summary}
        isEmpty={false}
        empty={null}
        errorTitle={friendlyErrorMessage(summary.error, "Could not load the Den plan")}
        skeleton={
          <div className="space-y-4" aria-hidden="true">
            <Skeleton className="h-8 w-56 max-w-full" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        }
      >{null}</ListState>
    )
  }

  const checks = readinessChecks(summary.data)
  const score = readinessScore(checks)
  const toDo = checks.filter(check => check.progress < 1)
  const inPlace = checks.filter(check => check.progress >= 1)
  const budgetState = budgetStatus(plan?.budget, summary.data.spend)
  const hasBudgetColumn = Boolean(plan && "budget" in plan)

  const runSheet = async () => {
    setPrinting(true)
    try {
      const { downloadRunSheet } = await import("@/lib/den-run-sheet")
      await downloadRunSheet(db, selectedProgram, programName ?? "Programme")
    } catch (error) {
      notifyError(error, "Could not create the run sheet")
    } finally {
      setPrinting(false)
    }
  }

  const checkRows = (list: typeof checks) => (
    <Rows>
      {list.map(check => (
        <Row
          key={check.key}
          title={check.label}
          detail={check.detail}
          leading={check.progress >= 1 ? <Check className="h-5 w-5 shrink-0 text-success-text" strokeWidth={3} aria-hidden="true" /> : undefined}
          onOpen={() => onNavigate(check.tab)}
          trailing={<ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
        />
      ))}
    </Rows>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-2 nav:px-0">
        <p className="min-w-0">
          <span className="block text-title-lg font-extrabold tabular-nums">{score}% ready</span>
          <span className="block text-body text-muted-foreground">
            {toDo.length === 0 ? "Everything the Den needs is in place." : `${toDo.length} of ${checks.length} still to do.`}
            {plan && ` ${DEN_PLAN_STATUS_LABEL[plan.status]}.`}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          {canCoordinate && <DenCopySetup targetProgram={selectedProgram} targetName={programName} />}
          <Button type="button" variant="outline" pending={printing} onClick={runSheet}>
            {!printing && <Download aria-hidden="true" />}Run sheet
          </Button>
        </div>
      </div>

      {toDo.length > 0 && <Section title="Still to do" count={toDo.length}>{checkRows(toDo)}</Section>}

      <Section title="Who it is for">
        <Rows>
          <Row
            title={`${summary.data.guests} ${summary.data.guests === 1 ? "guest" : "guests"}`}
            detail={summary.data.entourage > 0 ? `And ${summary.data.entourage} in their entourage` : "Ministers and special guests"}
            onOpen={() => onNavigate("guests")}
            trailing={<ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
          />
          <Row
            title={`${summary.data.team_on_programme} Den ${summary.data.team_on_programme === 1 ? "officer" : "officers"}`}
            detail={summary.data.pending_additions > 0 ? `${summary.data.pending_additions} awaiting approval` : `${summary.data.floor_access} with floor access`}
            onOpen={() => onNavigate("team")}
            trailing={<ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
          />
        </Rows>
      </Section>

      <Section title={plan ? "Plan details" : "Open the Den plan"}>
        {!plan && !canCoordinate ? (
          <EmptyState className="rounded-xl bg-card" title="No Den plan for this programme yet" description="The head of November (Den) or a Sub-Team Lead opens it." />
        ) : (
          <Card className="p-3.5 sm:p-5">
            <form
              className="space-y-4"
              onSubmit={(event) => { event.preventDefault(); if (canCoordinate && !savePlan.isPending) savePlan.mutate() }}
            >
              {!plan && <p className="text-body text-muted-foreground">Opening the plan starts the Den&apos;s preparation for this programme.</p>}
              <Pair>
                <Choice
                  id="den-plan-status" label="Stage" value={form.status} disabled={!canCoordinate}
                  onChange={(value) => setDraft({ ...form, status: value as DenPlanStatus })}
                  options={denPlanStatusOptions(canArchive, plan?.status).filter(status => status !== "archived" || canArchive || status === form.status).map(status => ({ value: status, label: DEN_PLAN_STATUS_LABEL[status] }))}
                />
                <Field label="Guests expected in the Den" id="den-plan-expected">
                  {control => (
                    <Input
                      {...control} type="number" min="0" inputMode="numeric"
                      placeholder={`${summary.data!.guests + summary.data!.entourage} from guest profiles`}
                      value={form.expected} disabled={!canCoordinate}
                      onChange={(event) => setDraft({ ...form, expected: event.target.value })}
                    />
                  )}
                </Field>
              </Pair>
              {hasBudgetColumn && (
                <Pair>
                  <Field label="Budget (NGN)" id="den-plan-budget">
                    {control => <Input {...control} inputMode="decimal" placeholder="1500000" value={form.budget} disabled={!canCoordinate} onChange={(event) => setDraft({ ...form, budget: event.target.value })} />}
                  </Field>
                  <Facts className="self-end">
                    <Fact name="Spent with vendors">
                      <span className="tabular-nums">{formatMoney(summary.data.spend ?? 0)}</span>
                      {budgetState.used != null && (
                        <span className={budgetState.state === "over" || budgetState.state === "near" ? "block text-caption text-warning-text" : "block text-caption font-normal text-muted-foreground"}>
                          {budgetState.used}% of the budget{budgetState.state === "over" && ", over budget"}
                        </span>
                      )}
                    </Fact>
                  </Facts>
                </Pair>
              )}
              <Field label="Service notes" id="den-plan-notes">
                {control => (
                  <Textarea
                    {...control} rows={4} maxLength={4000}
                    placeholder="Service times, set-up, who covers what."
                    value={form.notes} disabled={!canCoordinate}
                    onChange={(event) => setDraft({ ...form, notes: event.target.value })}
                  />
                )}
              </Field>
              {changedByOthers && <Notice>Someone else saved this plan while you were typing. Your text is kept here: saving it replaces theirs, and discarding it shows theirs.</Notice>}
              {canCoordinate && (
                <div className="flex flex-wrap justify-end gap-2">
                  {dirty && <Button type="button" variant="outline" onClick={() => setDraft(null)}>Discard changes</Button>}
                  <Button type="submit" pending={savePlan.isPending} disabled={Boolean(plan) && !dirty}>
                    {plan ? "Save plan" : "Open Den plan"}
                  </Button>
                </div>
              )}
            </form>
          </Card>
        )}
      </Section>

      {inPlace.length > 0 && <Section title="In place" count={inPlace.length}>{checkRows(inPlace)}</Section>}
    </div>
  )
}
