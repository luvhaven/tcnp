"use client"

import { useId, useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { format } from "date-fns"
import { notifyError, UserFacingError } from '@/lib/notify'
import { bulkAssignToasts } from "@/lib/chat-room-restore"
import { createClient } from "@/lib/supabase/client"
import { isMissionAudience, MISSION_AUDIENCES, type MissionAudience } from "@/lib/mission-audiences"
import { usePlatformState } from "@/hooks/usePlatformState"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { ListState } from "@/components/ui/list-state"
import { ErrorState } from "@/components/ui/error-state"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { OfficerPicker } from "@/components/platform/OfficerPicker"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Megaphone, Users, Loader2, Search, CheckCircle2, XCircle, CircleDashed, UserCheck, Clock,
} from "lucide-react"

// ─── Singleton client ───
const supabase = createClient()

type MissionRequest = {
  id: string
  audience: string | null
  program_id: string
  title: string
  message: string | null
  deadline: string
  status: string
  created_at: string
  /** A Super Admin test request: it only ever goes to the officers named. */
  is_test?: boolean
}

type RosterResponse = {
  id: string
  user_id: string
  response: "yes" | "no"
  note: string | null
  responded_at: string
  users?: {
    full_name: string | null
    email: string | null
    role: string | null
    oscar: string | null
    team: string | null
    photo_url: string | null
  } | null
}

function initials(name?: string | null) {
  if (!name) return "??"
  const parts = name.trim().split(" ")
  return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
}

/**
 * Optional control over the dialog, so a page can open it from somewhere other
 * than the built-in trigger (for example a phone overflow menu) while keeping
 * one dialog per program. `triggerClassName` lets that page hide the trigger
 * at sizes where the menu takes over.
 */
type DialogControlProps = {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  triggerClassName?: string
}

function useDialogState(open: boolean | undefined, onOpenChange: ((open: boolean) => void) | undefined) {
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = open !== undefined
  const value = isControlled ? open : internalOpen
  const setValue = (next: boolean) => {
    if (!isControlled) setInternalOpen(next)
    onOpenChange?.(next)
  }
  return [value, setValue] as const
}

/** Males / Females requests filter on users.gender, so officers without one are skipped. */
export function isGenderAudience(audience: string): boolean {
  return audience === "male" || audience === "female"
}

/**
 * How many active officers get_mission_audience_gaps reports with no gender.
 * Accepts the bare count or a row (or one-row set) carrying it; anything
 * else counts as none, so an unexpected reply never blocks sending.
 */
export function parseAudienceGapCount(data: unknown): number {
  const row = Array.isArray(data) ? data[0] : data
  const value = typeof row === "object" && row !== null
    ? (row as Record<string, unknown>).no_gender ?? (row as Record<string, unknown>).missing_gender ?? (row as Record<string, unknown>).count
    : row
  const count = typeof value === "string" ? Number(value) : value
  return typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
}

/** "Males only", "Team Swift only"; a request from before audiences were recorded went to everyone. */
export function audienceLabel(audience: string | null): string {
  return MISSION_AUDIENCES.find(option => option.value === audience)?.label ?? "All"
}

type RequestState = Pick<MissionRequest, "id" | "status" | "deadline">
const isOpenRequest = (request: RequestState, now: number) => request.status === "open" && new Date(request.deadline).getTime() > now

/**
 * The requests whose answers the roster shows. By default every one still open:
 * Command asks the males, then the females, and both are the roster. With none
 * open, the last one sent. Or the one request picked. Newest first, as given.
 */
export function rosterRequests<T extends RequestState>(requests: readonly T[], picked: string, now = Date.now()): T[] {
  const chosen = requests.filter(request => request.id === picked)
  if (chosen.length > 0) return chosen
  const open = requests.filter(request => isOpenRequest(request, now))
  return open.length > 0 ? open : requests.slice(0, 1)
}

/** One line per officer: an officer asked twice counts by the last answer given. */
export function newestAnswers<T extends { user_id: string; responded_at: string }>(responses: readonly T[]): T[] {
  const byOfficer = new Map<string, T>()
  for (const response of responses) {
    const known = byOfficer.get(response.user_id)
    if (!known || Date.parse(response.responded_at) >= Date.parse(known.responded_at)) byOfficer.set(response.user_id, response)
  }
  return [...byOfficer.values()].sort((a, b) => Date.parse(a.responded_at) - Date.parse(b.responded_at))
}

