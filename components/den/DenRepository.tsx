"use client"

import { openStoredFile } from "@/lib/save-file"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { ExternalLink, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { DEN_BUCKET, DEN_REPOSITORY_CATEGORIES, DEN_REPOSITORY_CATEGORY_LABEL, DEN_REPOSITORY_KEY, fileRejection, formatBytes, kindForMime, normalizeLink, parseTags, storagePathFor, toPrefixQuery, type DenRepositoryCategory, type DenRepositoryItem } from "@/lib/den-repository"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Choice, FormWindow, Pair, RecordRow } from "@/components/nests/parts"
import { Rows, SearchField, Segmented, Toolbar } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { Field } from "@/components/ui/field"

type Props = {
  /** Head of November (Den) or a platform admin: manages the repository. */
  canManage: boolean
  currentUserId: string | null
  selectedProgram: string // 'all' or a program id
  programName: string | null
}

type Source = "file" | "link" | "note"

const COLUMNS = "id, title, description, category, kind, storage_path, file_name, mime_type, size_bytes, external_url, body, tags, program_id, source_report_id, created_at"
const EMPTY_FORM = { source: "file" as Source, title: "", description: "", category: "sop" as DenRepositoryCategory, tags: "", link: "", body: "", file: null as File | null, forProgramme: false }

/**
 * The Den's institutional memory. One search box over everything — titles,
 * tags, descriptions, file names and the full text of notes and reports — so
 * what was learned at one programme is found before the next.
 */
