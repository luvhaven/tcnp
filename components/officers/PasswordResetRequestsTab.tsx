"use client"

import { useState, useEffect } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { callName } from "@/lib/call-name"
import { uniqueTopic } from "@/lib/realtime/topic"
import { OfficerFace } from "@/components/officers/OfficerRows"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { HoodTabs } from "@/components/route/HoodTabs"
import { Fact, Facts, Rows, SearchField, Section, Toolbar } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs } from "@/components/ui/tabs"
import { formatDistanceToNow } from "date-fns"
import { Phone, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { ErrorState } from "@/components/ui/error-state"
import { EmptyState } from "@/components/ui/empty-state"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { officerRoleLabel } from "@/lib/officer-directory"
import { normalizeOscarLabel } from "@/lib/utils"
import type { PasswordResetRequest } from "@/types/database.types"

type ResetRequest = PasswordResetRequest & { user?: { phone?: string | null } | null }

const RESET_FILTERS = [
  ["all", "All"], ["pending", "Pending"], ["approved", "Approved"], ["completed", "Completed"], ["rejected", "Rejected"], ["expired", "Expired"],
] as const

/** "Chrome on Android" from the browser's own long description. */
function deviceName(agent: string | null | undefined): string {
  if (!agent) return "Not recorded"
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\/|Opera/.test(agent) ? "Opera" : /SamsungBrowser/.test(agent) ? "Samsung Internet"
    : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Unknown browser"
  const system = /iPhone|iPad/.test(agent) ? "iPhone or iPad" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows"
    : /Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "unknown device"
  return `${browser} on ${system}`
}

function requestedAgo(value: string | null | undefined) {
  return value ? formatDistanceToNow(new Date(value), { addSuffix: true }) : "Unknown"
}

export function PasswordResetRequestsTab() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState<string>("all")
  const [rejectDialogItem, setRejectDialogItem] = useState<ResetRequest | null>(null)
  const [approveItem, setApproveItem] = useState<ResetRequest | null>(null)
  const [rejectReason, setRejectReason] = useState("")

  // Fetch password reset requests
  const { data: requests = [], isLoading, isError, isFetching, refetch } = useQuery<ResetRequest[]>({
    queryKey: ['admin-password-resets'],
    queryFn: async () => {
      const res = await fetch('/api/admin/password-resets')
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new UserFacingError(err.error || 'Failed to load password reset requests')
      }
      const data = await res.json()
      return data.requests || []
    },
    staleTime: 10_000,
  })

  // Real-time subscription to password_reset_requests and broadcast channel
  useEffect(() => {
    const supabase = createClient()
    if (!supabase) return

    // Database change events respect RLS, so only administrators receive them. (The
    // server's broadcasts go to a public topic and were never received here anyway.)
    const channel = supabase
      .channel(uniqueTopic('admin-password-resets-listener'))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'password_reset_requests' },
        (payload) => {
          queryClient.invalidateQueries({ queryKey: ['admin-password-resets'] })
          const email = (payload.new as { email?: string } | null)?.email
          toast.info('New password reset request', {
            description: `${email || 'A user'} requested a password reset.`,
          })
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'password_reset_requests' },
        () => {
          queryClient.invalidateQueries({ queryKey: ['admin-password-resets'] })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [queryClient])

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: async (requestId: string) => {
      const res = await fetch('/api/admin/password-resets/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(data.error || 'Failed to approve request')
      return data
    },
    onSuccess: (data, requestId) => {
      queryClient.setQueryData<ResetRequest[]>(['admin-password-resets'], (old) => {
        if (!old) return old
        return old.map((r) => (r.id === requestId ? { ...r, status: 'approved' } : r))
      })
      queryClient.invalidateQueries({ queryKey: ['admin-password-resets'] })
      toast.success('Reset request approved. The officer can now set a new password.')
      setApproveItem(null)
    },
    onError: (err: any) => {
      notifyError(err, 'Failed to approve request')
    },
  })

  // Reject mutation
  const rejectMutation = useMutation({
    mutationFn: async ({ requestId, reason }: { requestId: string; reason?: string }) => {
      const res = await fetch('/api/admin/password-resets/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(data.error || 'Failed to reject request')
      return data
    },
    onSuccess: (data, { requestId }) => {
      queryClient.setQueryData<ResetRequest[]>(['admin-password-resets'], (old) => {
        if (!old) return old
        return old.map((r) => (r.id === requestId ? { ...r, status: 'rejected' } : r))
      })
      queryClient.invalidateQueries({ queryKey: ['admin-password-resets'] })
      toast.success('Reset request rejected.')
      setRejectDialogItem(null)
      setRejectReason("")
    },
    onError: (err: any) => {
      notifyError(err, 'Failed to reject request')
    },
  })

  // Filter requests
  const filtered = requests.filter((r) => {
    if (filterStatus !== 'all' && r.status !== filterStatus) return false
    if (!search) return true
    const term = search.toLowerCase()
    const nameMatch = r.user?.full_name?.toLowerCase().includes(term)
    const emailMatch = r.email?.toLowerCase().includes(term)
    const oscarMatch = r.user?.oscar?.toLowerCase().includes(term)
    return Boolean(nameMatch || emailMatch || oscarMatch)
  })

  const countOf = (status: string) => requests.filter((r) => status === 'all' || r.status === status).length
  const waiting = filtered.filter((r) => r.status === 'pending')
  const decided = filtered.filter((r) => r.status !== 'pending')

  const emptyText = search || (filterStatus !== 'all' && filterStatus !== 'pending')
    ? { title: 'No requests match', body: 'Try another search or status.' }
    : filterStatus === 'pending'
      ? { title: 'Nothing waiting', body: 'There are no reset requests waiting for your approval.' }
      : { title: 'No password reset requests', body: 'Requests sent from the login page will appear here.' }

  const busy = approveMutation.isPending || rejectMutation.isPending

  const renderRequest = (req: ResetRequest) => {
    const name = req.user?.full_name || req.email
    return (
      <li key={req.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border px-3.5 py-3 first:border-t-0 nav:px-4">
        <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
          <OfficerFace officer={{ full_name: req.user?.full_name ?? null, email: req.email, photo_url: req.user?.photo_url }} />
          <div className="min-w-0">
            <p className="break-words text-row">{req.user?.full_name || "Name not recorded"}</p>
            <p className="break-words text-caption">{[officerRoleLabel(req.user?.role), normalizeOscarLabel(req.user?.oscar || req.user?.unit) || "No unit"].join(", ")}</p>
            <p className="break-all text-caption text-muted-foreground">{req.email}</p>
            <p className="break-words text-caption text-muted-foreground">
              <span title={formatLagosDateTime(req.requested_at)}>Asked {requestedAgo(req.requested_at)}</span> from {deviceName(req.user_agent)}
            </p>
            {req.rejection_reason && <p className="mt-1 break-words text-body">Reason: {req.rejection_reason}</p>}
          </div>
        </div>
        {req.status === 'pending' ? (
          <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
            <Button variant="outline" onClick={() => { setRejectDialogItem(req); setRejectReason("") }} disabled={busy} aria-label={`Reject password reset for ${name}`}>Reject</Button>
            <Button variant="dark" onClick={() => setApproveItem(req)} disabled={busy} aria-label={`Approve password reset for ${name}`}>Approve</Button>
          </div>
        ) : <StatusBadge kind="reset" status={req.status} className="max-sm:ml-[52px]" />}
      </li>
    )
  }

  return (
    <div className="space-y-4">
      <Toolbar>
        <div className="flex w-full min-w-0 items-center gap-2 nav:w-auto">
          <SearchField
            label="Search password reset requests"
            placeholder="Name, email or Oscar"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 nav:w-[19rem]"
          />
          <Button variant="outline" size="icon" className="shrink-0 bg-transparent" onClick={() => refetch()} pending={isFetching} aria-label="Refresh requests">
            {!isFetching && <RefreshCw aria-hidden="true" />}
          </Button>
        </div>
        <Tabs value={filterStatus} onValueChange={setFilterStatus} className="min-w-0 max-w-full">
          <HoodTabs flush label="Filter by status" items={RESET_FILTERS.map(([value, label]) => ({ value, label, count: isLoading || (isError && requests.length === 0) ? null : countOf(value) }))} />
        </Tabs>
      </Toolbar>

      {isError && requests.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
          <span className="min-w-0 flex-[1_1_14rem]"><b className="font-bold">The requests could not be refreshed.</b> These are the last ones we loaded.</span>
          <Button variant="outline" onClick={() => { void refetch() }} pending={isFetching}>Try again</Button>
        </div>
      )}

      {/* A failed load is not "no requests": say so and offer a retry. */}
      {isError && requests.length === 0 ? (
        <ErrorState className="rounded-xl bg-card" title="Could not load password reset requests" onRetry={() => { void refetch() }} retrying={isFetching} />
      ) : isLoading ? (
        <ListSkeleton label="Loading password reset requests" rows={3} />
      ) : filtered.length === 0 ? (
        <EmptyState className="rounded-xl bg-card" title={emptyText.title} description={emptyText.body} />
      ) : (
        <div className="space-y-6">
          {waiting.length > 0 && <Section title="Waiting for you" count={waiting.length}><Rows>{waiting.map(renderRequest)}</Rows></Section>}
          {decided.length > 0 && <Section title="Already decided" count={decided.length}><Rows>{decided.map(renderRequest)}</Rows></Section>}
        </div>
      )}

      {/* Whoever holds the phone that asked sets the new password, so the
          administrator sees who, from what device and when, and calls first. */}
      <Dialog open={Boolean(approveItem)} onOpenChange={(open) => !open && !approveMutation.isPending && setApproveItem(null)}>
        {approveItem && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Approve this password reset?</DialogTitle>
              <DialogDescription>
                Call the officer to confirm they asked for this. Once you approve, the person who sent the request can choose a new password for this account.
              </DialogDescription>
            </DialogHeader>
            <Facts className="mt-3 border-y border-border">
              <Fact name="Officer" detail={<span className="break-all">{approveItem.email}</span>}>{approveItem.user?.full_name || "Name not recorded"}</Fact>
              {approveItem.user?.phone && <Fact name="Phone"><span className="tabular-nums">{approveItem.user.phone}</span></Fact>}
              <Fact name="Asked" detail={requestedAgo(approveItem.requested_at)}>{formatLagosDateTime(approveItem.requested_at)}</Fact>
              <Fact name="Expires">{formatLagosDateTime(approveItem.expires_at)}</Fact>
              <Fact name="Device">{deviceName(approveItem.user_agent)}</Fact>
              <Fact name="Network address"><span className="break-all">{approveItem.ip_address ? String(approveItem.ip_address) : "Not recorded"}</span></Fact>
            </Facts>
            {approveItem.user?.phone ? (
              <Button asChild variant="dark" size="lg" className="mt-4 w-full">
                <a href={`tel:${approveItem.user.phone.replace(/[^+\d]/g, "")}`}>
                  <Phone aria-hidden="true" />
                  <span className="min-w-0 truncate">Call {approveItem.user.full_name?.trim() ? callName(approveItem.user.full_name) : "the officer"}</span>
                </a>
              </Button>
            ) : (
              <p className="mt-4 text-body text-muted-foreground">No phone number is on this profile. Confirm with the officer in person or through their unit head.</p>
            )}
            <DialogFooter className="mt-4">
              <Button variant="outline" size="lg" onClick={() => setApproveItem(null)} disabled={approveMutation.isPending}>Cancel</Button>
              <Button size="lg" pending={approveMutation.isPending} onClick={() => approveMutation.mutate(approveItem.id)}>
                {approveMutation.isPending ? "Approving…" : "Confirmed, approve"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={Boolean(rejectDialogItem)} onOpenChange={(open) => !open && setRejectDialogItem(null)} dirty={rejectReason.trim() !== ""}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject this password reset?</DialogTitle>
            <DialogDescription>
              <b className="font-bold text-foreground">{rejectDialogItem?.user?.full_name || rejectDialogItem?.email}</b> will have to send a new request to change the password.
            </DialogDescription>
          </DialogHeader>
          <Field id="reject-reason" label="Reason" hint="You can leave this out." className="mt-4">
            {control => <Input {...control} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="The officer did not ask for this" />}
          </Field>
          <DialogFooter className="mt-4">
            <DialogClose size="lg">Cancel</DialogClose>
            <Button
              variant="dark"
              size="lg"
              pending={rejectMutation.isPending}
              onClick={() => {
                if (rejectDialogItem) {
                  rejectMutation.mutate({
                    requestId: rejectDialogItem.id,
                    reason: rejectReason.trim() || undefined,
                  })
                }
              }}
            >
              {rejectMutation.isPending ? "Rejecting…" : "Reject request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
