"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { AlertTriangle, Droplets, History, NotebookPen, Shirt, Trash2, Users, UtensilsCrossed, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import { initialsOf } from "@/components/den/DenTeam"
import PapaBriefingCard from "@/components/papas/PapaBriefingCard"
import { ROLE_BRIEFING_CONFIG } from "@/lib/constants/papaBriefingFields"
import {
  DEN_GUESTS_KEY,
  DEN_GUEST_NOTE_CATEGORIES,
  DEN_GUEST_NOTE_LABEL,
  DEN_PLAN_KEY,
  hasRecordedNeeds,
  hostingTotals,
  isReturningGuest,
  type DenGuest,
  type DenGuestNoteCategory,
  type DenHostingTotals,
} from "@/lib/den-plan"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  currentUserId: string | null
  /** Head or platform admin: may remove anyone's note. */
  canManage: boolean
  /** Den leads and members with floor access: may correct a Papa's needs (the role-update route checks again). */
  canEditNeeds?: boolean
}

type GuestNote = {
  id: string
  category: DenGuestNoteCategory
  note: string
  program_id: string | null
  created_by: string | null
  created_at: string
  author: { full_name: string | null } | null
  program: { name: string } | null
}

type EarlierRecord = {
  papa_id: string
  program_name: string | null
  start_date: string | null
  note_category: string | null
  note: string | null
  note_author: string | null
  note_created_at: string | null
  dishes: string[] | null
}

type GuestVisit = {
  program_id: string
  program_name: string
  start_date: string | null
  meal_orders: number
  dishes: string[]
  notes: number
}

const guestName = (guest: Pick<DenGuest, "title" | "full_name">) => [guest.title, guest.full_name].filter(Boolean).join(" ")
const day = (value: string | null) => (value ? format(new Date(`${value.slice(0, 10)}T00:00:00`), "d MMM yyyy") : null)

/**
 * Every Papa on a programme, what the Den must prepare for each, and how many
 * people to cater for. The needs are the Papa record's own fields, corrected
 * here by those allowed to; what the Den learns is kept as notes that stay with
 * the guest for every future visit.
 */
