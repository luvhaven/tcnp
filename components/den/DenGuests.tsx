"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { ChevronRight, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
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
import { fetchDenGuests } from "@/lib/den-guests"
import {
  DEN_GUESTS_KEY, DEN_GUEST_NOTE_CATEGORIES, DEN_GUEST_NOTE_LABEL, DEN_PLAN_KEY, hasRecordedNeeds, hostingTotals, isReturningGuest,
  type DenGuest, type DenGuestNoteCategory, type DenHostingTotals,
} from "@/lib/den-plan"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Row, Rows, Section } from "@/components/route/PageParts"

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
      const rows = await fetchDenGuests(selectedProgram)
      return { allowed: rows !== null, guests: rows ?? [] }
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
      {!scoped ? (
        <ChooseProgramme description="Papas and their needs are shown one programme at a time." className="rounded-xl bg-card" />
      ) : (
        <Section title="Papas and their needs" count={guests.data ? list.length : undefined}>
          {list.length > 0 && (
            <p className="mb-2 px-2 text-caption text-muted-foreground nav:px-0">{recorded} of {list.length} have needs recorded{programName && ` for ${programName}`}. Open a Papa for his full record and the Den&apos;s notes.</p>
          )}
          <ListState
            query={guests}
            isEmpty={list.length === 0}
            errorTitle="The Papas did not load"
            empty={(
              <EmptyState
                title={allowed ? "No Papas on this programme yet" : "You are not on this programme"}
                description={allowed
                  ? "They appear here as soon as they are added to the programme."
                  : "Only the Den's Team Lead, its Sub-Team Leads and the Den members on this programme can see its Papas and their needs. Ask the Den's Team Lead to add you."}
              />
            )}
          >
            <HostingTotals totals={totals} />
            <Rows>
              {list.map(guest => (
                <Row
                  key={guest.id}
                  onOpen={() => setOpenGuestId(guest.id)}
                  leading={(
                    <Avatar>
                      {guest.profile_photo_url && <AvatarImage src={guest.profile_photo_url} alt="" className="object-top" />}
                      <AvatarFallback>{initialsOf(guest.full_name)}</AvatarFallback>
                    </Avatar>
                  )}
                  title={guestName(guest)}
                  detail={(
                    <>
                      <span className="block">{[guest.position, guest.organization].filter(Boolean).join(", ") || "Guest"}</span>
                      <span className="block">
                        {[
                          isReturningGuest(guest) ? "Returning guest" : "First visit",
                          guest.entourage > 0 ? `entourage of ${guest.entourage}` : "entourage not given",
                          guest.note_count > 0 && `${guest.note_count} Den ${guest.note_count === 1 ? "note" : "notes"}`,
                        ].filter(Boolean).join(", ")}
                      </span>
                      <GuestNeeds guest={guest} />
                    </>
                  )}
                  trailing={<ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
                />
              ))}
            </Rows>
          </ListState>
        </Section>
      )}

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
  const papas = (count: number) => (count === 1 ? "Papa" : "Papas")
  const figures = [
    { label: "People to cater for", value: totals.people, hint: `${totals.papas} ${papas(totals.papas)} and ${totals.entourage} with them` },
    { label: "Need face towels", value: totals.faceTowels, hint: papas(totals.faceTowels) },
    { label: "Want water on stage", value: totals.waterOnStage, hint: papas(totals.waterOnStage) },
    { label: "Have dietary needs", value: totals.dietary, hint: papas(totals.dietary) },
  ]
  return (
    <div className="mb-3 rounded-xl bg-card px-4 py-3.5 text-card-foreground">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 nav:grid-cols-4">
        {figures.map(figure => (
          <div key={figure.label} className="min-w-0 break-words">
            <dt className="text-caption text-muted-foreground">{figure.label}</dt>
            <dd>
              <span className="block text-[1.75rem] font-extrabold leading-8 tabular-nums">{figure.value}</span>{" "}
              <span className="text-caption text-muted-foreground">{figure.hint}</span>
            </dd>
          </div>
        ))}
      </dl>
      {totals.entourageNotGiven > 0 && (
        <p className="mt-3 border-t border-border pt-3 text-body text-muted-foreground">
          {totals.entourageNotGiven === 1 ? "1 Papa has" : `${totals.entourageNotGiven} Papas have`} no entourage number yet, so more people may come.
        </p>
      )}
    </div>
  )
}

