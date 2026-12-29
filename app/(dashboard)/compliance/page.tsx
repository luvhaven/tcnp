"use client"

import { Suspense, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { useProgrammes } from "@/lib/use-programmes"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from "@/lib/photo-upload"
import { uploadErrorForUser } from "@/lib/headshot-image"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { cn } from "@/lib/utils"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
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
import {
  Shirt, Plus, Trash2, Pencil, Sparkles, Scissors, CheckCircle2, ImageIcon, CalendarDays, ClipboardCheck, Trophy, ClipboardList, Target, Users, X,
} from "lucide-react"
import { UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { ErrorState } from "@/components/ui/error-state"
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
  { value: "outfit_of_day", label: "Outfit of the Day", color: "bg-success/15 text-success" },
  { value: "general_outfit", label: "General Outfit", color: "bg-info/15 text-info" },
  { value: "grooming", label: "Grooming Tip", color: "bg-primary/8 text-primary" },
]

// Grooming & dress-code standards relocated from the Guide (SOP TCNP.01.02)
const GROOMING_STANDARDS = [
  {
    heading: "Personal Grooming",
    icon: Scissors,
    items: [
      "All Protocol Members must maintain decent haircut / style",
      "All POs must be well manicured and pedicured",
      "All POs must maintain good personal hygiene at all times",
    ],
  },
  {
    heading: "Dress Code",
    icon: Shirt,
    items: [
      "Dress code is as determined for each event",
      "Each member SHALL have the minimum specified numbers of on-duty apparels",
      "On-duty apparels must be the same type and kind — made by approved TCNP stylists",
      "Apparels shall include comfortable black shoes for all POs",
      "Heavy jewelry is unacceptable",
      "Make-up SHALL be moderate for all female POs",
      "Apparels SHALL be clean at all times",
    ],
  },
]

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
      <Skeleton className="h-16 w-full max-w-xl" />
      <Skeleton className="h-11 w-full" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-64 rounded-xl" />)}
      </div>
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
    setForm({ post_type: type, title: "", body: "", program_id: "", event_date: type === "outfit_of_day" ? today : "", files: [], keptPaths: [] })
    setDialogOpen(true)
  }

  const openEdit = (post: CompliancePost) => {
    setEditing(post)
    setForm({
      post_type: post.post_type,
      title: post.title,
      body: post.body ?? "",
      program_id: post.program_id ?? "",
      event_date: post.event_date ?? "",
      files: [],
      keptPaths: post.image_paths,
    })
    setDialogOpen(true)
  }

  const renderPostCard = (post: CompliancePost, highlight = false) => {
    const meta = POST_TYPES.find(t => t.value === post.post_type) ?? POST_TYPES[0]
    return (
      <Card className={cn("card-hover h-full overflow-hidden", highlight && "border-success/50")}>
        <PostPhotos urls={post.image_paths.map(publicUrl)} title={post.title} />
        <CardContent className="space-y-2 p-4 sm:p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1">
                <Badge className={cn("border-0 text-xs uppercase tracking-wide", meta.color)}>{meta.label}</Badge>
                {post.programs?.name && <Badge variant="outline" className="text-xs large-text:max-w-full large-text:whitespace-normal">{post.programs.name}</Badge>}
              </div>
              <p className="mt-1.5 break-words font-medium">{post.title}</p>
              {post.event_date && (
                <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <CalendarDays className="h-3 w-3" aria-hidden="true" />
                  <time dateTime={post.event_date}>{formatEventDate(post.event_date)}</time>
                </p>
              )}
            </div>
            {(canEdit || canDelete) && (
              <div className="flex shrink-0 gap-1">
                {canEdit && <Button aria-label={`Edit post: ${post.title}`} title="Edit post" variant="ghost" size="icon" onClick={() => openEdit(post)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>}
                {canDelete && <Button aria-label={`Delete post: ${post.title}`} title="Delete post"
                  variant="ghost" size="icon" className="text-destructive"
                  onClick={async () => {
                    const ok = await confirm({ title: "Delete post?", message: `"${post.title}" and its photos will be removed.`, confirmText: "Delete post", variant: "destructive" })
                    if (ok) deleteMutation.mutate(post)
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>}
              </div>
            )}
          </div>
          {post.body && <p className="text-sm text-muted-foreground">{post.body}</p>}
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6 page-enter">
      {/* Header */}
      <PageHeader
        icon={Shirt}
        title="Compliance"
        badge="Grooming & Dress Code"
        description="The standard is perfection — outfit of the day, event dress codes and grooming excellence for every officer."
        actions={canEdit && (
          <Button onClick={() => openCreate("outfit_of_day")}>
            <Plus aria-hidden="true" /> New Post
          </Button>
        )}
      />

      {compliance.loadFailed && (
        <ErrorState
          className="rounded-xl border py-6"
          title="We could not check your Compliance access"
          description="Unit tools stay hidden until this loads."
          onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}
        />
      )}

      <Tabs value={tab} onValueChange={selectTab} className="space-y-4">
        <TabsList className="grid h-auto w-full grid-cols-3 large-text:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-1 p-1 sm:inline-flex sm:w-auto sm:flex-wrap sm:justify-start">
          <TabsTrigger value="outfits" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><Shirt className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Outfits</TabsTrigger>
          <TabsTrigger value="grooming" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><Scissors className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Grooming</TabsTrigger>
          <TabsTrigger value="inspections" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><ClipboardCheck className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Inspections{toAcknowledge > 0 && <Badge className="ml-1 px-1.5" aria-label={`${toAcknowledge} to acknowledge`}>{toAcknowledge}</Badge>}</TabsTrigger>
          <TabsTrigger value="recognition" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><Trophy className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Recognition</TabsTrigger>
          {canSeeWork && (
            <>
              <TabsTrigger value="initiatives" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><Target className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Initiatives</TabsTrigger>
              <TabsTrigger value="tasks" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><ClipboardList className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Tasks</TabsTrigger>
              <TabsTrigger value="team" className="min-h-11 min-w-0 whitespace-normal px-1.5 text-xs sm:min-h-10 sm:px-3 sm:text-sm"><Users className="mr-1 h-4 w-4 shrink-0 sm:mr-1.5" aria-hidden="true" />Programme team</TabsTrigger>
            </>
          )}
        </TabsList>

        <TabsContent value="outfits" className="space-y-6">
          <ListState query={postsQuery} isEmpty={false} empty={null} errorTitle="Could not load today's outfit"
            skeleton={<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton h-64 rounded-xl" />)}</div>}>
            {/* Always answers "what do I wear today?", including when nothing is posted. */}
            <section aria-labelledby="compliance-today">
              <h2 id="compliance-today" className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-success" aria-hidden="true" /> Today&apos;s outfit
                <span className="font-normal text-muted-foreground">{formatEventDate(today)}</span>
              </h2>
              {todays.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {todays.map(post => <div key={post.id}>{renderPostCard(post, true)}</div>)}
                </div>
              ) : (
                <EmptyState
                  className="rounded-xl border py-8"
                  icon={Shirt}
                  title="No outfit has been posted for today"
                  description="Follow the dress code on the Grooming tab, or ask Compliance."
                  action={canEdit && <Button variant="outline" onClick={() => openCreate("outfit_of_day")}><Plus aria-hidden="true" /> Post today&apos;s outfit</Button>}
                />
              )}
            </section>
            <section aria-labelledby="compliance-other-outfits" className="mt-6">
              <h2 id="compliance-other-outfits" className="mb-2 text-sm font-semibold">Other days and events</h2>
              {others.length === 0 ? (
                <EmptyState className="rounded-xl border py-8" icon={ImageIcon} title="No other outfit posts" description="Compliance publishes event dress codes here." />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <AnimatePresence>
                    {others.map(post => (
                      <motion.div key={post.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                        {renderPostCard(post)}
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </section>
          </ListState>
        </TabsContent>

        <TabsContent value="grooming" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {GROOMING_STANDARDS.map(section => (
              <Card key={section.heading}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <section.icon className="h-5 w-5 text-primary" /> {section.heading}
                  </CardTitle>
                  <CardDescription>TCNP SOP 01.02 — Prerequisites & Etiquette</CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm">
                    {section.items.map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>

          {groomingPosts.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Unit Tips</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {groomingPosts.map(post => <div key={post.id}>{renderPostCard(post)}</div>)}
              </div>
            </div>
          )}

          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => openCreate("grooming")} className="gap-1">
              <Plus className="h-4 w-4" /> Add Grooming Tip
            </Button>
          )}
        </TabsContent>

        <TabsContent value="inspections">
          <ComplianceInspections
            canInspect={canInspect}
            currentUserId={currentUser?.id}
            userStatus={currentUserQuery.isError ? "error" : currentUserQuery.isPending ? "loading" : "ready"}
            onRetryUser={() => void currentUserQuery.refetch()}
            programs={programmes}
          />
        </TabsContent>

        <TabsContent value="recognition">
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
            <TabsContent value="initiatives">
              <ComplianceInitiatives />
            </TabsContent>
            <TabsContent value="tasks">
              <UnitTasks unitSlug="compliance" />
            </TabsContent>
            <TabsContent value="team" className="space-y-6">
              <UnitTeam unitSlug="compliance" />
              <UnitProgrammeTeam unitSlug="compliance" />
            </TabsContent>
          </>
        )}
      </Tabs>

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closePost() }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Post" : "New Compliance Post"}</DialogTitle>
            <DialogDescription>Outfits and grooming guidance are visible to every officer.</DialogDescription>
          </DialogHeader>
          <form onSubmit={savePost} className="mt-2 space-y-4">
            <Field label="Type" required>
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
              {(control) => <Input {...control} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. All-black with brand lapel pin" required />}
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
              {(control) => <Textarea {...control} rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Fabric, accessories, footwear, exceptions…" />}
            </Field>
            {editing && editing.image_paths.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Photos on this post</legend>
                <ul className="flex flex-wrap gap-2">
                  {form.keptPaths.map((path, index) => (
                    <li key={path} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
                      <img src={publicUrl(path)} alt={`Photo ${index + 1}`} className="h-24 w-20 rounded-md border bg-muted object-contain" />
                      <Button type="button" variant="secondary" size="icon" className="absolute right-0.5 top-0.5 h-8 w-8" aria-label={`Remove photo ${index + 1}`}
                        onClick={() => setForm((current) => ({ ...current, keptPaths: current.keptPaths.filter((kept) => kept !== path) }))}>
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
                {form.keptPaths.length < editing.image_paths.length && (
                  <p className="text-xs text-muted-foreground">
                    {editing.image_paths.length - form.keptPaths.length} to be removed when you save.{" "}
                    <button type="button" className="font-medium underline" onClick={() => setForm((current) => ({ ...current, keptPaths: editing.image_paths }))}>Keep all</button>
                  </p>
                )}
              </fieldset>
            )}
            <Field label={editing ? "Add more photos" : "Photos"} hint={form.files.length > 0 ? `${form.files.length} photo${form.files.length === 1 ? "" : "s"} chosen` : undefined}>
              {(control) => <Input {...control} type="file" accept="image/*" multiple className="cursor-pointer" onChange={(e) => setForm({ ...form, files: Array.from(e.target.files ?? []) })} />}
            </Field>
            <div className="flex gap-2 pt-1">
              <Button type="button" variant="outline" className="flex-1" disabled={uploading} onClick={closePost}>Cancel</Button>
              <Button type="submit" className="flex-1" pending={uploading}>
                {uploading ? "Saving…" : editing ? "Save Changes" : "Publish"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
