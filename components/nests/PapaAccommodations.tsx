"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { papaChoices } from "@/lib/papa-reuse"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import { Choice, FormWindow, Notice, Pair, RecordRow } from "@/components/nests/parts"
import { showsOnProgramme } from "@/components/nests/room-state"
import { nestPapaName, useNestPapas } from "@/components/nests/use-nest-papas"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Rows, Section } from "@/components/route/PageParts"
import { formatLagosDate } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { Pencil, Trash2 } from "lucide-react"

// ─── Singleton client ───
const supabase = createClient()

type Accommodation = {
  id: string
  program_id: string | null
  papa_id: string
  nest_id: string | null
  hotel_name: string
  location: string | null
  room_info: string | null
  check_in: string | null
  check_out: string | null
  distance_km: number | null
  travel_duration_mins: number | null
  notes: string | null
  papas?: { full_name: string; title: string | null } | null
  programs?: { name: string } | null
  nests?: { name: string } | null
}

type Props = {
  /** May add and edit accommodation (insert/update). */
  canEdit: boolean
  /** May remove accommodation: Command or the Nest head. Defaults to canEdit. */
  canDelete?: boolean
  selectedProgram: string
  currentUserId?: string | null
  /** The window for a new stay: the page's one orange button opens it. */
  adding: boolean
  onAdding: (next: boolean) => void
}

const EMPTY_STAY = {
  papa_id: "", program_id: "", nest_id: "", hotel_name: "", location: "", room_info: "",
  check_in: "", check_out: "", distance_km: "", travel_duration_mins: "", notes: "",
}

