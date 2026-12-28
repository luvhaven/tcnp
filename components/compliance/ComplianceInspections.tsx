"use client"

import { memo, useCallback, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { format, isValid, parseISO } from "date-fns"
import { MoreHorizontal } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Rows, SearchField, Section } from "@/components/route/PageParts"
import { PanelRow, WarningText } from "@/components/units/panel-parts"
import { InspectionDialog } from "@/components/compliance/InspectionDialog"
import { INSPECTION_SELECT, complianceKeys, useMyInspections } from "@/components/compliance/compliance-queries"
import { runningProgrammeId } from "@/components/compliance/post-logic"
import {
  DEFAULT_INSPECTION_FILTERS,
  OUTCOME_META,
  complianceWriteMessage,
  failedItemLabels,
  filterInspections,
  formatScore,
  isNotProvisioned,
  summarizeInspections,
  type InspectionFilters,
  type InspectionRow,
} from "@/components/compliance/inspection-logic"

const supabase = createClient()

type Programme = { id: string; name: string; status?: string | null }

function formatDay(value: string | null) {
  if (!value) return ""
  const date = parseISO(value)
  return isValid(date) ? format(date, "EEE d MMM yyyy") : value
}

const LIST_SKELETON = (
  <div className="space-y-2" aria-hidden="true">
    <Skeleton className="h-20 w-full rounded-xl" /><Skeleton className="h-20 w-full rounded-xl" />
  </div>
)
/** An officer's own checks shown before "Show all". Those waiting for an answer always show. */
const MINE_SHOWN = 3

function NotReady() {
  return <EmptyState title="Inspections are being set up" description="Grooming inspections will show here once the Compliance update is live." />
}

/** One check: the score, whose or which day it is, what to fix. `children` stands under it. */
function InspectionItem({ row, title, detail, menu, children }: { row: InspectionRow; title: React.ReactNode; detail?: React.ReactNode; menu?: React.ReactNode; children?: React.ReactNode }) {
  const failed = failedItemLabels(row.checklist)
  const outcome = OUTCOME_META[row.outcome] ?? OUTCOME_META.non_compliant
  return (
    <PanelRow className="flex items-start gap-3 py-3">
      <span className="min-w-[3.25rem] shrink-0 text-title tabular-nums">{formatScore(row.score)}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="min-w-0 break-words text-row">{title}</h3>
          <Badge variant={outcome.badge}>{outcome.label}</Badge>
        </div>
        {detail && <p className="mt-0.5 break-words text-caption text-muted-foreground">{detail}</p>}
        <p className="mt-0.5 break-words text-caption text-muted-foreground">
          {[row.inspector?.full_name && `By ${row.inspector.full_name}`, row.programs?.name].filter(Boolean).join(", ")}
        </p>
        {failed.length > 0 && <WarningText className="mt-1">{`To fix: ${failed.join(", ")}`}</WarningText>}
        {row.follow_up_due && <p className="mt-0.5 text-caption font-semibold">Re-check by {formatDay(row.follow_up_due)}</p>}
        {row.notes && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{row.notes}</p>}
        {children}
      </div>
      {menu}
    </PanelRow>
  )
}

/** One check in the inspectors' list. There can be 300, so a row is drawn again only when it changes, not at each letter of the search. */
const TeamInspection = memo(function TeamInspection({ row, own, onEdit, onDelete }: {
  row: InspectionRow
  /** The inspector's own check: only somebody else may change it. */
  own: boolean
  onEdit: (row: InspectionRow) => void
  onDelete: (row: InspectionRow) => void
}) {
  const name = row.officer?.full_name || "Officer"
  return (
    <InspectionItem
      row={row}
      title={name}
      detail={<time dateTime={row.inspected_on}>{formatDay(row.inspected_on)}</time>}
      menu={!own && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="-mr-2 -mt-1.5 shrink-0" aria-label={`More for ${name}'s inspection`}><MoreHorizontal aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onEdit(row)}>Edit inspection</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" onSelect={() => { onDelete(row) }}>Delete inspection</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    >
      <p className="mt-1 break-words text-caption text-muted-foreground">
        {row.acknowledged_at
          ? `Acknowledged ${format(new Date(row.acknowledged_at), "d MMM, HH:mm")}${row.officer_comment ? `: “${row.officer_comment}”` : ""}`
          : row.outcome === "compliant" ? "Nothing to acknowledge" : "Not acknowledged yet"}
      </p>
    </InspectionItem>
  )
})

/**
 * The Inspections tab. Every officer gets "My compliance" (their own
 * inspections, with Acknowledge). Inspectors (Compliance head / sub-leads,
 * admin and Command) also get the full list, filters and the dialog.
 */
