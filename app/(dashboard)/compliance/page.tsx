"use client"

import { Suspense, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { useProgrammes } from "@/lib/use-programmes"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from "@/lib/photo-upload"
import { uploadErrorForUser } from "@/lib/headshot-image"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import ComplianceInitiatives from "@/components/compliance/ComplianceInitiatives"
import ComplianceInspections from "@/components/compliance/ComplianceInspections"
import ComplianceRecognition from "@/components/compliance/ComplianceRecognition"
import { PostPhotos } from "@/components/compliance/PostPhotos"
import { useMyInspections } from "@/components/compliance/compliance-queries"
import { resolveComplianceTab, summarizeInspections, type ComplianceTab } from "@/components/compliance/inspection-logic"
import { splitOutfits, uploadOnce } from "@/components/compliance/post-logic"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, type UnitWorkTabValue } from "@/components/units/unit-work-tabs"
import { MoreHorizontal, Plus, X } from "lucide-react"
import { UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { Skeleton } from "@/components/ui/skeleton"
import { format, isValid, parseISO } from "date-fns"

// ─── Singleton client ───
const supabase = createClient()

type CompliancePost = {
  id: string
  post_type: "grooming" | "outfit_of_day" | "general_outfit"
  title: string
  body: string | null
  image_paths: string[]
  program_id: string | null
  event_date: string | null
  created_at: string
  programs?: { name: string } | null
}

const POST_TYPES = [
  { value: "outfit_of_day", label: "Outfit of the day" },
  { value: "general_outfit", label: "Event outfit" },
  { value: "grooming", label: "Grooming tip" },
]

// Grooming & dress-code standards relocated from the Guide (SOP TCNP.01.02)
const GROOMING_STANDARDS = [
  {
    heading: "Personal grooming",
    items: [
      "All Protocol Members must maintain decent haircut / style",
      "All POs must be well manicured and pedicured",
      "All POs must maintain good personal hygiene at all times",
    ],
  },
  {
    heading: "Dress code",
    items: [
      "Dress code is as determined for each event",
      "Each member shall have the minimum specified numbers of on-duty apparels",
      "On-duty apparels must be the same type and kind, made by approved TCNP stylists",
      "Apparels shall include comfortable black shoes for all POs",
      "Heavy jewelry is unacceptable",
      "Make-up shall be moderate for all female POs",
      "Apparels shall be clean at all times",
    ],
  },
]

const COMPLIANCE_LINE = "What to wear, grooming and inspections"
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

function publicUrl(path: string) {
  return supabase.storage.from("compliance-media").getPublicUrl(path).data.publicUrl
}

/** "2026-11-16" → "Mon 16 Nov 2026" (read as a local calendar date, never shifted by UTC). */
function formatEventDate(value: string) {
  const date = parseISO(value)
  return isValid(date) ? format(date, "EEE d MMM yyyy") : value
}

export default function CompliancePage() {
  // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<ComplianceSkeleton />}>
      <ComplianceContent />
    </Suspense>
  )
}

function ComplianceSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading Compliance">
      <PageHood title="Compliance" description={COMPLIANCE_LINE} />
      <Skeleton className="h-80 w-full rounded-xl" />
      <Skeleton className="h-28 w-full rounded-xl" />
    </div>
  )
}

