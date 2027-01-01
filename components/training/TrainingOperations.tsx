"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { Check, ChevronLeft, MoreHorizontal, Trash2 } from "lucide-react"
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
import { Card } from "@/components/ui/card"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TabsContent } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Row, Rows, SearchField, Section } from "@/components/route/PageParts"
import { PanelRow, WarningText } from "@/components/units/panel-parts"
import { together } from "@/components/training/combined-query"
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

/** "in_review" as an officer reads it. */
const words = (value: string) => {
  const text = value.replaceAll("_", " ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** How much of a course is done. The number beside it says it; the bar is only the picture. */
function Bar({ percent, className }: { percent: number; className?: string }) {
  return <div aria-hidden="true" className={cn("h-1.5 min-w-0 overflow-hidden rounded-full bg-muted", className)}><div className="h-full rounded-full bg-foreground" style={{ width: `${percent}%` }} /></div>
}

const courseFormOf = (course: TrainingCourse | null) => course ? {
  title: course.title,
  description: course.description || "",
  visibility: course.visibility,
  target_unit_id: course.visibility === "target_unit" ? course.target_unit_id || "" : "",
  status: course.status,
  estimated_minutes: course.estimated_minutes ? String(course.estimated_minutes) : "",
} : EMPTY_COURSE
const lessonFormOf = (lesson: TrainingLesson | null) => lesson ? {
  title: lesson.title,
  description: lesson.description || "",
  youtube: lesson.youtube_video_id || "",
  duration_minutes: lesson.duration_minutes ? String(lesson.duration_minutes) : "",
  is_required: String(lesson.is_required),
} : EMPTY_LESSON
const evaluationFormOf = (evaluation: Evaluation) => ({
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
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

/** The Training page's tabs this file fills; the page draws them in its hood. */
export const TRAINING_OPERATION_TABS = ["courses", "attendance", "evaluations"] as const
export const TRAINING_LEADER_TABS = ["progress", "members"] as const

export default function TrainingOperations({ tab, focus = null }: { tab: string; focus?: TrainingFocus | null }) {
  const sectionRef = useRef<HTMLDivElement>(null)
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

  const trainingUnitQuery = useQuery({
    queryKey: ["unit", "training"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("units").select("id, slug, name").eq("slug", "training").maybeSingle()
      if (error) throw error
      return data as UnitRow | null
    },
  })
  const trainingUnit = trainingUnitQuery.data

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

  const membershipsQuery = useQuery({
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

  const memberships = useMemo(() => membershipsQuery.data ?? [], [membershipsQuery.data])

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

  const openCourse = (course: TrainingCourse | null) => {
    setEditingCourse(course)
    setCourseForm(courseFormOf(course))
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
    setLessonForm(lessonFormOf(lesson))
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
    setEvaluationForm(evaluationFormOf(evaluation))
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

  // Opened from "For you", which moves the page to the right tab. One already
  // there when this mounts was answered before the officer went to another tab.
  const [openedFocus, setOpenedFocus] = useState<TrainingFocus | null>(focus)
  if (focus && focus !== openedFocus) {
    setOpenedFocus(focus)
    if (focus.courseId) setActiveCourseId(focus.courseId)
    const evaluation = evaluations.find((item) => item.id === focus.evaluationId)
    if (evaluation) openEvaluation(evaluation)
  }
  useEffect(() => {
    if (focus) sectionRef.current?.scrollIntoView({ block: "start" })
  }, [focus])

  const canEditEvaluation = Boolean(editingEvaluation && (canManage || editingEvaluation.evaluator_id === currentUser?.id))
  const canSubmitReflection = Boolean(
    editingEvaluation
    && editingEvaluation.subject_user_id === currentUser?.id
    && ["assigned", "in_review"].includes(editingEvaluation.status)
  )

  const shownHere = ([...TRAINING_OPERATION_TABS, ...(canManage ? TRAINING_LEADER_TABS : [])] as readonly string[]).includes(tab)
  const courseLibrary = together(coursesQuery, lessonsQuery)
  const coursePercent = (course: TrainingCourse) => {
    const own = lessons.filter((lesson) => lesson.course_id === course.id)
    const done = own.filter((lesson) => completedLessonIds.has(lesson.id)).length
    return { count: own.length, percent: own.length ? Math.round((done / own.length) * 100) : 0 }
  }

  return (
    <div ref={sectionRef} hidden={!shownHere} className="scroll-mt-24">
      <TabsContent value="courses" className="mt-0">
        <Section
          title="Courses"
          count={coursesQuery.data ? courses.length : null}
          actions={canManage && <Button variant="dark" onClick={() => openCourse(null)}>New course</Button>}
        >
          <ListState
            query={courseLibrary}
            isEmpty={courses.length === 0}
            empty={<EmptyState title="No courses yet" description={canManage ? "Create the first course, then add its lessons." : "New courses show here as soon as they are published."} />}
            errorTitle="Could not load courses"
          >
            <div className="min-w-0 lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start lg:gap-4">
              {/* A phone shows the list, then the one course that was opened. A wide screen shows both. */}
              <Rows aria-label="Courses" className={cn(activeCourseId && "hidden lg:block")}>
                {courses.map((course) => {
                  const { count, percent } = coursePercent(course)
                  return (
                    <Row
                      key={course.id}
                      title={course.title}
                      detail={`${count} lesson${count === 1 ? "" : "s"}${course.status === "published" ? "" : `, ${course.status}`}`}
                      trailing={percent === 100 ? <Badge variant="success">Done</Badge> : <span className="text-row tabular-nums">{percent}%</span>}
                      className={cn(selectedCourse?.id === course.id && "lg:bg-primary-wash lg:shadow-[inset_4px_0_0_hsl(var(--marker))] lg:[--sf:var(--primary-wash)]")}
                      onOpen={() => setActiveCourseId(course.id)}
                    />
                  )
                })}
              </Rows>

              {selectedCourse && (
                <div className={cn("min-w-0", !activeCourseId && "hidden lg:block")}>
                  <Button type="button" variant="ghost" className="-ml-2 mb-2 px-2 lg:hidden" onClick={() => setActiveCourseId(null)}><ChevronLeft aria-hidden="true" />All courses</Button>
                  <Card className="[--sf:var(--card)]">
                    <div className="px-3.5 py-3.5">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <h3 className="break-words text-title">{selectedCourse.title}</h3>
                          <p className="mt-1 break-words text-caption text-muted-foreground">
                            {[
                              selectedCourse.status !== "published" && words(selectedCourse.status),
                              selectedCourse.target_unit_id && (units.find((unit) => unit.id === selectedCourse.target_unit_id)?.name || "One unit only"),
                              selectedCourse.estimated_minutes ? `About ${selectedCourse.estimated_minutes} minutes` : null,
                              `${selectedCompleted} of ${selectedLessons.length} lessons done`,
                            ].filter(Boolean).join(", ")}
                          </p>
                        </div>
                        {canManage && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="-mr-1.5 -mt-1.5 shrink-0" aria-label={`More for course ${selectedCourse.title}`} pending={archiveCourse.isPending}>{!archiveCourse.isPending && <MoreHorizontal aria-hidden="true" />}</Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => openCourse(selectedCourse)}>Edit course</DropdownMenuItem>
                              {selectedCourse.status !== "archived" && (
                                <DropdownMenuItem onSelect={async () => {
                                  const ok = await confirm({ title: "Archive this course?", message: `Officers will no longer see "${selectedCourse.title}". Their records are kept, and you can publish it again from Edit course.`, confirmText: "Archive course" })
                                  if (ok) archiveCourse.mutate(selectedCourse.id)
                                }}>Archive course</DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                      {selectedCourse.description && <p className="mt-2 max-w-prose whitespace-pre-line break-words text-body">{selectedCourse.description}</p>}
                      <div className="mt-3 flex items-center gap-3"><Bar percent={selectedPercent} className="flex-1" /><span className="text-caption font-semibold tabular-nums">{selectedPercent}%</span></div>
                      {canManage && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button variant="outline" onClick={() => setAssignmentOpen(true)}>Assign to an officer</Button>
                          <Button variant="outline" onClick={() => openLesson(null)}>Add lesson</Button>
                        </div>
                      )}
                    </div>
                    {selectedLessons.length === 0 ? <p className="border-t border-border px-3.5 py-6 text-center text-body text-muted-foreground">No lessons have been added yet.</p> : (
                      <ol className="border-t border-border">
                        {selectedLessons.map((lesson, index) => {
                          const complete = completedLessonIds.has(lesson.id)
                          const progressRow = progress.find((item) => item.lesson_id === lesson.id)
                          const safeVideo = lesson.youtube_video_id && YOUTUBE_ID.test(lesson.youtube_video_id) ? lesson.youtube_video_id : null
                          return (
                            <PanelRow key={lesson.id} className="grid gap-3 py-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
                              <div className="flex min-w-0 items-start gap-2">
                                <span className="grid h-6 w-6 shrink-0 place-items-center text-row tabular-nums">{complete ? <Check className="h-5 w-5 text-success-text" strokeWidth={3} aria-hidden="true" /> : `${index + 1}.`}</span>
                                <div className="min-w-0 flex-1">
                                  <h4 className="break-words text-row leading-6">{lesson.title}</h4>
                                  <p className="text-caption text-muted-foreground">{[complete && "Done", lesson.is_required ? "Required" : "Optional", lesson.duration_minutes ? `${lesson.duration_minutes} min` : null].filter(Boolean).join(", ")}</p>
                                  {lesson.description && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{lesson.description}</p>}
                                </div>
                                {canManage && <Button variant="ghost" className="-my-2.5 shrink-0" aria-label={`Edit lesson: ${lesson.title}`} onClick={() => openLesson(lesson)}>Edit</Button>}
                              </div>
                              {safeVideo
                                ? <TrackedYouTubeLesson lessonId={lesson.id} videoId={safeVideo} title={lesson.title} initialPercent={progressRow?.percent_complete || 0} onWatch={recordLessonWatch} />
                                : <p className="rounded-lg bg-muted px-3.5 py-3 text-caption">No video is attached to this lesson yet.</p>}
                            </PanelRow>
                          )
                        })}
                      </ol>
                    )}
                  </Card>
                </div>
              )}
            </div>
          </ListState>
        </Section>
      </TabsContent>

      <TabsContent value="attendance" className="mt-0">
        <SessionAttendance canManage={canManage} currentUserId={currentUser?.id} officersQuery={officersQuery} units={units} />
      </TabsContent>

      <TabsContent value="evaluations" className="mt-0">
        <Section
          title="Evaluations"
          count={evaluationsQuery.data ? evaluations.length : null}
          actions={canManage && <Button variant="dark" onClick={() => { setEvaluationForm(EMPTY_EVALUATION); setEvaluationOpen(true) }}>Start evaluation</Button>}
        >
          <ListState
            query={evaluationsQuery}
            isEmpty={evaluations.length === 0}
            empty={<EmptyState title="No evaluations yet" description="Requests and feedback show here." />}
            errorTitle="Could not load evaluations"
          >
            <Rows>
              {evaluations.map((evaluation) => {
                const late = Boolean(evaluation.due_at && ["assigned", "in_review"].includes(evaluation.status) && new Date(evaluation.due_at) < new Date())
                const day = evaluation.due_at ? `due ${formatLagosDate(evaluation.due_at)}` : "no due date"
                return (
                  <Row
                    key={evaluation.id}
                    title={personName(evaluation.subject_user_id, nameById)}
                    detail={<>{words(evaluation.member_stage)} member review, {late ? <span className="font-semibold text-warning-text">was {day}</span> : day}</>}
                    trailing={(
                      <span className="flex flex-col items-end gap-0.5">
                        {evaluation.score != null && <span className="text-row tabular-nums">{evaluation.score} of 100</span>}
                        <Badge variant={evaluation.status === "completed" ? "success" : "outline"}>{words(evaluation.status)}</Badge>
                      </span>
                    )}
                    onOpen={() => openEvaluation(evaluation)}
                  />
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>

      {canManage && <TabsContent value="progress" className="mt-0">
        <Section
          title="Learner progress"
          count={learnersQuery.data ? learners.length : null}
          actions={selectedCourse && <Button variant="dark" onClick={() => setAssignmentOpen(true)}>Assign to an officer</Button>}
        >
          {courses.length > 0 && (
            <Select value={selectedCourse?.id || ""} onValueChange={setActiveCourseId}>
              <SelectTrigger className="mb-3 w-full sm:w-[22rem]" aria-label="Course"><SelectValue placeholder="Choose a course" /></SelectTrigger>
              <SelectContent>{courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.title}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <ListState
            query={courseLibrary}
            isEmpty={!selectedCourse}
            empty={<EmptyState title="Create a course first" description="Then assign it to officers and follow them here." />}
            errorTitle="Could not load learner progress"
          >
            <ListState
              query={together(learnersQuery, learnerProgressQuery)}
              isEmpty={learners.length === 0}
              empty={<EmptyState title="No learners yet" description="Assign this course to an officer to follow how far they are." />}
              errorTitle="Could not load learner progress"
            >
              <Rows>
                {learners.map((assignment) => {
                  const officer = officers.find((item) => item.id === assignment.user_id)
                  const complete = doneByLearner.get(assignment.user_id) ?? 0
                  const percent = selectedLessons.length ? Math.round((complete / selectedLessons.length) * 100) : 0
                  const overdue = Boolean(assignment.due_at && new Date(assignment.due_at) < new Date() && percent < 100)
                  const dueLabel = formatLagosDate(assignment.due_at)
                  return (
                    <PanelRow key={assignment.id} className="flex min-h-[60px] items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-row">{officer?.full_name || officer?.email || "Protocol officer"}</p>
                        {overdue && <WarningText className="mt-0.5">Overdue since {dueLabel}</WarningText>}
                        <p className="mt-0.5 text-caption text-muted-foreground">
                          {[`${complete} of ${selectedLessons.length} lessons`, percent < 100 && words(assignment.status).toLowerCase(), !overdue && dueLabel && `due ${dueLabel}`].filter(Boolean).join(", ")}
                        </p>
                      </div>
                      {percent === 100 ? <Badge variant="success">Completed</Badge> : (
                        <div className="flex shrink-0 items-center gap-2.5"><Bar percent={percent} className="hidden w-24 sm:block" /><span className="text-row tabular-nums">{percent}%</span></div>
                      )}
                    </PanelRow>
                  )
                })}
              </Rows>
            </ListState>
          </ListState>
        </Section>
      </TabsContent>}

      {canManage && <TabsContent value="members" className="mt-0">
        <Section
          title="Training members"
          count={membershipsQuery.data ? memberships.length : null}
          actions={<Button variant="dark" onClick={() => setMemberOpen(true)}>Add member</Button>}
        >
          <SearchField label="Find a Training team member" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Name or email" className="mb-3" />
          <ListState
            query={together(trainingUnitQuery, membershipsQuery)}
            isEmpty={filteredMembers.length === 0}
            empty={<EmptyState title={memberSearch.trim() ? "No member matches that search" : "No Training members yet"} />}
            errorTitle="Could not load the Training members"
          >
            <Rows>
              {filteredMembers.map((membership) => {
                const officer = officers.find((item) => item.id === membership.user_id)
                const name = officer?.full_name || officer?.email || "Protocol officer"
                return (
                  <PanelRow key={membership.user_id} className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                    <div className="min-w-0 flex-[1_1_10rem]">
                      <p className="break-words text-row">{name}</p>
                      <p className="break-words text-caption text-muted-foreground">{officer?.oscar || "Training Unit"}</p>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      <Select value={membership.access_level} disabled={updateMemberLevel.isPending} onValueChange={(accessLevel) => { void changeMemberLevel(membership.user_id, officer?.full_name || "this officer", accessLevel) }}>
                        <SelectTrigger className="h-11 w-32" aria-label={`Access level for ${officer?.full_name || "this officer"}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{Object.entries(LEVEL_LABEL).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                      </Select>
                      <Button variant="ghost" size="icon" className="text-destructive-text" aria-label={`Remove ${officer?.full_name || "member"}`} onClick={async () => {
                        const ok = await confirm({ title: "Remove Training access?", message: `${officer?.full_name || "This officer"} will no longer have Training Unit access.`, confirmText: "Remove access", variant: "destructive" })
                        if (ok) removeMember.mutate(membership.user_id)
                      }}><Trash2 aria-hidden="true" /></Button>
                    </div>
                  </PanelRow>
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>}

      <Dialog open={courseOpen} dirty={differs(courseForm, courseFormOf(editingCourse))} onOpenChange={(open) => { if (!saveCourse.isPending) setCourseOpen(open) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingCourse ? "Edit course" : "Create a course"}</DialogTitle>
            <DialogDescription>Lessons officers work through in their own time.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveCourse.mutate() }} className="mt-4 space-y-4">
            <Field label="Course title" required>
              {(control) => <Input {...control} required value={courseForm.title} onChange={(event) => setCourseForm({ ...courseForm, title: event.target.value })} />}
            </Field>
            <Field label="Description">
              {(control) => <Textarea {...control} rows={3} value={courseForm.description} onChange={(event) => setCourseForm({ ...courseForm, description: event.target.value })} />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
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
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveCourse.isPending}>{editingCourse ? "Save course" : "Create course"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={assignmentOpen} onOpenChange={(open) => { if (!assignCourse.isPending) setAssignmentOpen(open) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign course</DialogTitle>
            <DialogDescription>{selectedCourse ? `Give an officer ${selectedCourse.title}, with a due date if there is one.` : "Choose a course first."}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); assignCourse.mutate() }} className="mt-4 space-y-4">
            <Field label="Learner" required>
              {(control) => (
                <Select value={assignmentForm.user_id} onValueChange={(user_id) => setAssignmentForm({ ...assignmentForm, user_id })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose an officer" /></SelectTrigger>
                  <SelectContent>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Due date">
              {(control) => <Input {...control} type="datetime-local" value={assignmentForm.due_at} onChange={(event) => setAssignmentForm({ ...assignmentForm, due_at: event.target.value })} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" disabled={!assignmentForm.user_id} pending={assignCourse.isPending}>Assign course</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={lessonOpen} dirty={differs(lessonForm, lessonFormOf(editingLesson))} onOpenChange={(open) => { if (!saveLesson.isPending) setLessonOpen(open) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingLesson ? "Edit lesson" : "Add a lesson"}</DialogTitle>
            <DialogDescription>Officers watch the lesson here and the app records how much they have seen.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveLesson.mutate() }} className="mt-4 space-y-4">
            <Field label="Lesson title" required>
              {(control) => <Input {...control} required value={lessonForm.title} onChange={(event) => setLessonForm({ ...lessonForm, title: event.target.value })} />}
            </Field>
            <Field label="Description">
              {(control) => <Textarea {...control} rows={2} value={lessonForm.description} onChange={(event) => setLessonForm({ ...lessonForm, description: event.target.value })} />}
            </Field>
            <Field label="YouTube URL or video ID" required hint="The video stays on YouTube and plays here.">
              {(control) => <Input {...control} required value={lessonForm.youtube} onChange={(event) => setLessonForm({ ...lessonForm, youtube: event.target.value })} placeholder="https://youtu.be/…" />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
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
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveLesson.isPending}>{editingLesson ? "Save lesson" : "Add lesson"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={memberOpen} onOpenChange={(open) => { if (!saveMember.isPending) setMemberOpen(open) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Training team member</DialogTitle>
            <DialogDescription>They get access to Training only.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); saveMember.mutate() }} className="mt-4 space-y-4">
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
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" disabled={!memberForm.user_id} pending={saveMember.isPending}>Give access</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={evaluationOpen} onOpenChange={(open) => { if (!createEvaluation.isPending) setEvaluationOpen(open) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Start member evaluation</DialogTitle>
            <DialogDescription>The member writes a reflection first, then you review it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); createEvaluation.mutate() }} className="mt-4 space-y-4">
            <Field label="Member" required>
              {(control) => (
                <Select value={evaluationForm.subject_user_id} onValueChange={(subject_user_id) => setEvaluationForm({ ...evaluationForm, subject_user_id })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose a member" /></SelectTrigger>
                  <SelectContent>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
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
                  <SelectContent><SelectItem value="none">General evaluation</SelectItem>{schedules.map((schedule) => <SelectItem key={schedule.id} value={schedule.id}>{schedule.topic}, {formatLagosDate(schedule.session_date)}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createEvaluation.isPending}>Start evaluation</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editingEvaluation)}
        dirty={Boolean(editingEvaluation) && differs(evaluationForm, evaluationFormOf(editingEvaluation!))}
        onOpenChange={(open) => { if (!open && !saveEvaluation.isPending && !saveReflection.isPending) setEditingEvaluation(null) }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Member evaluation</DialogTitle>
            <DialogDescription>{editingEvaluation ? (editingEvaluation.subject_user_id === currentUser?.id ? `Your ${editingEvaluation.member_stage} member review` : `${personName(editingEvaluation.subject_user_id, nameById)}, ${editingEvaluation.member_stage} member review`) : "Review"}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); if (canEditEvaluation) saveEvaluation.mutate() }} className="mt-4 space-y-4">
            <div className="space-y-2">
              <Field label="Member reflection" hint={canSubmitReflection ? "At least 10 characters." : editingEvaluation?.responses?.reflection_submitted_at ? "Submitted" : undefined}>
                {(control) => <Textarea {...control} rows={4} disabled={!canSubmitReflection} value={evaluationForm.reflection} onChange={(event) => setEvaluationForm({ ...evaluationForm, reflection: event.target.value })} placeholder="What was learned, applied and found challenging?" />}
              </Field>
              {canSubmitReflection && <Button type="button" variant={canEditEvaluation ? "outline" : "default"} size="lg" className="w-full" disabled={evaluationForm.reflection.trim().length < 10} pending={saveReflection.isPending} onClick={() => saveReflection.mutate()}>Submit my reflection</Button>}
            </div>
            {canEditEvaluation && (
              <>
                <div className="border-t border-border pt-4"><h3 className="text-title-sm">Your review</h3><p className="mt-0.5 text-caption text-muted-foreground">The member sees it once the evaluation is completed.</p></div>
                <Field label="Score, out of 100">
                  {(control) => <Input {...control} type="number" min="0" max="100" value={evaluationForm.score} onChange={(event) => setEvaluationForm({ ...evaluationForm, score: event.target.value })} />}
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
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
                <DialogFooter>
                  <DialogClose size="lg">Cancel</DialogClose>
                  <Button type="submit" size="lg" pending={saveEvaluation.isPending}>Complete evaluation</Button>
                </DialogFooter>
              </>
            )}
            {!canEditEvaluation && !canSubmitReflection ? <Button type="button" variant="outline" size="lg" className="w-full" onClick={() => setEditingEvaluation(null)}>Close</Button> : null}
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
