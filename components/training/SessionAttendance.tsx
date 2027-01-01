"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { formatLagosDate, formatLagosDateTime, todayInLagos } from "@/lib/lagos-date"
import { cn } from "@/lib/utils"
import { Rows, SearchField, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState, type ListStateQuery } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useTrainingSessions } from "@/components/training/training-queries"
import { broadcastAudience, defaultSessionId, isFutureSession, sessionDay, withMark } from "@/components/training/training-logic"

const supabase = createClient()

export type AttendanceOfficer = { id: string; full_name: string | null; email: string | null; oscar: string | null; team: string | null }
type Attendance = { training_schedule_id: string; user_id: string; status: string }

/** The chosen mark is filled. The two that need a second look are amber, so they stand out down a long register. */
const PRESSED = "border-foreground bg-foreground text-card"
const PRESSED_LATE = "border-warning-edge bg-warning-wash text-warning-text"
const MARKS = [
  { value: "present", label: "Present", tone: PRESSED },
  { value: "late", label: "Late", tone: PRESSED_LATE },
  { value: "absent", label: "Absent", tone: PRESSED_LATE },
  { value: "excused", label: "Excused", tone: PRESSED },
] as const

const MARKING = ["training-attendance-mark"]

/** Attendance for one session: a register to tap through, or the officer's own mark. */
export default function SessionAttendance({ canManage, currentUserId, officersQuery, units }: {
  canManage: boolean
  currentUserId: string | undefined
  officersQuery: ListStateQuery
  units: readonly { id: string; name: string }[]
}) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [chosenId, setChosenId] = useState("")
  const [search, setSearch] = useState("")
  const [bulkMarking, setBulkMarking] = useState(false)
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  /** The future session the lead has already said yes to marking. */
  const [futureAgreed, setFutureAgreed] = useState("")

  const today = todayInLagos()
  const sessionsQuery = useTrainingSessions()
  const sessions = useMemo(() => [...(sessionsQuery.data ?? [])].reverse(), [sessionsQuery.data])
  const sessionId = sessions.some((item) => item.id === chosenId) ? chosenId : defaultSessionId(sessions, today)
  const session = sessions.find((item) => item.id === sessionId) ?? null
  const future = isFutureSession(session, today)

  // This session's marks only. Every session's used to be read at once, and
  // past 1000 rows the older marks silently showed as "Unmarked".
  const attendanceKey = (id: string) => ["training-attendance", id, canManage ? "all" : currentUserId] as const
  const attendanceQuery = useQuery({
    queryKey: attendanceKey(sessionId),
    enabled: Boolean(sessionId && currentUserId),
    queryFn: async () => {
      let query = (supabase as any).from("training_attendance").select("training_schedule_id, user_id, status").eq("training_schedule_id", sessionId)
      if (!canManage) query = query.eq("user_id", currentUserId)
      const { data, error } = await query
      if (error) throw error
      return (data || []) as Attendance[]
    },
  })
  const markByOfficer = useMemo(() => new Map((attendanceQuery.data ?? []).map((row) => [row.user_id, row.status])), [attendanceQuery.data])

  const officers = useMemo(() => (officersQuery.data ?? []) as AttendanceOfficer[], [officersQuery.data])
  const term = search.trim().toLowerCase()
  const shown = term
    ? officers.filter((officer) => `${officer.full_name || ""} ${officer.email || ""} ${officer.oscar || ""} ${officer.team || ""}`.toLowerCase().includes(term))
    : officers
  const unmarkedShown = shown.filter((officer) => !markByOfficer.has(officer.id))

  const setOfficerSaving = (userId: string, on: boolean) => setSaving((current) => {
    const next = new Set(current)
    if (on) next.add(userId)
    else next.delete(userId)
    return next
  })

  // The mark shows the moment it is tapped and is taken back if the save fails.
  // It used to fall back to "Unmarked" until the whole table had reloaded.
  const setAttendance = useMutation({
    mutationKey: MARKING,
    mutationFn: async (mark: { sessionId: string; userId: string; status: string }) => {
      if (!currentUserId) throw new UserFacingError("Your profile is still loading. Try again in a moment.")
      const { error } = await (supabase as any).from("training_attendance").upsert(
        {
          training_schedule_id: mark.sessionId,
          user_id: mark.userId,
          status: mark.status,
          checked_in_at: mark.status === "present" ? new Date().toISOString() : null,
          checked_in_by: currentUserId,
        },
        { onConflict: "training_schedule_id,user_id" },
      )
      if (error) throw error
    },
    onMutate: async (mark) => {
      setOfficerSaving(mark.userId, true)
      const key = attendanceKey(mark.sessionId)
      await queryClient.cancelQueries({ queryKey: key })
      const before = (queryClient.getQueryData<Attendance[]>(key) ?? []).find((row) => row.user_id === mark.userId)
      queryClient.setQueryData<Attendance[]>(key, (rows) => withMark(rows ?? [], { training_schedule_id: mark.sessionId, user_id: mark.userId, status: mark.status }))
      return { before }
    },
    onError: (error, mark, context) => {
      // Only this officer's mark goes back; others tapped meanwhile stay.
      queryClient.setQueryData<Attendance[]>(attendanceKey(mark.sessionId), (rows) => context?.before
        ? withMark(rows ?? [], context.before)
        : (rows ?? []).filter((row) => row.user_id !== mark.userId))
      notifyError(error, "Attendance could not be updated")
    },
    onSettled: (_data, _error, mark) => {
      setOfficerSaving(mark.userId, false)
      // Re-read once the last tap has been saved, so a reply that left before
      // a later tap cannot undo it on screen.
      if (queryClient.isMutating({ mutationKey: MARKING }) <= 1) void queryClient.invalidateQueries({ queryKey: ["training-attendance"] })
    },
  })

  const mark = async (userId: string, status: string) => {
    if (!session) return
    if (future && futureAgreed !== session.id) {
      const ok = await confirm({
        title: "This session has not happened yet",
        message: `${session.topic} is on ${formatLagosDate(session.session_date)}. Mark attendance for it anyway?`,
        confirmText: "Mark attendance",
      })
      if (!ok) return
      setFutureAgreed(session.id)
    }
    setAttendance.mutate({ sessionId: session.id, userId, status })
  }

  // Marks only the officers currently shown who have no mark yet. The list on screen
  // can be out of date (another Training head may have just marked someone), so the
  // save is a single insert that skips any officer who already has a row for this
  // session (training_attendance_unique) instead of the per-officer upsert, which
  // would overwrite that mark. Existing marks are never changed.
  const markAllShownPresent = async () => {
    const targets = unmarkedShown
    if (!targets.length || bulkMarking || !attendanceQuery.isSuccess || !session || !currentUserId) return
    const plural = targets.length === 1 ? "" : "s"
    const ok = await confirm({
      title: "Mark everyone shown as present?",
      message: `${future ? `This session is on ${formatLagosDate(session.session_date)} and has not happened yet. ` : ""}${targets.length} officer${plural} with no mark yet for ${session.topic} will be marked present. Officers who already have a mark are not changed.`,
      confirmText: `Mark ${targets.length} present`,
      variant: "default",
    })
    if (!ok) return
    setBulkMarking(true)
    try {
      const checkedInAt = new Date().toISOString()
      const { data, error } = await (supabase as any)
        .from("training_attendance")
        .upsert(
          targets.map((officer) => ({
            training_schedule_id: session.id,
            user_id: officer.id,
            status: "present",
            checked_in_at: checkedInAt,
            checked_in_by: currentUserId,
          })),
          { onConflict: "training_schedule_id,user_id", ignoreDuplicates: true }
        )
        .select("user_id")
      if (error) throw error
      // Only newly inserted rows come back; the rest already had a mark.
      const marked = Array.isArray(data) ? data.length : 0
      const skipped = targets.length - marked
      toast.success(
        `Marked ${marked} officer${marked === 1 ? "" : "s"} present` +
          (skipped > 0 ? `. ${skipped} already had a mark and ${skipped === 1 ? "was" : "were"} left unchanged` : "")
      )
    } catch (error) {
      notifyError(error, "Attendance could not be updated")
    } finally {
      setBulkMarking(false)
      void queryClient.invalidateQueries({ queryKey: ["training-attendance"] })
    }
  }

  const broadcastTraining = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).rpc("broadcast_training_schedule", { target_schedule_id: id })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Training announcement sent")
      void queryClient.invalidateQueries({ queryKey: ["training-schedules"] })
    },
    onError: (error) => notifyError(error, "Training announcement could not be sent"),
  })

  const broadcast = async () => {
    if (!session) return
    const audience = broadcastAudience(session, units)
    const sentAt = session.broadcast_sent_at ? formatLagosDateTime(session.broadcast_sent_at) : null
    const ok = await confirm({
      title: sentAt ? "Send this announcement again?" : "Send this announcement?",
      message: `${session.topic} (${sessionDay(session.session_date, today)}) will be announced to ${audience}, with an alert on their phones. It cannot be taken back.${sentAt ? ` It was last sent on ${sentAt}.` : ""}`,
      confirmText: sentAt ? "Send again" : "Send announcement",
    })
    if (ok) broadcastTraining.mutate(session.id)
  }

  const ownMark = currentUserId ? markByOfficer.get(currentUserId) : undefined

  return (
    <Section title="Attendance">
      {session && (
        <div className="mb-3 flex flex-wrap gap-2">
          <Select value={sessionId} onValueChange={setChosenId} disabled={bulkMarking}>
            <SelectTrigger className="w-full sm:w-[22rem]" aria-label="Training session"><SelectValue placeholder="Choose a session" /></SelectTrigger>
            <SelectContent>
              {sessions.map((item) => <SelectItem key={item.id} value={item.id}>{sessionDay(item.session_date, today)}, {item.topic}</SelectItem>)}
            </SelectContent>
          </Select>
          {canManage && (
            <Button variant="outline" className="max-sm:w-full" onClick={() => { void broadcast() }} pending={broadcastTraining.isPending}>
              {session.broadcast_sent_at ? "Announce again" : "Announce to officers"}
            </Button>
          )}
        </div>
      )}
      {canManage && session?.broadcast_sent_at && <p className="mb-3 px-2 text-caption text-muted-foreground nav:px-0">Last announced {formatLagosDateTime(session.broadcast_sent_at)}.</p>}
      {canManage && future && session && (
        <PanelNotice className="mb-3">This session is on {formatLagosDate(session.session_date)}. It has not happened yet.</PanelNotice>
      )}

      <ListState query={sessionsQuery} isEmpty={!session} errorTitle="Could not load training sessions"
        empty={<EmptyState title="No sessions yet" description={canManage ? "Schedule one on the Sessions tab, then mark who came." : "Your attendance shows here after a session."} />}>
        <ListState query={attendanceQuery} isEmpty={false} empty={null} errorTitle="Could not load attendance">
          {canManage ? (
            <ListState query={officersQuery} isEmpty={officers.length === 0} errorTitle="Could not load officers"
              empty={<EmptyState title="No active officers found" />}>
              <p className="mb-2.5 px-2 text-caption text-muted-foreground nav:px-0">
                {officers.filter((officer) => markByOfficer.has(officer.id)).length} of {officers.length} officers marked
              </p>
              <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
                <SearchField label="Search officers by name, unit or team" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, unit or team" />
                <Button variant="outline" className="max-sm:w-full" onClick={() => { void markAllShownPresent() }} disabled={unmarkedShown.length === 0} pending={bulkMarking}>
                  {bulkMarking ? "Marking…" : unmarkedShown.length === 0 ? "Everyone shown is marked" : `Mark all shown present (${unmarkedShown.length})`}
                </Button>
              </div>
              {shown.length === 0 ? <EmptyState title="No officers match that search" /> : (
                <Rows aria-label="Register">
                  {shown.map((officer) => {
                    const status = markByOfficer.get(officer.id)
                    const name = officer.full_name || officer.email || "Officer"
                    const busy = saving.has(officer.id)
                    return (
                      <PanelRow key={officer.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="break-words text-row">{name}</p>
                          <p className="break-words text-caption text-muted-foreground">
                            {officer.oscar || officer.team || "Protocol member"}
                            {busy ? <span role="status">, saving</span> : !status && ", not marked"}
                          </p>
                        </div>
                        <div role="group" aria-label={`Attendance for ${name}`} className="grid shrink-0 grid-cols-2 gap-1.5 min-[360px]:grid-cols-4 large-text:max-sm:grid-cols-2 sm:w-[21rem]">
                          {MARKS.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={status === option.value}
                              disabled={busy || bulkMarking}
                              onClick={() => { if (status !== option.value) void mark(officer.id, option.value) }}
                              className={cn(
                                "min-h-11 min-w-0 rounded-md border-[1.5px] px-1 text-caption font-semibold",
                                status === option.value ? option.tone : "border-input bg-card hover:bg-muted active:bg-muted",
                              )}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </PanelRow>
                    )
                  })}
                </Rows>
              )}
            </ListState>
          ) : (
            <div className="flex items-center justify-between gap-4 rounded-xl bg-card p-3.5 [--sf:var(--card)]">
              <div className="min-w-0">
                <p className="text-row">Your attendance</p>
                <p className="text-caption text-muted-foreground">The Training team records the official status.</p>
              </div>
              <Badge variant={ownMark === "present" ? "success" : ownMark === "late" || ownMark === "absent" ? "warning" : "outline"}>{MARKS.find((option) => option.value === ownMark)?.label ?? ownMark ?? "Not marked"}</Badge>
            </div>
          )}
        </ListState>
      </ListState>
    </Section>
  )
}