/** How many officers a request would reach (the rule of send_mission_availability_request), or null when it cannot be counted. */
async function countAudience(audience: MissionAudience, includeUnsetGender: boolean): Promise<number | null> {
  let query = (supabase as any).from("users").select("id", { count: "exact", head: true })
    .eq("is_active", true).eq("activation_status", "active").eq("is_directory_hidden", false)
  if (isGenderAudience(audience)) query = includeUnsetGender ? query.or(`gender.eq.${audience},gender.is.null`) : query.eq("gender", audience)
  else if (audience !== "all") query = query.eq("team", audience)
  const { count, error } = await query
  // Nobody found may only mean this account cannot read them: the server decides.
  return error || !count ? null : count
}

// A datetime-local input takes local wall-clock time. Building this from
// toISOString() gave a UTC time, so the default was off by the officer's
// UTC offset (an hour in Lagos).
function defaultDeadline() {
  const d = new Date(Date.now() + 48 * 60 * 60 * 1000)
  d.setMinutes(0, 0, 0)
  return format(d, "yyyy-MM-dd'T'HH:mm")
}

/** Admin: broadcast an availability request for a program */
export function RequestAvailabilityButton({
  programId, programName, open: openProp, onOpenChange, triggerClassName,
}: { programId: string; programName: string } & DialogControlProps) {
  const [open, setOpen] = useDialogState(openProp, onOpenChange)
  const [sending, setSending] = useState(false)
  const [audience, setAudience] = useState<MissionAudience>("all")
  // Super Admin test mode: the programme is a test record, and the request
  // goes only to the officers picked here, never to an audience.
  const { testMode } = usePlatformState()
  const [testOfficers, setTestOfficers] = useState<string[]>([])
  const [includeUnsetGender, setIncludeUnsetGender] = useState(false)
  const audienceId = useId()
  const includeUnsetId = useId()
  const messageId = useId()
  const deadlineId = useId()
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => ({ message: "", deadline: defaultDeadline() }))

  // A Males / Females request only reaches officers whose gender is set.
  // Ask how many active officers have none, so the sender can include them.
  // If the database cannot answer (function not deployed yet), say nothing.
  const genderAudience = isGenderAudience(audience)
  const { data: unsetGenderCount = 0 } = useQuery({
    queryKey: ["mission-audience-gaps", programId, audience],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("get_mission_audience_gaps", {
        program: programId,
        audience,
      })
      if (error) throw error
      return parseAudienceGapCount(data)
    },
    enabled: open && genderAudience,
    retry: false,
    staleTime: 60_000,
  })
  const showUnsetGender = genderAudience && unsetGenderCount > 0

  const send = async () => {
    setSending(true)
    try {
      const includeUnset = !testMode && showUnsetGender && includeUnsetGender
      // It alerts every one of them at once and cannot be called back.
      if (!testMode) {
        const count = await countAudience(audience, includeUnset)
        const agreed = await confirm({
          title: count === null ? "Send this request?" : `Ask ${count} ${count === 1 ? "officer" : "officers"}?`,
          message: `${audienceLabel(audience)}${includeUnset ? ", and officers with no gender set" : ""}. Each one gets an alert now, asking if they are available for ${programName}. It cannot be called back.`,
          confirmText: "Send request",
        })
        if (!agreed) return
      }
      const res = await fetch("/api/missions/request-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          program_id: programId,
          message: form.message || null,
          deadline: new Date(form.deadline).toISOString(),
          audience: testMode ? "all" : audience,
          include_unset_gender: includeUnset,
          ...(testMode ? { officer_ids: testOfficers } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new UserFacingError(data.error || "The request was not sent. Try again.")
      toast.success(data.test
        ? `Test request sent to ${data.recipients} ${data.recipients === 1 ? "officer" : "officers"}. Nobody else was asked.`
        : `Request sent to ${data.recipients} ${data.recipients === 1 ? "officer" : "officers"}`)
      setOpen(false)
      setAudience("all")
      setTestOfficers([])
      setIncludeUnsetGender(false)
      setForm({ message: "", deadline: defaultDeadline() })
      queryClient.invalidateQueries({ queryKey: ["mission-requests"] })
      queryClient.invalidateQueries({ queryKey: ["my-mission-requests"] })
    } catch (err: any) {
      notifyError(err, "The request was not sent. Try again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn("h-9 gap-1 border-primary/40 text-primary hover:bg-primary/10", triggerClassName)}
        onClick={() => setOpen(true)}
        aria-label={`Request availability for ${programName}`}
      >
        <Megaphone className="h-4 w-4" aria-hidden="true" /> <span className="hidden lg:inline">Request Availability</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen} dirty={Boolean(form.message.trim())}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Megaphone className="h-5 w-5 text-primary" aria-hidden="true" /> Mission Request
            </DialogTitle>
            <DialogDescription>
              Ask the selected officers to confirm their availability for <strong>{programName}</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {testMode ? (
              <div className="space-y-2">
                <OfficerPicker
                  label="Send this test request to"
                  selected={testOfficers}
                  disabled={sending}
                  onToggle={officer => setTestOfficers(current => current.includes(officer.id) ? current.filter(id => id !== officer.id) : [...current, officer.id])}
                />
                <p className="text-xs text-muted-foreground">
                  Test mode: only the {testOfficers.length === 1 ? "officer" : "officers"} you tick {testOfficers.length === 1 ? "is" : "are"} asked, and they join the test. No other officer is notified or can see this request.
                </p>
              </div>
            ) : (
            <div className="space-y-2">
              <Label htmlFor={audienceId}>Send to</Label>
              <Select value={audience} onValueChange={value => { if (isMissionAudience(value)) setAudience(value) }} disabled={sending}>
                <SelectTrigger id={audienceId}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MISSION_AUDIENCES.map(option => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {showUnsetGender && (
                <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
                  <p>
                    {unsetGenderCount === 1 ? "1 active officer has" : `${unsetGenderCount} active officers have`} no gender
                    on their profile and will not be asked unless you include them.
                  </p>
                  <label htmlFor={includeUnsetId} className="mt-2 flex min-h-[44px] cursor-pointer items-center gap-2 font-medium sm:min-h-0">
                    <input
                      id={includeUnsetId}
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={includeUnsetGender}
                      onChange={e => setIncludeUnsetGender(e.target.checked)}
                      disabled={sending}
                    />
                    Include officers with no gender set
                  </label>
                </div>
              )}
            </div>
            )}
            <div className="space-y-2">
              <Label htmlFor={messageId}>Message (optional)</Label>
              <Textarea id={messageId} rows={3} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder="Brief the team on dates, dress code, reporting time…" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={deadlineId}>Response deadline *</Label>
              <Input id={deadlineId} type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} required />
            </div>
            <div className="flex gap-2">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button className="flex-1 gap-2" onClick={send} disabled={sending || !form.deadline || (testMode && testOfficers.length === 0)}>
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Megaphone className="h-4 w-4" />}
                {sending ? "Sending…" : testMode ? "Send test request" : "Send request"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Admin: live roster of responses with filtering and bulk program assignment */
/** `canAssign` (platform administrators) enables bulk-assigning confirmed officers. */
export function AvailabilityRosterButton({
  programId, programName, canAssign = false, open: openProp, onOpenChange, triggerClassName,
}: { programId: string; programName: string; canAssign?: boolean } & DialogControlProps) {
  const [open, setOpen] = useDialogState(openProp, onOpenChange)
  const [filter, setFilter] = useState<"yes" | "no" | "all">("yes")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [assigning, setAssigning] = useState(false)
  const queryClient = useQueryClient()

  const requestsQuery = useQuery({
    queryKey: ["mission-requests", programId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mission_requests")
        .select("*")
        .eq("program_id", programId)
        .order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as MissionRequest[]
    },
    enabled: open,
  })

  const requests = useMemo(() => requestsQuery.data ?? [], [requestsQuery.data])
  const [picked, setPicked] = useState("open")
  const pickerId = useId()
  const shownRequests = rosterRequests(requests, picked)
  const shownIds = shownRequests.map(request => request.id)
  // The one "Ask officers who were missed" acts on: the newest of those shown.
  const latestRequest = shownRequests[0] ?? null

  const responsesQuery = useQuery({
    queryKey: ["mission-responses", ...shownIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mission_responses")
        .select("*, users:user_id(full_name, email, role, oscar, team, photo_url)")
        .in("request_id", shownIds)
        .order("responded_at", { ascending: true })
      if (error) throw error
      return (data ?? []) as RosterResponse[]
    },
    enabled: open && !!latestRequest,
    refetchInterval: open ? 15000 : false,
  })
  const responses = useMemo(() => newestAnswers(responsesQuery.data ?? []), [responsesQuery.data])

  const {
    data: assignedUserIds = [],
    isLoading: isLoadingAssignments,
    isError: assignmentsFailed,
  } = useQuery({
    queryKey: ["program-assignments", programId],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("current_title_assignments")
        .select("user_id")
        .eq("program_id", programId)
        .eq("is_active", true)
      if (error) throw error
      return (data ?? []).map((assignment: { user_id: string }) => assignment.user_id)
    },
    enabled: open,
    refetchInterval: open ? 15000 : false,
  })
  const assignedUserIdSet = useMemo(() => new Set(assignedUserIds), [assignedUserIds])

  const filtered = useMemo(() => responses.filter(r => {
    if (filter !== "all" && r.response !== filter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      (r.users?.full_name ?? "").toLowerCase().includes(q) ||
      (r.users?.role ?? "").toLowerCase().includes(q) ||
      (r.users?.oscar ?? "").toLowerCase().includes(q) ||
      (r.users?.team ?? "").toLowerCase().includes(q)
    )
  }), [responses, filter, search])

  const yesCount = responses.filter(r => r.response === "yes").length
  const noCount = responses.filter(r => r.response === "no").length

  // Ask officers a still-open request missed: anyone who now matches its
  // audience (for example an officer who set their gender after it was sent)
  // and, for Males / Females, optionally officers with no gender set.
  const [addingRecipients, setAddingRecipients] = useState(false)
  const [addUnsetGender, setAddUnsetGender] = useState(false)
  const addUnsetId = useId()
  const requestStillOpen = Boolean(
    latestRequest && latestRequest.status === "open" && latestRequest.audience && new Date(latestRequest.deadline).getTime() > Date.now()
  )
  const addRecipients = async () => {
    if (!latestRequest) return
    setAddingRecipients(true)
    try {
      const { data, error } = await (supabase as any).rpc("add_mission_request_recipients", {
        target_request_id: latestRequest.id,
        include_unset_gender: isGenderAudience(latestRequest.audience ?? "") && addUnsetGender,
      })
      if (error) throw error
      const added = typeof data === "number" ? data : 0
      if (added > 0) toast.success(`Asked ${added} more officer${added === 1 ? "" : "s"}`)
      else toast.info("Everyone this request should reach has already been asked.")
      setAddUnsetGender(false)
    } catch (err: any) {
      notifyError(err, "Could not ask more officers")
    } finally {
      setAddingRecipients(false)
    }
  }

  const assignSelected = async () => {
    if (selected.length === 0) return
    setAssigning(true)
    try {
      const res = await fetch("/api/admin/bulk-assign-program", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ officer_ids: selected, program_id: programId }),
      })
      const data = await res.json()
      if (!res.ok) throw new UserFacingError(data.error || "Assignment failed")
      const confirmedAssignedIds = [...(data.assigned_ids ?? []), ...(data.already_assigned_ids ?? [])]
      if (confirmedAssignedIds.length > 0) {
        queryClient.setQueryData<string[]>(["program-assignments", programId], previous =>
          Array.from(new Set([...(previous ?? []), ...confirmedAssignedIds]))
        )
      }
      // Officers already on the programme are told so, and are put back in the
      // programme chat if an admin had removed them from it.
      for (const notice of bulkAssignToasts(data, programName)) toast[notice.kind](notice.message)
      if (data.inactive_count > 0) {
        toast.warning(`${data.inactive_count} deactivated officer${data.inactive_count === 1 ? " was" : "s were"} skipped. Reactivate them first.`)
      }
      if (data.failed_count > 0) {
        toast.error(`${data.failed_count} officer${data.failed_count === 1 ? " was" : "s were"} not assigned. You can retry the failed assignments.`)
      }
      setSelected(Array.isArray(data.failed_ids) ? data.failed_ids : [])
      queryClient.invalidateQueries({ queryKey: ["officers"] })
      queryClient.invalidateQueries({ queryKey: ["program-assignments", programId] })
      queryClient.invalidateQueries({ queryKey: ["mission-responses"] })
    } catch (err: any) {
      notifyError(err, "Assignment failed")
    } finally {
      setAssigning(false)
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn("h-9 gap-1", triggerClassName)}
        onClick={() => setOpen(true)}
        aria-label={`Availability roster for ${programName}`}
      >
        <Users className="h-4 w-4" aria-hidden="true" /> <span className="hidden lg:inline">Roster</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" /> Availability: {programName}
            </DialogTitle>
            <DialogDescription>
              {shownRequests.length > 1 ? (
                `Answers to ${shownRequests.length} open requests: ${shownRequests.map(request => audienceLabel(request.audience)).join(", ")}`
              ) : latestRequest ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{latestRequest.title}</span>
                  <Badge variant="outline" className="gap-1 text-xs">
                    <Clock className="h-3 w-3" /> {isOpenRequest(latestRequest, Date.now()) ? "closes" : "closed"} {formatLagosDateTime(latestRequest.deadline)}
                  </Badge>
                </span>
              ) : requestsQuery.data ? (
                "Nobody has been asked yet."
              ) : (
                "Who has said they are available."
              )}
            </DialogDescription>
          </DialogHeader>

          {/* "Nobody was asked" is said only when that is known: it invites a second request. */}
          {!requestsQuery.data && (
            requestsQuery.isError
              ? <ErrorState title="Could not load the requests for this programme" onRetry={() => void requestsQuery.refetch()} retrying={requestsQuery.isFetching} />
              : <div role="status" className="skeleton h-24 rounded-lg"><span className="sr-only">Loading</span></div>
          )}
          {requestsQuery.data && requests.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No availability request has been sent for this programme yet.</p>
          )}
          {requests.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor={pickerId}>Requests shown</Label>
              <Select value={picked} onValueChange={value => { setPicked(value); setSelected([]) }}>
                <SelectTrigger id={pickerId}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">{requests.some(request => isOpenRequest(request, Date.now())) ? "All open requests" : "The last request"}</SelectItem>
                  {requests.map(request => (
                    <SelectItem key={request.id} value={request.id}>{audienceLabel(request.audience)}, sent {formatLagosDateTime(request.created_at)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* A test request reaches only the officers the Super Admin picked; asking
              "officers who were missed" would address it to everyone. */}
          {latestRequest && requestStillOpen && latestRequest.is_test !== true && (
            <div className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-muted-foreground">Officers who joined or updated their profile since the {shownRequests.length > 1 ? `last request (${audienceLabel(latestRequest.audience)})` : "request"} was sent can be asked too.</p>
                {isGenderAudience(latestRequest.audience ?? "") && (
                  <label htmlFor={addUnsetId} className="flex min-h-[44px] cursor-pointer items-center gap-2 sm:min-h-0">
                    <input
                      id={addUnsetId}
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={addUnsetGender}
                      onChange={e => setAddUnsetGender(e.target.checked)}
                      disabled={addingRecipients}
                    />
                    Include officers with no gender set
                  </label>
                )}
              </div>
              <Button size="sm" variant="outline" className="h-11 shrink-0 gap-1.5 sm:h-9" onClick={addRecipients} disabled={addingRecipients}>
                {addingRecipients ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Megaphone className="h-4 w-4" aria-hidden="true" />}
                Ask officers who were missed
              </Button>
            </div>
          )}

          {latestRequest && (
            <div className="space-y-4">
              {/* Stats + filters */}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" aria-pressed={filter === "yes"} onClick={() => setFilter("yes")} className={cn("inline-flex min-h-11 sm:min-h-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors", filter === "yes" ? "border-success bg-success/10 text-success" : "hover:bg-muted")}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Available ({yesCount})
                </button>
                <button type="button" aria-pressed={filter === "no"} onClick={() => setFilter("no")} className={cn("inline-flex min-h-11 sm:min-h-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors", filter === "no" ? "border-destructive bg-destructive/10 text-destructive" : "hover:bg-muted")}>
                  <XCircle className="h-3.5 w-3.5" /> Unavailable ({noCount})
                </button>
                <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")} className={cn("inline-flex min-h-11 sm:min-h-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors", filter === "all" ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted")}>
                  <CircleDashed className="h-3.5 w-3.5" /> All ({responses.length})
                </button>
                <div className="relative w-full sm:ml-auto sm:w-auto">
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, unit, team…" aria-label="Search the answers" className="w-full pl-8 sm:h-9 sm:w-52" />
                </div>
              </div>

              {/* Roster list */}
              <ListState
                query={responsesQuery}
                errorTitle="Could not load the answers"
                isEmpty={filtered.length === 0}
                empty={<p className="py-8 text-center text-sm text-muted-foreground">
                  {responses.length === 0 ? "No answers yet. They appear here as officers respond." : "No answer matches this filter."}
                </p>}
              >
                <div className="max-h-[320px] space-y-1.5 overflow-y-auto pr-1">
                  {filtered.map(r => {
                    const alreadyAssigned = assignedUserIdSet.has(r.user_id)
                    const canSelect = r.response === "yes" && !alreadyAssigned && !isLoadingAssignments && !assignmentsFailed
                    return (
                      <label
                      key={r.id}
                      className={cn(
                        "flex items-center gap-3 rounded-lg border p-2.5 large-text:flex-wrap transition-colors",
                        canSelect && "cursor-pointer",
                        selected.includes(r.user_id) ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                        r.response === "no" && "bg-muted/30"
                      )}
                    >
                      {canSelect && (
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          checked={selected.includes(r.user_id)}
                          onChange={(e) => setSelected(prev => e.target.checked ? [...prev, r.user_id] : prev.filter(id => id !== r.user_id))}
                        />
                      )}
                      {r.response === "yes" && alreadyAssigned && (
                        <Badge variant="outline" className="shrink-0 border-success/40 text-success">Already assigned</Badge>
                      )}
                      {r.response === "yes" && !alreadyAssigned && isLoadingAssignments && (
                        <span className="shrink-0 text-xs text-muted-foreground">Checking assignment…</span>
                      )}
                      {r.response === "yes" && !alreadyAssigned && assignmentsFailed && (
                        <span className="shrink-0 text-xs text-destructive">Assignment check failed</span>
                      )}
                      <Avatar className="h-9 w-9">
                        {r.users?.photo_url ? <AvatarImage src={r.users.photo_url} /> : <AvatarFallback className="text-xs">{initials(r.users?.full_name)}</AvatarFallback>}
                      </Avatar>
                      <div className="min-w-0 flex-1 large-text:basis-20">
                        <p className="truncate text-sm font-medium">{r.users?.full_name ?? r.users?.email ?? "Officer"}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          {r.users?.role && <Badge variant="secondary" className="text-[11px] uppercase">{r.users.role.replace(/_/g, " ")}</Badge>}
                          {r.users?.team && <Badge variant="outline" className="text-[11px] uppercase text-primary border-primary/40">{r.users.team}</Badge>}
                        </div>
                        {r.note && <p className="mt-0.5 truncate text-xs text-muted-foreground">“{r.note}”</p>}
                      </div>
                      <Badge className={cn("border-0 text-xs", r.response === "yes" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive")}>
                        {r.response === "yes" ? "Available" : "Unavailable"}
                      </Badge>
                      </label>
                    )
                  })}
                </div>
              </ListState>

              {/* Bulk assign action */}
              {canAssign && selected.length > 0 && (
                <div className="flex items-center justify-between rounded-lg large-text:flex-wrap large-text:gap-2 border border-primary/30 bg-primary/5 p-3">
                  <p className="text-sm font-medium">{selected.length} selected</p>
                  <Button size="sm" className="gap-1 large-text:h-auto large-text:min-h-10 large-text:max-w-full large-text:whitespace-normal large-text:py-1" onClick={assignSelected} disabled={assigning}>
                    {assigning ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                    Assign to {programName}
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Officer-facing prompt: open mission requests awaiting my response */
export function MissionRequestPrompt({ currentUserId }: { currentUserId: string | null }) {
  const queryClient = useQueryClient()
  const [noteFor, setNoteFor] = useState<MissionRequest | null>(null)
  const [note, setNote] = useState("")
  const [pendingResponse, setPendingResponse] = useState<"yes" | "no">("yes")
  const noteId = useId()
  // A note belongs to one answer: kept after Cancel, it went out with the next one.
  const answer = (request: MissionRequest, response: "yes" | "no") => { setPendingResponse(response); setNote(""); setNoteFor(request) }

  const { data: openRequests = [] } = useQuery({
    queryKey: ["my-mission-requests", currentUserId],
    queryFn: async () => {
      if (!currentUserId) return []
      const nowIso = new Date().toISOString()
      const [{ data: requests, error }, { data: myResponses, error: responsesError }] = await Promise.all([
        supabase
          .from("mission_requests")
          .select("*, mission_request_recipients(user_id)")
          .eq("status", "open")
          .gt("deadline", nowIso)
          .order("deadline", { ascending: true }),
        supabase.from("mission_responses").select("request_id").eq("user_id", currentUserId),
      ])
      if (error) throw error
      // Without them an answered request would be asked again.
      if (responsesError) throw responsesError
      const answered = new Set((myResponses ?? []).map((r: any) => r.request_id))
      return (requests ?? []).filter(r =>
        !answered.has(r.id) && (r.audience === null || r.mission_request_recipients.length > 0)
      )
    },
    enabled: !!currentUserId,
    refetchInterval: 60000,
  })

  const respondMutation = useMutation({
    mutationFn: async ({ request, response, note }: { request: MissionRequest; response: "yes" | "no"; note?: string }) => {
      if (!currentUserId) throw new UserFacingError("Not signed in")
      const { error } = await supabase.from("mission_responses").insert({
        request_id: request.id,
        user_id: currentUserId,
        response,
        note: note?.trim() || null,
      })
      // One answer per officer (UNIQUE request_id, user_id): this one was
      // already recorded, from another phone or a tap whose answer was lost.
      if (error?.code === "23505") return "already-answered" as const
      if (error) throw error
      return "recorded" as const
    },
    onSuccess: (result, vars) => {
      if (result === "already-answered") toast.info("You had already answered this request. Your first answer stands.")
      else toast.success(vars.response === "yes" ? "You are on the roster. Thank you for serving." : "Your answer is recorded. Thank you for telling us.")
      setNoteFor(null)
      setNote("")
      queryClient.invalidateQueries({ queryKey: ["my-mission-requests"] })
    },
    onError: (err: any) => notifyError(err, "Your answer was not recorded. Try again."),
  })

  if (!currentUserId || openRequests.length === 0) return null

  return (
    <>
      <div className="space-y-3">
        {openRequests.map(req => (
          <div key={req.id} className="relative overflow-hidden rounded-2xl border border-primary/40 bg-primary/5 p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold">
                  <Megaphone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {req.title}
                </p>
                {req.message && <p className="mt-1 text-sm text-muted-foreground">{req.message}</p>}
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock className="h-3 w-3" /> Respond before {formatLagosDateTime(req.deadline)}
                </p>
              </div>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0">
                <Button
                  className="gap-1 bg-success px-3 text-success-foreground hover:bg-success/90"
                  onClick={() => answer(req, "yes")}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Yes, available
                </Button>
                <Button
                  variant="outline"
                  className="gap-1 px-3 text-destructive"
                  onClick={() => answer(req, "no")}
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" /> Not available
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Optional note + confirm */}
      <Dialog open={!!noteFor} onOpenChange={(open) => !open && setNoteFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{pendingResponse === "yes" ? "Confirm availability" : "Confirm unavailability"}</DialogTitle>
            <DialogDescription>{noteFor?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor={noteId}>Note (optional)</Label>
              <Textarea id={noteId} rows={2} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder={pendingResponse === "yes" ? "e.g. Available all days except Friday evening" : "e.g. Travelling for work that week"} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setNoteFor(null)}>Cancel</Button>
              <Button
                className={cn("flex-1", pendingResponse === "yes" ? "bg-success text-success-foreground hover:bg-success/90" : "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
                disabled={respondMutation.isPending}
                onClick={() => noteFor && respondMutation.mutate({ request: noteFor, response: pendingResponse, note })}
              >
                {respondMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
