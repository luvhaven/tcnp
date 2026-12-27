"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { CalendarCheck, CheckCircle2, Loader2, Megaphone, Search } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { formatLagosDate, formatLagosDateTime, todayInLagos } from "@/lib/lagos-date"
import { cn } from "@/lib/utils"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState, type ListStateQuery } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useTrainingSessions } from "@/components/training/training-queries"
import { broadcastAudience, defaultSessionId, isFutureSession, sessionDay, withMark } from "@/components/training/training-logic"

const supabase = createClient()

export type AttendanceOfficer = { id: string; full_name: string | null; email: string | null; oscar: string | null; team: string | null }
type Attendance = { training_schedule_id: string; user_id: string; status: string }

const MARKS = [
  { value: "present", label: "Present", tone: "border-success bg-success/15 text-success" },
  { value: "late", label: "Late", tone: "border-warning bg-warning/15 text-warning" },
  { value: "absent", label: "Absent", tone: "border-destructive bg-destructive/10 text-destructive" },
  { value: "excused", label: "Excused", tone: "border-foreground/40 bg-muted text-foreground" },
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold tracking-tight">Session attendance</h3>
          <p className="text-sm text-muted-foreground">A clear record for every in-person and virtual training event.</p>
        </div>
        {session && (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Select value={sessionId} onValueChange={setChosenId} disabled={bulkMarking}>
              <SelectTrigger className="w-full sm:w-[20rem]" aria-label="Training session"><SelectValue placeholder="Choose a session" /></SelectTrigger>
              <SelectContent>
                {sessions.map((item) => <SelectItem key={item.id} value={item.id}>{sessionDay(item.session_date, today)} · {item.topic}</SelectItem>)}
              </SelectContent>
            </Select>
            {canManage && (
              <Button variant="outline" onClick={() => { void broadcast() }} pending={broadcastTraining.isPending}>
                {!broadcastTraining.isPending && <Megaphone aria-hidden="true" />}
                {session.broadcast_sent_at ? "Broadcast again" : "Broadcast"}
              </Button>
            )}
          </div>
        )}
      </div>
      {canManage && session?.broadcast_sent_at && <p className="text-caption text-muted-foreground">Last broadcast {formatLagosDateTime(session.broadcast_sent_at)}.</p>}
      {canManage && future && session && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          This session is on {formatLagosDate(session.session_date)}. It has not happened yet.
        </p>
      )}

      <ListState query={sessionsQuery} isEmpty={!session} errorTitle="Could not load training sessions"
        empty={<EmptyState className="rounded-2xl border" icon={CalendarCheck} title="Schedule a session first" />}>
        <ListState query={attendanceQuery} isEmpty={false} empty={null} errorTitle="Could not load attendance">
          {canManage ? (
            <ListState query={officersQuery} isEmpty={officers.length === 0} errorTitle="Could not load officers"
              empty={<EmptyState className="rounded-2xl border" title="No active officers found" />}>
              <div className="space-y-3">
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative w-full sm:max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder="Search officers" aria-label="Search officers by name, unit or team" />
                  </div>
                  <Button variant="outline" onClick={() => { void markAllShownPresent() }} disabled={unmarkedShown.length === 0} pending={bulkMarking}>
                    {!bulkMarking && <CheckCircle2 aria-hidden="true" />}
                    {bulkMarking ? "Marking…" : unmarkedShown.length === 0 ? "Everyone shown is marked" : `Mark all shown present (${unmarkedShown.length})`}
                  </Button>
                </div>
                <ul className="divide-y overflow-hidden rounded-2xl border bg-card/70" aria-label="Register">
                  {shown.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground">No officers match that search.</li>}
                  {shown.map((officer) => {
                    const status = markByOfficer.get(officer.id)
                    const name = officer.full_name || officer.email || "Officer"
                    const busy = saving.has(officer.id)
                    return (
                      <li key={officer.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{name}</p>
                          <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
                            <span className="truncate">{officer.oscar || officer.team || "Protocol member"}</span>
                            {busy
                              ? <span role="status" className="inline-flex shrink-0 items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Saving</span>
                              : !status && <span className="shrink-0">· Not marked</span>}
                          </p>
                        </div>
                        <div role="group" aria-label={`Attendance for ${name}`} className="grid shrink-0 grid-cols-4 gap-1">
                          {MARKS.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={status === option.value}
                              disabled={busy || bulkMarking}
                              onClick={() => { if (status !== option.value) void mark(officer.id, option.value) }}
                              className={cn(
                                "min-h-11 rounded-md border px-2 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9",
                                status === option.value ? option.tone : "border-border bg-background text-muted-foreground hover:bg-muted",
                              )}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </ListState>
          ) : (
            <div className="flex items-center justify-between gap-4 rounded-2xl border bg-card/70 p-5">
              <div>
                <p className="font-medium">Your attendance</p>
                <p className="text-sm text-muted-foreground">The Training team records the official status.</p>
              </div>
              <Badge variant="outline" className={cn("capitalize", MARKS.find((option) => option.value === ownMark)?.tone)}>{ownMark || "Not marked"}</Badge>
            </div>
          )}
        </ListState>
      </ListState>
    </div>
  )
}
