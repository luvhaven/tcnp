"use client"

import { BookOpen, CalendarDays, ClipboardCheck, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ListState } from "@/components/ui/list-state"
import { formatLagosDate, todayInLagos } from "@/lib/lagos-date"
import { dueCourses, pendingReflections, sessionDay } from "@/components/training/training-logic"
import {
  useMyCourseAssignments, useMyTrainingProgress, useTrainingCourses, useTrainingEvaluations, useTrainingLessons, useTrainingSessions,
  type TrainingSession,
} from "@/components/training/training-queries"

/**
 * What Training needs from this officer: the next session, courses assigned to
 * them with the date each is due, and reflections they owe. Assignments used to
 * show only in the Training leaders' progress tab, so nobody was ever told.
 * The reads are the ones the course library below already makes.
 */
export default function TrainingForYou({ userId, canManage, nextSession, onOpenCourse, onOpenReflection }: {
  userId: string | undefined
  canManage: boolean
  nextSession: TrainingSession | null
  onOpenCourse: (courseId: string) => void
  onOpenReflection: (evaluationId: string) => void
}) {
  const assignments = useMyCourseAssignments(userId)
  const courses = useTrainingCourses()
  const lessons = useTrainingLessons()
  const progress = useMyTrainingProgress(userId)
  const evaluations = useTrainingEvaluations(userId, canManage)
  const sessions = useTrainingSessions()

  // One state for all the reads: "nothing waiting" is only said when every one has answered.
  const reads = [sessions, assignments, courses, lessons, progress, evaluations]
  const loaded = reads.every((read) => read.data !== undefined)
  const combined = {
    data: loaded ? true : undefined,
    isError: reads.some((read) => read.isError),
    fetchStatus: reads.some((read) => read.fetchStatus === "paused") ? "paused" as const
      : reads.some((read) => read.fetchStatus === "fetching") ? "fetching" as const : "idle" as const,
    refetch: () => { for (const read of reads) if (read.isError) void read.refetch() },
  }

  const due = loaded
    ? dueCourses({ assignments: assignments.data!, courses: courses.data!, lessons: lessons.data!, progress: progress.data!, now: new Date() })
    : []
  const reflections = pendingReflections(evaluations.data ?? [], userId)

  return (
    <section aria-labelledby="training-for-you" className="rounded-xl border bg-card p-4">
      <h2 id="training-for-you" className="mb-3 text-base font-semibold">For you</h2>
      <ListState query={combined} isEmpty={!nextSession && due.length === 0 && reflections.length === 0} errorTitle="Could not check your training"
        empty={<p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>}>
        <ul className="divide-y">
          {nextSession && (
            <Item icon={CalendarDays} title={nextSession.topic}
              detail={["Next session", sessionDay(nextSession.session_date, todayInLagos()), nextSession.start_time?.slice(0, 5), nextSession.location].filter(Boolean).join(" · ")} />
          )}
          {due.map((course) => (
            <Item key={course.courseId} icon={BookOpen} title={course.title} urgent={course.overdue}
              detail={`${course.dueAt ? `${course.overdue ? "Overdue since" : "Due"} ${formatLagosDate(course.dueAt)}` : "No due date"} · ${course.done} of ${course.total} lessons done`}
              action={<Button type="button" variant="outline" size="sm" aria-label={`Open course: ${course.title}`} onClick={() => onOpenCourse(course.courseId)}>Open course</Button>} />
          ))}
          {reflections.map((evaluation) => (
            <Item key={evaluation.id} icon={ClipboardCheck} title="Your reflection is needed"
              urgent={Boolean(evaluation.due_at && new Date(evaluation.due_at) < new Date())}
              detail={evaluation.due_at ? `Due ${formatLagosDate(evaluation.due_at)}` : "No due date"}
              action={<Button type="button" variant="outline" size="sm" onClick={() => onOpenReflection(evaluation.id)}>Write reflection</Button>} />
          ))}
        </ul>
      </ListState>
    </section>
  )
}

function Item({ icon: Icon, title, detail, urgent = false, action }: { icon: LucideIcon; title: string; detail: string; urgent?: boolean; action?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium">{title}</p>
        <p className={urgent ? "text-caption font-medium text-destructive" : "text-caption text-muted-foreground"}>{detail}</p>
      </div>
      {action}
    </li>
  )
}
