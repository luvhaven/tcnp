"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import {
  Archive,
  BookOpen,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  GraduationCap,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRoundCheck,
  Users,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { cn } from "@/lib/utils"
import { formatLagosDate } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { canManageTraining } from "@/lib/site-unit-permissions"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import SessionAttendance from "@/components/training/SessionAttendance"
import TrackedYouTubeLesson from "@/components/training/TrackedYouTubeLesson"
import { lessonDone, nextLessonOrder } from "@/components/training/training-logic"
import {
  useCourseLearners, useCourseProgress, useMyTrainingProgress, useTrainingCourses, useTrainingEvaluations, useTrainingLessons, useTrainingSessions,
  type Evaluation, type TrainingCourse, type TrainingLesson,
} from "@/components/training/training-queries"

const supabase = createClient()

type UnitRow = { id: string; slug: string; name: string }
type UnitMembership = { unit_id: string; user_id: string; access_level: string; status: string }
type Officer = { id: string; full_name: string | null; email: string | null; oscar: string | null; team: string | null }
/** What the page asks this section to open: a course, or a reflection that is due. */
export type TrainingFocus = { courseId?: string; evaluationId?: string }

const EMPTY_COURSE = { title: "", description: "", visibility: "all_members", target_unit_id: "", status: "published", estimated_minutes: "" }
const EMPTY_LESSON = { title: "", description: "", youtube: "", duration_minutes: "", is_required: "true" }
const EMPTY_EVALUATION = { subject_user_id: "", member_stage: "new", training_schedule_id: "", due_at: "", score: "", reflection: "", feedback: "", strengths: "", growth_areas: "" }
const LEVEL_LABEL: Record<string, string> = { member: "Member", sub_lead: "Sub-lead", head: "Head" }

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

function extractYouTubeId(value: string) {
  const raw = value.trim()
  if (YOUTUBE_ID.test(raw)) return raw
  try {
    const url = new URL(raw)
    if (url.hostname === "youtu.be") return YOUTUBE_ID.test(url.pathname.slice(1)) ? url.pathname.slice(1) : null
    if (url.hostname.endsWith("youtube.com")) {
      const fromQuery = url.searchParams.get("v")
      if (fromQuery && YOUTUBE_ID.test(fromQuery)) return fromQuery
      const parts = url.pathname.split("/").filter(Boolean)
      const candidate = parts.find((part, index) => ["embed", "shorts", "live"].includes(parts[index - 1]))
      return candidate && YOUTUBE_ID.test(candidate) ? candidate : null
    }
  } catch {
    return null
  }
  return null
}

function personName(id: string | null | undefined, names: Map<string, string>) {
  if (!id) return "Unassigned"
  return names.get(id) || "Protocol officer"
}

function statusTone(status: string) {
  if (["completed", "present", "published", "active"].includes(status)) return "bg-success/15 text-success"
  if (["overdue", "absent", "cancelled"].includes(status)) return "bg-destructive/10 text-destructive"
  if (["submitted", "in_progress", "excused"].includes(status)) return "bg-warning/15 text-warning"
  return "bg-muted text-muted-foreground"
}

