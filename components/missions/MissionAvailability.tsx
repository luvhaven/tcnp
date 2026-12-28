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
import { Skeleton } from "@/components/ui/skeleton"
import { Rows, SearchField, Section, Segmented } from "@/components/route/PageParts"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Check, CircleCheck, CircleX, Megaphone, UserCheck, Users } from "lucide-react"

/** "delta_oscar" is "Delta Oscar". */
const toTitleCase = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase())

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
        className={triggerClassName}
        onClick={() => setOpen(true)}
        aria-label={`Request availability for ${programName}`}
      >
        <Megaphone aria-hidden="true" /> <span className="hidden lg:inline">Request availability</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen} dirty={Boolean(form.message.trim())}>
        <DialogContent className="max-w-md">
          <DialogHeader className="mb-4">
            <DialogTitle>Ask who is available</DialogTitle>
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
                <p className="text-caption text-muted-foreground">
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
                <div className="rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
                  <p>
                    {unsetGenderCount === 1 ? "1 active officer has" : `${unsetGenderCount} active officers have`} no gender
                    on their profile and will not be asked unless you include them.
                  </p>
                  <label htmlFor={includeUnsetId} className="mt-1 flex min-h-11 cursor-pointer items-center gap-2.5 font-bold">
                    <input
                      id={includeUnsetId}
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-foreground"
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
                placeholder="Dates, dress code, reporting time" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={deadlineId}>Answer before</Label>
              <Input id={deadlineId} type="datetime-local" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} required />
            </div>
          </div>
          <DialogFooter className="mt-5">
            <DialogClose>Cancel</DialogClose>
            <Button onClick={send} pending={sending} disabled={sending || !form.deadline || (testMode && testOfficers.length === 0)}>
              {sending ? "Sending" : testMode ? "Send test request" : "Send request"}
            </Button>
          </DialogFooter>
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
        className={triggerClassName}
        onClick={() => setOpen(true)}
        aria-label={`Availability roster for ${programName}`}
      >
        <Users aria-hidden="true" /> <span className="hidden lg:inline">Roster</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader className="mb-4">
            <DialogTitle>Availability, {programName}</DialogTitle>
            <DialogDescription>
              {shownRequests.length > 1 ? (
                `Answers to ${shownRequests.length} open requests: ${shownRequests.map(request => audienceLabel(request.audience)).join(", ")}`
              ) : latestRequest ? (
                <>{latestRequest.title}, {isOpenRequest(latestRequest, Date.now()) ? "closes" : "closed"} {formatLagosDateTime(latestRequest.deadline)}</>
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
              : <div role="status"><Skeleton className="h-24 w-full rounded-lg" /><span className="sr-only">Loading</span></div>
          )}
          {requestsQuery.data && requests.length === 0 && (
            <p className="py-6 text-center text-body text-muted-foreground">No availability request has been sent for this programme yet.</p>
          )}
          {requests.length > 1 && (
            <div className="mb-4 space-y-1.5">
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
            <div className="mb-4 flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3 text-body sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="space-y-1">
                <p className="text-muted-foreground">Officers who joined or updated their profile since the {shownRequests.length > 1 ? `last request (${audienceLabel(latestRequest.audience)})` : "request"} was sent can be asked too.</p>
                {isGenderAudience(latestRequest.audience ?? "") && (
                  <label htmlFor={addUnsetId} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-foreground">
                    <input
                      id={addUnsetId}
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-foreground"
                      checked={addUnsetGender}
                      onChange={e => setAddUnsetGender(e.target.checked)}
                      disabled={addingRecipients}
                    />
                    Include officers with no gender set
                  </label>
                )}
              </div>
              <Button variant="outline" className="shrink-0" onClick={addRecipients} pending={addingRecipients}>
                Ask officers who were missed
              </Button>
            </div>
          )}

          {latestRequest && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <Segmented
                  label="Answers shown"
                  className="w-full whitespace-nowrap sm:w-auto sm:shrink-0"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "yes", label: `Yes ${yesCount}` },
                    { value: "no", label: `No ${noCount}` },
                    { value: "all", label: `All ${responses.length}` },
                  ]}
                />
                <SearchField value={search} onChange={(e) => setSearch(e.target.value)} label="Search the answers" placeholder="Name, unit or team" />
              </div>

              {/* Roster list */}
              <ListState
                query={responsesQuery}
                errorTitle="Could not load the answers"
                isEmpty={filtered.length === 0}
                empty={<p className="py-8 text-center text-body text-muted-foreground">
                  {responses.length === 0 ? "No answers yet. They appear here as officers respond." : "No answer matches this filter."}
                </p>}
              >
                <ul role="list" className="max-h-[320px] overflow-y-auto rounded-lg border border-border">
                  {filtered.map(r => {
                    const alreadyAssigned = assignedUserIdSet.has(r.user_id)
                    const canSelect = r.response === "yes" && !alreadyAssigned && !isLoadingAssignments && !assignmentsFailed
                    const name = r.users?.full_name ?? r.users?.email ?? "Officer"
                    const post = [r.users?.role && toTitleCase(r.users.role), r.users?.team && `Team ${toTitleCase(r.users.team)}`].filter(Boolean).join(", ")
                    return (
                      <li key={r.id} className="border-t border-border first:border-t-0">
                        <label className={cn("flex min-h-[60px] items-center gap-3 px-3.5 py-2.5", canSelect && "cursor-pointer hover:bg-muted/50", selected.includes(r.user_id) && "bg-primary-wash")}>
                          {canSelect && (
                            <input
                              type="checkbox"
                              className="h-5 w-5 shrink-0 accent-foreground"
                              checked={selected.includes(r.user_id)}
                              onChange={(e) => setSelected(prev => e.target.checked ? [...prev, r.user_id] : prev.filter(id => id !== r.user_id))}
                            />
                          )}
                          <Avatar className="h-10 w-10 shrink-0">
                            {r.users?.photo_url ? <AvatarImage src={r.users.photo_url} /> : <AvatarFallback className="text-caption font-bold">{initials(r.users?.full_name)}</AvatarFallback>}
                          </Avatar>
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-row">{name}</span>
                            {post && <span className="block text-caption text-muted-foreground">{post}</span>}
                            {r.note && <span className="block break-words text-caption text-foreground">“{r.note}”</span>}
                            {r.response === "yes" && !alreadyAssigned && isLoadingAssignments && <span className="block text-caption text-muted-foreground">Checking assignment</span>}
                            {r.response === "yes" && !alreadyAssigned && assignmentsFailed && <span className="block text-caption font-bold text-warning-text">Assignment check failed</span>}
                          </span>
                          <span className="flex max-w-[45%] shrink-0 items-center gap-1.5 text-right text-caption font-bold">
                            {r.response === "yes" ? <CircleCheck className="h-5 w-5 shrink-0 text-success-text" aria-hidden="true" /> : <CircleX className="h-5 w-5 shrink-0" aria-hidden="true" />}
                            {r.response === "no" ? "Unavailable" : alreadyAssigned ? "Already assigned" : "Available"}
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              </ListState>

              {/* Bulk assign action */}
              {canAssign && selected.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-body font-bold">{selected.length} selected</p>
                  <Button onClick={assignSelected} pending={assigning} className="min-w-0 max-w-full whitespace-normal">
                    {!assigning && <UserCheck aria-hidden="true" />}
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
      <Section title={openRequests.length === 1 ? "Are you available?" : "Are you available for these?"}>
        <Rows>
          {openRequests.map(req => (
            <li key={req.id} className="relative flex flex-wrap items-center gap-x-6 gap-y-3 px-3.5 py-3.5 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className="break-words text-body-lg font-bold">{req.title}</p>
                {req.message && <p className="mt-0.5 whitespace-pre-line break-words text-body">{req.message}</p>}
                <p className="mt-0.5 text-caption tabular-nums text-muted-foreground">Answer before {formatLagosDateTime(req.deadline)}</p>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <Button variant="dark" className="flex-[1_1_auto]" onClick={() => answer(req, "yes")}>
                  <Check aria-hidden="true" /> Yes, available
                </Button>
                <Button variant="outline" className="flex-[1_1_auto]" onClick={() => answer(req, "no")}>
                  Not available
                </Button>
              </div>
            </li>
          ))}
        </Rows>
      </Section>

      {/* Optional note + confirm */}
      <Dialog open={!!noteFor} onOpenChange={(open) => !open && setNoteFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="mb-4">
            <DialogTitle>{pendingResponse === "yes" ? "You are available" : "You are not available"}</DialogTitle>
            <DialogDescription>{noteFor?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={noteId}>Note (optional)</Label>
            <Textarea id={noteId} rows={2} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={pendingResponse === "yes" ? "For example, all days except Friday evening" : "For example, travelling for work that week"} />
          </div>
          <DialogFooter className="mt-5">
            <Button variant="outline" onClick={() => setNoteFor(null)}>Cancel</Button>
            <Button
              variant="dark"
              pending={respondMutation.isPending}
              onClick={() => noteFor && respondMutation.mutate({ request: noteFor, response: pendingResponse, note })}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