export default function DenGuests({ selectedProgram, programName, currentUserId, canManage, canEditNeeds = false }: Props) {
  const scoped = selectedProgram !== "all"
  const [openGuestId, setOpenGuestId] = useState<string | null>(null)

  const guests = useQuery({
    queryKey: [...DEN_GUESTS_KEY, selectedProgram],
    enabled: scoped,
    queryFn: async () => {
      const response = await fetch(`/api/den/guests?programme=${encodeURIComponent(selectedProgram)}`, { cache: "no-store" })
      // Not on this programme is an answer, not a failure to retry.
      if (response.status === 403) return { allowed: false, guests: [] as DenGuest[] }
      if (!response.ok) throw new UserFacingError("We could not load the Papas. Try again.")
      const { guests: rows } = await response.json() as { guests: DenGuest[] }
      return { allowed: true, guests: rows }
    },
  })

  const allowed = guests.data?.allowed !== false
  const list = guests.data?.guests ?? []
  const totals = hostingTotals(list)
  const recorded = list.filter(hasRecordedNeeds).length
  // Read from the list, so a saved change shows in the open window too.
  const openGuest = list.find(guest => guest.id === openGuestId) ?? null

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <Users className="h-5 w-5" aria-hidden="true" />
            Papas and their needs
            {programName && <Badge variant="outline">{programName}</Badge>}
          </CardTitle>
          <CardDescription>
            {scoped && list.length > 0
              ? `${recorded} of ${list.length} have needs recorded. Select a Papa for his full record, his history and the Den's notes.`
              : "Every Papa the Den is hosting on a programme, with his food, water, face towel and special needs."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!scoped ? (
            <ChooseProgramme icon={Users} description="Papas and their needs are shown one programme at a time." className="py-8" />
          ) : (
            <ListState
              query={guests}
              isEmpty={list.length === 0}
              errorTitle="Could not load the Papas"
              skeleton={
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
                  {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-36 rounded-xl" />)}
                </div>
              }
              empty={
                <EmptyState
                  icon={Users}
                  title={allowed ? "No Papas on this programme yet" : "You are not on this programme"}
                  description={allowed
                    ? "They appear here as soon as they are added to the programme."
                    : "Only the Den's Team Lead, its Sub-Team Leads and the Den members on this programme can see its Papas and their needs. Ask the Den's Team Lead to add you."}
                  className="py-8"
                />
              }
            >
            <HostingTotals totals={totals} />
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map(guest => (
                <li key={guest.id}>
                  <button
                    type="button"
                    onClick={() => setOpenGuestId(guest.id)}
                    className="flex h-full w-full flex-col gap-3 rounded-xl border bg-card p-4 text-left transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-elevation-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex items-center gap-3">
                      <Avatar className="h-11 w-11 shrink-0">
                        {guest.profile_photo_url && <AvatarImage src={guest.profile_photo_url} alt="" className="object-top" />}
                        <AvatarFallback>{initialsOf(guest.full_name)}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{guestName(guest)}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[guest.position, guest.organization].filter(Boolean).join(", ") || "Guest"}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      <Badge variant={isReturningGuest(guest) ? "secondary" : "outline"}>
                        {isReturningGuest(guest) ? "Returning guest" : "First visit"}
                      </Badge>
                      <Badge variant="outline">{guest.entourage > 0 ? `Entourage of ${guest.entourage}` : "Entourage not given"}</Badge>
                      {guest.note_count > 0 && <Badge variant="outline">{guest.note_count} Den {guest.note_count === 1 ? "note" : "notes"}</Badge>}
                    </span>
                    <GuestNeeds guest={guest} />
                  </button>
                </li>
              ))}
            </ul>
            </ListState>
          )}
        </CardContent>
      </Card>

      <GuestDialog
        guest={openGuest}
        programId={scoped ? selectedProgram : null}
        currentUserId={currentUserId}
        canManage={canManage}
        canEditNeeds={canEditNeeds}
        onClose={() => setOpenGuestId(null)}
      />
    </>
  )
}

/** How many people are coming, and how much of each thing to prepare. */
function HostingTotals({ totals }: { totals: DenHostingTotals }) {
  const tiles = [
    { label: "People to cater for", value: totals.people, hint: `${totals.papas} ${totals.papas === 1 ? "Papa" : "Papas"} and ${totals.entourage} with them` },
    { label: "Need face towels", value: totals.faceTowels, hint: totals.faceTowels === 1 ? "Papa" : "Papas" },
    { label: "Want water on stage", value: totals.waterOnStage, hint: totals.waterOnStage === 1 ? "Papa" : "Papas" },
    { label: "Have dietary needs", value: totals.dietary, hint: totals.dietary === 1 ? "Papa" : "Papas" },
  ]
  return (
    <div className="mb-4 space-y-2">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(tile => (
          <div key={tile.label} className="rounded-xl border bg-muted/30 p-3">
            <dt className="text-xs font-medium text-muted-foreground">{tile.label}</dt>
            <dd className="mt-1">
              <span className="text-2xl font-semibold tabular-nums">{tile.value}</span>{" "}
              <span className="text-xs text-muted-foreground">{tile.hint}</span>
            </dd>
          </div>
        ))}
      </dl>
      {totals.entourageNotGiven > 0 && (
        <p className="text-sm text-muted-foreground">
          {totals.entourageNotGiven === 1 ? "1 Papa has" : `${totals.entourageNotGiven} Papas have`} no entourage number yet, so more people may come.
        </p>
      )}
    </div>
  )
}