export default function DenRepository({ canManage, currentUserId, selectedProgram, programName }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const confirm = useConfirm()

  const [search, setSearch] = useState("")
  const [category, setCategory] = useState<"all" | DenRepositoryCategory>("all")
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [reading, setReading] = useState<DenRepositoryItem | null>(null)

  const prefixQuery = toPrefixQuery(search)

  const items = useQuery({
    queryKey: [...DEN_REPOSITORY_KEY, "items", prefixQuery, category],
    queryFn: async () => {
      let query = db.from("den_repository_items").select(COLUMNS).order("created_at", { ascending: false }).limit(200)
      if (category !== "all") query = query.eq("category", category)
      if (prefixQuery) query = query.textSearch("search", prefixQuery, { config: "simple" })
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as DenRepositoryItem[]
    },
    placeholderData: previous => previous,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: DEN_REPOSITORY_KEY })

  const addItem = useMutation({
    mutationFn: async () => {
      const base = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        category: form.category,
        tags: parseTags(form.tags),
        program_id: form.forProgramme && selectedProgram !== "all" ? selectedProgram : null,
        created_by: currentUserId,
      }
      if (form.source === "link") {
        const url = normalizeLink(form.link)
        if (!url) throw new UserFacingError("Enter a link that starts with https://")
        const { error } = await db.from("den_repository_items").insert([{ ...base, kind: "link", external_url: url }])
        if (error) throw error
        return
      }
      if (form.source === "note") {
        if (!form.body.trim()) throw new UserFacingError("Write the note before saving it.")
        const { error } = await db.from("den_repository_items").insert([{ ...base, kind: "note", body: form.body.trim() }])
        if (error) throw error
        return
      }
      const file = form.file
      if (!file) throw new UserFacingError("Choose a file to upload.")
      const rejection = fileRejection(file)
      if (rejection) throw new UserFacingError(rejection)
      const path = storagePathFor("library", file.name, crypto.randomUUID())
      const { error: uploadError } = await supabase.storage.from(DEN_BUCKET).upload(path, file, { contentType: file.type })
      if (uploadError) throw uploadError
      const { error } = await db.from("den_repository_items").insert([{
        ...base, kind: kindForMime(file.type), storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size,
      }])
      if (error) {
        // Do not leave a file behind that nothing points to.
        await supabase.storage.from(DEN_BUCKET).remove([path])
        throw error
      }
    },
    onSuccess: () => { refresh(); setAddOpen(false); setForm(EMPTY_FORM); toast.success("Added to the repository") },
    onError: (error) => notifyError(error, "Could not add this to the repository"),
  })

  const removeItem = useMutation({
    mutationFn: async (item: DenRepositoryItem) => {
      const { data, error } = await db.from("den_repository_items").delete().eq("id", item.id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to remove this.")
      // The record is gone first, so a failed file removal can never leave a broken entry behind.
      if (item.storage_path) await supabase.storage.from(DEN_BUCKET).remove([item.storage_path])
    },
    onSuccess: () => { refresh(); toast.success("Removed from the repository") },
    onError: (error) => notifyError(error, "Could not remove this"),
  })

  const open = async (item: DenRepositoryItem) => {
    if (item.storage_path) {
      const { data, error } = await supabase.storage.from(DEN_BUCKET).createSignedUrl(item.storage_path, 300)
      if (error || !data?.signedUrl) { notifyError(error ?? new Error("no link"), "Could not open this file"); return }
      try { await openStoredFile(data.signedUrl, item.storage_path.split("/").pop() || "document") }
      catch (openError) { notifyError(openError, "Could not open this file") }
    } else if (item.external_url) {
      window.open(item.external_url, "_blank", "noopener,noreferrer")
    } else {
      setReading(item)
    }
  }

  const list = items.data ?? []
  const filtered = Boolean(prefixQuery) || category !== "all"

  useHoodAction(canManage ? "Add" : null, () => { setForm(EMPTY_FORM); setAddOpen(true) })
  const rejection = form.file ? fileRejection(form.file) : null

  return (
    <div className="space-y-4">
      <Toolbar>
        <SearchField label="Search the repository" placeholder="Titles, tags, notes, reports" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Select value={category} onValueChange={(value) => setCategory(value as typeof category)}>
          <SelectTrigger className="h-11 w-full nav:w-52" aria-label="Filter by kind"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everything</SelectItem>
            {DEN_REPOSITORY_CATEGORIES.map(value => <SelectItem key={value} value={value}>{DEN_REPOSITORY_CATEGORY_LABEL[value]}</SelectItem>)}
          </SelectContent>
        </Select>
      </Toolbar>

      <ListState
        query={items}
        isEmpty={list.length === 0}
        errorTitle="The repository did not load"
        empty={<EmptyState
          title={filtered ? "Nothing matches" : "The repository is empty"}
          description={filtered
            ? "Try fewer or different words, or look in Everything."
            : canManage ? "Start with the documents the team asks for most: the Den SOP, set-up guide and report template." : "The Team Lead adds documents here."}
          action={filtered ? <Button type="button" variant="outline" onClick={() => { setSearch(""); setCategory("all") }}>Clear search</Button> : undefined}
        />}
      >
        <Rows>
          {list.map(item => (
            <RecordRow
              key={item.id}
              title={item.title}
              actions={(
                <>
                  <Button type="button" size="sm" variant="outline" aria-label={`${item.storage_path || item.external_url ? "Open" : "Read"} ${item.title}`} onClick={() => open(item)}>
                    {item.storage_path || item.external_url ? <ExternalLink aria-hidden="true" /> : null}
                    {item.storage_path ? "Open file" : item.external_url ? "Open link" : "Read"}
                  </Button>
                  {/* A filed report is managed from the Reports tab, where deleting it also removes its media. */}
                  {canManage && !item.source_report_id && (
                    <Button
                      type="button" aria-label={`Remove ${item.title}`}
                      variant="ghost" size="icon" className="text-destructive-text"
                      disabled={removeItem.isPending}
                      onClick={async () => { if (await confirm({ message: `Remove "${item.title}" from the repository? This cannot be undone.`, variant: "destructive" })) removeItem.mutate(item) }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </>
              )}
            >
              <p>{[DEN_REPOSITORY_CATEGORY_LABEL[item.category] ?? item.category, item.size_bytes && formatBytes(item.size_bytes), format(new Date(item.created_at), "d MMM yyyy")].filter(Boolean).join(", ")}</p>
              {item.description && <p className="text-foreground">{item.description}</p>}
              {item.tags.length > 0 && <p>Tags: {item.tags.join(", ")}</p>}
            </RecordRow>
          ))}
        </Rows>
      </ListState>

      <FormWindow
        open={addOpen}
        onClose={() => setAddOpen(false)}
        dirty={JSON.stringify({ ...form, file: null }) !== JSON.stringify({ ...EMPTY_FORM, file: null }) || Boolean(form.file)}
        title="Add to the repository"
        description="A file, a link, or a note the team can search."
        onSubmit={() => { if (form.title.trim()) addItem.mutate() }}
        pending={addItem.isPending}
        disabled={!form.title.trim() || (form.source === "file" && (!form.file || Boolean(rejection)))}
        submitLabel={form.source === "file" ? "Upload" : "Save"}
      >
        <Segmented
          label="What are you adding?" value={form.source} onChange={(source: Source) => setForm({ ...form, source })} className="flex w-full"
          options={[{ value: "file", label: "File" }, { value: "link", label: "Link" }, { value: "note", label: "Note" }]}
        />

        {form.source === "file" && (
          <Field id="den-repo-file" label="File" required error={rejection} hint={form.file ? `${form.file.name}, ${formatBytes(form.file.size)}` : "Documents, photos and videos up to 50 MB each."}>
            {control => (
              <Input
                {...control}
                type="file"
                required
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null
                  setForm({ ...form, file, title: form.title || (file ? file.name.replace(/\.[^.]+$/, "") : "") })
                }}
              />
            )}
          </Field>
        )}
        {form.source === "link" && <Field id="den-repo-link" label="Link" required>{control => <Input {...control} type="url" required placeholder="https://" value={form.link} onChange={(event) => setForm({ ...form, link: event.target.value })} />}</Field>}
        {form.source === "note" && <Field id="den-repo-body" label="Note" required>{control => <Textarea {...control} required rows={8} maxLength={20000} placeholder="Write the procedure or guidance here. Every word is searchable." value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />}</Field>}

        <Field id="den-repo-title" label="Title" required>{control => <Input {...control} required maxLength={200} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />}</Field>
        <Pair>
          <Choice
            id="den-repo-category" label="Kind" value={form.category} onChange={(value) => setForm({ ...form, category: value as DenRepositoryCategory })}
            options={DEN_REPOSITORY_CATEGORIES.filter(value => value !== "report").map(value => ({ value, label: DEN_REPOSITORY_CATEGORY_LABEL[value] }))}
          />
          <Field id="den-repo-tags" label="Tags" hint="Put a comma between them.">{control => <Input {...control} placeholder="set-up, catering" value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} />}</Field>
        </Pair>
        <Field id="den-repo-description" label="Description">{control => <Input {...control} maxLength={300} placeholder="What this is and when to use it" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />}</Field>
        {selectedProgram !== "all" && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body">
            <input type="checkbox" className="h-6 w-6 shrink-0 accent-[hsl(var(--foreground))]" checked={form.forProgramme} onChange={(event) => setForm({ ...form, forProgramme: event.target.checked })} />
            This belongs to {programName ?? "the selected programme"}
          </label>
        )}
      </FormWindow>

      <Dialog open={Boolean(reading)} onOpenChange={(isOpen) => { if (!isOpen) setReading(null) }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{reading?.title}</DialogTitle>
            {reading?.description && <DialogDescription>{reading.description}</DialogDescription>}
          </DialogHeader>
          <p className="mt-3 whitespace-pre-line break-words text-body-lg">{reading?.body}</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}
