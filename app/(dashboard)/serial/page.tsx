"use client"

import { Suspense, useMemo, useRef, useState } from "react"
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import {
  SERIAL_SIGNED_URL_BATCH, SERIAL_SIGNED_URL_REFRESH_MS, SERIAL_SIGNED_URL_SECONDS, chunk, serialPermissions,
  serialStoragePaths, signedUrlMap,
} from "@/lib/site-unit-permissions"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { ExternalLink, Upload, Instagram, Trash2, Link2 } from "lucide-react"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, useAddressTab } from "@/components/units/unit-work-tabs"
import { uploadErrorForUser } from "@/lib/headshot-image"
import { describeBatchUpload, UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { ErrorState } from "@/components/ui/error-state"
import { EmptyState } from "@/components/ui/empty-state"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { mustSave } from "@/lib/save-check"
import { openStoredFile } from "@/lib/save-file"
import { useProgrammes } from "@/lib/use-programmes"
import SerialMediaPreview from "./SerialMediaPreview"
import { SERIAL_LIMIT, SERIAL_PAGE, originalFileName } from "./serial-gallery"

// ─── Singleton client ───
const supabase = createClient()

type MediaAsset = {
  id: string
  program_id: string | null
  papa_id: string | null
  uploaded_by: string
  title: string | null
  caption: string | null
  category: string
  media_type: "image" | "video"
  storage_path: string
  status: "raw" | "editing" | "edited" | "posted"
  instagram_url: string | null
  created_at: string
  programs?: { name: string } | null
  users?: { full_name: string | null } | null
}

const CATEGORIES = [
  { value: "arrival", label: "Arrival" },
  { value: "pickup", label: "Pickup" },
  { value: "eagle_square", label: "Eagle Square" },
  { value: "theatre", label: "Theatre" },
  { value: "bts", label: "Behind the Scenes" },
  { value: "other", label: "Other" },
]

const STATUSES = [
  { value: "raw", label: "Raw" },
  { value: "editing", label: "In edit" },
  { value: "edited", label: "Edited" },
  { value: "posted", label: "Posted" },
]

const SERIAL_LINE = "Photos and videos, from capture to Instagram"
const EMPTY_FORM = { title: "", caption: "", category: "arrival", program_id: "", files: [] as File[] }

function statusMeta(status: string) {
  return STATUSES.find(s => s.value === status) ?? STATUSES[0]
}

/**
 * 'serial-media' is a private bucket (raw, unapproved capture), so files are
 * shown through short-lived signed URLs, signed in batches and refreshed
 * before they expire. The storage SELECT policy admits the same people as
 * media_assets: Serial members, Command and admins.
 */
async function signSerialPaths(paths: string[]): Promise<Record<string, string>> {
  const batches = await Promise.all(chunk(paths, SERIAL_SIGNED_URL_BATCH).map(async (batch) => {
    const { data, error } = await supabase.storage.from("serial-media").createSignedUrls(batch, SERIAL_SIGNED_URL_SECONDS)
    if (error) throw error
    return signedUrlMap(data as any)
  }))
  return Object.assign({}, ...batches)
}

/** Only published Instagram links: https on instagram.com (any subdomain) or instagr.am. */
function isInstagramUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:") return false
    const host = url.hostname.toLowerCase()
    return host === "instagram.com" || host.endsWith(".instagram.com") || host === "instagr.am" || host.endsWith(".instagr.am")
  } catch {
    return false
  }
}

export default function SerialPage() {
  // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<SerialLoading />}>
      <SerialContent />
    </Suspense>
  )
}

function SerialLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading Serial">
      <PageHood title="Serial" description={SERIAL_LINE} />
      <GallerySkeleton />
    </div>
  )
}

function GallerySkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-64 rounded-xl" />)}
    </div>
  )
}

