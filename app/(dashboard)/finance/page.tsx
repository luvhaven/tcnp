"use client"

import { openStoredFile } from '@/lib/save-file'
import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { useProgrammes } from '@/lib/use-programmes'
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { canAccessFinance } from "@/lib/utils"
import { formatLagosDate } from "@/lib/lagos-date"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { PageHood } from "@/components/route/PageHood"
import { Rows, SearchField, Toolbar } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Upload, Download, Trash2 } from "lucide-react"
import { UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"

// ─── Singleton client ───
const supabase = createClient()

type FinanceDoc = {
  id: string
  title: string
  category: string
  period: string | null
  program_id: string | null
  storage_path: string
  file_name: string
  file_size: number | null
  notes: string | null
  uploaded_by: string | null
  created_at: string
  programs?: { name: string } | null
  users?: { full_name: string | null } | null
}

const CATEGORIES = [
  { value: "report", label: "Report" },
  { value: "budget", label: "Budget" },
  { value: "receipt", label: "Receipt" },
  { value: "invoice", label: "Invoice" },
  { value: "statement", label: "Statement" },
  { value: "other", label: "Other" },
]

const EMPTY_FORM = {
  title: "",
  category: "report",
  period: "",
  program_id: "",
  notes: "",
  file: null as File | null,
}

function formatBytes(bytes: number | null) {
  if (!bytes) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function FinancePage() {
  const { data: currentUser, isLoading: userLoading, isFetching: userFetching, refetch: refetchUser } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()

  const allowed = canAccessFinance(currentUser?.role, currentUser?.has_admin_access)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [filterCategory, setFilterCategory] = useState("all")
  const [search, setSearch] = useState("")
  const [form, setForm] = useState(EMPTY_FORM)
  const formDirty = Object.entries(form).some(([key, value]) => value !== EMPTY_FORM[key as keyof typeof EMPTY_FORM])
  const [openingId, setOpeningId] = useState<string | null>(null)

  const { programmes } = useProgrammes()

  const { data: docs = [], isLoading, isError: listFailed, refetch: refetchList, isRefetching: listRetrying } = useQuery({
    queryKey: ["finance-documents"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("finance_documents")
        .select("*, programs(name), users:uploaded_by(full_name)")
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as FinanceDoc[]
    },
    enabled: allowed,
  })

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return docs.filter(d =>
      (filterCategory === "all" || d.category === filterCategory) &&
      (!needle || d.title.toLowerCase().includes(needle))
    )
  }, [docs, filterCategory, search])
  const filtersActive = filterCategory !== "all" || search.trim() !== ""
  const clearFilters = () => { setFilterCategory("all"); setSearch("") }

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.file || !form.title.trim()) {
      toast.error("Title and file are required")
      return
    }
    const fileError = validateUploadFiles([form.file], UPLOAD_RULES.financeDocument)
    if (fileError) {
      toast.error(fileError)
      return
    }
    setUploading(true)
    try {
      const ext = form.file.name.split(".").pop() || "pdf"
      const path = `${form.category}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: upErr } = await supabase.storage.from("finance-documents").upload(path, form.file, { contentType: form.file.type })
      if (upErr) throw upErr
      const { error: insErr } = await supabase.from("finance_documents").insert({
        title: form.title.trim(),
        category: form.category,
        period: form.period.trim() || null,
        program_id: form.program_id || null,
        storage_path: path,
        file_name: form.file.name,
        file_size: form.file.size,
        notes: form.notes.trim() || null,
        uploaded_by: currentUser?.id ?? null,
      })
      if (insErr) {
        // Without its entry nobody could find or remove the file. Only when the
        // database said no: after a dropped connection the entry may exist, and
        // it would then point at a file that is gone.
        if (insErr.code) await supabase.storage.from("finance-documents").remove([path]).catch(() => {})
        throw insErr
      }
      toast.success("Document uploaded")
      setDialogOpen(false)
      setForm(EMPTY_FORM)
      queryClient.invalidateQueries({ queryKey: ["finance-documents"] })
    } catch (err: any) {
      notifyError(err, "Upload failed")
    } finally {
      setUploading(false)
    }
  }

  const download = async (doc: FinanceDoc) => {
    if (openingId) return
    setOpeningId(doc.id)
    try {
      const { data, error } = await supabase.storage.from("finance-documents").createSignedUrl(doc.storage_path, 300)
      if (error || !data?.signedUrl) throw error ?? new Error("Could not create download link")
      // Added here, not by createSignedUrl: it leaves "&" and "#" as they are,
      // which cuts a name like "Rent & fuel.pdf" short.
      const name = doc.file_name || doc.title
      await openStoredFile(`${data.signedUrl}&download=${encodeURIComponent(name)}`, name)
    } catch (err: any) {
      notifyError(err, "Download failed")
    } finally {
      setOpeningId(null)
    }
  }

  const deleteMutation = useMutation({
    // The entry goes first: if that fails nothing is lost. Only once it is gone
    // is the stored file removed, so a failed delete never leaves an entry
    // whose download is broken.
    mutationFn: async (doc: FinanceDoc) => {
      await mustSave(
        supabase.from("finance_documents").delete().eq("id", doc.id).select("id"),
        "This document could not be deleted. You may not have permission, or it was already removed.",
      )
      const { error: fileError } = await supabase.storage.from("finance-documents").remove([doc.storage_path])
      return { fileLeft: Boolean(fileError) }
    },
    onSuccess: ({ fileLeft }) => {
      if (fileLeft) toast.warning("Document removed, but its stored file could not be deleted. Ask an admin to tidy up storage.")
      else toast.success("Document removed")
      queryClient.invalidateQueries({ queryKey: ["finance-documents"] })
    },
    onError: (err: any) => notifyError(err, "Delete failed"),
  })

  const hood = (more: { description?: React.ReactNode; actions?: React.ReactNode; quick?: React.ReactNode } = {}) => <PageHood title="Finance" badge="Leadership only" {...more} />

  if (userLoading) return <>{hood()}<ListSkeleton label="Loading" /></>

  // Signed in but no profile: it did not load, which is not "not allowed".
  if (!currentUser) {
    return (
      <>
        {hood()}
        <ErrorState className="rounded-xl bg-card" title="We couldn't confirm your access" description="Your profile did not load. Check your connection and try again." onRetry={() => { void refetchUser() }} retrying={userFetching} />
      </>
    )
  }

  if (!allowed) {
    return (
      <>
        {hood()}
        <EmptyState className="rounded-xl bg-card" title="Finance is restricted" description="Financial records are limited to Command, Captains, Vice Captains and Admins." />
      </>
    )
  }

  const listMissing = listFailed && docs.length === 0

  return (
    <>
      {hood({
        description: isLoading || listMissing ? undefined : `${docs.length} ${docs.length === 1 ? "document" : "documents"}`,
        actions: <Button onClick={() => setDialogOpen(true)}><Upload aria-hidden="true" />Upload document</Button>,
        quick: <Button size="icon" aria-label="Upload document" onClick={() => setDialogOpen(true)}><Upload aria-hidden="true" /></Button>,
      })}

      <Toolbar className="gap-x-2">
        <SearchField label="Search document titles" placeholder="Document title" value={search} onChange={(e) => setSearch(e.target.value)} className="flex-[1_1_12rem] nav:flex-none" />
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger aria-label="Filter by category" className="h-12 min-w-0 flex-[1_1_10rem] sm:h-11 nav:max-w-[13rem]"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {filtersActive && !isLoading && !listMissing && <p role="status" className="px-1 text-body tabular-nums text-muted-foreground">{filtered.length} of {docs.length}</p>}
      </Toolbar>

      {listFailed && !listMissing && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
          <span className="min-w-0 flex-[1_1_14rem]"><b className="font-bold">The list could not be refreshed.</b> This is the last one we loaded.</span>
          <Button variant="outline" onClick={() => { void refetchList() }} pending={listRetrying}>Try again</Button>
        </div>
      )}

      {isLoading ? (
        <ListSkeleton label="Loading documents" />
      ) : listMissing ? (
        <ErrorState className="rounded-xl bg-card" onRetry={() => { void refetchList() }} retrying={listRetrying} />
      ) : filtered.length === 0 && docs.length > 0 && filtersActive ? (
        <EmptyState
          className="rounded-xl bg-card"
          title="No documents match these filters"
          description="Try another title or category."
          action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState className="rounded-xl bg-card" title="No documents yet" description="Upload the first financial report or receipt." />
      ) : (
        <Rows aria-label="Financial documents">
          {filtered.map(doc => {
            const category = (CATEGORIES.find(c => c.value === doc.category) ?? CATEGORIES[5]).label
            const deleting = deleteMutation.isPending && deleteMutation.variables?.id === doc.id
            return (
              <li key={doc.id} className="relative flex items-start gap-3 px-3.5 py-3 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden nav:px-4">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-row">{doc.title}</p>
                  <p className="break-words text-caption">{[category, doc.period, doc.programs?.name].filter(Boolean).join(", ")}</p>
                  <p className="break-words text-caption text-muted-foreground">
                    Added {formatLagosDate(doc.created_at)}{doc.users?.full_name && ` by ${doc.users.full_name}`}. <span className="break-all">{doc.file_name}</span>{doc.file_size ? `, ${formatBytes(doc.file_size)}` : ""}
                  </p>
                  {doc.notes && <p className="mt-1 max-w-prose whitespace-pre-line break-words text-body">{doc.notes}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" className="max-sm:w-11 max-sm:px-0" onClick={() => download(doc)} pending={openingId === doc.id} disabled={openingId !== null} aria-label={`Download ${doc.title}`}>
                    {openingId !== doc.id && <Download aria-hidden="true" />}<span className="hidden sm:inline">Download</span>
                  </Button>
                  <Button
                    aria-label={`Delete ${doc.title}`}
                    variant="ghost" size="icon"
                    pending={deleting}
                    disabled={deleteMutation.isPending}
                    onClick={async () => {
                      const ok = await confirm({ title: "Delete document?", message: `"${doc.title}" will be permanently removed.`, confirmText: "Delete", variant: "destructive" })
                      if (ok) deleteMutation.mutate(doc)
                    }}
                  >
                    {!deleting && <Trash2 aria-hidden="true" />}
                  </Button>
                </div>
              </li>
            )
          })}
        </Rows>
      )}

      <Dialog
        open={dialogOpen}
        // Closing during an upload would hide whether it worked.
        onOpenChange={open => { if (open || !uploading) { setDialogOpen(open); if (!open) setForm(EMPTY_FORM) } }}
        dirty={formDirty && !uploading}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload financial document</DialogTitle>
            <DialogDescription>Only leadership can view or download it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpload} className="mt-4 space-y-4">
            <Field id="finance-file" label="File" required>
              {control => <Input {...control} type="file" accept=".pdf,.xls,.xlsx,.csv,.doc,.docx,image/*" className="cursor-pointer" required onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })} />}
            </Field>
            <Field id="finance-title" label="Title" required>
              {control => <Input {...control} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Q2 2026 operations budget" required />}
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="finance-category" label="Category" required>
                {control => (
                  <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="finance-period" label="Period">
                {control => <Input {...control} value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} placeholder="Q2 2026" />}
              </Field>
            </div>
            <Field id="finance-programme" label="Programme">
              {control => (
                <Select value={form.program_id || "none"} onValueChange={(v) => setForm({ ...form, program_id: v === "none" ? "" : v })}>
                  <SelectTrigger {...control}><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field id="finance-notes" label="Notes">
              {control => <Textarea {...control} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg" disabled={uploading}>Cancel</DialogClose>
              <Button type="submit" size="lg" pending={uploading}>{uploading ? "Uploading…" : "Upload"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