/** One Papa's needs, in full: the end of a shortened line can be the allergy. */
function GuestNeeds({ guest }: { guest: DenGuest }) {
  if (!hasRecordedNeeds(guest)) return <span className="text-sm text-muted-foreground">No needs recorded yet.</span>
  const water = [guest.needs_water_on_stage && "On stage", guest.water_temperature].filter(Boolean).join(", ")
    || (guest.needs_water_on_stage === false ? "Not on stage" : null)
  return (
    <span className="flex flex-col gap-1.5 text-sm">
      {guest.dietary_restrictions && (
        <span className="flex items-start gap-1.5 text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words"><span className="font-medium">Dietary:</span> {guest.dietary_restrictions}</span>
        </span>
      )}
      {guest.food_preferences && <NeedLine icon={UtensilsCrossed} label="Food" value={guest.food_preferences} />}
      {water && <NeedLine icon={Droplets} label="Water" value={water} />}
      {guest.needs_face_towels != null && <NeedLine icon={Shirt} label="Face towels" value={guest.needs_face_towels ? "Yes" : "No"} />}
      {guest.special_requirements && <NeedLine icon={NotebookPen} label="Special" value={guest.special_requirements} />}
    </span>
  )
}

function NeedLine({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <span className="flex items-start gap-1.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 whitespace-pre-line break-words"><span className="font-medium">{label}:</span> {value}</span>
    </span>
  )
}

type GuestRecordProps = {
  programId: string | null
  currentUserId: string | null
  canManage: boolean
  canEditNeeds: boolean
}