export default function TrainingOperations({ focus = null }: { focus?: TrainingFocus | null }) {
  const sectionRef = useRef<HTMLElement>(null)
  const [tab, setTab] = useState("courses")
  const { data: currentUser } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null)
  const [memberSearch, setMemberSearch] = useState("")
  const [courseOpen, setCourseOpen] = useState(false)
  const [editingCourse, setEditingCourse] = useState<TrainingCourse | null>(null)
  const [lessonOpen, setLessonOpen] = useState(false)
  const [editingLesson, setEditingLesson] = useState<TrainingLesson | null>(null)
  const [memberOpen, setMemberOpen] = useState(false)
  const [assignmentOpen, setAssignmentOpen] = useState(false)
  const [evaluationOpen, setEvaluationOpen] = useState(false)
  const [editingEvaluation, setEditingEvaluation] = useState<Evaluation | null>(null)
  const [courseForm, setCourseForm] = useState(EMPTY_COURSE)
  const [lessonForm, setLessonForm] = useState(EMPTY_LESSON)
  const [memberForm, setMemberForm] = useState({ user_id: "", access_level: "member" })
  const [assignmentForm, setAssignmentForm] = useState({ user_id: "", due_at: "" })
  const [evaluationForm, setEvaluationForm] = useState(EMPTY_EVALUATION)

  const { data: trainingUnit } = useQuery({
    queryKey: ["unit", "training"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("units").select("id, slug, name").eq("slug", "training").maybeSingle()
      if (error) throw error
      return data as UnitRow | null
    },
  })

  const { data: units = [] } = useQuery({
    queryKey: ["units-lite", "training-courses"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("units").select("id, slug, name").eq("is_active", true).order("name")
      if (error) throw error
      return (data || []) as UnitRow[]
    },
  })

  // Training writes are can_manage_unit('training'): the Training head and
  // platform admins. Membership is the only source of unit access.
  const canManage = canManageTraining(useUnitAccess("training"))

  const coursesQuery = useTrainingCourses()
  const lessonsQuery = useTrainingLessons()
  const courses = useMemo(() => coursesQuery.data ?? [], [coursesQuery.data])
  const lessons = useMemo(() => lessonsQuery.data ?? [], [lessonsQuery.data])
  const coursesLoading = coursesQuery.isLoading || lessonsQuery.isLoading
  const coursesFailed = coursesQuery.isError || lessonsQuery.isError
  const coursesRetrying = coursesQuery.isFetching || lessonsQuery.isFetching
  const retryCourses = () => {
    if (coursesQuery.isError) void coursesQuery.refetch()
    if (lessonsQuery.isError) void lessonsQuery.refetch()
  }

  // The officer's own record. Leaders used to download everyone's progress,
  // attendance and assignments here, whichever tab was open; each tab now reads
  // only the course or session it shows (see useCourseProgress, SessionAttendance).
  const progressQuery = useMyTrainingProgress(currentUser?.id)
  const progress = useMemo(() => progressQuery.data ?? [], [progressQuery.data])

  const schedulesQuery = useTrainingSessions()
  const schedules = useMemo(() => [...(schedulesQuery.data ?? [])].reverse(), [schedulesQuery.data])

  const evaluationsQuery = useTrainingEvaluations(currentUser?.id, canManage)
  const evaluations = useMemo(() => evaluationsQuery.data ?? [], [evaluationsQuery.data])

  // Display names for the people on the evaluations this user can see. The full
  // officer list below stays manager-only (it feeds the pickers); this loads just
  // id + full_name for the ids already present, so members see real names too.
  const evaluationPeopleIds = useMemo(() => {
    const ids = new Set<string>()
    for (const evaluation of evaluations) {
      if (evaluation.subject_user_id) ids.add(evaluation.subject_user_id)
      if (evaluation.evaluator_id) ids.add(evaluation.evaluator_id)
    }
    return Array.from(ids).sort()
  }, [evaluations])

  const { data: evaluationPeople = [] } = useQuery({
    queryKey: ["training-evaluation-people", evaluationPeopleIds.join(",")],
    enabled: evaluationPeopleIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("users").select("id, full_name").in("id", evaluationPeopleIds)
      if (error) throw error
      return (data || []) as Array<{ id: string; full_name: string | null }>
    },
  })

  const officersQuery = useQuery({
    queryKey: ["training-officers"],
    enabled: Boolean(canManage),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("users")
        .select("id, full_name, email, oscar, team")
        .eq("is_active", true)
        .order("full_name")
      if (error) throw error
      return (data || []) as Officer[]
    },
  })

  const officers = useMemo(() => officersQuery.data ?? [], [officersQuery.data])

  const { data: memberships = [] } = useQuery({
    queryKey: ["unit-members", "training", trainingUnit?.id],
    enabled: Boolean(trainingUnit?.id && canManage),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("unit_memberships")
        .select("unit_id, user_id, access_level, status")
        .eq("unit_id", trainingUnit!.id)
        .eq("status", "active")
      if (error) throw error
      return (data || []) as UnitMembership[]
    },
  })

  const nameById = new Map<string, string>()
  for (const person of evaluationPeople) if (person.full_name) nameById.set(person.id, person.full_name)
  for (const officer of officers) if (officer.full_name) nameById.set(officer.id, officer.full_name)
  if (currentUser?.id && currentUser.full_name) nameById.set(currentUser.id, currentUser.full_name)

  const selectedCourse = courses.find((course) => course.id === activeCourseId) || courses[0] || null
  const selectedLessons = lessons.filter((lesson) => lesson.course_id === selectedCourse?.id)
  const completedLessonIds = new Set(progress.filter(lessonDone).map((row) => row.lesson_id))
  const selectedCompleted = selectedLessons.filter((lesson) => completedLessonIds.has(lesson.id)).length
  const selectedPercent = selectedLessons.length ? Math.round((selectedCompleted / selectedLessons.length) * 100) : 0
  const onProgressTab = canManage && tab === "progress"
  const learnersQuery = useCourseLearners(selectedCourse?.id, onProgressTab)
  const learners = useMemo(() => learnersQuery.data ?? [], [learnersQuery.data])
  const learnerProgressQuery = useCourseProgress(selectedCourse?.id, selectedLessons.map((lesson) => lesson.id), onProgressTab && lessonsQuery.isSuccess)
  const doneByLearner = useMemo(() => {
    const done = new Map<string, number>()
    for (const row of learnerProgressQuery.data ?? []) if (lessonDone(row)) done.set(row.user_id, (done.get(row.user_id) ?? 0) + 1)
    return done
  }, [learnerProgressQuery.data])
  const memberIds = new Set(memberships.map((membership) => membership.user_id))
  const availableOfficers = officers.filter((officer) => !memberIds.has(officer.id))
  const filteredMembers = memberships.filter((membership) => {
    const person = officers.find((officer) => officer.id === membership.user_id)
    const query = memberSearch.trim().toLowerCase()
    return !query || `${person?.full_name || ""} ${person?.email || ""}`.toLowerCase().includes(query)
  })

  const courseStats = (() => {
    const published = courses.filter((course) => course.status === "published").length
    const totalLessons = lessons.length
    const completed = completedLessonIds.size
    return { published, totalLessons, completed }
  })()

  const openCourse = (course: TrainingCourse | null) => {
    setEditingCourse(course)
    setCourseForm(course ? {
      title: course.title,
      description: course.description || "",
      visibility: course.visibility,
      target_unit_id: course.visibility === "target_unit" ? course.target_unit_id || "" : "",
      status: course.status,
      estimated_minutes: course.estimated_minutes ? String(course.estimated_minutes) : "",
    } : EMPTY_COURSE)
    setCourseOpen(true)
  }

  const saveCourse = useMutation({
    mutationFn: async () => {
      if (!courseForm.title.trim()) throw new UserFacingError("Course title is required")
      if (courseForm.visibility === "target_unit" && !courseForm.target_unit_id) throw new UserFacingError("Choose the unit this course is for")
      const values = {
        title: courseForm.title.trim(),
        description: courseForm.description.trim() || null,
        target_unit_id: courseForm.visibility === "training_unit" ? trainingUnit?.id || null : courseForm.visibility === "target_unit" ? courseForm.target_unit_id : null,
        visibility: courseForm.visibility,
        status: courseForm.status,
        estimated_minutes: courseForm.estimated_minutes ? Number(courseForm.estimated_minutes) : 0,
      }
      if (editingCourse) {
        await mustSave((supabase as any).from("training_courses").update(values).eq("id", editingCourse.id).select("id"))
        return
      }
      const { error } = await (supabase as any).from("training_courses").insert({ ...values, created_by: currentUser?.id })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(editingCourse ? "Course saved" : "Course created")
      setCourseOpen(false)
      queryClient.invalidateQueries({ queryKey: ["training-courses"] })
    },
    onError: (error: any) => notifyError(error, "Course could not be saved"),
  })

  // Courses are archived, not deleted: learners' records hang off them.
  const archiveCourse = useMutation({
    mutationFn: (courseId: string) => mustSave((supabase as any).from("training_courses").update({ status: "archived" }).eq("id", courseId).select("id")),
    onSuccess: () => {
      toast.success("Course archived")
      queryClient.invalidateQueries({ queryKey: ["training-courses"] })
    },
    onError: (error: any) => notifyError(error, "Course could not be archived"),
  })

  const openLesson = (lesson: TrainingLesson | null) => {
    setEditingLesson(lesson)
    setLessonForm(lesson ? {
      title: lesson.title,
      description: lesson.description || "",
      youtube: lesson.youtube_video_id || "",
      duration_minutes: lesson.duration_minutes ? String(lesson.duration_minutes) : "",
      is_required: String(lesson.is_required),
    } : EMPTY_LESSON)
    setLessonOpen(true)
  }

  const saveLesson = useMutation({
    mutationFn: async () => {
      if (!selectedCourse) throw new UserFacingError("Select a course first")
      if (!lessonForm.title.trim()) throw new UserFacingError("Lesson title is required")
      const videoId = extractYouTubeId(lessonForm.youtube)
      if (!videoId) throw new UserFacingError("Enter a valid YouTube video URL or video ID")
      const values = {
        title: lessonForm.title.trim(),
        description: lessonForm.description.trim() || null,
        youtube_video_id: videoId,
        duration_minutes: lessonForm.duration_minutes ? Number(lessonForm.duration_minutes) : 0,
        is_required: lessonForm.is_required === "true",
      }
      if (editingLesson) {
        await mustSave((supabase as any).from("training_lessons").update(values).eq("id", editingLesson.id).select("id"))
        return
      }
      const { error } = await (supabase as any).from("training_lessons").insert({ ...values, course_id: selectedCourse.id, sort_order: nextLessonOrder(selectedLessons) })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(editingLesson ? "Lesson saved" : "Lesson added")
      setLessonOpen(false)
      queryClient.invalidateQueries({ queryKey: ["training-lessons"] })
    },
    onError: (error: any) => notifyError(error, "Lesson could not be saved"),
  })

  const assignCourse = useMutation({
    mutationFn: async () => {
      if (!selectedCourse || !assignmentForm.user_id || !currentUser?.id) throw new UserFacingError("Choose a learner")
      const { error } = await (supabase as any).from("training_course_assignments").upsert({
        course_id: selectedCourse.id,
        user_id: assignmentForm.user_id,
        due_at: assignmentForm.due_at ? new Date(assignmentForm.due_at).toISOString() : null,
        // No status: a new row starts as "assigned", and giving an officer a new
        // due date must not wipe the progress they have already made.
        assigned_by: currentUser.id,
      }, { onConflict: "course_id,user_id" })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Course assigned")
      setAssignmentOpen(false)
      setAssignmentForm({ user_id: "", due_at: "" })
      queryClient.invalidateQueries({ queryKey: ["training-course-assignments"] })
    },
    onError: (error: any) => notifyError(error, "Course could not be assigned"),
  })

  const recordWatch = useMutation({
    mutationFn: async ({ lessonId, seconds }: { lessonId: string; seconds: number }) => {
      if (!currentUser?.id) throw new UserFacingError("Sign in to record progress")
      const { data, error } = await (supabase as any).rpc("record_training_watch", {
        target_lesson_id: lessonId,
        watched_increment_seconds: seconds,
      })
      if (error) throw error
      const row = Array.isArray(data) ? data[0] : data
      return typeof row?.percent_complete === "number" ? row.percent_complete : null
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["training-progress"] })
      queryClient.invalidateQueries({ queryKey: ["training-course-assignments"] })
    },
  })

  const recordLessonWatch = (lessonId: string, seconds: number) => recordWatch.mutateAsync({ lessonId, seconds })

  const saveMember = useMutation({
    mutationFn: async () => {
      if (!trainingUnit?.id || !memberForm.user_id) throw new UserFacingError("Choose an officer")
      const { error } = await (supabase as any).from("unit_memberships").upsert(
        { unit_id: trainingUnit.id, user_id: memberForm.user_id, access_level: memberForm.access_level, status: "active" },
        { onConflict: "unit_id,user_id" }
      )
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Training access granted")
      setMemberOpen(false)
      setMemberForm({ user_id: "", access_level: "member" })
      queryClient.invalidateQueries({ queryKey: ["unit-members"] })
      queryClient.invalidateQueries({ queryKey: ["unit-access"] })
    },
    onError: (error: any) => notifyError(error, "Member could not be added"),
  })

  const updateMemberLevel = useMutation({
    mutationFn: async ({ userId, accessLevel }: { userId: string; accessLevel: string }) => {
      await mustSave((supabase as any)
        .from("unit_memberships")
        .update({ access_level: accessLevel })
        .eq("unit_id", trainingUnit!.id)
        .eq("user_id", userId)
        .select("user_id"))
    },
    onSuccess: () => {
      toast.success("Access level updated")
      queryClient.invalidateQueries({ queryKey: ["unit-members"] })
      queryClient.invalidateQueries({ queryKey: ["unit-access"] })
    },
    onError: (error: any) => notifyError(error, "Access level could not be updated"),
  })

  const removeMember = useMutation({
    mutationFn: async (userId: string) => {
      await mustSave((supabase as any)
        .from("unit_memberships")
        .delete()
        .eq("unit_id", trainingUnit!.id)
        .eq("user_id", userId)
        .select("user_id"))
    },
    onSuccess: () => {
      toast.success("Training access removed")
      queryClient.invalidateQueries({ queryKey: ["unit-members"] })
      queryClient.invalidateQueries({ queryKey: ["unit-access"] })
    },
    onError: (error: any) => notifyError(error, "Member could not be removed"),
  })

  const createEvaluation = useMutation({
    mutationFn: async () => {
      if (!evaluationForm.subject_user_id) throw new UserFacingError("Choose a member")
      const { error } = await (supabase as any).from("training_evaluations").insert({
        subject_user_id: evaluationForm.subject_user_id,
        member_stage: evaluationForm.member_stage,
        training_schedule_id: evaluationForm.training_schedule_id || null,
        evaluator_id: currentUser?.id,
        status: "assigned",
        due_at: evaluationForm.due_at ? new Date(evaluationForm.due_at).toISOString() : null,
        responses: {},
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Evaluation opened")
      setEvaluationOpen(false)
      setEvaluationForm(EMPTY_EVALUATION)
      queryClient.invalidateQueries({ queryKey: ["training-evaluations"] })
    },
    onError: (error: any) => notifyError(error, "Evaluation could not be created"),
  })

  const saveEvaluation = useMutation({
    mutationFn: async () => {
      if (!editingEvaluation) return
      if (!canManage && editingEvaluation.evaluator_id !== currentUser?.id) throw new UserFacingError("Only the assigned evaluator can update this review")
      const submittedReflection = typeof editingEvaluation.responses?.reflection === "string" ? editingEvaluation.responses.reflection.trim() : ""
      if (submittedReflection.length < 10) throw new UserFacingError("The member must submit their reflection before the evaluation can be completed")
      await mustSave((supabase as any).from("training_evaluations").update({
        status: "completed",
        submitted_at: new Date().toISOString(),
        score: evaluationForm.score ? Number(evaluationForm.score) : null,
        feedback: evaluationForm.feedback.trim() || null,
        strengths: evaluationForm.strengths.trim() || null,
        growth_areas: evaluationForm.growth_areas.trim() || null,
      }).eq("id", editingEvaluation.id).select("id"))
    },
    onSuccess: () => {
      toast.success("Evaluation saved")
      setEditingEvaluation(null)
      queryClient.invalidateQueries({ queryKey: ["training-evaluations"] })
    },
    onError: (error: any) => notifyError(error, "Evaluation could not be saved"),
  })

  const saveReflection = useMutation({
    mutationFn: async () => {
      if (!editingEvaluation || editingEvaluation.subject_user_id !== currentUser?.id) throw new UserFacingError("This reflection is not assigned to you")
      const { error } = await (supabase as any).rpc("submit_training_evaluation_reflection", {
        target_evaluation_id: editingEvaluation.id,
        reflection_text: evaluationForm.reflection,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Reflection submitted to your evaluator")
      setEditingEvaluation(null)
      queryClient.invalidateQueries({ queryKey: ["training-evaluations"] })
    },
    onError: (error: any) => notifyError(error, "Reflection could not be submitted"),
  })

  const openEvaluation = (evaluation: Evaluation) => {
    setEditingEvaluation(evaluation)
    setEvaluationForm({
      subject_user_id: evaluation.subject_user_id,
      member_stage: evaluation.member_stage,
      training_schedule_id: evaluation.training_schedule_id || "",
      due_at: evaluation.due_at ? evaluation.due_at.slice(0, 16) : "",
      score: evaluation.score?.toString() || "",
      reflection: typeof evaluation.responses?.reflection === "string" ? evaluation.responses.reflection : "",
      feedback: evaluation.feedback || "",
      strengths: evaluation.strengths || "",
      growth_areas: evaluation.growth_areas || "",
    })
  }

  const changeMemberLevel = async (userId: string, name: string, accessLevel: string) => {
    if (accessLevel === "head") {
      const ok = await confirm({
        title: `Make ${name} a head of Training?`,
        message: "A head can change courses, sessions, attendance and who is on the Training team, and can remove other heads.",
        confirmText: "Make head",
      })
      if (!ok) return
    }
    updateMemberLevel.mutate({ userId, accessLevel })
  }

  // Opened from "For you" at the top of the page.
  const [openedFocus, setOpenedFocus] = useState<TrainingFocus | null>(null)
  if (focus && focus !== openedFocus) {
    setOpenedFocus(focus)
    if (focus.courseId) {
      setTab("courses")
      setActiveCourseId(focus.courseId)
    }
    const evaluation = evaluations.find((item) => item.id === focus.evaluationId)
    if (evaluation) {
      setTab("evaluations")
      openEvaluation(evaluation)
    }
  }
  useEffect(() => {
    if (focus) sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [focus])

  const canEditEvaluation = Boolean(editingEvaluation && (canManage || editingEvaluation.evaluator_id === currentUser?.id))
  const canSubmitReflection = Boolean(
    editingEvaluation
    && editingEvaluation.subject_user_id === currentUser?.id
    && ["assigned", "in_review"].includes(editingEvaluation.status)
  )

  return (
    <section ref={sectionRef} className="scroll-mt-20 space-y-5" aria-labelledby="training-operations-heading">
      <div className="overflow-hidden rounded-[1.6rem] border border-primary/15 bg-card/80 shadow-[0_24px_70px_-48px_hsl(var(--primary))]">
        <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.35fr_.65fr]">
          <div className="max-w-2xl">
            <p className="mb-2 text-caption font-semibold tracking-[0.18em] text-primary">LEARNING OPERATIONS</p>
            <h2 id="training-operations-heading" className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">Build capable teams, then prove readiness.</h2>
            <p className="mt-2 max-w-[62ch] text-sm leading-6 text-muted-foreground">Unit-specific courses, attendance and structured evaluations in one accountable learning record.</p>
          </div>
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl bg-border/70">
            {[
              [courseStats.published, "live courses"],
              [courseStats.totalLessons, "lessons"],
              [courseStats.completed, "you completed"],
            ].map(([value, label]) => (
              <div key={label} className="bg-background/90 px-3 py-4 text-center">
                <p className="font-mono text-xl font-semibold tabular-nums">{value}</p>
                <p className="mt-1 text-caption font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-5">
        <TabsList className={cn("grid h-auto w-full gap-1 rounded-xl bg-muted/60 p-1 sm:inline-flex sm:w-auto sm:justify-start", canManage ? "grid-cols-2" : "grid-cols-3")}>
          <TabsTrigger value="courses" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-caption sm:min-h-9"><BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />Courses</TabsTrigger>
          <TabsTrigger value="attendance" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-caption sm:min-h-9"><CalendarCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Attendance</TabsTrigger>
          <TabsTrigger value="evaluations" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-caption sm:min-h-9"><ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Evaluations</TabsTrigger>
          {canManage && <TabsTrigger value="progress" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-caption sm:min-h-9"><UserRoundCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Learner progress</TabsTrigger>}
          {canManage && <TabsTrigger value="members" className="min-h-11 min-w-0 gap-1.5 whitespace-normal text-caption sm:min-h-9"><Users className="h-4 w-4 shrink-0" aria-hidden="true" />Members</TabsTrigger>}
        </TabsList>

        <TabsContent value="courses" className="mt-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold tracking-tight">Course library</h3>
              <p className="text-sm text-muted-foreground">YouTube-hosted lessons with individual completion records.</p>
            </div>
            {canManage && <Button onClick={() => openCourse(null)} className="gap-2"><Plus className="h-4 w-4" />New course</Button>}
          </div>

          {coursesLoading ? (
            <div className="grid gap-3 lg:grid-cols-[.72fr_1.28fr]"><div className="skeleton h-72 rounded-2xl" /><div className="skeleton h-72 rounded-2xl" /></div>
          ) : coursesFailed ? (
            <ErrorState title="Could not load courses" className="rounded-2xl border" onRetry={retryCourses} retrying={coursesRetrying} />
          ) : courses.length === 0 ? (
            <div className="empty-state rounded-2xl border py-12"><GraduationCap className="h-10 w-10" /><p className="font-medium">No courses published</p><p className="text-sm text-muted-foreground">Training leaders can build the first course from here.</p></div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(15rem,.72fr)_minmax(0,1.28fr)]">
              <div className="space-y-2">
                {courses.map((course) => {
                  const courseLessons = lessons.filter((lesson) => lesson.course_id === course.id)
                  const complete = courseLessons.filter((lesson) => completedLessonIds.has(lesson.id)).length
                  const percent = courseLessons.length ? Math.round((complete / courseLessons.length) * 100) : 0
                  const active = selectedCourse?.id === course.id
                  return (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => setActiveCourseId(course.id)}
                      className={cn("w-full rounded-xl border px-4 py-3 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "border-transparent bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))]" : "bg-card/60 hover:border-primary/25 hover:bg-muted/40")}
                    >
                      <div className="flex items-start justify-between gap-3"><p className="font-medium leading-5">{course.title}</p><ChevronRight className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", active && "translate-x-0.5 text-primary")} /></div>
                      <div className="mt-2 flex items-center justify-between text-caption text-muted-foreground"><span>{courseLessons.length} lessons</span><span className="font-mono tabular-nums">{percent}%</span></div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${percent}%` }} /></div>
                    </button>
                  )
                })}
              </div>

              {selectedCourse && (
                <article className="overflow-hidden rounded-2xl border bg-card/70">
                  <header className="border-b px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><div className="flex flex-wrap items-center gap-2"><h4 className="text-lg font-semibold tracking-tight">{selectedCourse.title}</h4><Badge className={cn("border-0 text-caption", statusTone(selectedCourse.status))}>{selectedCourse.status}</Badge>{selectedCourse.target_unit_id && <Badge variant="outline" className="text-caption">{units.find((unit) => unit.id === selectedCourse.target_unit_id)?.name || "Unit specific"}</Badge>}</div><p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">{selectedCourse.description || "A focused learning path for protocol readiness."}</p></div>
                      {canManage && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAssignmentOpen(true)}><UserPlus className="h-3.5 w-3.5" />Assign</Button><Button size="sm" variant="outline" className="gap-1.5" onClick={() => openLesson(null)}><Plus className="h-3.5 w-3.5" />Add lesson</Button>
                        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openCourse(selectedCourse)}><Pencil className="h-3.5 w-3.5" />Edit course</Button>
                        {selectedCourse.status !== "archived" && <Button size="sm" variant="outline" className="gap-1.5" pending={archiveCourse.isPending} onClick={async () => {
                          const ok = await confirm({ title: "Archive this course?", message: `Officers will no longer see "${selectedCourse.title}". Their records are kept, and you can publish it again from Edit course.`, confirmText: "Archive course" })
                          if (ok) archiveCourse.mutate(selectedCourse.id)
                        }}>{!archiveCourse.isPending && <Archive className="h-3.5 w-3.5" />}Archive</Button>}</div>}
                    </div>
                    <div className="mt-4 flex items-center gap-3"><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width] duration-500" style={{ width: `${selectedPercent}%` }} /></div><span className="font-mono text-caption tabular-nums text-muted-foreground">{selectedPercent}%</span></div>
                  </header>
                  <div className="divide-y">
                    {selectedLessons.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">No lessons have been added yet.</div> : selectedLessons.map((lesson, index) => {
                      const complete = completedLessonIds.has(lesson.id)
                      const progressRow = progress.find((item) => item.lesson_id === lesson.id)
                      const safeVideo = lesson.youtube_video_id && YOUTUBE_ID.test(lesson.youtube_video_id) ? lesson.youtube_video_id : null
                      return (
                        <div key={lesson.id} className="grid gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_15rem]">
                          <div className="flex gap-3">
                            <div className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-caption font-semibold", complete ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>{complete ? <Check className="h-4 w-4" /> : index + 1}</div>
                            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{lesson.title}</p>{lesson.is_required && <span className="text-caption font-semibold uppercase tracking-wide text-primary">required</span>}{canManage && <Button variant="ghost" size="sm" className="gap-1.5" aria-label={`Edit lesson: ${lesson.title}`} onClick={() => openLesson(lesson)}><Pencil className="h-3.5 w-3.5" />Edit</Button>}</div>{lesson.description && <p className="mt-1 text-sm leading-5 text-muted-foreground">{lesson.description}</p>}<div className="mt-2 flex items-center gap-3 text-caption text-muted-foreground">{lesson.duration_minutes ? <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" />{lesson.duration_minutes} min</span> : null}{safeVideo ? <span className="inline-flex items-center gap-1"><PlayCircle className="h-3.5 w-3.5" />Tracked video lesson</span> : null}</div><Badge variant={complete ? "success" : "outline"} className="mt-3 gap-1.5">{complete ? <CheckCircle2 className="h-3.5 w-3.5" /> : <PlayCircle className="h-3.5 w-3.5" />}{complete ? "Completed" : `${progressRow?.percent_complete || 0}% watched`}</Badge></div>
                          </div>
                          {safeVideo ? <TrackedYouTubeLesson lessonId={lesson.id} videoId={safeVideo} title={lesson.title} initialPercent={progressRow?.percent_complete || 0} onWatch={recordLessonWatch} /> : <div className="grid min-h-28 place-items-center rounded-xl bg-muted/50 text-center text-caption text-muted-foreground"><span>No valid video attached</span></div>}
                        </div>
                      )
                    })}
                  </div>
                </article>
              )}
            </div>
          )}
        </TabsContent>

        {canManage && <TabsContent value="progress" className="mt-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="text-lg font-semibold tracking-tight">Learner progress</h3><p className="text-sm text-muted-foreground">See who has started, what is complete and when each assignment is due.</p></div><Select value={selectedCourse?.id || ""} onValueChange={setActiveCourseId}><SelectTrigger className="w-full sm:w-[20rem]" aria-label="Course"><SelectValue placeholder="Choose a course" /></SelectTrigger><SelectContent>{courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.title}</SelectItem>)}</SelectContent></Select></div>
          {learnersQuery.isError || learnerProgressQuery.isError || coursesFailed ? (
            <ErrorState title="Could not load learner progress" className="rounded-2xl border" onRetry={() => { if (learnersQuery.isError) void learnersQuery.refetch(); if (learnerProgressQuery.isError) void learnerProgressQuery.refetch(); retryCourses() }} retrying={learnersQuery.isFetching || learnerProgressQuery.isFetching || coursesRetrying} />
          ) : coursesLoading || (selectedCourse && (learnersQuery.isPending || learnerProgressQuery.isPending)) ? (
            <div className="skeleton h-40 rounded-2xl" role="status" aria-label="Loading learner progress" />
          ) : !selectedCourse ? (
            <div className="empty-state rounded-2xl border"><BookOpen className="h-9 w-9" /><p className="font-medium">Create a course first</p></div>
          ) : learners.length === 0 ? (
            <div className="empty-state rounded-2xl border"><UserPlus className="h-9 w-9" /><p className="font-medium">No learners assigned</p><p className="text-sm text-muted-foreground">Assign this course to begin tracking individual completion.</p><Button variant="outline" onClick={() => setAssignmentOpen(true)}>Assign learner</Button></div>
          ) : (
            <div className="overflow-hidden rounded-2xl border bg-card/70">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] border-b bg-muted/35 px-4 py-2 text-caption font-semibold uppercase tracking-wide text-muted-foreground sm:grid-cols-[minmax(0,1fr)_8rem_8rem]"><span>Learner</span><span>Progress</span><span className="hidden sm:block">Due</span></div>
              <div className="divide-y">
                {learners.map((assignment) => {
                  const officer = officers.find((item) => item.id === assignment.user_id)
                  const complete = doneByLearner.get(assignment.user_id) ?? 0
                  const percent = selectedLessons.length ? Math.round((complete / selectedLessons.length) * 100) : 0
                  const overdue = Boolean(assignment.due_at && new Date(assignment.due_at) < new Date() && percent < 100)
                  const statusKey = percent === 100 ? "completed" : overdue ? "overdue" : assignment.status
                  const statusLabel = statusKey.replaceAll("_", " ")
                  const dueLabel = formatLagosDate(assignment.due_at)
                  return (
                    <div key={assignment.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_8rem]">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{officer?.full_name || officer?.email || "Protocol officer"}</p>
                        <p className="text-caption text-muted-foreground">{complete} of {selectedLessons.length} lessons</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden"><Badge className={cn("border-0 px-1.5 py-0 text-caption", statusTone(statusKey))}>{statusLabel}</Badge>{dueLabel && <span className={cn("text-caption", overdue ? "font-medium text-destructive" : "text-muted-foreground")}>Due {dueLabel}</span>}</div>
                      </div>
                      <div className="flex items-center gap-2"><div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} /></div><span className="w-8 text-right font-mono text-caption tabular-nums">{percent}%</span></div>
                      <div className="hidden sm:block"><Badge className={cn("border-0 text-caption", statusTone(statusKey))}>{statusLabel}</Badge>{dueLabel && <p className="mt-1 text-caption text-muted-foreground">{dueLabel}</p>}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </TabsContent>}

        <TabsContent value="attendance" className="mt-0">
          <SessionAttendance canManage={canManage} currentUserId={currentUser?.id} officersQuery={officersQuery} units={units} />
        </TabsContent>

        <TabsContent value="evaluations" className="mt-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="text-lg font-semibold tracking-tight">Member evaluations</h3><p className="text-sm text-muted-foreground">Structured review for new and existing protocol members.</p></div>{canManage && <Button onClick={() => setEvaluationOpen(true)} className="gap-2"><Plus className="h-4 w-4" />Start evaluation</Button>}</div>
          {evaluationsQuery.isLoading ? <div className="grid gap-3 md:grid-cols-2"><div className="skeleton h-28 rounded-2xl" /><div className="skeleton h-28 rounded-2xl" /></div> : evaluationsQuery.isError ? <ErrorState title="Could not load evaluations" className="rounded-2xl border" onRetry={() => { void evaluationsQuery.refetch() }} retrying={evaluationsQuery.isFetching} /> : evaluations.length === 0 ? <div className="empty-state rounded-2xl border"><ClipboardCheck className="h-9 w-9" /><p className="font-medium">No evaluations due</p><p className="text-sm text-muted-foreground">New evaluation requests and feedback will appear here.</p></div> : <div className="grid gap-3 md:grid-cols-2">{evaluations.map((evaluation) => <button key={evaluation.id} type="button" onClick={() => openEvaluation(evaluation)} className="rounded-2xl border bg-card/70 p-4 text-left transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate font-medium">{personName(evaluation.subject_user_id, nameById)}</p><p className="mt-0.5 text-caption capitalize text-muted-foreground">{evaluation.member_stage} member review</p></div><Badge className={cn("border-0 capitalize", statusTone(evaluation.status))}>{evaluation.status.replace(/_/g, " ")}</Badge></div><div className="mt-4 flex items-center justify-between text-caption text-muted-foreground"><span>{evaluation.due_at ? `Due ${formatLagosDate(evaluation.due_at)}` : "No due date"}</span>{evaluation.score != null && <span className="font-mono font-semibold tabular-nums text-foreground">{evaluation.score}/100</span>}</div></button>)}</div>}
        </TabsContent>

        {canManage && <TabsContent value="members" className="mt-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="text-lg font-semibold tracking-tight">Training team access</h3><p className="text-sm text-muted-foreground">Heads manage this workspace without receiving platform-admin powers.</p></div><Button onClick={() => setMemberOpen(true)} className="gap-2"><UserRoundCheck className="h-4 w-4" />Add member</Button></div>
          <div className="rounded-2xl border bg-card/70 p-4"><div className="relative mb-3 max-w-sm"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} className="pl-9" placeholder="Find a Training team member" aria-label="Find a Training team member" /></div><div className="divide-y">{filteredMembers.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No Training team members found.</p> : filteredMembers.map((membership) => { const officer = officers.find((item) => item.id === membership.user_id); return <div key={membership.user_id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{officer?.full_name || officer?.email || "Protocol officer"}</p><p className="text-caption text-muted-foreground">{officer?.oscar || "Training Unit"}</p></div><div className="flex items-center gap-2"><Select value={membership.access_level} disabled={updateMemberLevel.isPending} onValueChange={(accessLevel) => { void changeMemberLevel(membership.user_id, officer?.full_name || "this officer", accessLevel) }}><SelectTrigger className="h-8 w-28" aria-label={`Access level for ${officer?.full_name || "this officer"}`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(LEVEL_LABEL).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select><Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" aria-label={`Remove ${officer?.full_name || "member"}`} onClick={async () => { const ok = await confirm({ title: "Remove Training access?", message: `${officer?.full_name || "This officer"} will no longer have Training Unit access.`, confirmText: "Remove access", variant: "destructive" }); if (ok) removeMember.mutate(membership.user_id) }}><Trash2 className="h-4 w-4" /></Button></div></div> })}</div></div>
        </TabsContent>}
      </Tabs>

      <Dialog open={courseOpen} onOpenChange={setCourseOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingCourse ? "Edit course" : "Create a course"}</DialogTitle>
            <DialogDescription>Publish a targeted self-paced learning path.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveCourse.mutate() }} className="space-y-4">
            <Field label="Course title" required>
              {(control) => <Input {...control} required value={courseForm.title} onChange={(event) => setCourseForm({ ...courseForm, title: event.target.value })} />}
            </Field>
            <Field label="Description">
              {(control) => <Textarea {...control} rows={3} value={courseForm.description} onChange={(event) => setCourseForm({ ...courseForm, description: event.target.value })} />}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Who can see it">
                {(control) => (
                  <Select value={courseForm.visibility} onValueChange={(visibility) => setCourseForm({ ...courseForm, visibility, target_unit_id: visibility === "target_unit" ? courseForm.target_unit_id : "" })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all_members">All members</SelectItem><SelectItem value="training_unit">Training Unit only</SelectItem><SelectItem value="target_unit">Specific unit</SelectItem><SelectItem value="invite_only">Assigned learners only</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="Estimated minutes">
                {(control) => <Input {...control} type="number" min="1" value={courseForm.estimated_minutes} onChange={(event) => setCourseForm({ ...courseForm, estimated_minutes: event.target.value })} />}
              </Field>
            </div>
            {courseForm.visibility === "target_unit" && (
              <Field label="Target unit" required>
                {(control) => (
                  <Select value={courseForm.target_unit_id} onValueChange={(target_unit_id) => setCourseForm({ ...courseForm, target_unit_id })}>
                    <SelectTrigger {...control}><SelectValue placeholder="Choose a unit" /></SelectTrigger>
                    <SelectContent>{units.map((unit) => <SelectItem key={unit.id} value={unit.id}>{unit.name}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
            )}
            <Field label="Status" hint="A draft or archived course is seen only by the Training leaders.">
              {(control) => (
                <Select value={courseForm.status} onValueChange={(status) => setCourseForm({ ...courseForm, status })}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="published">Published</SelectItem><SelectItem value="draft">Draft</SelectItem>{editingCourse && <SelectItem value="archived">Archived</SelectItem>}</SelectContent>
                </Select>
              )}
            </Field>
            <Button className="w-full" pending={saveCourse.isPending}>{editingCourse ? "Save course" : "Create course"}</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={assignmentOpen} onOpenChange={setAssignmentOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign course</DialogTitle>
            <DialogDescription>{selectedCourse ? `Give a learner access to ${selectedCourse.title} and set an optional due date.` : "Choose a course first."}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); assignCourse.mutate() }} className="space-y-4">
            <Field label="Learner" required>
              {(control) => (
                <Select value={assignmentForm.user_id} onValueChange={(user_id) => setAssignmentForm({ ...assignmentForm, user_id })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose an officer" /></SelectTrigger>
                  <SelectContent>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Due date (optional)">
              {(control) => <Input {...control} type="datetime-local" value={assignmentForm.due_at} onChange={(event) => setAssignmentForm({ ...assignmentForm, due_at: event.target.value })} />}
            </Field>
            <Button className="w-full" disabled={!assignmentForm.user_id} pending={assignCourse.isPending}>{!assignCourse.isPending && <UserPlus aria-hidden="true" />}Assign course</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={lessonOpen} onOpenChange={setLessonOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingLesson ? "Edit lesson" : "Add a lesson"}</DialogTitle>
            <DialogDescription>Videos remain on YouTube and load through privacy-enhanced embeds.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveLesson.mutate() }} className="space-y-4">
            <Field label="Lesson title" required>
              {(control) => <Input {...control} required value={lessonForm.title} onChange={(event) => setLessonForm({ ...lessonForm, title: event.target.value })} />}
            </Field>
            <Field label="Description">
              {(control) => <Textarea {...control} rows={2} value={lessonForm.description} onChange={(event) => setLessonForm({ ...lessonForm, description: event.target.value })} />}
            </Field>
            <Field label="YouTube URL or video ID" required hint="Only validated YouTube links are embedded.">
              {(control) => <Input {...control} required value={lessonForm.youtube} onChange={(event) => setLessonForm({ ...lessonForm, youtube: event.target.value })} placeholder="https://youtu.be/…" />}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duration (minutes)">
                {(control) => <Input {...control} type="number" min="0" value={lessonForm.duration_minutes} onChange={(event) => setLessonForm({ ...lessonForm, duration_minutes: event.target.value })} />}
              </Field>
              <Field label="Requirement">
                {(control) => (
                  <Select value={lessonForm.is_required} onValueChange={(is_required) => setLessonForm({ ...lessonForm, is_required })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="true">Required</SelectItem><SelectItem value="false">Optional</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Button className="w-full" pending={saveLesson.isPending}>{editingLesson ? "Save lesson" : "Add lesson"}</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={memberOpen} onOpenChange={setMemberOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Training team member</DialogTitle>
            <DialogDescription>Access stays scoped to the Training workspace.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveMember.mutate() }} className="space-y-4">
            <Field label="Officer" required>
              {(control) => (
                <Select value={memberForm.user_id} onValueChange={(user_id) => setMemberForm({ ...memberForm, user_id })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose an officer" /></SelectTrigger>
                  <SelectContent>{availableOfficers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Access level">
              {(control) => (
                <Select value={memberForm.access_level} onValueChange={(access_level) => setMemberForm({ ...memberForm, access_level })}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(LEVEL_LABEL).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Button className="w-full" disabled={!memberForm.user_id} pending={saveMember.isPending}>Grant access</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={evaluationOpen} onOpenChange={setEvaluationOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Start member evaluation</DialogTitle>
            <DialogDescription>Create a visible review flow with a clear due date.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); createEvaluation.mutate() }} className="space-y-4">
            <Field label="Member" required>
              {(control) => (
                <Select value={evaluationForm.subject_user_id} onValueChange={(subject_user_id) => setEvaluationForm({ ...evaluationForm, subject_user_id })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose a member" /></SelectTrigger>
                  <SelectContent>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Member stage">
                {(control) => (
                  <Select value={evaluationForm.member_stage} onValueChange={(member_stage) => setEvaluationForm({ ...evaluationForm, member_stage })}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="new">New member</SelectItem><SelectItem value="existing">Existing member</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="Due date">
                {(control) => <Input {...control} type="datetime-local" value={evaluationForm.due_at} onChange={(event) => setEvaluationForm({ ...evaluationForm, due_at: event.target.value })} />}
              </Field>
            </div>
            <Field label="Training session">
              {(control) => (
                <Select value={evaluationForm.training_schedule_id || "none"} onValueChange={(value) => setEvaluationForm({ ...evaluationForm, training_schedule_id: value === "none" ? "" : value })}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">General evaluation</SelectItem>{schedules.map((schedule) => <SelectItem key={schedule.id} value={schedule.id}>{schedule.topic} · {formatLagosDate(schedule.session_date)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Button className="w-full" pending={createEvaluation.isPending}>Open evaluation</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingEvaluation)} onOpenChange={(open) => !open && setEditingEvaluation(null)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Member evaluation</DialogTitle>
            <DialogDescription>{editingEvaluation ? (editingEvaluation.subject_user_id === currentUser?.id ? `Your ${editingEvaluation.member_stage} member review` : `${personName(editingEvaluation.subject_user_id, nameById)} · ${editingEvaluation.member_stage} member review`) : "Review"}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); if (canEditEvaluation) saveEvaluation.mutate() }} className="space-y-4">
            <div className="space-y-2">
              <Field label="Member reflection" hint={canSubmitReflection ? "At least 10 characters." : editingEvaluation?.responses?.reflection_submitted_at ? "Submitted" : undefined}>
                {(control) => <Textarea {...control} rows={4} disabled={!canSubmitReflection} value={evaluationForm.reflection} onChange={(event) => setEvaluationForm({ ...evaluationForm, reflection: event.target.value })} placeholder="What was learned, applied and found challenging?" />}
              </Field>
              {canSubmitReflection && <Button type="button" variant="outline" className="w-full" disabled={evaluationForm.reflection.trim().length < 10} pending={saveReflection.isPending} onClick={() => saveReflection.mutate()}>{!saveReflection.isPending && <ClipboardCheck aria-hidden="true" />}Submit my reflection</Button>}
            </div>
            {canEditEvaluation && (
              <>
                <div className="border-t pt-4"><p className="text-sm font-semibold">Evaluator review</p><p className="text-caption text-muted-foreground">Reviewer notes remain private until this evaluation is completed.</p></div>
                <Field label="Score (0–100)">
                  {(control) => <Input {...control} type="number" min="0" max="100" value={evaluationForm.score} onChange={(event) => setEvaluationForm({ ...evaluationForm, score: event.target.value })} />}
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Strengths">
                    {(control) => <Textarea {...control} rows={3} value={evaluationForm.strengths} onChange={(event) => setEvaluationForm({ ...evaluationForm, strengths: event.target.value })} />}
                  </Field>
                  <Field label="Growth areas">
                    {(control) => <Textarea {...control} rows={3} value={evaluationForm.growth_areas} onChange={(event) => setEvaluationForm({ ...evaluationForm, growth_areas: event.target.value })} />}
                  </Field>
                </div>
                <Field label="Reviewer feedback">
                  {(control) => <Textarea {...control} rows={4} value={evaluationForm.feedback} onChange={(event) => setEvaluationForm({ ...evaluationForm, feedback: event.target.value })} />}
                </Field>
                <Button className="w-full" pending={saveEvaluation.isPending}>{!saveEvaluation.isPending && <ShieldCheck aria-hidden="true" />}Complete evaluation</Button>
              </>
            )}
            {!canEditEvaluation && !canSubmitReflection ? <Button type="button" variant="outline" className="w-full" onClick={() => setEditingEvaluation(null)}>Close review</Button> : null}
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
