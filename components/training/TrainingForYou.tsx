"use client"

import { Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { ListState } from "@/components/ui/list-state"
import { PanelRow, WarningText } from "@/components/units/panel-parts"
import { together } from "@/components/training/combined-query"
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
  const combined = together(sessions, assignments, courses, lessons, progress, evaluations)
  const loaded = combined.data !== undefined

  const due = loaded
    ? dueCourses({ assignments: assignments.data!, courses: courses.data!, lessons: lessons.data!, progress: progress.data!, now: new Date() })
    : []
  const reflections = pendingReflections(evaluations.data ?? [], userId)

  return (
    <Section title="For you">
      <ListState query={combined} isEmpty={!nextSession && due.length === 0 && reflections.length === 0} errorTitle="Could not check your training"
        empty={<p className="rounded-xl bg-card px-3.5 py-4 text-body text-muted-foreground">Nothing is waiting for you.</p>}>
        <Rows>
          {/* What the officer owes comes before what is only to be attended. */}
          {due.map((course) => {
            const lessonsDone = `${course.done} of ${course.total} lessons done`
            return (
              <Item key={course.courseId} title={course.title}
                late={course.overdue ? `Overdue since ${formatLagosDate(course.dueAt)}` : undefined}
                detail={course.overdue ? lessonsDone : `${course.dueAt ? `Due ${formatLagosDate(course.dueAt)}` : "No due date"}, ${lessonsDone}`}
                action={<Button type="button" variant="dark" aria-label={`Open course: ${course.title}`} onClick={() => onOpenCourse(course.courseId)}>Open course</Button>} />
            )
          })}
          {reflections.map((evaluation) => {
            const late = Boolean(evaluation.due_at && new Date(evaluation.due_at) < new Date())
            const day = evaluation.due_at ? `Due ${formatLagosDate(evaluation.due_at)}` : "No due date"
            return (
              <Item key={evaluation.id} title="Your reflection is needed" late={late ? day : undefined} detail={late ? undefined : day}
                action={<Button type="button" variant="dark" onClick={() => onOpenReflection(evaluation.id)}>Write reflection</Button>} />
            )
          })}
          {nextSession && (
            <Item title={nextSession.topic}
              detail={["Next session", sessionDay(nextSession.session_date, todayInLagos()), nextSession.start_time?.slice(0, 5), nextSession.location].filter(Boolean).join(", ")} />
          )}
        </Rows>
      </ListState>
    </Section>
  )
}

function Item({ title, detail, late, action }: { title: string; detail?: string; late?: string; action?: React.ReactNode }) {
  return (
    <PanelRow className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <div className="min-w-0 flex-[1_1_11rem]">
        <p className="break-words text-row">{title}</p>
        {late && <WarningText className="mt-0.5">{late}</WarningText>}
        {detail && <p className="mt-0.5 break-words text-caption text-muted-foreground">{detail}</p>}
      </div>
      {action}
    </PanelRow>
  )
}
