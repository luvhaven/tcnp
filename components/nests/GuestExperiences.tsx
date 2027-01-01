"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { canEditGuestExperiences } from "@/lib/site-unit-permissions"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { Choice, FormWindow, Pair } from "@/components/nests/parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Toolbar } from "@/components/route/PageParts"
import { mustSave } from "@/lib/save-check"
import { Pencil, Trash2 } from "lucide-react"
import { UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"

// ─── Singleton client ───
const supabase = createClient()

type Place = {
  id: string
  name: string
  category: string
  description: string | null
  address: string | null
  city: string | null
  image_paths: string[]
  tips: string | null
  created_at: string
}

const CATEGORIES = [
  { value: "restaurant", label: "Dining" },
  { value: "sightseeing", label: "Sightseeing" },
  { value: "culture", label: "Culture and history" },
  { value: "shopping", label: "Shopping" },
  { value: "nature", label: "Nature" },
  { value: "entertainment", label: "Entertainment" },
  { value: "relaxation", label: "Relaxation" },
  { value: "other", label: "Other" },
]
const categoryLabel = (value: string) => CATEGORIES.find(category => category.value === value)?.label ?? "Other"

const EMPTY_PLACE = { name: "", category: "sightseeing", description: "", address: "", city: "Lagos", tips: "", files: [] as File[] }

function publicUrl(path: string) {
  return supabase.storage.from("hospitality-media").getPublicUrl(path).data.publicUrl
}

/** Places worth a Papa's time. `adding` is the page's one orange button. */
export default function GuestExperiences({ adding, onAdding }: { adding: boolean; onAdding: (next: boolean) => void }) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  // hospitality_places and the hospitality-media bucket accept writes from
  // can_manage_unit('november_nest') only: the Nest head and platform admins.
  const nest = useUnitAccess("november_nest")
  const currentUser = nest.currentUser
  // When the access read fails (nest.loadFailed), the parent Nest page shows
  // the "Could not check your unit access" error with a retry; it reads this
  // same query, so this section does not repeat it.
  const canEdit = canEditGuestExperiences(nest)

  const [editing, setEditing] = useState<Place | null>(null)
  const [uploading, setUploading] = useState(false)
  const [filterCategory, setFilterCategory] = useState("all")
  const [form, setForm] = useState(EMPTY_PLACE)
  // What the form opened with, to tell whether closing it would lose anything.
  const [opened, setOpened] = useState(EMPTY_PLACE)
  const [wasAdding, setWasAdding] = useState(false)
  if (wasAdding !== adding) {
    setWasAdding(adding)
    if (adding) {
      setEditing(null)
      setForm(EMPTY_PLACE)
      setOpened(EMPTY_PLACE)
    }
  }
  const close = () => { setEditing(null); onAdding(false) }
  const words = ({ files, ...rest }: typeof EMPTY_PLACE) => JSON.stringify([rest, files.length])

  const placesQuery = useQuery({
    queryKey: ["hospitality-places"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hospitality_places")
        .select("*")
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []).map((p: any) => ({
        ...p,
        image_paths: Array.isArray(p.image_paths) ? p.image_paths : [],
      })) as Place[]
    },
  })

  const places = placesQuery.data
  const filtered = useMemo(
    () => (places ?? []).filter(p => filterCategory === "all" || p.category === filterCategory),
    [places, filterCategory]
  )

  const savePlace = async () => {
    if (!form.name.trim()) { toast.error("Name is required"); return }
    const fileError = validateUploadFiles(form.files, UPLOAD_RULES.image)
    if (fileError) { toast.error(fileError); return }
    setUploading(true)
    try {
      const imagePaths: string[] = editing ? [...editing.image_paths] : []
      for (const file of form.files) {
        const ext = file.name.split(".").pop() || "jpg"
        const path = `places/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
        const { error } = await supabase.storage.from("hospitality-media").upload(path, file, { contentType: file.type })
        if (error) throw error
        imagePaths.push(path)
      }
      const payload = {
        name: form.name.trim(),
        category: form.category,
        description: form.description.trim() || null,
        address: form.address.trim() || null,
        city: form.city.trim() || null,
        tips: form.tips.trim() || null,
        image_paths: imagePaths,
        updated_at: new Date().toISOString(),
      }
      if (editing) {
        await mustSave(supabase.from("hospitality_places").update(payload).eq("id", editing.id).select("id"))
      } else {
        const { error } = await supabase.from("hospitality_places").insert({ ...payload, created_by: currentUser?.id ?? null })
        if (error) throw error
      }
      toast.success(editing ? "Place updated" : "Place added")
      close()
      queryClient.invalidateQueries({ queryKey: ["hospitality-places"] })
    } catch (err: any) {
      notifyError(err, "Failed to save")
    } finally {
      setUploading(false)
    }
  }

  const deleteMutation = useMutation({
    mutationFn: async (place: Place) => {
      // The place first: a refused delete must not leave it without its photos.
      await mustSave(supabase.from("hospitality_places").delete().eq("id", place.id).select("id"))
      if (place.image_paths.length > 0) {
        await supabase.storage.from("hospitality-media").remove(place.image_paths)
      }
    },
    onSuccess: () => {
      toast.success("Place removed")
      queryClient.invalidateQueries({ queryKey: ["hospitality-places"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete"),
  })

  const openEdit = (place: Place) => {
    setEditing(place)
    const values = {
      name: place.name,
      category: place.category,
      description: place.description ?? "",
      address: place.address ?? "",
      city: place.city ?? "",
      tips: place.tips ?? "",
      files: [],
    }
    setForm(values)
    setOpened(values)
  }

  const change = (next: Partial<typeof EMPTY_PLACE>) => setForm(current => ({ ...current, ...next }))
  const count = (value: string) => (places ?? []).filter(place => value === "all" || place.category === value).length

  return (
    <div className="space-y-4">
      <Toolbar>
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger className="h-11 w-auto min-w-[12rem] max-w-full" aria-label="Which places"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All places{places ? ` (${places.length})` : ""}</SelectItem>
            {CATEGORIES.map(category => <SelectItem key={category.value} value={category.value}>{category.label}{places ? ` (${count(category.value)})` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
      </Toolbar>

      <ListState
        query={placesQuery}
        isEmpty={filtered.length === 0}
        errorTitle="The places did not load"
        skeleton={<div className="grid gap-3 sm:grid-cols-2 min-[1100px]:grid-cols-3" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-72 rounded-xl" />)}</div>}
        empty={(
          <EmptyState
            title={filterCategory === "all" ? "No places yet" : `Nothing under ${categoryLabel(filterCategory)}`}
            description={filterCategory === "all" ? (canEdit ? "Add trusted places to eat, visit and rest while a Papa is with us." : "The Nest head adds trusted places to eat, visit and rest.") : undefined}
            action={filterCategory === "all" ? undefined : <Button type="button" variant="outline" onClick={() => setFilterCategory("all")}>Show all places</Button>}
          />
        )}
      >
        <ul className="grid items-start gap-3 sm:grid-cols-2 min-[1100px]:grid-cols-3">
          {filtered.map(place => (
            <li key={place.id} className="min-w-0">
              <Card className="flex flex-col">
                {place.image_paths.length > 0
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={publicUrl(place.image_paths[0])} alt={place.name} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                  : null}
                <div className="flex flex-1 flex-col gap-2 p-3.5">
                  <div>
                    <h3 className="break-words text-title-sm">{place.name}</h3>
                    <p className="mt-0.5 break-words text-caption text-muted-foreground">{[categoryLabel(place.category), place.address, place.city].filter(Boolean).join(", ")}</p>
                  </div>
                  {place.description && <p className="whitespace-pre-line break-words text-body">{place.description}</p>}
                  {place.tips && <p className="whitespace-pre-line break-words rounded-lg bg-muted px-3 py-2.5 text-caption"><span className="font-semibold">Good to know: </span>{place.tips}</p>}
                  {canEdit && (
                    <div className="mt-auto flex items-center gap-2 pt-1">
                      <Button type="button" variant="outline" size="sm" aria-label={`Edit ${place.name}`} onClick={() => openEdit(place)}><Pencil aria-hidden="true" />Edit</Button>
                      <Button
                        type="button" variant="ghost" size="icon" className="text-destructive-text" aria-label={`Remove ${place.name}`}
                        onClick={async () => {
                          const ok = await confirm({ title: "Remove place?", message: `"${place.name}" will be removed from the guide.`, confirmText: "Remove", variant: "destructive" })
                          if (ok) deleteMutation.mutate(place)
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </ListState>

      <FormWindow
        open={adding || editing !== null}
        onClose={close}
        title={editing ? "Edit place" : "Add a place"}
        description="Every officer can read the guide. The Nest head keeps it."
        dirty={words(form) !== words(opened)}
        onSubmit={() => { void savePlace() }}
        pending={uploading}
        submitLabel={editing ? "Save changes" : "Add place"}
      >
        <Field label="Name" required>{control => <Input {...control} required value={form.name} onChange={event => change({ name: event.target.value })} placeholder="Nike Art Gallery" />}</Field>
        <Pair>
          <Choice label="Category" required value={form.category} onChange={category => change({ category })} options={CATEGORIES} />
          <Field label="City">{control => <Input {...control} value={form.city} onChange={event => change({ city: event.target.value })} />}</Field>
        </Pair>
        <Field label="Address">{control => <Input {...control} value={form.address} onChange={event => change({ address: event.target.value })} placeholder="2 Elegushi Rd, Lekki Phase 1" />}</Field>
        <Field label="Why it is worth a visit">{control => <Textarea {...control} rows={3} value={form.description} onChange={event => change({ description: event.target.value })} />}</Field>
        <Field label="Good to know" hint="Best hours, security, reservations.">{control => <Textarea {...control} rows={2} value={form.tips} onChange={event => change({ tips: event.target.value })} />}</Field>
        <Field label={editing ? "Add more photos" : "Photos"} hint={form.files.length > 0 ? `${form.files.length} ${form.files.length === 1 ? "photo" : "photos"} chosen` : undefined}>
          {control => <Input {...control} type="file" accept="image/*" multiple className="cursor-pointer" onChange={event => change({ files: Array.from(event.target.files ?? []) })} />}
        </Field>
      </FormWindow>
    </div>
  )
}
