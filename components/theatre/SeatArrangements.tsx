"use client"

import { useMemo, useState, type FormEvent } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { papaChoices } from "@/lib/papa-reuse"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Armchair, Plus, Pencil, Trash2, CalendarDays, Landmark, ListOrdered, UserPlus, X, TriangleAlert } from "lucide-react"
import { formatLagosDate, todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import {
  duplicateRow, guestsOffPlan, readSeatPlan, rowsToText, saveSeatPlan, withoutSeatText, type SeatRow, type SeatedGuest,
} from "@/components/theatre/seat-plan"
import { defaultFirst } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

// ─── Singleton client ───
const supabase = createClient()

/**
 * A seat occupant held in `seat_assignments` — the relational counterpart to the
 * free-text names inside `layout.rows[].seats`.
 *
 * The layout JSON defines the *shape* of the room (which rows exist, how many
 * seats in each). It also carried the occupant's name as a raw string, which
 * meant a minister already in the database was retyped for every session, with
 * no link back to their record and no way to catch the same person being seated
 * twice. Assignments below supersede that text where they exist; arrangements
 * created before this still render their original names.
 */
type SeatAssignment = {
  id: string
  arrangement_id: string
  row_label: string
  seat_label: string
  senior_minister_id: string | null
  papa_id: string | null
  occupant_name: string | null
  notes: string | null
  /** Read with the seat, so a name never depends on a second list having loaded. */
  senior_ministers?: { title: string | null; full_name: string } | null
  papas?: { title: string | null; full_name: string } | null
}

const personName = (person: { title?: string | null; full_name: string }) => [person.title, person.full_name].filter(Boolean).join(" ")

function displayName(assignment: SeatAssignment): string {
  if (assignment.senior_minister_id) return assignment.senior_ministers ? personName(assignment.senior_ministers) : "Senior minister"
  if (assignment.papa_id) return assignment.papas ? personName(assignment.papas) : "Papa"
  return assignment.occupant_name || "Reserved"
}

const seatedGuest = (assignment: SeatAssignment): SeatedGuest =>
  ({ id: assignment.id, name: displayName(assignment), row_label: assignment.row_label, seat_label: assignment.seat_label })

/** Who sits where, to notice when someone else changed it while a form was open. */
const seatingStamp = (rows: Pick<SeatAssignment, "id" | "row_label" | "seat_label" | "senior_minister_id" | "papa_id" | "occupant_name">[]) =>
  rows.map((row) => [row.id, row.row_label, row.seat_label, row.senior_minister_id, row.papa_id, row.occupant_name].join("|")).sort().join("\n")

const SEAT_COLUMNS = "id, arrangement_id, row_label, seat_label, senior_minister_id, papa_id, occupant_name, notes"
const PAGE = 1000

/** Every seated guest of these arrangements, a page at a time: one answer stops at 1,000 rows. */
async function readSeating(ids: string[]): Promise<SeatAssignment[]> {
  const rows: SeatAssignment[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await (supabase as any)
      .from("seat_assignments")
      .select(`${SEAT_COLUMNS}, senior_ministers(title, full_name), papas(title, full_name)`)
      .in("arrangement_id", ids)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as SeatAssignment[]))
    if ((data ?? []).length < PAGE) return rows
  }
}

type SeatArrangement = {
  id: string
  program_id: string
  theatre_id: string | null
  arrangement_date: string
  session_name: string
  session_order: number
  layout: { rows: SeatRow[] }
  notes: string | null
  programs?: { name: string } | null
  theatres?: { name: string } | null
}

type Props = {
  canEdit: boolean
  currentUserId?: string | null
}

const blankSeatForm = () => ({ kind: "minister" as "minister" | "papa" | "other", ministerId: "", papaId: "", occupantName: "", notes: "" })