function SerialContent() {
  const { data: currentUser, isLoading: userLoading } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  /** Files finished out of the batch, shown while uploading and after a partial failure. */
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null)
  const [filterProgram, setFilterProgram] = useState("all")
  const [filterCategory, setFilterCategory] = useState("all")
  const [filterStatus, setFilterStatus] = useState("all")
  const [shown, setShown] = useState(SERIAL_PAGE)
  /** A new filter starts again from the first page. */
  const filterBy = (set: (value: string) => void) => (value: string) => { set(value); setShown(SERIAL_PAGE) }
  const [igEditing, setIgEditing] = useState<MediaAsset | null>(null)
  const [igUrl, setIgUrl] = useState("")
  const [igError, setIgError] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)

  // One rule: Serial access comes from membership only (plus Command and
  // admins). Each flag mirrors the media_assets / serial-media policies.
  const serial = useUnitAccess("serial")
  const permissions = serialPermissions(serial, currentUser?.id)
  const allowed = permissions.canView
  // Tasks and Programme team: Serial members and Command (the components decide who edits).
  const canSeeWork = canSeeUnitWork(serial)
  const [pageTab, selectPageTab] = useAddressTab(canSeeWork ? ["media", "tasks", "team"] : ["media"])

  const { programmes } = useProgrammes()

  const list = useQuery({
    queryKey: ["serial-media"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("media_assets")
        .select("*, programs(name), users:uploaded_by(full_name)")
        .order("created_at", { ascending: false })
        .limit(SERIAL_LIMIT)
      if (error) throw error
      return (data ?? []) as MediaAsset[]
    },
    enabled: allowed,
  })

  const assets = useMemo(() => list.data ?? [], [list.data])
  const storagePaths = useMemo(() => serialStoragePaths(assets), [assets])
  const signedUrls = useQuery({
    // Outside the ["serial-media"] prefix, so editing an asset does not re-sign
    // (and reload) every file; only a new path set or the refresh does.
    queryKey: ["serial-media-urls", storagePaths],
    queryFn: () => signSerialPaths(storagePaths),
    enabled: allowed && storagePaths.length > 0,
    staleTime: SERIAL_SIGNED_URL_REFRESH_MS,
    refetchInterval: SERIAL_SIGNED_URL_REFRESH_MS,
    // Keep showing the last URLs while new ones are signed.
    placeholderData: keepPreviousData,
  })
  const mediaUrl = (path: string) => signedUrls.data?.[path] ?? null

  const filtered = useMemo(() => assets.filter(a => {
    if (filterProgram !== "all" && a.program_id !== filterProgram) return false
    if (filterCategory !== "all" && a.category !== filterCategory) return false
    if (filterStatus !== "all" && a.status !== filterStatus) return false
    return true
  }), [assets, filterProgram, filterCategory, filterStatus])

  const filtersActive = filterProgram !== "all" || filterCategory !== "all" || filterStatus !== "all"
  const clearFilters = () => {
    setFilterProgram("all")
    setFilterCategory("all")
    setFilterStatus("all")
    setShown(SERIAL_PAGE)
  }

  const stats = useMemo(() => ({
    total: assets.length,
    posted: assets.filter(a => a.status === "posted").length,
    inFlight: assets.filter(a => a.status === "editing" || a.status === "edited").length,
  }), [assets])

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentUser || form.files.length === 0) {
      toast.error("Choose at least one photo or video.")
      return
    }
    const fileError = validateUploadFiles(form.files, UPLOAD_RULES.media)
    if (fileError) {
      toast.error(fileError)
      return
    }
    setUploading(true)
    // Each file leaves form.files as soon as it is stored and recorded, so a
    // retry after a partial failure sends only what is left (no duplicates).
    const batch = [...form.files]
    let ok = 0
    setUploadProgress({ done: 0, total: batch.length })
    try {
      for (const file of batch) {
        const isVideo = file.type.startsWith("video/")
        const ext = (file.name.split(".").pop() || (isVideo ? "mp4" : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "")
        const path = `${form.program_id || "untagged"}/${crypto.randomUUID()}.${ext}`
        const { error: upErr } = await supabase.storage.from("serial-media").upload(path, file, { contentType: file.type })
        if (upErr) throw uploadErrorForUser(upErr)
        const { error: insErr } = await supabase.from("media_assets").insert({
          program_id: form.program_id || null,
          uploaded_by: currentUser.id,
          title: form.title || file.name,
          caption: form.caption || null,
          category: form.category,
          media_type: isVideo ? "video" : "image",
          storage_path: path,
        })
        if (insErr) {
          // Do not leave an orphaned file behind a failed record.
          await supabase.storage.from("serial-media").remove([path])
          throw insErr
        }
        ok++
        setForm(current => ({ ...current, files: current.files.filter(f => f !== file) }))
        setUploadProgress({ done: ok, total: batch.length })
      }
      toast.success(describeBatchUpload(ok, batch.length))
      setUploadOpen(false)
      setUploadProgress(null)
      setForm(EMPTY_FORM)
      if (fileInputRef.current) fileInputRef.current.value = ""
    } catch (err: any) {
      notifyError(err, "Upload failed", { description: describeBatchUpload(ok, batch.length) })
    } finally {
      setUploading(false)
      if (ok > 0) void queryClient.invalidateQueries({ queryKey: ["serial-media"] })
    }
  }

  const statusMutation = useMutation({
    mutationFn: async ({ id, status, instagram_url }: { id: string; status?: string; instagram_url?: string | null }) => {
      const updates: any = { updated_at: new Date().toISOString() }
      if (status) updates.status = status
      if (instagram_url !== undefined) {
        updates.instagram_url = instagram_url
        if (instagram_url) updates.status = "posted"
      }
      await mustSave(supabase.from("media_assets").update(updates).eq("id", id).select("id"))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["serial-media"] }),
    onError: (err: any) => notifyError(err, "Update failed"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (asset: MediaAsset) => {
      // Delete the record first: if that fails nothing changes; if removing the
      // file fails afterwards it is only an orphaned file, never a broken listing.
      await mustSave(supabase.from("media_assets").delete().eq("id", asset.id).select("id"))
      const { error: storageError } = await supabase.storage.from("serial-media").remove([asset.storage_path])
      if (storageError) console.warn("Serial asset file was not removed:", storageError.message)
    },
    onSuccess: () => {
      toast.success("Asset deleted")
      queryClient.invalidateQueries({ queryKey: ["serial-media"] })
    },
    onError: (err: any) => notifyError(err, "Delete failed"),
  })

  const openInstagramEditor = (asset: MediaAsset) => {
    setIgEditing(asset)
    setIgUrl(asset.instagram_url ?? "")
    setIgError(null)
  }

  const saveInstagramLink = () => {
    if (!igEditing) return
    const value = igUrl.trim()
    // An empty field clears the link, as before.
    if (value && !isInstagramUrl(value)) {
      setIgError("Paste the full https link to the post on instagram.com (or instagr.am).")
      return
    }
    // Closes only once it is saved, so a failed save keeps the pasted link.
    statusMutation.mutate({ id: igEditing.id, instagram_url: value || null }, { onSuccess: () => setIgEditing(null) })
  }

  const openOriginal = (asset: MediaAsset, url: string) => {
    openStoredFile(url, originalFileName(asset)).catch((error) => notifyError(error, "The file could not be opened"))
  }

  const confirmDelete = async (asset: MediaAsset) => {
    const ok = await confirm({
      title: "Delete this media?",
      message: `"${asset.title || "Untitled"}" and its file will be permanently removed. This cannot be undone.`,
      confirmText: "Delete",
      variant: "destructive",
    })
    if (ok) deleteMutation.mutate(asset)
  }

  /** Closing a form that is not sending clears it; while files are going up it only steps aside. */
  const closeUpload = (open: boolean) => {
    setUploadOpen(open)
    if (open || uploading) return
    setForm(EMPTY_FORM)
    setUploadProgress(null)
  }

  if (userLoading || serial.isLoading) return <SerialLoading />

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHood title="Serial" description={SERIAL_LINE} />
        {serial.loadFailed ? (
          <ErrorState
            title="Could not check your unit access"
            description="Serial opens once your membership loads."
            onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}
          />
        ) : (
          <EmptyState title="Serial is restricted" description="The Serial media room is limited to the Serial unit, Command, Captains and Admins." />
        )}
      </div>
    )
  }

  const canUploadHere = permissions.canUpload && pageTab === "media"
  const facts = list.data
    ? [`${stats.total} file${stats.total === 1 ? "" : "s"}`, stats.inFlight > 0 && `${stats.inFlight} in edit`, `${stats.posted} posted`].filter(Boolean).join(", ")
    : SERIAL_LINE

  return (
    <Tabs value={pageTab} onValueChange={selectPageTab} className="space-y-6">
      <PageHood
        title="Serial"
        description={facts}
        actions={canUploadHere && <Button onClick={() => setUploadOpen(true)}><Upload aria-hidden="true" />Upload media</Button>}
        quick={canUploadHere && <Button size="icon" aria-label="Upload media" onClick={() => setUploadOpen(true)}><Upload aria-hidden="true" /></Button>}
        tabs={canSeeWork && (
          <HoodTabsList aria-label="Serial sections">
            <HoodTab value="media">Media</HoodTab>
            <TabsTrigger value="tasks">Tasks</TabsTrigger>
            <TabsTrigger value="team">Programme team</TabsTrigger>
          </HoodTabsList>
        )}
      />

      <TabsContent value="media" className="mt-0 space-y-4">
        {/* One line of filters, so the pictures start near the top of a phone. */}
        <div className="-mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Select value={filterStatus} onValueChange={filterBy(setFilterStatus)}>
            <SelectTrigger className="h-11 w-auto shrink-0" aria-label="Filter by status"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterCategory} onValueChange={filterBy(setFilterCategory)}>
            <SelectTrigger className="h-11 w-auto shrink-0" aria-label="Filter by category"><SelectValue placeholder="Category" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterProgram} onValueChange={filterBy(setFilterProgram)}>
            <SelectTrigger className="h-11 w-auto max-w-[15rem] shrink-0" aria-label="Filter by programme"><SelectValue placeholder="Programme" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All programmes</SelectItem>
              {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {filtersActive && <Button type="button" variant="ghost" className="shrink-0" onClick={clearFilters}>Clear</Button>}
        </div>

        <ListState
          query={list}
          isEmpty={filtered.length === 0}
          errorTitle="Could not load the media"
          skeleton={<GallerySkeleton />}
          empty={filtersActive && assets.length > 0 ? (
            <EmptyState
              title="No media matches these filters"
              description="Try a different programme, category or status."
              action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
            />
          ) : (
            <EmptyState title="No media yet" description="Upload the first photo from an arrival or a Theatre." />
          )}
        >
          <ul role="list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.slice(0, shown).map((asset) => {
              const src = mediaUrl(asset.storage_path)
              const canEdit = permissions.canEditAsset(asset)
              const name = asset.title || "Untitled"
              const about = [asset.media_type === "video" && "Video", CATEGORIES.find(c => c.value === asset.category)?.label, asset.programs?.name].filter(Boolean).join(", ")
              return (
                <li key={asset.id} className="min-w-0">
                  <Card className="flex h-full flex-col [--sf:var(--card)]">
                    <div className="relative aspect-video bg-muted">
                      {!src ? (
                        signedUrls.isError ? (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-caption" role="status">
                            Preview could not load.
                            <Button type="button" variant="outline" size="sm" onClick={() => { void signedUrls.refetch() }}>Try again</Button>
                          </div>
                        ) : signedUrls.isFetching ? (
                          <Skeleton className="h-full w-full rounded-none" aria-hidden="true" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center p-4 text-caption text-muted-foreground" role="status">File not found</div>
                        )
                      ) : (
                        <SerialMediaPreview src={src} mediaType={asset.media_type} title={asset.title} />
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 items-start gap-2 pl-3.5 pr-1.5 pt-2.5">
                      <div className="min-w-0 flex-1 pb-2.5">
                        <h2 className="break-words text-row">{name}</h2>
                        <p className="mt-0.5 break-words text-caption text-muted-foreground">{about}</p>
                        {asset.users?.full_name && <p className="break-words text-caption text-muted-foreground">By {asset.users.full_name}</p>}
                        {asset.caption && <p className="mt-1 line-clamp-2 break-words text-caption">{asset.caption}</p>}
                      </div>
                      {src && (
                        <Button type="button" variant="ghost" size="icon" className="shrink-0" title="Open original" aria-label={`Open original: ${asset.title || "this asset"}`} onClick={() => openOriginal(asset, src)}>
                          <ExternalLink aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 border-t border-border py-2 pl-3.5 pr-1.5">
                      {canEdit ? (
                        <Select value={asset.status} onValueChange={(v) => statusMutation.mutate({ id: asset.id, status: v })}>
                          <SelectTrigger className="h-11 w-auto min-w-[7.5rem]" aria-label={`Status of ${asset.title || "this asset"}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Badge variant={asset.status === "posted" ? "success" : "secondary"} className="my-2">{statusMeta(asset.status).label}</Badge>
                      )}
                      <div className="ml-auto flex shrink-0">
                        {asset.instagram_url && (
                          <Button asChild variant="ghost" size="icon">
                            <a href={asset.instagram_url} target="_blank" rel="noopener noreferrer" title="View on Instagram" aria-label={`View ${asset.title || "this asset"} on Instagram`}><Instagram aria-hidden="true" /></a>
                          </Button>
                        )}
                        {canEdit && (
                          <Button type="button" variant="ghost" size="icon" title="Set Instagram link" aria-label={`Set Instagram link for ${asset.title || "this asset"}`} onClick={() => openInstagramEditor(asset)}><Link2 aria-hidden="true" /></Button>
                        )}
                        {permissions.canDelete && (
                          <Button type="button" variant="ghost" size="icon" className="text-destructive-text" title="Delete" aria-label={`Delete ${asset.title || "asset"}`} disabled={deleteMutation.isPending} onClick={() => { void confirmDelete(asset) }}><Trash2 aria-hidden="true" /></Button>
                        )}
                      </div>
                    </div>
                  </Card>
                </li>
              )
            })}
          </ul>
          <div className="mt-4 flex flex-col items-center gap-2.5">
            <p className="text-caption text-muted-foreground" role="status">Showing {Math.min(shown, filtered.length)} of {filtered.length}</p>
            {filtered.length > shown && <Button variant="outline" onClick={() => setShown((count) => count + SERIAL_PAGE)}>Show more</Button>}
            {assets.length >= SERIAL_LIMIT && filtered.length <= shown && <p className="text-center text-caption text-muted-foreground">Only the newest {SERIAL_LIMIT} files are listed here.</p>}
          </div>
        </ListState>
      </TabsContent>

      {canSeeWork && (
        <>
          <TabsContent value="tasks" className="mt-0"><UnitTasks unitSlug="serial" /></TabsContent>
          <TabsContent value="team" className="mt-0 space-y-6">
            <UnitTeam unitSlug="serial" />
            <UnitProgrammeTeam unitSlug="serial" />
          </TabsContent>
        </>
      )}

      {/* Upload dialog */}
      <Dialog open={uploadOpen} onOpenChange={closeUpload} dirty={!uploading && Boolean(form.files.length || form.title || form.caption)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Upload media</DialogTitle>
            <DialogDescription>Everyone in Serial sees these at once. They start as Raw.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpload} className="mt-4 space-y-4">
            <Field
              id="serial-files"
              label="Photos or videos"
              required
              hint={form.files.length > 0 && (uploadProgress && uploadProgress.done > 0
                ? `${uploadProgress.done} of ${uploadProgress.total} uploaded, ${form.files.length} left to upload`
                : `${form.files.length} file${form.files.length === 1 ? "" : "s"} selected`)}
            >
              {(control) => (
                <Input
                  {...control}
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  disabled={uploading}
                  className="cursor-pointer"
                  onChange={(e) => { setUploadProgress(null); setForm({ ...form, files: Array.from(e.target.files ?? []) }) }}
                />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Category" className="min-w-0">
                {(control) => (
                  <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="Programme" className="min-w-0">
                {(control) => (
                  <Select value={form.program_id || "none"} onValueChange={(v) => setForm({ ...form, program_id: v === "none" ? "" : v })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Untagged" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Untagged</SelectItem>
                      {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Title" hint="Left empty, each file keeps its own name.">
              {(control) => <Input {...control} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Papa arrival, Gate 3" />}
            </Field>
            <Field label="Caption">
              {(control) => <Textarea {...control} value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} placeholder="Words to publish with it" rows={2} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">{uploading ? "Close" : "Cancel"}</DialogClose>
              <Button type="submit" size="lg" pending={uploading}>
                {uploading
                  ? `Uploading ${Math.min((uploadProgress?.done ?? 0) + 1, uploadProgress?.total ?? 1)} of ${uploadProgress?.total ?? 1}…`
                  : uploadProgress && uploadProgress.done > 0 ? "Upload the rest" : "Upload"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Instagram URL dialog */}
      <Dialog open={!!igEditing} onOpenChange={(open) => !open && setIgEditing(null)} dirty={Boolean(igEditing) && igUrl.trim() !== (igEditing?.instagram_url ?? "")}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Instagram link</DialogTitle>
            <DialogDescription>Paste the link of the published post. The file is then marked as Posted.</DialogDescription>
          </DialogHeader>
          <form className="mt-4 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); saveInstagramLink() }}>
            <Field id="serial-instagram-url" label="Post link" hint="Leave empty to remove the link." error={igError}>
              {(control) => <Input {...control} type="url" inputMode="url" value={igUrl} onChange={(e) => { setIgUrl(e.target.value); if (igError) setIgError(null) }} placeholder="https://www.instagram.com/p/…" />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={statusMutation.isPending}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
