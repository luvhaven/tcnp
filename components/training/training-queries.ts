"use client"

import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { readAllRows } from "@/components/training/training-logic"

const supabase = createClient()

export type TrainingSession = {
  id: string
  topic: string
  description: string | null
  location: string | null
  session_date: string
  start_time: string | null
  end_time: string | null
  speakers: string[]
  visibility: string
  target_unit_id: string | null
  session_type: string
  broadcast_sent_at: string | null
  created_at: string
}
export type TrainingCourse = {
  id: string
  title: string
  description: string | null
  target_unit_id: string | null
  visibility: string
  status: string
  estimated_minutes: number | null
  created_by: string | null
  created_at: string
}
export type TrainingLesson = {
  id: string
  course_id: string
  title: string
  description: string | null
  youtube_video_id: string | null
  sort_order: number
  duration_minutes: number | null
  is_required: boolean
}
export type LessonProgress = {
  lesson_id: string
  user_id: string
  percent_complete: number
  completed_at: string | null
}
export type CourseAssignment = {
  id: string
  course_id: string
  user_id: string
  due_at: string | null
  status: string
  assigned_by: string | null
}
export type Evaluation = {
  id: string
  subject_user_id: string
  member_stage: string
  training_schedule_id: string | null
  evaluator_id: string | null
  status: string
  due_at: string | null
  submitted_at: string | null
  score: number | null
  feedback: string | null
  strengths: string | null
  growth_areas: string | null
  responses: Record<string, unknown> | null
}

/**
 * Every training session, oldest first: one read for the schedule and for
 * Attendance. They used to fetch different columns under one key, so the page
 * could be handed sessions without speakers and crash.
 */
export function useTrainingSessions() {
  return useQuery({
    queryKey: ["training-schedules"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("training_schedules")
        .select("*")
        .order("session_date", { ascending: true })
      if (error) throw error
      return ((data ?? []) as TrainingSession[]).map((session) => ({
        ...session,
        speakers: Array.isArray(session.speakers) ? session.speakers : [],
      }))
    },
  })
}

export function useTrainingCourses() {
  return useQuery({
    queryKey: ["training-courses"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("training_courses").select("*").order("created_at", { ascending: false })
      if (error) throw error
      return (data || []) as TrainingCourse[]
    },
  })
}

export function useTrainingLessons() {
  return useQuery({
    queryKey: ["training-lessons"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("training_lessons").select("*").order("sort_order")
      if (error) throw error
      return (data || []) as TrainingLesson[]
    },
  })
}

/** The signed-in officer's own lessons watched. */
export function useMyTrainingProgress(userId: string | undefined) {
  return useQuery({
    queryKey: ["training-progress", "mine", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("training_lesson_progress")
        .select("lesson_id, user_id, percent_complete, completed_at")
        .eq("user_id", userId)
      if (error) throw error
      return (data || []) as LessonProgress[]
    },
  })
}

/** Everyone's progress on one course's lessons (Training leaders). Every row, however many. */
export function useCourseProgress(courseId: string | undefined, lessonIds: readonly string[], enabled: boolean) {
  return useQuery({
    queryKey: ["training-progress", "course", courseId, lessonIds],
    enabled: enabled && Boolean(courseId),
    queryFn: async () => {
      if (lessonIds.length === 0) return []
      return readAllRows<LessonProgress>((from, to) => (supabase as any)
        .from("training_lesson_progress")
        .select("lesson_id, user_id, percent_complete, completed_at")
        .in("lesson_id", lessonIds)
        .order("id")
        .range(from, to))
    },
  })
}

export function useMyCourseAssignments(userId: string | undefined) {
  return useQuery({
    queryKey: ["training-course-assignments", "mine", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("training_course_assignments")
        .select("*")
        .eq("user_id", userId)
        .order("due_at", { ascending: true, nullsFirst: false })
      if (error) throw error
      return (data || []) as CourseAssignment[]
    },
  })
}

/** Who one course is assigned to (Training leaders). */
export function useCourseLearners(courseId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["training-course-assignments", "course", courseId],
    enabled: enabled && Boolean(courseId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("training_course_assignments")
        .select("*")
        .eq("course_id", courseId)
        .order("due_at", { ascending: true, nullsFirst: false })
      if (error) throw error
      return (data || []) as CourseAssignment[]
    },
  })
}

export function useTrainingEvaluations(userId: string | undefined, canManage: boolean) {
  return useQuery({
    queryKey: ["training-evaluations", userId, canManage],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = canManage
        ? await (supabase as any).from("training_evaluations").select("*").order("due_at", { ascending: true })
        : await (supabase as any).rpc("get_my_training_evaluations")
      if (error) throw error
      return (data || []) as Evaluation[]
    },
  })
}