export default function PapaAccommodations({ canEdit, canDelete = canEdit, selectedProgram, currentUserId, adding, onAdding }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<Accommodation | null>(null)
  const [form, setForm] = useState(EMPTY_STAY)
  // What the form opened with, to tell whether closing it would lose anything.
  const [opened, setOpened] = useState(EMPTY_STAY)
  // A new stay starts blank, on the programme being looked at.
  const [wasAdding, setWasAdding] = useState(false)
  if (wasAdding !== adding) {
    setWasAdding(adding)
    if (adding) {
      const values = { ...EMPTY_STAY, program_id: selectedProgram !== "all" ? selectedProgram : "" }
      setEditing(null)
      setForm(values)
      setOpened(values)
    }
  }
  const close = () => { setEditing(null); onAdding(false) }

  const papasQuery = useNestPapas(canEdit)
  const papas = papasQuery.data ?? []
  const programmes = useProgrammes()
  const nestsQuery = useQuery({
    queryKey: ["nests-lite"],
    enabled: canEdit,
    queryFn: async () => {
      const { data, error } = await supabase.from("nests").select("id, name").order("name")
      if (error) throw error
      return data ?? []
    },
  })
  const nests = nestsQuery.data ?? []
  const choices = [papasQuery, programmes, nestsQuery]
  const choicesFailed = choices.some(query => query.isError && query.data === undefined)

  // RLS scopes what each viewer may see (managers see all; a DO sees only their Papa's)
  const accommodationsQuery = useQuery({
    queryKey: ["papa-accommodations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("papa_accommodations")
        .select("*, papas(full_name, title), programs(name), nests(name)")
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as Accommodation[]
    },
  })

  const accommodations = accommodationsQuery.data
  const filtered = useMemo(
    () => (accommodations ?? []).filter(a => showsOnProgramme(a, selectedProgram)),
    [accommodations, selectedProgram]
  )

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form.papa_id || !form.hotel_name.trim()) throw new UserFacingError("Papa and hotel name are required")
      const payload = {
        papa_id: form.papa_id,
        program_id: form.program_id || null,
        nest_id: form.nest_id || null,
        hotel_name: form.hotel_name.trim(),
        location: form.location.trim() || null,
        room_info: form.room_info.trim() || null,
        check_in: form.check_in || null,
        check_out: form.check_out || null,
        distance_km: form.distance_km ? Number(form.distance_km) : null,
        travel_duration_mins: form.travel_duration_mins ? Number(form.travel_duration_mins) : null,
        notes: form.notes.trim() || null,
        updated_at: new Date().toISOString(),
      }
      if (editing) {
        await mustSave(supabase.from("papa_accommodations").update(payload).eq("id", editing.id).select("id"))
      } else {
        const { error } = await supabase.from("papa_accommodations").insert({ ...payload, created_by: currentUserId ?? null })
        if (error) throw error
      }
    },
    onSuccess: () => {
      toast.success(editing ? "Accommodation updated" : "Accommodation added")
      close()
      queryClient.invalidateQueries({ queryKey: ["papa-accommodations"] })
      // A first stay opens the Papa's full record to the Nest, so he joins Arrivals.
      queryClient.invalidateQueries({ queryKey: ["nest-papa-arrivals"] })
    },
    onError: (err: any) => notifyError(err, "Failed to save"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("papa_accommodations").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Accommodation removed")
      queryClient.invalidateQueries({ queryKey: ["papa-accommodations"] })
      queryClient.invalidateQueries({ queryKey: ["nest-papa-arrivals"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete"),
  })

  const openEdit = (acc: Accommodation) => {
    setEditing(acc)
    const values = {
      papa_id: acc.papa_id,
      program_id: acc.program_id ?? "",
      nest_id: acc.nest_id ?? "",
      hotel_name: acc.hotel_name,
      location: acc.location ?? "",
      room_info: acc.room_info ?? "",
      check_in: acc.check_in ?? "",
      check_out: acc.check_out ?? "",
      distance_km: acc.distance_km?.toString() ?? "",
      travel_duration_mins: acc.travel_duration_mins?.toString() ?? "",
      notes: acc.notes ?? "",
    }
    setForm(values)
    setOpened(values)
  }

  const change = (next: Partial<typeof EMPTY_STAY>) => setForm(current => ({ ...current, ...next }))

  return (
    <div className="space-y-4">
      <Section title="Where each Papa stays" count={accommodations ? filtered.length : undefined}>
        <ListState
          query={accommodationsQuery}
          isEmpty={filtered.length === 0}
          errorTitle="The Papa stays did not load"
          empty={<EmptyState title="No Papa stays yet" description={canEdit ? "Record the hotel, the room and the way to the Theatre for each Papa." : "The stays you may see appear here."} />}
        >
          <Rows>
            {filtered.map(acc => {
              const way = [acc.distance_km != null && `${acc.distance_km} km to the Theatre`, acc.travel_duration_mins != null && `about ${acc.travel_duration_mins} min by road`].filter(Boolean).join(", ")
              return (
                <RecordRow
                  key={acc.id}
                  title={nestPapaName(acc.papas && { title: acc.papas.title, full_name: acc.papas.full_name }) || "Unknown Papa"}
                  actions={(canEdit || canDelete) && (
                    <>
                      {canEdit && <Button type="button" variant="outline" size="sm" aria-label={`Edit accommodation at ${acc.hotel_name}`} onClick={() => openEdit(acc)}><Pencil aria-hidden="true" />Edit</Button>}
                      {canDelete && (
                        <Button
                          type="button" variant="ghost" size="icon" className="text-destructive-text" aria-label={`Remove accommodation at ${acc.hotel_name}`}
                          onClick={async () => {
                            const ok = await confirm({ title: "Remove accommodation?", message: `${acc.hotel_name} for ${acc.papas?.full_name ?? "this Papa"}.`, confirmText: "Remove", variant: "destructive" })
                            if (ok) deleteMutation.mutate(acc.id)
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      )}
                    </>
                  )}
                >
                  <p className="text-body font-semibold text-foreground">{[acc.hotel_name, acc.room_info].filter(Boolean).join(", ")}</p>
                  {(acc.check_in || acc.check_out) && (
                    <p className="tabular-nums">
                      {[acc.check_in && `In ${formatLagosDate(acc.check_in, acc.check_in)}`, acc.check_out && `out ${formatLagosDate(acc.check_out, acc.check_out)}`].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {way && <p>{way}</p>}
                  {acc.location && <p>{acc.location}</p>}
                  {(acc.programs?.name || acc.nests?.name) && <p>{[acc.programs?.name, acc.nests?.name && `Nest: ${acc.nests.name}`].filter(Boolean).join(", ")}</p>}
                  {acc.notes && <p className="whitespace-pre-line text-foreground">{acc.notes}</p>}
                </RecordRow>
              )
            })}
          </Rows>
        </ListState>
      </Section>

      <FormWindow
        open={adding || editing !== null}
        onClose={close}
        className="max-w-2xl"
        title={editing ? "Edit Papa stay" : "Add Papa stay"}
        description="Duty officers only see the stay of their own Papa."
        dirty={JSON.stringify(form) !== JSON.stringify(opened)}
        onSubmit={() => saveMutation.mutate()}
        pending={saveMutation.isPending}
        submitLabel={editing ? "Save changes" : "Add stay"}
      >
        {choicesFailed && (
          <Notice onRetry={() => { for (const query of choices) if (query.isError) void query.refetch() }}>Some of the choices below could not be loaded.</Notice>
        )}
        <Pair>
          <Choice label="Papa" required value={form.papa_id} onChange={papa_id => change({ papa_id })} options={papaChoices(papas, { programId: form.program_id, selectedId: form.papa_id, programmes: programmes.programmes }).map(papa => ({ value: papa.id, label: papa.label }))} placeholder="Choose a Papa" />
          <Choice label="Programme" value={form.program_id} onChange={program_id => change({ program_id })} options={programmes.programmes.map(programme => ({ value: programme.id, label: programme.name }))} none="No programme" />
        </Pair>
        <Pair>
          <Field label="Hotel name" required>{control => <Input {...control} required value={form.hotel_name} onChange={event => change({ hotel_name: event.target.value })} placeholder="Eko Hotel & Suites" />}</Field>
          <Field label="Room">{control => <Input {...control} value={form.room_info} onChange={event => change({ room_info: event.target.value })} placeholder="Suite 1204" />}</Field>
        </Pair>
        <Field label="Address">{control => <Input {...control} value={form.location} onChange={event => change({ location: event.target.value })} placeholder="Adetokunbo Ademola St, Victoria Island" />}</Field>
        <Pair>
          <Field label="Check-in">{control => <Input {...control} type="date" value={form.check_in} onChange={event => change({ check_in: event.target.value })} />}</Field>
          <Field label="Check-out">{control => <Input {...control} type="date" value={form.check_out} onChange={event => change({ check_out: event.target.value })} />}</Field>
        </Pair>
        <Pair>
          <Field label="To the Theatre, in km">{control => <Input {...control} type="number" inputMode="decimal" step="0.1" min="0" value={form.distance_km} onChange={event => change({ distance_km: event.target.value })} placeholder="4.5" />}</Field>
          <Field label="By road, in minutes">{control => <Input {...control} type="number" inputMode="numeric" min="0" value={form.travel_duration_mins} onChange={event => change({ travel_duration_mins: event.target.value })} placeholder="15" />}</Field>
        </Pair>
        <Choice label="Nest on this page" value={form.nest_id} onChange={nest_id => change({ nest_id })} options={nests.map((nest: any) => ({ value: nest.id, label: nest.name }))} none="Not linked" />
        <Field label="Notes">{control => <Textarea {...control} rows={2} value={form.notes} onChange={event => change({ notes: event.target.value })} placeholder="Security, preferences" />}</Field>
      </FormWindow>
    </div>
  )
}
