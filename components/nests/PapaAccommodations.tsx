"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { papaChoices } from "@/lib/papa-reuse"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { formatLagosDate } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { showsOnProgramme } from "@/components/nests/room-state"
import { nestPapaName, useNestPapas } from "@/components/nests/use-nest-papas"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { BedDouble, Plus, Pencil, Trash2, MapPin, Route, Clock, KeyRound } from "lucide-react"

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
}

const EMPTY_STAY = {
  papa_id: "", program_id: "", nest_id: "", hotel_name: "", location: "", room_info: "",
  check_in: "", check_out: "", distance_km: "", travel_duration_mins: "", notes: "",
}

export default function PapaAccommodations({ canEdit, canDelete = canEdit, selectedProgram, currentUserId }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Accommodation | null>(null)
  const [form, setForm] = useState(EMPTY_STAY)
  // What the form opened with, to tell whether closing it would lose anything.
  const [opened, setOpened] = useState(EMPTY_STAY)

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
      setDialogOpen(false)
      setEditing(null)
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

  const openCreate = () => {
    setEditing(null)
    const values = { ...EMPTY_STAY, program_id: selectedProgram !== "all" ? selectedProgram : "" }
    setForm(values)
    setOpened(values)
    setDialogOpen(true)
  }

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
    setDialogOpen(true)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <BedDouble className="h-5 w-5 text-primary" /> Papa Accommodations
          </h3>
          <p className="text-sm text-muted-foreground">
            Hotel assignments per Papa — location, distance and travel time to the Theatre.
          </p>
        </div>
        {canEdit && (
          <Button size="sm" onClick={openCreate} className="gap-1">
            <Plus className="h-4 w-4" /> Add
          </Button>
        )}
      </div>

      <ListState
        query={accommodationsQuery}
        isEmpty={filtered.length === 0}
        errorTitle="We couldn't load the Papa accommodations"
        skeleton={<div className="grid gap-4 md:grid-cols-2" aria-hidden="true">
          {Array.from({ length: 2 }).map((_, i) => <div key={i} className="skeleton h-40 rounded-xl" />)}
        </div>}
        empty={<div className="empty-state rounded-xl border">
          <BedDouble className="h-10 w-10" />
          <p className="font-medium">No accommodations recorded</p>
          <p className="text-sm text-muted-foreground">
            {canEdit ? "Add the first Papa hotel assignment." : "Accommodations you are cleared to view will appear here."}
          </p>
        </div>}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <AnimatePresence>
            {filtered.map(acc => (
              <motion.div key={acc.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Card className="card-hover h-full">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">
                          {acc.papas?.title ? `${acc.papas.title} ` : ""}{acc.papas?.full_name ?? "Unknown Papa"}
                        </CardTitle>
                        <CardDescription className="mt-1 flex flex-wrap items-center gap-1">
                          <Badge variant="secondary" className="text-xs">{acc.hotel_name}</Badge>
                          {acc.programs?.name && <Badge variant="outline" className="text-xs">{acc.programs.name}</Badge>}
                          {acc.nests?.name && <Badge variant="outline" className="text-xs">Nest: {acc.nests.name}</Badge>}
                        </CardDescription>
                      </div>
                      {(canEdit || canDelete) && (
                        <div className="flex shrink-0 gap-1">
                          {canEdit && (
                            <Button aria-label={`Edit accommodation at ${acc.hotel_name}`} variant="ghost" size="icon" className="h-11 w-11 sm:h-8 sm:w-8" onClick={() => openEdit(acc)}><Pencil className="h-3.5 w-3.5" /></Button>
                          )}
                          {canDelete && (
                            <Button aria-label={`Remove accommodation at ${acc.hotel_name}`}
                              variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-8 sm:w-8"
                              onClick={async () => {
                                const ok = await confirm({ title: "Remove accommodation?", message: `${acc.hotel_name} for ${acc.papas?.full_name ?? "this Papa"}.` })
                                if (ok) deleteMutation.mutate(acc.id)
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-0 text-sm">
                    {acc.location && (
                      <p className="flex items-start gap-2 text-muted-foreground">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {acc.location}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {acc.distance_km != null && (
                        <span className="inline-flex items-center gap-1"><Route className="h-3.5 w-3.5" /> {acc.distance_km} km to Theatre</span>
                      )}
                      {acc.travel_duration_mins != null && (
                        <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> ~{acc.travel_duration_mins} min drive</span>
                      )}
                      {acc.room_info && (
                        <span className="inline-flex items-center gap-1"><KeyRound className="h-3.5 w-3.5" /> {acc.room_info}</span>
                      )}
                    </div>
                    {(acc.check_in || acc.check_out) && (
                      <p className="text-xs text-muted-foreground">
                        {acc.check_in && <>Check-in <span className="font-medium text-foreground">{formatLagosDate(acc.check_in, acc.check_in)}</span></>}
                        {acc.check_in && acc.check_out && " · "}
                        {acc.check_out && <>Check-out <span className="font-medium text-foreground">{formatLagosDate(acc.check_out, acc.check_out)}</span></>}
                      </p>
                    )}
                    {acc.notes && <p className="border-t pt-2 text-xs text-muted-foreground">{acc.notes}</p>}
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </ListState>

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(form) !== JSON.stringify(opened)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Accommodation" : "Add Accommodation"}</DialogTitle>
            <DialogDescription>Duty officers only see accommodations for their own Papa.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }} className="mt-2 space-y-4">
            {choicesFailed && (
              <p role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                Some of the choices below could not be loaded.
                <Button type="button" variant="outline" size="sm" onClick={() => { for (const query of choices) if (query.isError) void query.refetch() }}>Retry</Button>
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="stay-form-papa">Papa *</Label>
                <Select value={form.papa_id} onValueChange={(v) => setForm({ ...form, papa_id: v })}>
                  <SelectTrigger id="stay-form-papa"><SelectValue placeholder="Select Papa…" /></SelectTrigger>
                  <SelectContent>
                    {papaChoices(papas, { programId: form.program_id, selectedId: form.papa_id, programmes: programmes.programmes }).map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="stay-form-programme">Programme</Label>
                <Select value={form.program_id || "none"} onValueChange={(v) => setForm({ ...form, program_id: v === "none" ? "" : v })}>
                  <SelectTrigger id="stay-form-programme"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {programmes.programmes.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="stay-form-hotel">Hotel name *</Label>
              <Input id="stay-form-hotel" value={form.hotel_name} onChange={(e) => setForm({ ...form, hotel_name: e.target.value })} placeholder="e.g. Eko Hotel & Suites" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="stay-form-location">Location / address</Label>
              <Input id="stay-form-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Adetokunbo Ademola St, Victoria Island" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="stay-form-nest">Linked Nest</Label>
                <Select value={form.nest_id || "none"} onValueChange={(v) => setForm({ ...form, nest_id: v === "none" ? "" : v })}>
                  <SelectTrigger id="stay-form-nest"><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {nests.map((n: any) => <SelectItem key={n.id} value={n.id}>{n.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="stay-form-room">Room info</Label>
                <Input id="stay-form-room" value={form.room_info} onChange={(e) => setForm({ ...form, room_info: e.target.value })} placeholder="Suite 1204 (Cave)" />
              </div>
            </div>
            <div className="grid grid-cols-2 large-text:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
              <div className="space-y-2">
                <Label htmlFor="stay-form-check-in">Check-in</Label>
                <Input id="stay-form-check-in" type="date" value={form.check_in} onChange={(e) => setForm({ ...form, check_in: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="stay-form-check-out">Check-out</Label>
                <Input id="stay-form-check-out" type="date" value={form.check_out} onChange={(e) => setForm({ ...form, check_out: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="stay-form-distance">Distance to Theatre (km)</Label>
                <Input id="stay-form-distance" type="number" step="0.1" min="0" value={form.distance_km} onChange={(e) => setForm({ ...form, distance_km: e.target.value })} placeholder="4.5" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="stay-form-drive">Drive time (mins)</Label>
                <Input id="stay-form-drive" type="number" min="0" value={form.travel_duration_mins} onChange={(e) => setForm({ ...form, travel_duration_mins: e.target.value })} placeholder="15" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="stay-form-notes">Notes</Label>
              <Textarea id="stay-form-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Security notes, preferences honoured…" />
            </div>
            <div className="flex gap-2 pt-1">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button type="submit" className="flex-1" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving…" : editing ? "Save Changes" : "Add"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