function ComplianceContent() {
  const currentUserQuery = useCurrentUser()
  const currentUser = currentUserQuery.data
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const searchParams = useSearchParams()

  // One access rule (lib/unit-access): Compliance membership, not the role or
  // Oscar text. Matches the compliance_posts / compliance-media policies:
  // write = Command or a Compliance coordinator; delete = Command or the head.
  // (Programme workers may also post for their programme under RLS; that
  // path has no UI yet because nobody is staffed on a programme.)
  const compliance = useUnitAccess("compliance")
  const canEdit = compliance.isCommand || compliance.canCoordinate
  const canDelete = compliance.isCommand || compliance.canManage
  const canInspect = compliance.isCommand || compliance.canCoordinate
  // Same rule as the recognition RLS: Command keeps oversight (hide or remove an entry).
  const canRecognise = compliance.isCommand || compliance.canCoordinate

  // The tab lives in the address bar (?tab=inspections|recognition) so a
  // notification lands on it. A link followed while the page is open changes
  // tabParam; the last seen value is kept in state to switch tab in render.
  // Initiatives, Tasks and Programme team are for members and Command.
  const canSeeWork = canSeeUnitWork(compliance)
  const resolvePageTab = (value: string | null): ComplianceTab | UnitWorkTabValue =>
    value === "tasks" || value === "team" ? value : resolveComplianceTab(value)
  const tabParam = searchParams.get("tab")
  const [requestedTab, setTab] = useState<ComplianceTab | UnitWorkTabValue>(() => resolvePageTab(tabParam))
  const [seenParam, setSeenParam] = useState(tabParam)
  if (seenParam !== tabParam) {
    setSeenParam(tabParam)
    setTab(resolvePageTab(tabParam))
  }
  // Kept while access loads, so a notification link opens the tab once it arrives.
  const tab = ["tasks", "team", "initiatives"].includes(requestedTab) && !canSeeWork ? "outfits" : requestedTab
  const selectTab = (value: string) => {
    const next = resolvePageTab(value)
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "outfits") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<CompliancePost | null>(null)
  const [uploading, setUploading] = useState(false)
  const [form, setForm] = useState({
    post_type: "outfit_of_day",
    title: "",
    body: "",
    program_id: "",
    event_date: todayInLagos(),
    files: [] as File[],
    /** Photos already on the post being edited that it keeps. */
    keptPaths: [] as string[],
  })
  /** The form as it opened, so closing it asks only when something changed. */
  const [openedForm, setOpenedForm] = useState(form)
  // Photos of the open form that are already uploaded, so trying again after a
  // failed save does not upload them twice.
  const storedFiles = useRef(new Map<File, string>())
  const myInspections = useMyInspections(currentUser?.id)
  const toAcknowledge = summarizeInspections(myInspections.data ?? []).awaitingAck

  const { programmes } = useProgrammes()

  const postsQuery = useQuery({
    queryKey: ["compliance-posts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("compliance_posts")
        .select("*, programs(name)")
        .order("created_at", { ascending: false })
        .limit(120)
      if (error) throw error
      return (data ?? []).map((p: any) => ({
        ...p,
        image_paths: Array.isArray(p.image_paths) ? p.image_paths : [],
      })) as CompliancePost[]
    },
  })

  const posts = useMemo(() => postsQuery.data ?? [], [postsQuery.data])
  const today = todayInLagos()
  const { todays, others } = useMemo(() => splitOutfits(posts, today), [posts, today])
  const groomingPosts = useMemo(() => posts.filter(p => p.post_type === "grooming"), [posts])

  const closePost = () => {
    // Not while it is being saved. Photos already uploaded are left in storage:
    // a save that seemed to fail may have reached the database, and removing
    // them would leave that post with broken pictures.
    if (uploading) return
    storedFiles.current = new Map()
    setDialogOpen(false)
    setEditing(null)
  }

  const savePost = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) { toast.error("Title is required"); return }
    const fileError = validateUploadFiles(form.files, UPLOAD_RULES.image)
    if (fileError) { toast.error(fileError); return }
    setUploading(true)
    try {
      const uploaded = await uploadOnce(form.files, storedFiles.current, async (file) => {
        const photo = await preparePhotoForUpload(file, LIGHT_PHOTO)
        const path = `${form.post_type}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${photoExtension(photo)}`
        const { error } = await supabase.storage.from("compliance-media").upload(path, photo, { contentType: photo.type, cacheControl: PHOTO_CACHE_SECONDS })
        if (error) throw uploadErrorForUser(error)
        return path
      })
      const payload = {
        post_type: form.post_type,
        title: form.title.trim(),
        body: form.body.trim() || null,
        image_paths: [...form.keptPaths, ...uploaded],
        program_id: form.program_id || null,
        event_date: form.event_date || null,
        updated_at: new Date().toISOString(),
      }
      if (editing) {
        await mustSave(supabase.from("compliance_posts").update(payload).eq("id", editing.id).select("id"))
        // Only after the post stopped showing them.
        const dropped = editing.image_paths.filter((path) => !form.keptPaths.includes(path))
        if (dropped.length > 0) void supabase.storage.from("compliance-media").remove(dropped)
      } else {
        const { error } = await supabase.from("compliance_posts").insert({ ...payload, created_by: currentUser?.id ?? null })
        if (error) throw error
      }
      toast.success(editing ? "Post updated" : "Published")
      storedFiles.current = new Map()
      setDialogOpen(false)
      setEditing(null)
      queryClient.invalidateQueries({ queryKey: ["compliance-posts"] })
    } catch (err: any) {
      notifyError(err, "Failed to save")
    } finally {
      setUploading(false)
    }
  }

  const deleteMutation = useMutation({
    mutationFn: async (post: CompliancePost) => {
      // The post first: its photos used to go first, so a refused delete left a post with no photos.
      await mustSave(supabase.from("compliance_posts").delete().eq("id", post.id).select("id"))
      if (post.image_paths.length > 0) await supabase.storage.from("compliance-media").remove(post.image_paths)
    },
    onSuccess: () => {
      toast.success("Post removed")
      queryClient.invalidateQueries({ queryKey: ["compliance-posts"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete"),
  })

  const openCreate = (type: string) => {
    setEditing(null)
    const blank = { post_type: type, title: "", body: "", program_id: "", event_date: type === "outfit_of_day" ? today : "", files: [], keptPaths: [] }
    setForm(blank)
    setOpenedForm(blank)
    setDialogOpen(true)
  }

  const openEdit = (post: CompliancePost) => {
    setEditing(post)
    const values = {
      post_type: post.post_type,
      title: post.title,
      body: post.body ?? "",
      program_id: post.program_id ?? "",
      event_date: post.event_date ?? "",
      files: [],
      keptPaths: post.image_paths,
    }
    setForm(values)
    setOpenedForm(values)
    setDialogOpen(true)
  }

  const postMenu = (post: CompliancePost) => (canEdit || canDelete) && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-2 shrink-0" aria-label={`More for post: ${post.title}`}><MoreHorizontal aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canEdit && <DropdownMenuItem onSelect={() => openEdit(post)}>Edit post</DropdownMenuItem>}
        {canEdit && canDelete && <DropdownMenuSeparator />}
        {canDelete && (
          <DropdownMenuItem
            className="text-destructive-text focus:text-destructive-text"
            onSelect={async () => {
              const ok = await confirm({ title: "Delete post?", message: `"${post.title}" and its photos will be removed.`, confirmText: "Delete post", variant: "destructive" })
              if (ok) deleteMutation.mutate(post)
            }}
          >
            Delete post
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  /** One post in a list: a small photo, what it is and when. The photo opens large. */
  const postRow = (post: CompliancePost) => (
    <PanelRow key={post.id} className="flex items-start gap-3 py-3">
      <PostPhotos urls={post.image_paths.map(publicUrl)} title={post.title} compact />
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-row">{post.title}</h3>
        {(post.post_type !== "grooming" || post.event_date || post.programs?.name) && (
          <p className="mt-0.5 break-words text-caption text-muted-foreground">
            {/* Past outfits of the day and event outfits stand in one list, so each says which it is. */}
            {post.post_type !== "grooming" && <>{POST_TYPES.find((type) => type.value === post.post_type)?.label ?? "Outfit"}{(post.event_date || post.programs?.name) && ", "}</>}
            {post.event_date && <time dateTime={post.event_date}>{formatEventDate(post.event_date)}</time>}
            {post.event_date && post.programs?.name && ", "}{post.programs?.name}
          </p>
        )}
        {post.body && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{post.body}</p>}
      </div>
      {postMenu(post)}
    </PanelRow>
  )

  const newPost = !canEdit ? null
    : tab === "outfits" ? { label: "New post", type: "outfit_of_day" }
      : tab === "grooming" ? { label: "Add grooming tip", type: "grooming" } : null

  return (
    <Tabs value={tab} onValueChange={selectTab} className="space-y-6">
      <PageHood
        title="Compliance"
        description={!postsQuery.data ? COMPLIANCE_LINE : todays.length === 0 ? "No outfit posted for today" : `Today: ${todays.map((post) => post.title).join(", ")}`}
        actions={newPost && <Button onClick={() => openCreate(newPost.type)}><Plus aria-hidden="true" />{newPost.label}</Button>}
        quick={newPost && <Button size="icon" aria-label={newPost.label} onClick={() => openCreate(newPost.type)}><Plus aria-hidden="true" /></Button>}
        tabs={(
          <HoodTabsList aria-label="Compliance sections">
            <HoodTab value="outfits">Outfits</HoodTab>
            <HoodTab value="grooming">Grooming</HoodTab>
            <HoodTab value="inspections" count={toAcknowledge > 0 ? toAcknowledge : undefined}>Inspections</HoodTab>
            <HoodTab value="recognition">Recognition</HoodTab>
            {canSeeWork && (
              <>
                <HoodTab value="initiatives">Initiatives</HoodTab>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="team">Programme team</TabsTrigger>
              </>
            )}
          </HoodTabsList>
        )}
      />

      {compliance.loadFailed && (
        <PanelNotice role="alert" onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}>
          Your Compliance access could not be checked. Unit tools stay hidden until it loads.
        </PanelNotice>
      )}

      <TabsContent value="outfits" className="mt-0">
        <ListState query={postsQuery} isEmpty={false} empty={null} errorTitle="Could not load today's outfit"
          skeleton={<div className="space-y-6" aria-hidden="true"><Skeleton className="h-80 w-full rounded-xl" /><Skeleton className="h-28 w-full rounded-xl" /></div>}>
          <div className="space-y-6">
            {/* Always answers "what do I wear today?", including when nothing is posted. */}
            <Section title={<>Today&apos;s outfit <span className="text-caption font-normal text-muted-foreground">{formatEventDate(today)}</span></>}>
              {todays.length > 0 ? (
                <div className="space-y-3">
                  {todays.map((post) => (
                    <article key={post.id} className="overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)] md:flex">
                      {post.image_paths.length > 0 && (
                        <div className="md:w-80 md:shrink-0"><PostPhotos urls={post.image_paths.map(publicUrl)} title={post.title} /></div>
                      )}
                      <div className="min-w-0 flex-1 p-4 md:p-5">
                        <div className="flex items-start gap-2">
                          <h3 className="min-w-0 flex-1 break-words text-title-lg">{post.title}</h3>
                          {postMenu(post)}
                        </div>
                        {post.programs?.name && <p className="mt-1 break-words text-caption text-muted-foreground">{post.programs.name}</p>}
                        {post.body && <p className="mt-3 max-w-prose whitespace-pre-line break-words text-body">{post.body}</p>}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState title="No outfit has been posted for today" description="Follow the dress code on the Grooming tab, or ask Compliance." />
              )}
            </Section>
            <Section title="Other days and events" count={others.length}>
              {others.length === 0
                ? <EmptyState title="No other outfits yet" description="Dress codes for events show here." />
                : <Rows>{others.map(postRow)}</Rows>}
            </Section>
          </div>
        </ListState>
      </TabsContent>

      <TabsContent value="grooming" className="mt-0 space-y-6">
        <div className="space-y-6 md:grid md:grid-cols-2 md:items-start md:gap-4 md:space-y-0">
          {GROOMING_STANDARDS.map((section) => (
            <Section key={section.heading} title={section.heading}>
              <Rows>
                {section.items.map((item) => <PanelRow key={item} className="py-3 text-body">{item}</PanelRow>)}
              </Rows>
            </Section>
          ))}
        </div>
        <p className="px-2 text-caption text-muted-foreground nav:px-0">From SOP TCNP.01.02, Prerequisites and etiquette.</p>

        {(canEdit || groomingPosts.length > 0 || postsQuery.isError) && (
          <Section title="Tips from Compliance" count={postsQuery.data ? groomingPosts.length : null}>
            <ListState
              query={postsQuery}
              isEmpty={groomingPosts.length === 0}
              empty={<EmptyState title="No grooming tips yet" description="A tip you add is shown to every officer." />}
              errorTitle="Could not load the tips"
            >
              <Rows>{groomingPosts.map(postRow)}</Rows>
            </ListState>
          </Section>
        )}
      </TabsContent>

      <TabsContent value="inspections" className="mt-0">
        <ComplianceInspections
          canInspect={canInspect}
          currentUserId={currentUser?.id}
          userStatus={currentUserQuery.isError ? "error" : currentUserQuery.isPending ? "loading" : "ready"}
          onRetryUser={() => void currentUserQuery.refetch()}
          programs={programmes}
        />
      </TabsContent>

      <TabsContent value="recognition" className="mt-0">
        <ComplianceRecognition
          canRecognise={canRecognise}
          canManageAwards={compliance.canManage}
          isUnitMember={compliance.isMember}
          currentUserId={currentUser?.id}
          programs={programmes}
        />
      </TabsContent>

      {canSeeWork && (
        <>
          <TabsContent value="initiatives" className="mt-0"><ComplianceInitiatives /></TabsContent>
          <TabsContent value="tasks" className="mt-0"><UnitTasks unitSlug="compliance" /></TabsContent>
          <TabsContent value="team" className="mt-0 space-y-6">
            <UnitTeam unitSlug="compliance" />
            <UnitProgrammeTeam unitSlug="compliance" />
          </TabsContent>
        </>
      )}

      {/* Create / edit dialog. While it saves it cannot be closed, so there is nothing to ask about either. */}
      <Dialog
        open={dialogOpen}
        dirty={!uploading && (form.files.length > 0 || differs(form, openedForm))}
        onOpenChange={(open) => { if (!open) closePost() }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit post" : form.post_type === "grooming" ? "New grooming tip" : "New post"}</DialogTitle>
            <DialogDescription>Every officer sees this.</DialogDescription>
          </DialogHeader>
          <form onSubmit={savePost} className="mt-4 space-y-4">
            <Field label="Kind of post">
              {(control) => (
                <Select value={form.post_type} onValueChange={(v) => setForm({ ...form, post_type: v })}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {POST_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Title" required>
              {(control) => <Input {...control} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. All black with the brand lapel pin" required />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Event date" error={form.post_type === "outfit_of_day" && !form.event_date ? "Without a date this will not show as today's outfit." : undefined}>
                {(control) => <Input {...control} type="date" value={form.event_date} onChange={(e) => setForm({ ...form, event_date: e.target.value })} />}
              </Field>
              <Field label="Programme">
                {(control) => (
                  <Select value={form.program_id || "none"} onValueChange={(v) => setForm({ ...form, program_id: v === "none" ? "" : v })}>
                    <SelectTrigger {...control}><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {programmes.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Details">
              {(control) => <Textarea {...control} rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Fabric, accessories, footwear, exceptions" />}
            </Field>
            {editing && editing.image_paths.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="text-caption font-semibold">Photos on this post</legend>
                <ul className="flex flex-wrap gap-2">
                  {form.keptPaths.map((path, index) => (
                    <li key={path} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
                      <img src={publicUrl(path)} alt={`Photo ${index + 1}`} className="h-28 w-24 rounded-md bg-muted object-contain" />
                      <Button type="button" variant="outline" size="icon" className="absolute right-0 top-0" aria-label={`Remove photo ${index + 1}`}
                        onClick={() => setForm((current) => ({ ...current, keptPaths: current.keptPaths.filter((kept) => kept !== path) }))}>
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
                {form.keptPaths.length < editing.image_paths.length && (
                  <p className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">
                    {editing.image_paths.length - form.keptPaths.length} to be removed when you save.
                    <Button type="button" variant="ghost" onClick={() => setForm((current) => ({ ...current, keptPaths: editing.image_paths }))}>Keep all</Button>
                  </p>
                )}
              </fieldset>
            )}
            <Field label={editing ? "Add more photos" : "Photos"} hint={form.files.length > 0 ? `${form.files.length} photo${form.files.length === 1 ? "" : "s"} chosen` : undefined}>
              {(control) => <Input {...control} type="file" accept="image/*" multiple className="cursor-pointer" onChange={(e) => setForm({ ...form, files: Array.from(e.target.files ?? []) })} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg" disabled={uploading}>Cancel</DialogClose>
              <Button type="submit" size="lg" pending={uploading}>{uploading ? "Saving…" : editing ? "Save changes" : "Publish"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