/** One Papa's needs, in full: the end of a shortened line can be the allergy. */
function GuestNeeds({ guest }: { guest: DenGuest }) {
  if (!hasRecordedNeeds(guest)) return <span className="block">No needs recorded yet.</span>
  const water = [guest.needs_water_on_stage && "On stage", guest.water_temperature].filter(Boolean).join(", ")
    || (guest.needs_water_on_stage === false ? "Not on stage" : null)
  const needs: [string, string | null][] = [
    ["Food", guest.food_preferences],
    ["Water", water],
    ["Face towels", guest.needs_face_towels == null ? null : guest.needs_face_towels ? "Yes" : "No"],
    ["Special", guest.special_requirements],
  ]
  return (
    <span className="mt-1 block whitespace-pre-line text-foreground">
      {guest.dietary_restrictions && <span className="block font-bold">Dietary: {guest.dietary_restrictions}</span>}
      {needs.map(([label, value]) => value && <span key={label} className="block"><span className="text-muted-foreground">{label}:</span> {value}</span>)}
    </span>
  )
}

/** One part of the record, with a line above it. */
const PART = "mt-5 border-t border-border pt-4"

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
      <DialogContent className="max-w-2xl">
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
          <Avatar className="h-14 w-14">
            {guest.profile_photo_url && <AvatarImage src={guest.profile_photo_url} alt="" className="object-top" />}
            <AvatarFallback>{initialsOf(guest.full_name)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 break-words">
            <span className="block">{guestName(guest)}</span>
            <span className="block text-caption font-normal text-muted-foreground">
              {[guest.position, guest.organization].filter(Boolean).join(", ") || "Guest"}
            </span>
          </span>
        </DialogTitle>
        <DialogDescription>
          {[
            isReturningGuest(guest, visits.length) ? "Returning guest" : "First visit",
            guest.entourage > 0 && `entourage of ${guest.entourage}`,
            guest.arrival_date && `${day(guest.arrival_date)}${guest.departure_date ? ` to ${day(guest.departure_date)}` : ""}`,
          ].filter(Boolean).join(", ")}
        </DialogDescription>
      </DialogHeader>

      {earlier.isError && earlier.data === undefined && (
        <p role="alert" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
          <span className="min-w-0 flex-1 basis-52">Records from earlier visits could not be loaded, so an allergy noted then may be missing here.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void earlier.refetch()}>Try again</Button>
        </p>
      )}

      <section className="mt-2">
        {/* The card's own padding, taken back so its words line up with the rest. */}
        <div className="-mx-4">
          <PapaBriefingCard
            heading="What the Den prepares"
            papa={papa}
            config={ROLE_BRIEFING_CONFIG.head_noscar_den}
            canEdit={canEditNeeds}
            onSaved={needsSaved}
            onEditingChange={setEditingNeeds}
          />
        </div>
        <p className="text-caption text-muted-foreground">These details are the Papa&apos;s own record. Add what the Den learns as a note below.</p>
      </section>

      {earlierProgrammes.length > 0 && (
        <section className={PART}>
          <h3 className="text-title-sm">Earlier visits under the same name</h3>
          <p className="mt-0.5 text-caption text-muted-foreground">
            Recorded for a guest named {guest.full_name} at {earlierProgrammes.join(", ")}. Check it is the same person before relying on it.
          </p>
          {earlierDishes.length > 0 && <p className="mt-2 text-body">Ordered then: {earlierDishes.join(", ")}</p>}
          {earlierNotes.length > 0 ? (
            <ul className="divide-y divide-border">
              {earlierNotes.map((row, index) => (
                <li key={`${row.papa_id}-${index}`} className="break-words py-3">
                  <p className="whitespace-pre-line text-body">
                    <span className="font-bold">{DEN_GUEST_NOTE_LABEL[row.note_category as DenGuestNoteCategory] ?? row.note_category}: </span>{row.note}
                  </p>
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    {[row.note_author ?? "A Den officer", row.note_created_at && format(new Date(row.note_created_at), "d MMM yyyy"), row.program_name].filter(Boolean).join(", ")}
                  </p>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-body text-muted-foreground">No notes were written then.</p>}
        </section>
      )}

      <section className={PART}>
        <h3 className="text-title-sm">Den notes</h3>
        <ListState
          query={notes}
          isEmpty={(notes.data ?? []).length === 0}
          errorTitle="The notes did not load"
          skeleton={<Skeleton className="mt-2 h-14 rounded-lg" />}
          empty={<p className="mt-1 text-body text-muted-foreground">No notes yet. The first one starts this guest&apos;s record with the Den.</p>}
        >
          <ul className="divide-y divide-border">
            {(notes.data ?? []).map(note => (
              <li key={note.id} className="flex items-start gap-2 py-3">
                <div className="min-w-0 flex-1 break-words">
                  <p className="whitespace-pre-line text-body"><span className="font-bold">{DEN_GUEST_NOTE_LABEL[note.category] ?? note.category}: </span>{note.note}</p>
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    {[note.author?.full_name ?? "A Den officer", format(new Date(note.created_at), "d MMM yyyy"), note.program?.name].filter(Boolean).join(", ")}
                  </p>
                </div>
                {(canManage || note.created_by === currentUserId) && (
                  <Button
                    type="button"
                    aria-label="Remove this note"
                    variant="ghost"
                    size="icon"
                    className="-mt-2 text-destructive-text"
                    disabled={removeNote.isPending}
                    onClick={async () => {
                      if (await confirm({ message: "Remove this note from the guest's record?", variant: "destructive" })) removeNote.mutate(note.id)
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ListState>
        <form
          className="mt-3 space-y-3 rounded-lg bg-muted p-3.5 [--sf:var(--muted)]"
          onSubmit={(event) => { event.preventDefault(); if (text.trim() && !addNote.isPending) addNote.mutate() }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="den-note-text">What should the next team know?</Label>
            <Textarea
              id="den-note-text"
              rows={2}
              maxLength={1000}
              placeholder="Prefers warm water served before he speaks, not during."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0 flex-[1_1_11rem] space-y-1.5 sm:max-w-[14rem]">
              <Label htmlFor="den-note-category">Kind</Label>
              <Select value={category} onValueChange={(value) => setCategory(value as DenGuestNoteCategory)}>
                <SelectTrigger id="den-note-category" className="h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DEN_GUEST_NOTE_CATEGORIES.map(value => (
                    <SelectItem key={value} value={value}>{DEN_GUEST_NOTE_LABEL[value]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" pending={addNote.isPending} disabled={!text.trim()}>Save note</Button>
          </div>
        </form>
      </section>

      <section className={PART}>
        <h3 className="text-title-sm">Visits</h3>
        <ListState
          query={history}
          isEmpty={visits.length === 0}
          errorTitle="The visits did not load"
          skeleton={<Skeleton className="mt-2 h-14 rounded-lg" />}
          empty={<p className="mt-1 text-body text-muted-foreground">No visits recorded yet.</p>}
        >
          <ul className="divide-y divide-border">
            {visits.map(visit => (
              <li key={visit.program_id} className="break-words py-3">
                <p className="text-row">
                  {visit.program_name}
                  {visit.start_date && <span className="font-normal text-muted-foreground">, {day(visit.start_date)}</span>}
                </p>
                <p className="text-caption text-muted-foreground">
                  {visit.meal_orders} meal {visit.meal_orders === 1 ? "order" : "orders"}, {visit.notes} {visit.notes === 1 ? "note" : "notes"}
                </p>
                {visit.dishes.length > 0 && <p className="mt-0.5 text-body">Ordered: {visit.dishes.join(", ")}</p>}
              </li>
            ))}
          </ul>
        </ListState>
      </section>
    </>
  )
}
