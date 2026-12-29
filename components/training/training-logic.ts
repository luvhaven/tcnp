import { formatLagosDate } from "@/lib/lagos-date"

/** The pure rules behind the Training page. Kept apart from the components so they can be tested. */

export type SessionLike = { id: string; session_date: string; start_time?: string | null }

/**
 * The session Attendance opens on: today's, else the last one held, else the
 * next one. It used to be the furthest-future session, so marks went against a
 * session nobody had attended yet.
 */
export function defaultSessionId(sessions: readonly SessionLike[], today: string): string {
  const inOrder = [...sessions].sort((a, b) =>
    `${a.session_date} ${a.start_time ?? ""}`.localeCompare(`${b.session_date} ${b.start_time ?? ""}`))
  const held = inOrder.filter((session) => session.session_date < today)
  return (inOrder.find((session) => session.session_date === today) ?? held[held.length - 1] ?? inOrder[0])?.id ?? ""
}

export const isFutureSession = (session: Pick<SessionLike, "session_date"> | null | undefined, today: string) =>
  Boolean(session && session.session_date > today)

/** "27 Dec 2026", or "Today". */
export const sessionDay = (date: string, today: string) => (date === today ? "Today" : formatLagosDate(date, date))

/** Who a broadcast reaches, in the words used on its confirmation. */
export function broadcastAudience(session: { visibility: string; target_unit_id: string | null }, units: readonly { id: string; name: string }[]): string {
  if (session.visibility === "training_unit") return "everyone in the Training unit"
  if (session.visibility === "target_unit") {
    const unit = units.find((item) => item.id === session.target_unit_id)
    return unit ? `everyone in ${unit.name}` : "everyone in the unit this session is for"
  }
  if (session.visibility === "invite_only") return "the officers on this session's list"
  return "every active officer"
}

/** One officer's mark placed in the list, replacing the one they had. */
export function withMark<T extends { user_id: string }>(rows: readonly T[], mark: T): T[] {
  return [...rows.filter((row) => row.user_id !== mark.user_id), mark]
}

export const READ_PAGE = 1000

/**
 * Every row of a read, a page at a time: the API returns at most 1000 rows and
 * says nothing about the rest, so older marks looked like they were never made.
 * `build` must give the rows a fixed order.
 */
export async function readAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  size = READ_PAGE,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < size) return rows
  }
}

export type ProgressLike = { lesson_id: string; percent_complete: number; completed_at: string | null }

export const lessonDone = (row: Pick<ProgressLike, "percent_complete" | "completed_at">) =>
  Boolean(row.completed_at) || row.percent_complete >= 100

export type DueCourse = { courseId: string; title: string; dueAt: string | null; overdue: boolean; done: number; total: number }

/** The courses assigned to this officer and not finished, soonest due first. */
export function dueCourses(input: {
  assignments: readonly { course_id: string; due_at: string | null; status: string }[]
  courses: readonly { id: string; title: string; status: string }[]
  lessons: readonly { id: string; course_id: string }[]
  progress: readonly ProgressLike[]
  now: Date
}): DueCourse[] {
  const finished = new Set(input.progress.filter(lessonDone).map((row) => row.lesson_id))
  const due: DueCourse[] = []
  for (const assignment of input.assignments) {
    if (assignment.status === "waived" || assignment.status === "completed") continue
    const course = input.courses.find((item) => item.id === assignment.course_id && item.status === "published")
    if (!course) continue
    const lessons = input.lessons.filter((lesson) => lesson.course_id === course.id)
    const done = lessons.filter((lesson) => finished.has(lesson.id)).length
    if (lessons.length > 0 && done === lessons.length) continue
    due.push({
      courseId: course.id, title: course.title, dueAt: assignment.due_at, done, total: lessons.length,
      overdue: Boolean(assignment.due_at && new Date(assignment.due_at) < input.now),
    })
  }
  return due.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"))
}

/** Evaluations waiting for this officer's own reflection. */
export function pendingReflections<T extends { subject_user_id: string; status: string; responses: Record<string, unknown> | null }>(
  evaluations: readonly T[],
  userId: string | null | undefined,
): T[] {
  if (!userId) return []
  return evaluations.filter((item) =>
    item.subject_user_id === userId
    && ["assigned", "in_review"].includes(item.status)
    && !(typeof item.responses?.reflection === "string" && item.responses.reflection.trim()))
}

/** After the last lesson, not "how many there are plus one", which repeats a place already taken. */
export const nextLessonOrder = (lessons: readonly { sort_order: number }[]) =>
  lessons.reduce((last, lesson) => Math.max(last, lesson.sort_order), 0) + 1
