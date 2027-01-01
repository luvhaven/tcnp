"use client"

import { Suspense, useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { friendlyErrorMessage, notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { canManageTraining } from "@/lib/site-unit-permissions"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { HoodTab, HoodTabsList } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import TrainingOperations, { TRAINING_LEADER_TABS, TRAINING_OPERATION_TABS, type TrainingFocus } from "@/components/training/TrainingOperations"
import TrainingForYou from "@/components/training/TrainingForYou"
import { sessionDay } from "@/components/training/training-logic"
import { useTrainingSessions, type TrainingSession } from "@/components/training/training-queries"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import UnitTasks from "@/components/units/UnitTasks"
import UnitProgrammeTeam from "@/components/units/UnitProgrammeTeam"
import UnitTeam from "@/components/units/UnitTeam"
import { canSeeUnitWork, isUnitWorkTab, useAddressTab } from "@/components/units/unit-work-tabs"
import { ChevronRight, MoreHorizontal, Plus, X } from "lucide-react"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { formatLagosDateTime, todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"

// ─── Singleton client ───
const supabase = createClient()

type TrainingUnit = { id: string; name: string; slug: string }

type OscarDoc = {
  id: string
  oscar: string
  doc_type: "sop" | "code_of_conduct"
  title: string
  content: string
  created_at: string
}

const TARGET_OSCARS = [
  { id: "alpha_oscar", name: "Alpha Oscar" },
  { id: "compliance_oscar", name: "Compliance Oscar" },
  { id: "delta_oscar", name: "Delta Oscar" },
  { id: "echo_oscar", name: "Echo Oscar" },
  { id: "november_oscar", name: "November Oscar" },
  { id: "serial_oscar", name: "Serial Oscar" },
  { id: "tango_oscar", name: "Tango Oscar" },
  { id: "training_oscar", name: "Training Oscar" },
  { id: "victor_oscar", name: "Victor Oscar" },
  { id: "welfare_oscar", name: "Welfare Oscar" },
  { id: "all", name: "All units" }
]

const TRAINING_LINE = "Sessions, courses and attendance"
const SESSION_TYPES: Record<string, string> = { training: "Training", recruitment: "Recruitment", orientation: "Orientation", evaluation: "Evaluation", briefing: "Briefing" }
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ")
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

/** The day a session is on, as the first thing read in its row. */
function DayMark({ date }: { date: string }) {
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(day.getTime())) return null
  return (
    <span aria-hidden="true" className="w-11 shrink-0 text-center">
      <span className="block text-title tabular-nums">{day.getUTCDate()}</span>
      <span className="block text-caption text-muted-foreground">{day.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</span>
    </span>
  )
}

function fmtTime(t: string | null) {
  if (!t) return null
  return t.slice(0, 5)
}

export default function TrainingPage() {
  // useSearchParams (?tab=) needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={<TrainingSkeleton />}>
      <TrainingContent />
    </Suspense>
  )
}

function TrainingSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading Training">
      <PageHood title="Training" description={TRAINING_LINE} />
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}

function TrainingContent() {
  const { data: currentUser } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  // Every Training write (schedules, Training-managed documents) is
  // can_manage_unit('training'): the Training head and platform admins.
  const training = useUnitAccess("training")
  const canEdit = canManageTraining(training)
  // Tasks and Programme team: Training members and Command (the components decide who edits).
  const canSeeWork = canSeeUnitWork(training)
  const pageTabs: string[] = [
    "training", ...TRAINING_OPERATION_TABS,
    ...(canEdit ? [...TRAINING_LEADER_TABS, "documents"] : []),
    ...(canSeeWork ? ["tasks", "team"] : []),
  ]
  const [pageTab, selectPageTab] = useAddressTab(pageTabs)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<TrainingSession | null>(null)
  // What "For you" asked the Courses or Evaluations tab to open.
  const [focus, setFocus] = useState<TrainingFocus | null>(null)
  const [form, setForm] = useState({
    topic: "",
    description: "",
    location: "",
    session_date: todayInLagos(),
    start_time: "",
    end_time: "",
    speakersText: "",
    visibility: "all_members",
    target_unit_id: "",
    session_type: "training",
  })
  /** Both forms as they opened, so closing one asks only when something changed. */
  const [openedForm, setOpenedForm] = useState(form)

  // Oscar Doc states
  const [docDialogOpen, setDocDialogOpen] = useState(false)
  const [editingDoc, setEditingDoc] = useState<OscarDoc | null>(null)
  const [docForm, setDocForm] = useState<{ oscar: string; doc_type: "sop" | "code_of_conduct"; title: string; content: string }>({
    oscar: "all",
    doc_type: "sop",
    title: "",
    content: ""
  })
  const [openedDocForm, setOpenedDocForm] = useState(docForm)

  const sessionsQuery = useTrainingSessions()
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data])

  const { data: units = [] } = useQuery({
    queryKey: ["units-lite", "training-schedules"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("units").select("id, name, slug").eq("is_active", true).order("name")
      if (error) throw error
      return (data ?? []) as TrainingUnit[]
    },
  })

  const documentsQuery = useQuery({
    queryKey: ["oscar-documents"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("oscar_documents")
        .select("*")
        .eq("managed_by_training", true)
        .order("created_at", { ascending: false })
      if (error) throw error
      return data as OscarDoc[]
    },
    enabled: canEdit, // Only load these on training page if they can edit (admins)
  })

  const documents = documentsQuery.data ?? []

  const [showAllPast, setShowAllPast] = useState(false)

  const today = todayInLagos()
  const upcoming = useMemo(() => sessions.filter(s => s.session_date >= today), [sessions, today])
  const past = useMemo(() => sessions.filter(s => s.session_date < today).reverse(), [sessions, today])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form.topic.trim()) throw new UserFacingError("Topic is required")
      const payload = {
        topic: form.topic.trim(),
        description: form.description.trim() || null,
        location: form.location.trim() || null,
        session_date: form.session_date,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        speakers: form.speakersText.split(",").map(s => s.trim()).filter(Boolean),
        visibility: form.visibility,
        target_unit_id: form.visibility === "target_unit" ? form.target_unit_id || null : null,
        session_type: form.session_type,
        updated_at: new Date().toISOString(),
      }
      if (form.visibility === "target_unit" && !form.target_unit_id) throw new UserFacingError("Choose the unit this session is for")
      if (editing) {
        await mustSave((supabase as any).from("training_schedules").update(payload).eq("id", editing.id).select("id"))
      } else {
        const { error } = await (supabase as any).from("training_schedules").insert({ ...payload, created_by: currentUser?.id ?? null })
        if (error) throw error
      }
    },
    onSuccess: () => {
      clearDeleteErrors()
      toast.success(editing ? "Session updated" : "Training scheduled")
      setDialogOpen(false)
      setEditing(null)
      queryClient.invalidateQueries({ queryKey: ["training-schedules"] })
    },
    onError: (err: any) => notifyError(err, "Failed to save"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("training_schedules").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      deleteDocMutation.reset()
      toast.success("Session removed")
      queryClient.invalidateQueries({ queryKey: ["training-schedules"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete"),
  })

  const openCreate = () => {
    setEditing(null)
    const blank = { topic: "", description: "", location: "", session_date: today, start_time: "", end_time: "", speakersText: "", visibility: "all_members", target_unit_id: "", session_type: "training" }
    setForm(blank)
    setOpenedForm(blank)
    saveMutation.reset()
    setDialogOpen(true)
  }

  const openEdit = (s: TrainingSession) => {
    setEditing(s)
    const values = {
      topic: s.topic,
      description: s.description ?? "",
      location: s.location ?? "",
      session_date: s.session_date,
      start_time: s.start_time?.slice(0, 5) ?? "",
      end_time: s.end_time?.slice(0, 5) ?? "",
      speakersText: s.speakers.join(", "),
      visibility: s.visibility || "all_members",
      target_unit_id: s.target_unit_id || "",
      session_type: s.session_type || "training",
    }
    setForm(values)
    setOpenedForm(values)
    saveMutation.reset()
    setDialogOpen(true)
  }

  // Document Mutations & Handlers
  const saveDocMutation = useMutation({
    mutationFn: async () => {
      if (!docForm.title.trim()) throw new UserFacingError("Title is required")
      if (!docForm.content.trim()) throw new UserFacingError("Content is required")
      const payload = { ...docForm, managed_by_training: true }
      if (editingDoc) {
        await mustSave((supabase as any).from("oscar_documents").update(payload).eq("id", editingDoc.id).select("id"))
      } else {
        const { error } = await (supabase as any).from("oscar_documents").insert({ ...payload, created_by: currentUser?.id ?? null })
        if (error) throw error
      }
    },
    onSuccess: () => {
      clearDeleteErrors()
      toast.success(editingDoc ? "Document updated" : "Document created")
      setDocDialogOpen(false)
      queryClient.invalidateQueries({ queryKey: ["oscar-documents"] })
    },
    onError: (err: any) => notifyError(err, "Failed to save"),
  })

  const deleteDocMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("oscar_documents").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      deleteMutation.reset()
      toast.success("Document deleted")
      queryClient.invalidateQueries({ queryKey: ["oscar-documents"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete"),
  })

  // The delete-failure banner clears on dismiss or on the next successful save/delete.
  function clearDeleteErrors() {
    deleteMutation.reset()
    deleteDocMutation.reset()
  }
  const deleteError = deleteMutation.error ?? deleteDocMutation.error

  // The database keeps any session with a broadcast, attendance or an
  // evaluation. Find that out before asking "are you sure?", not after.
  const [checkingDelete, setCheckingDelete] = useState<string | null>(null)
  const askToDelete = async (s: TrainingSession) => {
    setCheckingDelete(s.id)
    try {
      const [attendance, evaluations] = await Promise.all([
        (supabase as any).from("training_attendance").select("id").eq("training_schedule_id", s.id).limit(1),
        (supabase as any).from("training_evaluations").select("id").eq("training_schedule_id", s.id).limit(1),
      ])
      if (attendance.error) throw attendance.error
      if (evaluations.error) throw evaluations.error
      if (attendance.data?.length || evaluations.data?.length) {
        toast.error(`"${s.topic}" stays on record because it already has ${attendance.data?.length ? "attendance" : "an evaluation"}. You can still edit it.`)
        return
      }
      const ok = await confirm({ title: "Delete training session?", message: `"${s.topic}" will be removed from the schedule.`, confirmText: "Delete session", variant: "destructive" })
      if (ok) deleteMutation.mutate(s.id)
    } catch (error) {
      notifyError(error, "Could not check this session")
    } finally {
      setCheckingDelete(null)
    }
  }

  const openDocCreate = () => {
    setEditingDoc(null)
    const blank = { oscar: "all", doc_type: "sop" as const, title: "", content: "" }
    setDocForm(blank)
    setOpenedDocForm(blank)
    saveDocMutation.reset()
    setDocDialogOpen(true)
  }

  const openDocEdit = (d: OscarDoc) => {
    setEditingDoc(d)
    const values = { oscar: d.oscar, doc_type: d.doc_type, title: d.title, content: d.content }
    setDocForm(values)
    setOpenedDocForm(values)
    saveDocMutation.reset()
    setDocDialogOpen(true)
  }

  // A plain function, not a component made on every render: that remounted every
  // row whenever anything on the page changed.
  const sessionRow = (s: TrainingSession) => {
    const start = fmtTime(s.start_time), end = fmtTime(s.end_time)
    const audience = (s.visibility || "all_members") === "all_members" ? null
      : s.visibility === "training_unit" ? "Training Unit only"
        : `For ${units.find((unit) => unit.id === s.target_unit_id)?.name || "one unit"}`
    const kind = s.session_type && s.session_type !== "training" ? SESSION_TYPES[s.session_type] ?? sentence(s.session_type) : null
    return (
      <PanelRow key={s.id} className="flex items-start gap-3 py-3">
        <DayMark date={s.session_date} />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-row">{s.topic}</h3>
          <p className="mt-0.5 break-words text-caption text-muted-foreground">
            {[sessionDay(s.session_date, today), start && end ? `${start} to ${end}` : start ?? (end && `until ${end}`), s.location].filter(Boolean).join(", ")}
          </p>
          {(kind || audience) && <p className="mt-0.5 break-words text-caption font-semibold">{[kind, audience].filter(Boolean).join(", ")}</p>}
          {s.description && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{s.description}</p>}
          {s.speakers.length > 0 && <p className="mt-1.5 break-words text-caption text-muted-foreground">With {s.speakers.join(", ")}</p>}
          {canEdit && s.broadcast_sent_at && <p className="mt-1.5 text-caption text-muted-foreground">Announced {formatLagosDateTime(s.broadcast_sent_at)}. Kept on record, so it cannot be deleted.</p>}
        </div>
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="-mr-2 -mt-1.5 shrink-0" aria-label={`More for training session: ${s.topic}`} pending={checkingDelete === s.id}>{checkingDelete !== s.id && <MoreHorizontal aria-hidden="true" />}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => openEdit(s)}>Edit session</DropdownMenuItem>
              {!s.broadcast_sent_at && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" disabled={checkingDelete !== null || deleteMutation.isPending} onSelect={() => { void askToDelete(s) }}>Delete session</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PanelRow>
    )
  }

  const canSchedule = canEdit && pageTab === "training"
  const facts = sessionsQuery.data
    ? [upcoming.length === 0 ? "No session coming up" : `${upcoming.length} session${upcoming.length === 1 ? "" : "s"} coming up`, past.length > 0 && `${past.length} held`].filter(Boolean).join(", ")
    : TRAINING_LINE

  return (
    <Tabs value={pageTab} onValueChange={selectPageTab} className="space-y-6">
      <PageHood
        title="Training"
        description={facts}
        actions={canSchedule && <Button onClick={openCreate}><Plus aria-hidden="true" />Schedule training</Button>}
        quick={canSchedule && <Button size="icon" aria-label="Schedule training" onClick={openCreate}><Plus aria-hidden="true" /></Button>}
        tabs={(
          <HoodTabsList aria-label="Training sections">
            <HoodTab value="training">Sessions</HoodTab>
            <HoodTab value="courses">Courses</HoodTab>
            <HoodTab value="attendance">Attendance</HoodTab>
            <HoodTab value="evaluations">Evaluations</HoodTab>
            {canEdit && (
              <>
                <HoodTab value="progress">Learner progress</HoodTab>
                <HoodTab value="members">Members</HoodTab>
                <HoodTab value="documents">Unit documents</HoodTab>
              </>
            )}
            {canSeeWork && (
              <>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="team">Programme team</TabsTrigger>
              </>
            )}
          </HoodTabsList>
        )}
      />

      {/* Covers TrainingOperations below too: it reads the same unit-access
          query, so its edit controls are hidden for the same reason. */}
      {training.loadFailed && (
        <PanelNotice role="alert" onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["unit-access"] }) }}>
          Your unit access could not be checked. Training controls stay hidden until it loads.
        </PanelNotice>
      )}

      {deleteError && (
        <div role="alert" className="flex min-w-0 items-center gap-2 rounded-lg bg-warning-wash py-1 pl-3.5 pr-1 text-body">
          <p className="min-w-0 flex-1 py-1.5">{friendlyErrorMessage(deleteError, "The record could not be deleted. Nothing was removed.")}</p>
          <Button variant="ghost" size="icon" className="shrink-0" aria-label="Dismiss delete error" onClick={clearDeleteErrors}><X aria-hidden="true" /></Button>
        </div>
      )}

      <TabsContent value="training" className="mt-0 space-y-6">
        <TrainingForYou
          userId={currentUser?.id}
          canManage={canEdit}
          nextSession={upcoming[0] ?? null}
          onOpenCourse={(courseId) => { setFocus({ courseId }); selectPageTab("courses") }}
          onOpenReflection={(evaluationId) => { setFocus({ evaluationId }); selectPageTab("evaluations") }}
        />

        <Section title="Coming up" count={sessionsQuery.data ? upcoming.length : null}>
          <ListState
            query={sessionsQuery}
            isEmpty={upcoming.length === 0}
            empty={<EmptyState title="No upcoming training" description="New sessions appear here as soon as they are scheduled." />}
            errorTitle="Could not load the training sessions"
          >
            <Rows>{upcoming.map(sessionRow)}</Rows>
          </ListState>
        </Section>

        <Rows>
          <Row href="/sop" title="TCNP SOP Manual" detail="Call signs, what must be ready, who does what and how" trailing={<ChevronRight className="h-5 w-5" aria-hidden="true" />} />
        </Rows>

        {past.length > 0 && (
          <Section title="Held" count={past.length}>
            <Rows id="training-past-sessions">{(showAllPast ? past : past.slice(0, 6)).map(sessionRow)}</Rows>
            {past.length > 6 && (
              <Button
                variant="outline"
                className="mt-3 max-sm:w-full"
                aria-expanded={showAllPast}
                aria-controls="training-past-sessions"
                onClick={() => setShowAllPast(v => !v)}
              >
                {showAllPast ? "Show fewer past sessions" : `Show all past sessions (${past.length})`}
              </Button>
            )}
          </Section>
        )}
      </TabsContent>

      {/* Courses, Attendance, Evaluations and the leaders' two tabs. It stays on the
          page beside Sessions, which shares its reads, and is left out of the unit's work tabs. */}
      {!isUnitWorkTab(pageTab, canSeeWork) && <TrainingOperations tab={pageTab} focus={focus} />}

      {/* Unit Documents (SOPs & Code of Conduct) */}
      {canEdit && (
        <TabsContent value="documents" className="mt-0">
          <Section title="Unit documents" count={documentsQuery.data ? documents.length : null} actions={<Button variant="dark" onClick={openDocCreate}>Add document</Button>}>
            <ListState
              query={documentsQuery}
              isEmpty={documents.length === 0}
              empty={<EmptyState title="No unit documents yet" description="Add an SOP or a Code of Conduct for one Oscar, or for all units." />}
              errorTitle="Could not load unit documents"
            >
              <Rows>
                {documents.map(d => (
                  <Row
                    key={d.id}
                    title={d.title}
                    detail={`${d.doc_type === "sop" ? "SOP" : "Code of Conduct"} for ${TARGET_OSCARS.find(o => o.id === d.oscar)?.name || sentence(d.oscar)}`}
                    menu={(
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`More for ${d.title}`}><MoreHorizontal aria-hidden="true" /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => openDocEdit(d)}>Edit document</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" onSelect={async () => {
                            const ok = await confirm({ title: "Delete document?", message: `"${d.title}" will be permanently removed.`, confirmText: "Delete document", variant: "destructive" })
                            if (ok) deleteDocMutation.mutate(d.id)
                          }}>Delete document</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  />
                ))}
              </Rows>
            </ListState>
          </Section>
        </TabsContent>
      )}

      {canSeeWork && (
        <>
          <TabsContent value="tasks" className="mt-0"><UnitTasks unitSlug="training" /></TabsContent>
          <TabsContent value="team" className="mt-0 space-y-6">
            <UnitTeam unitSlug="training" />
            <UnitProgrammeTeam unitSlug="training" />
          </TabsContent>
        </>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} dirty={differs(form, openedForm)} onOpenChange={(open) => { if (!saveMutation.isPending) setDialogOpen(open) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit session" : "Schedule training"}</DialogTitle>
            <DialogDescription>What it is about, who it is for, when and where.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }} className="mt-4 space-y-4">
            {saveMutation.isError && <PanelNotice role="alert">This session was not saved. What you entered is still here. {friendlyErrorMessage(saveMutation.error, "")}</PanelNotice>}
            <Field id="training-field-1" label="Topic" required>
              {(control) => <Input {...control} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder="e.g. Advanced convoy protocol" required />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="training-field-6" label="Date" required>
                {(control) => <Input {...control} type="date" value={form.session_date} onChange={(e) => setForm({ ...form, session_date: e.target.value })} required />}
              </Field>
              <Field id="training-field-7" label="Location">
                {(control) => <Input {...control} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. The Den, Iganmu" />}
              </Field>
              <Field id="training-field-8" label="Start time">
                {(control) => <Input {...control} type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />}
              </Field>
              <Field id="training-field-9" label="End time">
                {(control) => <Input {...control} type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} />}
              </Field>
              <Field id="training-field-3" label="Kind of session">
                {(control) => (
                  <Select value={form.session_type} onValueChange={(session_type) => setForm({ ...form, session_type })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(SESSION_TYPES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="training-field-4" label="Who it is for">
                {(control) => (
                  <Select value={form.visibility} onValueChange={(visibility) => setForm({ ...form, visibility, target_unit_id: visibility === "target_unit" ? form.target_unit_id : "" })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all_members">All members</SelectItem>
                      <SelectItem value="training_unit">Training Unit only</SelectItem>
                      <SelectItem value="target_unit">One unit</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            {form.visibility === "target_unit" && (
              <Field id="training-field-5" label="Unit" required>
                {(control) => (
                  <Select value={form.target_unit_id} onValueChange={(target_unit_id) => setForm({ ...form, target_unit_id })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose a unit" /></SelectTrigger>
                    <SelectContent>{units.map((unit) => <SelectItem key={unit.id} value={unit.id}>{unit.name}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
            )}
            <Field id="training-field-10" label="Speakers" hint="Put a comma between names.">
              {(control) => <Input {...control} value={form.speakersText} onChange={(e) => setForm({ ...form, speakersText: e.target.value })} placeholder="Capt. A. Doe, Head of Command" />}
            </Field>
            <Field id="training-field-2" label="Description">
              {(control) => <Textarea {...control} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveMutation.isPending}>{editing ? "Save changes" : "Schedule"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Doc Create / Edit Dialog */}
      <Dialog open={docDialogOpen} dirty={differs(docForm, openedDocForm)} onOpenChange={(open) => { if (!saveDocMutation.isPending) setDocDialogOpen(open) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingDoc ? "Edit unit document" : "Add unit document"}</DialogTitle>
            <DialogDescription>An SOP or a Code of Conduct for one Oscar, or for all units.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); saveDocMutation.mutate() }} className="mt-4 space-y-4">
            {saveDocMutation.isError && <PanelNotice role="alert">The document was not saved. What you entered is still here. {friendlyErrorMessage(saveDocMutation.error, "")}</PanelNotice>}
            <Field id="training-field-13" label="Title" required>
              {(control) => <Input {...control} value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} placeholder="e.g. Serial Oscar dress protocol" required />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="training-field-11" label="For">
                {(control) => (
                  <Select value={docForm.oscar} onValueChange={(val) => setDocForm({ ...docForm, oscar: val })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose a unit" /></SelectTrigger>
                    <SelectContent>
                      {TARGET_OSCARS.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="training-field-12" label="Kind of document">
                {(control) => (
                  <Select value={docForm.doc_type} onValueChange={(val: any) => setDocForm({ ...docForm, doc_type: val })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sop">SOP</SelectItem>
                      <SelectItem value="code_of_conduct">Code of Conduct</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="training-field-14" label="Text" required hint="Markdown works here: # for a heading, - for a list.">
              {(control) => (
                <Textarea
                  {...control}
                  className="min-h-[250px] resize-y whitespace-pre-wrap leading-relaxed"
                  value={docForm.content}
                  onChange={(e) => setDocForm({ ...docForm, content: e.target.value })}
                  required
                />
              )}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveDocMutation.isPending}>{editingDoc ? "Save changes" : "Add document"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