export default function ComplianceInspections({
  canInspect,
  currentUserId,
  userStatus = "loading",
  onRetryUser,
  programs,
}: {
  canInspect: boolean
  currentUserId: string | null | undefined
  /** State of the signed-in profile lookup; until it is ready "My compliance" shows a skeleton, not "No inspections". */
  userStatus?: "loading" | "error" | "ready"
  onRetryUser?: () => void
  programs: readonly Programme[]
}) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<InspectionRow | null>(null)
  const [filters, setFilters] = useState<InspectionFilters>(DEFAULT_INSPECTION_FILTERS)
  const [acknowledging, setAcknowledging] = useState<InspectionRow | null>(null)
  const [ackNote, setAckNote] = useState("")
  const [showAllMine, setShowAllMine] = useState(false)

  const mineQuery = useMyInspections(currentUserId)

  const allQuery = useQuery({
    queryKey: [...complianceKeys.inspections, "all"],
    enabled: canInspect,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("compliance_inspections")
        .select(INSPECTION_SELECT)
        .order("inspected_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(300)
      if (error) throw error
      return (data ?? []) as InspectionRow[]
    },
  })

  const mine = mineQuery.data ?? []
  const waiting = (row: InspectionRow) => !row.acknowledged_at && row.outcome !== "compliant"
  const mineShown = showAllMine ? mine : mine.filter((row, index) => index < MINE_SHOWN || waiting(row))
  const all = useMemo(() => allQuery.data ?? [], [allQuery.data])
  const visible = useMemo(() => filterInspections(all, filters), [all, filters])
  const mySummary = summarizeInspections(mine)
  const teamSummary = summarizeInspections(visible)

  const acknowledgeMutation = useMutation({
    mutationFn: async ({ row, note }: { row: InspectionRow; note: string }) => {
      const { error } = await (supabase as any).rpc("compliance_acknowledge_inspection", {
        target_inspection: row.id,
        note: note.trim() || null,
      })
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not acknowledge the inspection"))
    },
    onSuccess: () => {
      toast.success("Acknowledged")
      setAcknowledging(null)
      setAckNote("")
      queryClient.invalidateQueries({ queryKey: complianceKeys.inspections })
    },
    onError: (error: Error) => notifyError(error, "Could not acknowledge the inspection"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (row: InspectionRow) => {
      const { error } = await (supabase as any).from("compliance_inspections").delete().eq("id", row.id)
      if (error) throw new UserFacingError(complianceWriteMessage(error, "Could not delete the inspection"))
    },
    onSuccess: () => {
      toast.success("Inspection deleted")
      queryClient.invalidateQueries({ queryKey: complianceKeys.inspections })
    },
    onError: (error: Error) => notifyError(error, "Could not delete the inspection"),
  })

  const openNew = () => { setEditing(null); setDialogOpen(true) }
  const openEdit = useCallback((row: InspectionRow) => { setEditing(row); setDialogOpen(true) }, [])
  const { mutate: deleteRow } = deleteMutation
  const remove = useCallback(async (row: InspectionRow) => {
    const ok = await confirm({
      title: "Delete inspection?",
      message: `${row.officer?.full_name || "This officer"}'s inspection on ${formatDay(row.inspected_on)} will be removed.`,
      confirmText: "Delete",
      variant: "destructive",
    })
    if (ok) deleteRow(row)
  }, [confirm, deleteRow])

  if (mineQuery.isError && isNotProvisioned(mineQuery.error)) return <NotReady />

  return (
    <div className="space-y-6">
      {/* My compliance: every officer. What has to be acknowledged is always shown. */}
      <Section title="My compliance">
        {!currentUserId && userStatus !== "loading" ? (
          <ErrorState
            title="Could not load your profile"
            description="Your inspections show once we know who you are."
            onRetry={onRetryUser}
          />
        ) : !currentUserId ? (
          <div role="status" aria-label="Loading your inspections">{LIST_SKELETON}</div>
        ) : (
          <ListState
            query={mineQuery}
            isEmpty={mine.length === 0}
            empty={<EmptyState title="No inspections yet" description="When Compliance checks your grooming and dress code, the result shows here." />}
            errorTitle="Could not load your inspections"
            skeleton={LIST_SKELETON}
          >
            <p className="mb-2.5 px-2 text-caption text-muted-foreground nav:px-0">
              {[
                mySummary.average !== null && `Average ${mySummary.average}%`,
                `${mySummary.total} check${mySummary.total === 1 ? "" : "s"}`,
              ].filter(Boolean).join(", ")}
              {mySummary.awaitingAck > 0 && <>, <span className="font-semibold text-warning-text">{mySummary.awaitingAck} to acknowledge</span></>}
            </p>
            <Rows id="my-inspections" aria-label="My inspections">
              {mineShown.map((row) => (
                <InspectionItem key={row.id} row={row} title={<time dateTime={row.inspected_on}>{formatDay(row.inspected_on)}</time>}>
                  {row.officer_comment && <p className="mt-1.5 break-words text-caption text-muted-foreground">Your comment: {row.officer_comment}</p>}
                  {row.acknowledged_at ? (
                    <Badge variant="success" className="mt-1">Acknowledged</Badge>
                  ) : waiting(row) ? (
                    <Button variant="dark" className="mt-2.5 max-sm:w-full" onClick={() => { setAckNote(""); setAcknowledging(row) }} aria-label={`Acknowledge inspection on ${formatDay(row.inspected_on)}`}>
                      Acknowledge
                    </Button>
                  ) : null}
                </InspectionItem>
              ))}
            </Rows>
            {(showAllMine || mineShown.length < mine.length) && (
              <Button variant="outline" className="mt-3 max-sm:w-full" aria-expanded={showAllMine} aria-controls="my-inspections" onClick={() => setShowAllMine((current) => !current)}>
                {showAllMine ? "Show fewer" : `Show all my checks (${mine.length})`}
              </Button>
            )}
          </ListState>
        )}
      </Section>

      {/* Team inspections: inspectors only */}
      {canInspect && (
        <Section title="Team inspections" count={allQuery.data ? all.length : null} actions={<Button variant="dark" onClick={openNew}>New inspection</Button>}>
          {allQuery.isError && isNotProvisioned(allQuery.error) ? <NotReady /> : (
            <ListState
              query={allQuery}
              isEmpty={all.length === 0}
              empty={<EmptyState title="No inspections recorded" description="Record the first grooming and dress-code check." />}
              errorTitle="Could not load inspections"
              skeleton={LIST_SKELETON}
            >
              <div className="mb-3 grid gap-2 min-[400px]:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <SearchField
                  label="Search inspections by officer"
                  value={filters.search}
                  onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))}
                  placeholder="Officer's name"
                  className="min-[400px]:col-span-2 lg:col-span-1 nav:w-full"
                />
                <Select value={filters.programId} onValueChange={(value) => setFilters((current) => ({ ...current, programId: value }))}>
                  <SelectTrigger aria-label="Filter by programme"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All programmes</SelectItem>
                    <SelectItem value="none">No programme</SelectItem>
                    {programs.map((programme) => <SelectItem key={programme.id} value={programme.id}>{programme.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filters.outcome} onValueChange={(value) => setFilters((current) => ({ ...current, outcome: value }))}>
                  <SelectTrigger aria-label="Filter by outcome"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All outcomes</SelectItem>
                    <SelectItem value="open">Needs fixing</SelectItem>
                    <SelectItem value="unacknowledged">Not acknowledged</SelectItem>
                    <SelectItem value="compliant">Compliant</SelectItem>
                    <SelectItem value="minor">Minor issues</SelectItem>
                    <SelectItem value="non_compliant">Action needed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {visible.length === 0 ? (
                <EmptyState title="Nothing matches these filters" action={<Button variant="outline" onClick={() => setFilters(DEFAULT_INSPECTION_FILTERS)}>Clear filters</Button>} />
              ) : (
                <>
                  <p className="mb-2.5 px-2 text-caption text-muted-foreground nav:px-0" aria-live="polite">
                    {[
                      `${teamSummary.total} shown`,
                      teamSummary.average !== null && `average ${teamSummary.average}%`,
                      `${teamSummary.compliant} compliant`,
                      `${teamSummary.awaitingAck} waiting to be acknowledged`,
                    ].filter(Boolean).join(", ")}
                  </p>
                  <Rows aria-label="Team inspections">
                    {visible.map((row) => (
                      <TeamInspection key={row.id} row={row} own={row.officer_id === currentUserId} onEdit={openEdit} onDelete={remove} />
                    ))}
                  </Rows>
                </>
              )}
            </ListState>
          )}
        </Section>
      )}

      {canInspect && (
        <InspectionDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          programs={programs}
          editing={editing}
          currentUserId={currentUserId}
          defaultProgramme={filters.programId !== "all" && filters.programId !== "none" ? filters.programId : runningProgrammeId(programs)}
        />
      )}

      <Dialog open={Boolean(acknowledging)} dirty={ackNote.trim() !== ""} onOpenChange={(open) => { if (!open && !acknowledgeMutation.isPending) setAcknowledging(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Acknowledge inspection</DialogTitle>
            <DialogDescription>
              Confirm you have read the result{acknowledging ? ` from ${formatDay(acknowledging.inspected_on)}` : ""}. You can add a comment for Compliance.
            </DialogDescription>
          </DialogHeader>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (acknowledging) acknowledgeMutation.mutate({ row: acknowledging, note: ackNote })
            }}
          >
            <Field id="inspection-ack-note" label="Comment">
              {(control) => <Textarea {...control} rows={3} maxLength={500} value={ackNote} onChange={(event) => setAckNote(event.target.value)} placeholder="e.g. Shoes replaced for tomorrow" />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={acknowledgeMutation.isPending}>Acknowledge</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