export default function SeatArrangements({ canEdit, currentUserId }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SeatArrangement | null>(null)
  /** Null until the officer picks: the running programme's plans, when it has any. */
  const [pickedProgram, setPickedProgram] = useState<string | null>(null)
  const [seatTarget, setSeatTarget] = useState<
    { arrangementId: string; rowLabel: string; seatLabel: string; fallbackName: string } | null
  >(null)
  const [seatForm, setSeatForm] = useState(blankSeatForm)
  const [openedSeatForm, setOpenedSeatForm] = useState(blankSeatForm)
  const [filterDate, setFilterDate] = useState("")
  const [form, setForm] = useState({
    program_id: "",
    theatre_id: "",
    arrangement_date: todayInLagos(),
    session_name: "",
    session_order: "1",
    rowsText: "",
    notes: "",
  })
  const [openedForm, setOpenedForm] = useState(form)
  /** The guests as they were seated when the rows were opened for editing. */
  const [openedSeating, setOpenedSeating] = useState<SeatAssignment[]>([])

  const { programmes: programs } = useProgrammes()
  // A finished programme is offered only while editing an arrangement already on it.
  const { programmes: formProgrammes } = useProgrammes({ openOnly: true, keep: editing?.program_id })

  const { data: theatres = [], isError: theatresFailed } = useQuery({
    queryKey: ["theatres-lite"],
    enabled: dialogOpen,
    queryFn: async () => {
      const { data, error } = await supabase.from("theatres").select("id, name").order("name")
      if (error) throw error
      return data ?? []
    },
  })

  // Only the seat form offers these, so they are read when it opens.
  const ministersQuery = useQuery({
    queryKey: ["senior-ministers-lite"],
    enabled: Boolean(seatTarget),
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await (supabase as any).from("senior_ministers").select("id, title, full_name, organization").order("full_name")
      if (error) throw error
      return data ?? []
    },
  })
  const ministers = ministersQuery.data ?? []

  const papasQuery = useQuery({
    queryKey: ["papas-lite-seating"],
    enabled: Boolean(seatTarget),
    queryFn: async (): Promise<any[]> => {
      const { data, error } = await supabase.from("papas").select("id, title, full_name, program_id").eq("is_deleted", false).order("full_name")
      if (error) throw error
      return data ?? []
    },
  })
  const papas = papasQuery.data ?? []

  const arrangementsQuery = useQuery({
    queryKey: ["seat-arrangements"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("seat_arrangements")
        .select("*, programs(name), theatres(name)")
        .order("arrangement_date", { ascending: false })
        .order("session_order", { ascending: true })
      if (error) throw error
      return (data ?? []).map((a: any) => ({
        ...a,
        layout: a.layout && Array.isArray(a.layout.rows) ? a.layout : { rows: [] },
      })) as SeatArrangement[]
    },
  })
  const arrangements = useMemo(() => arrangementsQuery.data ?? [], [arrangementsQuery.data])
  const appDefaultProgramme = useDefaultProgrammeId()
  const running = defaultFirst(programs, appDefaultProgramme).find(p => p.status === "active" && arrangements.some(a => a.program_id === p.id))
  const filterProgram = pickedProgram ?? running?.id ?? "all"

  const filtered = useMemo(() => arrangements.filter(a => {
    if (filterProgram !== "all" && a.program_id !== filterProgram) return false
    if (filterDate && a.arrangement_date !== filterDate) return false
    return true
  }), [arrangements, filterProgram, filterDate])

  // Group by date, sessions ordered within each date
  const grouped = useMemo(() => {
    const map = new Map<string, SeatArrangement[]>()
    for (const a of filtered) {
      const list = map.get(a.arrangement_date) ?? []
      list.push(a)
      map.set(a.arrangement_date, list)
    }
    return Array.from(map.entries()).map(([date, list]) => ({
      date,
      sessions: list.sort((x, y) => x.session_order - y.session_order),
    }))
  }, [filtered])

  // Who is seated, for the plans on screen only.
  const shownIds = useMemo(() => filtered.map(a => a.id).sort(), [filtered])
  const assignmentsQuery = useQuery({
    queryKey: ["seat-assignments", shownIds.join(",")],
    enabled: shownIds.length > 0,
    queryFn: () => readSeating(shownIds),
  })
  const assignments = useMemo(() => assignmentsQuery.data ?? [], [assignmentsQuery.data])
  const seatingOf = (arrangementId: string) => assignments.filter(x => x.arrangement_id === arrangementId)

  /** Assignments keyed by `arrangementId -> "Row::seatNumber"`. */
  const assignmentsBySeat = useMemo(() => {
    const map = new Map<string, SeatAssignment>()
    for (const a of assignments) map.set(`${a.arrangement_id}::${a.row_label}::${a.seat_label}`, a)
    return map
  }, [assignments])

  /**
   * Someone seated in more than one seat of the same arrangement. The unique
   * constraint stops two people sharing a seat; nothing stops one person being
   * put in two, which is the clash a seating plan is meant to surface.
   */
  const doubleBooked = useMemo(() => {
    const seen = new Map<string, number>()
    for (const a of assignments) {
      const who = a.senior_minister_id ?? a.papa_id
      if (!who) continue
      const key = `${a.arrangement_id}::${who}`
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    return new Set(Array.from(seen.entries()).filter(([, n]) => n > 1).map(([key]) => key))
  }, [assignments])

  const isDoubleBooked = (a: SeatAssignment) => {
    const who = a.senior_minister_id ?? a.papa_id
    return !!who && doubleBooked.has(`${a.arrangement_id}::${who}`)
  }

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!seatTarget) throw new UserFacingError("No seat selected")
      const base = {
        arrangement_id: seatTarget.arrangementId,
        row_label: seatTarget.rowLabel,
        seat_label: seatTarget.seatLabel,
        senior_minister_id: null as string | null,
        papa_id: null as string | null,
        occupant_name: null as string | null,
        notes: seatForm.notes.trim() || null,
        updated_at: new Date().toISOString(),
      }
      // The table enforces exactly one occupant reference
      // (num_nonnulls(senior_minister_id, papa_id, occupant_name) = 1).
      if (seatForm.kind === "minister") {
        if (!seatForm.ministerId) throw new UserFacingError("Choose a senior minister")
        base.senior_minister_id = seatForm.ministerId
      } else if (seatForm.kind === "papa") {
        if (!seatForm.papaId) throw new UserFacingError("Choose a Papa")
        base.papa_id = seatForm.papaId
      } else {
        if (!seatForm.occupantName.trim()) throw new UserFacingError("Enter a name for this seat")
        base.occupant_name = seatForm.occupantName.trim()
      }

      const existing = assignmentsBySeat.get(
        `${seatTarget.arrangementId}::${seatTarget.rowLabel}::${seatTarget.seatLabel}`
      )
      if (existing) {
        await mustSave((supabase as any).from("seat_assignments").update(base).eq("id", existing.id).select("id"))
      } else {
        const { error } = await (supabase as any)
          .from("seat_assignments")
          .insert({ ...base, created_by: currentUserId ?? null })
        if (error) {
          // seat_assignments_unique_seat — someone claimed this seat first.
          if ((error as any).code === "23505") {
            throw new UserFacingError("That seat was just taken. Reload to see who is in it.")
          }
          throw error
        }
      }
    },
    onSuccess: () => {
      toast.success("Seat assigned")
      setSeatTarget(null)
      queryClient.invalidateQueries({ queryKey: ["seat-assignments"] })
    },
    onError: (err: any) => notifyError(err, "The seat could not be assigned"),
  })

  const unassignMutation = useMutation({
    mutationFn: async ({ id, target }: { id: string | null; target: NonNullable<typeof seatTarget> }) => {
      // The text typed when the row was made comes off too. It used to come back
      // once the guest was gone, so a cleared seat still looked taken. It goes
      // first: if the second step fails, the guest is still shown.
      if (target.fallbackName) {
        const { data, error } = await (supabase as any).from("seat_arrangements").select("layout").eq("id", target.arrangementId).single()
        if (error) throw error
        const layout = { ...data.layout, rows: withoutSeatText(data.layout?.rows ?? [], target.rowLabel, target.seatLabel) }
        await mustSave((supabase as any).from("seat_arrangements").update({ layout, updated_at: new Date().toISOString() }).eq("id", target.arrangementId).select("id"))
      }
      if (id) await mustSave((supabase as any).from("seat_assignments").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Seat cleared")
      setSeatTarget(null)
    },
    onError: (err: any) => notifyError(err, "The seat could not be cleared"),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["seat-assignments"] })
      queryClient.invalidateQueries({ queryKey: ["seat-arrangements"] })
    },
  })

  const saveMutation = useMutation({
    mutationFn: async (plan: ReturnType<typeof readSeatPlan>) => {
      const payload = {
        program_id: form.program_id,
        theatre_id: form.theatre_id || null,
        arrangement_date: form.arrangement_date,
        session_name: form.session_name.trim(),
        session_order: Math.max(1, parseInt(form.session_order, 10) || 1),
        layout: { rows: plan.rows },
        notes: form.notes.trim() || null,
        updated_at: new Date().toISOString(),
      }
      if (!editing) {
        const { error } = await supabase.from("seat_arrangements").insert({ ...payload, created_by: currentUserId ?? null })
        if (error) throw error
        return
      }

      const now = await readSeating([editing.id])
      if (seatingStamp(now) !== seatingStamp(openedSeating)) {
        throw new UserFacingError("Someone changed who is seated while this was open. Close it and open it again to see the latest plan.")
      }
      // A fresh query each time: filters stay on the one they were added to.
      const seatings = () => (supabase as any).from("seat_assignments")
      const everyoneSeated = await saveSeatPlan(plan, now, {
        rows: () => mustSave(supabase.from("seat_arrangements").update(payload).eq("id", editing.id).select("id")),
        remove: (ids) => mustSave(seatings().delete().in("id", ids).select("id")),
        // One upsert, so they all move or none do.
        places: async (places) => {
          const { error } = await seatings().upsert(places.map((place) => {
            const guest = now.find(item => item.id === place.id)!
            return {
              ...place, arrangement_id: guest.arrangement_id, senior_minister_id: guest.senior_minister_id, papa_id: guest.papa_id,
              occupant_name: guest.occupant_name, notes: guest.notes, updated_at: new Date().toISOString(),
            }
          }), { onConflict: "id" })
          if (error) throw error
        },
      })
      if (!everyoneSeated) {
        throw new UserFacingError("The rows were saved, but not every guest has their new seat yet. Close this: anyone without a seat is listed under the plan. Edit the plan and add their names to a row to seat them.")
      }
    },
    onSuccess: () => {
      toast.success(editing ? "Arrangement updated" : "Arrangement created")
      setDialogOpen(false)
      setEditing(null)
    },
    onError: (err: any) => notifyError(err, "The seat arrangement could not be saved"),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["seat-arrangements"] })
      queryClient.invalidateQueries({ queryKey: ["seat-assignments"] })
    },
  })

  const submitArrangement = async (event: FormEvent) => {
    event.preventDefault()
    if (saveMutation.isPending) return
    const plan = readSeatPlan(form.rowsText, editing ? openedSeating.map(seatedGuest) : [])
    const twice = duplicateRow(plan.rows)
    const problem = !form.program_id ? "Choose the programme."
      : !form.session_name.trim() ? "Enter the session name."
      : twice ? `Two rows are called "${twice}". Give each row its own name, or their guests get mixed up.`
      : null
    if (problem) { notifyError(new UserFacingError(problem), "The seat arrangement could not be saved"); return }
    if (plan.lost.length > 0) {
      const names = plan.lost.map(guest => guest.name)
      const sure = await confirm({
        title: names.length === 1 ? "One guest loses their seat" : `${names.length} guests lose their seats`,
        message: `${names.join(", ")} ${names.length === 1 ? "is" : "are"} no longer in any row. Go back and type the name in a row to keep the seat.`,
        confirmText: "Save without them",
        variant: "destructive",
      })
      if (!sure) return
    }
    saveMutation.mutate(plan)
  }

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("seat_arrangements").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Arrangement removed")
      queryClient.invalidateQueries({ queryKey: ["seat-arrangements"] })
    },
    onError: (err: any) => notifyError(err, "The seat arrangement could not be deleted"),
  })

  const openSeat = (
    arrangementId: string,
    rowLabel: string,
    seatLabel: string,
    fallbackName: string,
    assignment?: SeatAssignment
  ) => {
    setSeatTarget({ arrangementId, rowLabel, seatLabel, fallbackName })
    const kind: ReturnType<typeof blankSeatForm>["kind"] = assignment
      ? assignment.senior_minister_id ? "minister" : assignment.papa_id ? "papa" : "other"
      // Carry the layout's existing free text across as a starting point, so
      // converting an old arrangement to linked people is not retyping.
      : fallbackName ? "other" : "minister"
    const opened = {
      kind,
      ministerId: assignment?.senior_minister_id ?? "",
      papaId: assignment?.papa_id ?? "",
      occupantName: assignment ? assignment.occupant_name ?? "" : fallbackName,
      notes: assignment?.notes ?? "",
    }
    setSeatForm(opened)
    setOpenedSeatForm(opened)
  }

  const openCreate = () => {
    setEditing(null)
    setOpenedSeating([])
    const blank = {
      program_id: filterProgram !== "all" ? filterProgram : "",
      theatre_id: "",
      arrangement_date: filterDate || todayInLagos(),
      session_name: "",
      session_order: "1",
      rowsText: "Row A: , , , \nRow B: , , , ",
      notes: "",
    }
    setForm(blank)
    setOpenedForm(blank)
    setDialogOpen(true)
  }

  const openEdit = (a: SeatArrangement) => {
    const seating = seatingOf(a.id)
    setEditing(a)
    setOpenedSeating(seating)
    const opened = {
      program_id: a.program_id,
      theatre_id: a.theatre_id ?? "",
      arrangement_date: a.arrangement_date,
      session_name: a.session_name,
      session_order: String(a.session_order),
      rowsText: rowsToText(a.layout.rows, seating.map(seatedGuest)),
      notes: a.notes ?? "",
    }
    setForm(opened)
    setOpenedForm(opened)
    setDialogOpen(true)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Armchair className="h-6 w-6 text-primary" /> Seat Arrangements
          </h2>
          <p className="text-sm text-muted-foreground">
            Seating of the day per programme, ordered by session.
            {canEdit ? " Select a seat to assign who sits in it." : ""}
          </p>
        </div>
        {canEdit && (
          <Button onClick={openCreate} className="gap-1">
            <Plus className="h-4 w-4" /> New Arrangement
          </Button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filterProgram} onValueChange={setPickedProgram}>
          <SelectTrigger aria-label="Show arrangements for" className="w-[12.5rem] h-9"><SelectValue placeholder="Programme" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All programmes</SelectItem>
            {programs.map((p: any) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" aria-label="Show one date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} className="h-9 w-[10rem]" />
        {filterDate && (
          <Button variant="ghost" size="sm" onClick={() => setFilterDate("")}>Clear date</Button>
        )}
      </div>

      <ListState
        query={arrangementsQuery}
        isEmpty={grouped.length === 0}
        errorTitle="The seat arrangements could not be loaded"
        skeleton={<div className="space-y-3">{[0, 1].map(i => <Skeleton key={i} className="h-48 rounded-xl" />)}</div>}
        empty={(
          <EmptyState
            icon={Armchair}
            title={arrangements.length > 0 ? "No seat arrangements match these filters" : "No seat arrangements yet"}
            description={arrangements.length > 0 ? "Choose All programmes or clear the date to see the others." : canEdit ? "Create the seating of the day for a programme session." : "Arrangements appear here once Victor adds them."}
            className="rounded-xl border"
          />
        )}
      >
      {/* Without who is seated, every seat would look free, so the plans wait for it. */}
      <ListState query={assignmentsQuery} isEmpty={false} empty={null} errorTitle="Who is seated could not be loaded" skeleton={<Skeleton className="h-48 rounded-xl" />}>
        <div className="space-y-6">
          {grouped.map(group => (
            <div key={group.date}>
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <CalendarDays className="h-4 w-4" aria-hidden="true" /> {formatLagosDate(group.date, group.date)}
              </p>
              <div className="space-y-4">
                <AnimatePresence>
                  {group.sessions.map(a => (
                    <motion.div key={a.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                      <Card className="card-hover overflow-hidden">
                        <CardHeader className="pb-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                                <Badge variant="secondary" className="gap-1 text-xs uppercase">
                                  <ListOrdered className="h-3 w-3" /> Session {a.session_order}
                                </Badge>
                                <span>{a.session_name}</span>
                              </CardTitle>
                              <CardDescription className="mt-1 flex flex-wrap items-center gap-2">
                                {a.programs?.name && <Badge variant="outline" className="text-xs">{a.programs.name}</Badge>}
                                {a.theatres?.name && (
                                  <span className="inline-flex items-center gap-1 text-xs">
                                    <Landmark className="h-3 w-3" /> {a.theatres.name}
                                  </span>
                                )}
                              </CardDescription>
                            </div>
                            {canEdit && (
                              <div className="flex shrink-0 gap-1">
                                <Button aria-label={`Edit ${a.session_name}`} variant="ghost" size="icon" className="h-9 w-9" onClick={() => openEdit(a)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>
                                <Button aria-label={`Delete ${a.session_name}`}
                                  variant="ghost" size="icon" className="h-9 w-9 text-destructive"
                                  onClick={async () => {
                                    const ok = await confirm({ title: "Delete arrangement?", message: `${a.session_name} on ${formatLagosDate(a.arrangement_date, a.arrangement_date)} and everyone seated in it will be removed.`, confirmText: "Delete arrangement", variant: "destructive" })
                                    if (ok) deleteMutation.mutate(a.id)
                                  }}
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </Button>
                              </div>
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          {/* Stage marker */}
                          <div className="mx-auto w-2/3 rounded-t-3xl border border-b-0 border-dashed border-primary/40 py-1 text-center text-xs uppercase tracking-[0.3em] text-primary">
                            Mount Sinai (Stage)
                          </div>
                          {/* Seat map */}
                          <div className="space-y-2 overflow-x-auto pb-2">
                            {a.layout.rows.length === 0 ? (
                              <p className="text-center text-sm text-muted-foreground">No seat map defined.</p>
                            ) : (
                              a.layout.rows.map((row, ri) => (
                                <div key={ri} className="flex items-center gap-2">
                                  <span className="sticky left-0 z-[1] w-14 shrink-0 break-words bg-card pr-1 text-right text-xs font-semibold text-muted-foreground">{row.label}</span>
                                  <div className="flex gap-1.5">
                                    {row.seats.map((seat, si) => {
                                      const seatLabel = String(si + 1)
                                      const assignment = assignmentsBySeat.get(`${a.id}::${row.label}::${seatLabel}`)
                                      // An assignment supersedes the name typed
                                      // into the layout JSON; arrangements made
                                      // before seat assignments existed still
                                      // show the text they were created with.
                                      const occupant = assignment ? displayName(assignment) : seat
                                      const clash = assignment ? isDoubleBooked(assignment) : false
                                      const label = occupant
                                        ? `${row.label} seat ${seatLabel} — ${occupant}${clash ? " (seated more than once)" : ""}`
                                        : `${row.label} seat ${seatLabel} — empty`
                                      const seatClasses = cn(
                                        "flex h-11 min-w-[64px] max-w-[130px] sm:h-9 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium",
                                        clash
                                          ? "border-destructive/60 bg-destructive/10 text-foreground"
                                          : occupant
                                            ? "border-primary/40 bg-primary/10 text-foreground"
                                            : "border-dashed border-muted-foreground/30 text-muted-foreground"
                                      )

                                      if (!canEdit) {
                                        return (
                                          <div key={si} title={label} aria-label={label} className={seatClasses}>
                                            {clash && <TriangleAlert className="h-3 w-3 shrink-0 text-destructive" aria-hidden="true" />}
                                            <span className="truncate">{occupant || "—"}</span>
                                          </div>
                                        )
                                      }

                                      return (
                                        <button
                                          key={si}
                                          type="button"
                                          title={label}
                                          aria-label={`${label}. Assign occupant.`}
                                          onClick={() => openSeat(a.id, row.label, seatLabel, seat, assignment)}
                                          className={cn(seatClasses, "transition-colors hover:border-primary hover:bg-primary/20")}
                                        >
                                          {clash && <TriangleAlert className="h-3 w-3 shrink-0 text-destructive" aria-hidden="true" />}
                                          <span className="truncate">{occupant || "—"}</span>
                                        </button>
                                      )
                                    })}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                          {(() => {
                            const total = a.layout.rows.reduce((sum, r) => sum + r.seats.length, 0)
                            const taken = a.layout.rows.reduce(
                              (sum, r) => sum + r.seats.filter((seat, si) =>
                                assignmentsBySeat.has(`${a.id}::${r.label}::${si + 1}`) || seat
                              ).length,
                              0
                            )
                            const clashes = assignments.filter(x => x.arrangement_id === a.id && isDoubleBooked(x)).length
                            if (total === 0) return null
                            return (
                              <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs text-muted-foreground">
                                <span className="tabular-nums">{taken} of {total} seats filled</span>
                                {clashes > 0 && (
                                  <Badge variant="destructive" className="gap-1">
                                    <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                                    {clashes} seated twice
                                  </Badge>
                                )}
                              </div>
                            )
                          })()}
                          {(() => {
                            const off = guestsOffPlan(a.layout.rows, seatingOf(a.id).map(seatedGuest))
                            if (off.length === 0) return null
                            return (
                              <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-2.5 text-xs">
                                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                                <span>No seat on this plan: {off.map(guest => guest.name).join(", ")}.{canEdit ? " Edit the plan and add their names to a row to seat them." : ""}</span>
                              </p>
                            )
                          })()}
                          {a.notes && <p className="border-t pt-2 text-xs text-muted-foreground">{a.notes}</p>}
                        </CardContent>
                      </Card>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>
          ))}
        </div>
      </ListState>
      </ListState>

      {/* Seat assignment dialog */}
      <Dialog open={!!seatTarget} onOpenChange={(open) => !open && setSeatTarget(null)} dirty={JSON.stringify(seatForm) !== JSON.stringify(openedSeatForm)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {seatTarget ? `${seatTarget.rowLabel} · seat ${seatTarget.seatLabel}` : "Assign seat"}
            </DialogTitle>
            <DialogDescription>
              Pick someone already in the system so the seat links to their record, or type a name for a guest who has none.
            </DialogDescription>
          </DialogHeader>

          {seatTarget && (() => {
            const existing = assignmentsBySeat.get(
              `${seatTarget.arrangementId}::${seatTarget.rowLabel}::${seatTarget.seatLabel}`
            )
            return (
              <form onSubmit={(e) => { e.preventDefault(); if (!assignMutation.isPending) assignMutation.mutate() }} className="mt-2 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="seat-occupant-kind">Occupant</Label>
                  <Select
                    value={seatForm.kind}
                    onValueChange={(v) => setSeatForm({ ...seatForm, kind: v as typeof seatForm.kind })}
                  >
                    <SelectTrigger id="seat-occupant-kind"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="minister">Senior minister</SelectItem>
                      <SelectItem value="papa">Papa</SelectItem>
                      <SelectItem value="other">Other guest (name only)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {seatForm.kind === "minister" && (
                  <div className="space-y-2">
                    <Label htmlFor="seat-minister">Senior minister</Label>
                    <Select value={seatForm.ministerId} onValueChange={(v) => setSeatForm({ ...seatForm, ministerId: v })}>
                      <SelectTrigger id="seat-minister"><SelectValue placeholder={ministersQuery.isLoading ? "Loading…" : "Choose a senior minister"} /></SelectTrigger>
                      <SelectContent>
                        {ministers.map((m: any) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.title ? `${m.title} ` : ""}{m.full_name}{m.organization ? ` · ${m.organization}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {ministersQuery.isError && !ministersQuery.data && (
                      <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">The senior ministers could not be loaded.<Button type="button" size="sm" variant="outline" pending={ministersQuery.isFetching} onClick={() => void ministersQuery.refetch()}>Retry</Button></p>
                    )}
                    {ministersQuery.isSuccess && ministers.length === 0 && (
                      <p className="text-xs text-muted-foreground">No senior ministers are recorded yet. Choose Other guest to type a name.</p>
                    )}
                  </div>
                )}

                {seatForm.kind === "papa" && (
                  <div className="space-y-2">
                    <Label htmlFor="seat-papa">Papa</Label>
                    <Select value={seatForm.papaId} onValueChange={(v) => setSeatForm({ ...seatForm, papaId: v })}>
                      <SelectTrigger id="seat-papa"><SelectValue placeholder={papasQuery.isLoading ? "Loading…" : "Choose a Papa"} /></SelectTrigger>
                      <SelectContent>
                        {papaChoices(papas, {
                          programId: arrangements.find((a: any) => a.id === seatTarget.arrangementId)?.program_id,
                          selectedId: seatForm.papaId,
                          programmes: programs,
                        }).map((pp) => (
                          <SelectItem key={pp.id} value={pp.id}>{pp.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {papasQuery.isError && !papasQuery.data && (
                      <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">The Papas could not be loaded.<Button type="button" size="sm" variant="outline" pending={papasQuery.isFetching} onClick={() => void papasQuery.refetch()}>Retry</Button></p>
                    )}
                  </div>
                )}

                {seatForm.kind === "other" && (
                  <div className="space-y-2">
                    <Label htmlFor="seat-name">Name</Label>
                    <Input
                      id="seat-name"
                      value={seatForm.occupantName}
                      onChange={(e) => setSeatForm({ ...seatForm, occupantName: e.target.value })}
                      placeholder="Name as it should read on the plan"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="seat-notes">Notes</Label>
                  <Input
                    id="seat-notes"
                    value={seatForm.notes}
                    onChange={(e) => setSeatForm({ ...seatForm, notes: e.target.value })}
                    placeholder="Aisle seat, needs assistance…"
                  />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <DialogClose className="flex-1">Cancel</DialogClose>
                  {(existing || seatTarget.fallbackName) && (
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-1 text-destructive"
                      pending={unassignMutation.isPending}
                      onClick={() => unassignMutation.mutate({ id: existing?.id ?? null, target: seatTarget })}
                    >
                      {!unassignMutation.isPending && <X className="h-4 w-4" aria-hidden="true" />} Clear seat
                    </Button>
                  )}
                  <Button type="submit" className="flex-1 gap-1" disabled={assignMutation.isPending}>
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    {assignMutation.isPending ? "Saving…" : existing ? "Update" : "Assign"}
                  </Button>
                </div>
              </form>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(form) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Arrangement" : "New Seat Arrangement"}</DialogTitle>
            <DialogDescription>
              One line per row: the row&apos;s name, a colon, then its seats separated by commas. Leave a seat blank to keep it empty.
              {editing && openedSeating.length > 0 ? " Guests already seated are shown by name. Move a name to move the guest; remove it and they lose the seat." : " Tap a seat on the plan afterwards to choose a senior minister or Papa for it."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitArrangement(e)} className="mt-2 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="seat-programme">Programme *</Label>
                <Select value={form.program_id} onValueChange={(v) => setForm({ ...form, program_id: v })}>
                  <SelectTrigger id="seat-programme"><SelectValue placeholder="Choose a programme" /></SelectTrigger>
                  <SelectContent>
                    {formProgrammes.map((p: any) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="seat-theatre">Theatre</Label>
                <Select value={form.theatre_id || "none"} onValueChange={(v) => setForm({ ...form, theatre_id: v === "none" ? "" : v })}>
                  <SelectTrigger id="seat-theatre"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {theatres.map((t: any) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                    {/* Still listed while the theatres load, so the current choice never looks blank. */}
                    {form.theatre_id && !theatres.some((t: any) => t.id === form.theatre_id) && <SelectItem value={form.theatre_id}>{editing?.theatres?.name ?? "Current theatre"}</SelectItem>}
                  </SelectContent>
                </Select>
                {theatresFailed && theatres.length === 0 && <p role="alert" className="text-xs text-destructive">The theatres could not be loaded.</p>}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="seat-date">Date *</Label>
                <Input id="seat-date" type="date" value={form.arrangement_date} onChange={(e) => setForm({ ...form, arrangement_date: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="seat-session">Session name *</Label>
                <Input id="seat-session" value={form.session_name} onChange={(e) => setForm({ ...form, session_name: e.target.value })} placeholder="Morning Session" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="seat-order">Order *</Label>
                <Input id="seat-order" type="number" min="1" value={form.session_order} onChange={(e) => setForm({ ...form, session_order: e.target.value })} required />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="seat-rows">Seat rows *</Label>
              <Textarea
                id="seat-rows"
                rows={6}
                value={form.rowsText}
                onChange={(e) => setForm({ ...form, rowsText: e.target.value })}
                placeholder={"Row A: Prof, Duchess, Papa Smith\nRow B: Pastor A, , Pastor B"}
                className="font-mono text-base sm:text-xs"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="seat-plan-notes">Notes</Label>
              <Textarea id="seat-plan-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Protocol notes for Deltas at this session…" />
            </div>
            <div className="flex gap-2 pt-1">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button type="submit" className="flex-1" pending={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving…" : editing ? "Save Changes" : "Create"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