function GuestDialog({ guest, onClose, ...props }: GuestRecordProps & { guest: DenGuest | null; onClose: () => void }) {
  const [dirty, setDirty] = useState(false)
  return (
    <Dialog open={Boolean(guest)} dirty={dirty} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        {/* A fresh copy per guest: a note typed for one must never be waiting on the next. */}
        {guest && <GuestRecord key={guest.id} guest={guest} onDirtyChange={setDirty} {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function GuestRecord({ guest, programId, currentUserId, canManage, canEditNeeds, onDirtyChange }: GuestRecordProps & {
  guest: DenGuest
  onDirtyChange: (dirty: boolean) => void
}) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [category, setCategory] = useState<DenGuestNoteCategory>("preference")
  const [text, setText] = useState("")
  const guestId = guest.id
  const [editingNeeds, setEditingNeeds] = useState(false)
  const dirty = Boolean(text.trim()) || editingNeeds
  // One object per row from the server: the card keeps what was just saved until a newer row arrives.
  const papa = useMemo(() => ({ ...guest, entourage_count: guest.entourage }), [guest])
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  const history = useQuery({
    queryKey: [...DEN_GUESTS_KEY, "history", guestId],
    queryFn: async () => {
      const { data, error } = await db.rpc("den_guest_history", { target_papa: guestId })
      if (error) throw error
      return (data ?? []) as GuestVisit[]
    },
  })

  const notes = useQuery({
    queryKey: [...DEN_GUESTS_KEY, "notes", guestId],
    queryFn: async () => {
      const { data, error } = await db
        .from("den_guest_notes")
        .select("id, category, note, program_id, created_by, created_at, author:users!den_guest_notes_created_by_fkey(full_name), program:programs(name)")
        .eq("papa_id", guestId)
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as GuestNote[]
    },
  })

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: DEN_GUESTS_KEY })
    queryClient.invalidateQueries({ queryKey: DEN_PLAN_KEY })
  }, [queryClient])
  const needsSaved = () => {
    refresh()
    // The meal orders show the same dietary needs.
    queryClient.invalidateQueries({ queryKey: ["papa-meal-order-papas"] })
  }

  const addNote = useMutation({
    mutationFn: async () => {
      const { error } = await db.from("den_guest_notes").insert([{
        papa_id: guestId, program_id: programId, category, note: text.trim(), created_by: currentUserId,
      }])
      if (error) throw error
    },
    onSuccess: () => { refresh(); setText(""); toast.success("Note saved for future visits") },
    onError: (error) => notifyError(error, "Could not save this note"),
  })

  const removeNote = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await db.from("den_guest_notes").delete().eq("id", id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to remove this note.")
    },
    onSuccess: () => { refresh(); toast.success("Note removed") },
    onError: (error) => notifyError(error, "Could not remove this note"),
  })

  const visits = history.data ?? []

  const earlier = useQuery({
    queryKey: [...DEN_GUESTS_KEY, "earlier", guestId],
    queryFn: async () => {
      const { data, error } = await db.rpc("den_guest_earlier_records", { target_papa: guestId })
      // Before this function exists there is simply nothing earlier to show.
      // Any other failure is said: an earlier allergy could be in the answer.
      if (error?.code === "PGRST202" || error?.code === "42883") return [] as EarlierRecord[]
      if (error) throw error
      return (data ?? []) as EarlierRecord[]
    },
  })
  const earlierRows = earlier.data ?? []
  const earlierNotes = earlierRows.filter(row => row.note)
  const earlierProgrammes = [...new Set(earlierRows.map(row => row.program_name).filter(Boolean))]
  const earlierDishes = [...new Set(earlierRows.flatMap(row => row.dishes ?? []))]

  return (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3">
                <Avatar className="h-12 w-12">
                  {guest.profile_photo_url && <AvatarImage src={guest.profile_photo_url} alt="" className="object-top" />}
                  <AvatarFallback>{initialsOf(guest.full_name)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  <span className="block truncate">{guestName(guest)}</span>
                  <span className="block truncate text-sm font-normal text-muted-foreground">
                    {[guest.position, guest.organization].filter(Boolean).join(", ") || "Guest"}
                  </span>
                </span>
              </DialogTitle>
              <DialogDescription>
                {isReturningGuest(guest, visits.length) ? "Returning guest" : "First visit"}
                {guest.entourage > 0 && ` · entourage of ${guest.entourage}`}
                {guest.arrival_date && ` · ${day(guest.arrival_date)}${guest.departure_date ? ` to ${day(guest.departure_date)}` : ""}`}
              </DialogDescription>
            </DialogHeader>

            <section className="mt-2 space-y-3">
              <PapaBriefingCard
                heading="What the Den prepares"
                papa={papa}
                config={ROLE_BRIEFING_CONFIG.head_noscar_den}
                canEdit={canEditNeeds}
                onSaved={needsSaved}
                onEditingChange={setEditingNeeds}
              />
              <p className="text-xs text-muted-foreground">These details are the Papa&apos;s own record. Add what the Den learns as a note below.</p>
            </section>

            {earlier.isError && earlier.data === undefined && (
              <p role="alert" className="mt-4 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
                Records from earlier visits could not be loaded, so an allergy noted then may be missing here.{" "}
                <button type="button" className="font-medium underline" onClick={() => void earlier.refetch()}>Try again</button>
              </p>
            )}

            {earlierProgrammes.length > 0 && (
              <section className="mt-4 space-y-2 rounded-xl border border-info/40 bg-info/10 p-3">
                <h3 className="text-sm font-semibold">Earlier visits under the same name</h3>
                <p className="text-xs text-muted-foreground">
                  Recorded for a guest named {guest.full_name} at {earlierProgrammes.join(", ")}. Check it is the same person before relying on it.
                </p>
                {earlierDishes.length > 0 && <p className="text-sm">Ordered then: {earlierDishes.join(", ")}</p>}
                {earlierNotes.length > 0 ? (
                  <ul className="space-y-2">
                    {earlierNotes.map((row, index) => (
                      <li key={`${row.papa_id}-${index}`} className="rounded-lg border bg-background p-2">
                        <Badge variant={row.note_category === "allergy" ? "destructive" : "secondary"}>
                          {DEN_GUEST_NOTE_LABEL[row.note_category as DenGuestNoteCategory] ?? row.note_category}
                        </Badge>
                        <p className="mt-1 whitespace-pre-line text-sm">{row.note}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {row.note_author ?? "A Den officer"}{row.note_created_at && ` · ${format(new Date(row.note_created_at), "d MMM yyyy")}`}{row.program_name && ` · ${row.program_name}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">No notes were written then.</p>}
              </section>
            )}

            <section className="mt-4 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <History className="h-4 w-4" aria-hidden="true" />
                Visits
              </h3>
              <ListState
                query={history}
                isEmpty={visits.length === 0}
                errorTitle="Could not load visits"
                skeleton={<Skeleton className="h-14 rounded-xl" />}
                empty={<p className="text-sm text-muted-foreground">No visits recorded yet.</p>}
              >
                <ul className="divide-y rounded-xl border">
                  {visits.map(visit => (
                    <li key={visit.program_id} className="p-3">
                      <p className="text-sm font-medium">
                        {visit.program_name}
                        {visit.start_date && <span className="font-normal text-muted-foreground"> · {day(visit.start_date)}</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {visit.meal_orders} meal {visit.meal_orders === 1 ? "order" : "orders"} · {visit.notes} {visit.notes === 1 ? "note" : "notes"}
                      </p>
                      {visit.dishes.length > 0 && (
                        <p className="mt-1 text-sm">Ordered: {visit.dishes.join(", ")}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </ListState>
            </section>

            <section className="mt-4 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <NotebookPen className="h-4 w-4" aria-hidden="true" />
                Den notes
              </h3>
              <form
                className="space-y-2 rounded-xl border p-3"
                onSubmit={(event) => { event.preventDefault(); if (text.trim() && !addNote.isPending) addNote.mutate() }}
              >
                <div className="grid gap-2 sm:grid-cols-[180px_1fr]">
                  <div className="space-y-1">
                    <Label htmlFor="den-note-category" className="text-xs">Kind</Label>
                    <Select value={category} onValueChange={(value) => setCategory(value as DenGuestNoteCategory)}>
                      <SelectTrigger id="den-note-category"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {DEN_GUEST_NOTE_CATEGORIES.map(value => (
                          <SelectItem key={value} value={value}>{DEN_GUEST_NOTE_LABEL[value]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="den-note-text" className="text-xs">What should the next team know?</Label>
                    <Textarea
                      id="den-note-text"
                      rows={2}
                      maxLength={1000}
                      placeholder="e.g., Prefers warm water served before he speaks, not during."
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" pending={addNote.isPending} disabled={!text.trim()}>Save note</Button>
                </div>
              </form>

              <ListState
                query={notes}
                isEmpty={(notes.data ?? []).length === 0}
                errorTitle="Could not load notes"
                skeleton={<Skeleton className="h-14 rounded-xl" />}
                empty={<p className="text-sm text-muted-foreground">No notes yet. The first one starts this guest&apos;s record with the Den.</p>}
              >
                <ul className="space-y-2">
                  {(notes.data ?? []).map(note => (
                    <li key={note.id} className="rounded-xl border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <Badge variant={note.category === "allergy" ? "destructive" : "secondary"}>{DEN_GUEST_NOTE_LABEL[note.category] ?? note.category}</Badge>
                        {(canManage || note.created_by === currentUserId) && (
                          <Button
                            aria-label="Remove this note"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 shrink-0"
                            disabled={removeNote.isPending}
                            onClick={async () => {
                              if (await confirm({ message: "Remove this note from the guest's record?", variant: "destructive" })) removeNote.mutate(note.id)
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        )}
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm">{note.note}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {note.author?.full_name ?? "A Den officer"} · {format(new Date(note.created_at), "d MMM yyyy")}
                        {note.program?.name && ` · ${note.program.name}`}
                      </p>
                    </li>
                  ))}
                </ul>
              </ListState>
            </section>
          </>
  )
}
