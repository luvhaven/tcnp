"use client"

import { useState, useEffect } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { uniqueTopic } from "@/lib/realtime/topic"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { formatDistanceToNow } from "date-fns"
import { Check, X, KeyRound, Phone, Search, RefreshCw, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { ErrorState } from "@/components/ui/error-state"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { officerRoleLabel } from "@/lib/officer-directory"
import type { PasswordResetRequest } from "@/types/database.types"

type ResetRequest = PasswordResetRequest & { user?: { phone?: string | null } | null }

const FILTER_LABEL: Record<string, string> = {
  all: "All", pending: "Pending", approved: "Approved", completed: "Completed", rejected: "Rejected", expired: "Expired",
}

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

function Requester({ req }: { req: ResetRequest }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="h-9 w-9 border border-border/60">
        <AvatarImage src={req.user?.photo_url || undefined} alt="" />
        <AvatarFallback className="bg-primary/10 text-primary font-semibold text-caption">
          {(req.user?.full_name || req.email || "U").slice(0, 2).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground truncate">{req.user?.full_name || "Name not recorded"}</p>
        <p className="text-caption text-muted-foreground truncate">{req.email}</p>
      </div>
    </div>
  )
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

  const pendingCount = requests.filter((r) => r.status === 'pending').length

  const emptyText = search || (filterStatus !== 'all' && filterStatus !== 'pending')
    ? { title: 'No requests match', body: 'Try another search or status.' }
    : filterStatus === 'pending'
      ? { title: 'Nothing waiting', body: 'There are no reset requests waiting for your approval.' }
      : { title: 'No password reset requests', body: 'Requests sent from the login page will appear here.' }

  const actions = (req: ResetRequest) => {
    const busy = approveMutation.isPending || rejectMutation.isPending
    const name = req.user?.full_name || req.email
    return (
      <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
        <Button
          onClick={() => setApproveItem(req)}
          disabled={busy}
          className="h-11 gap-1.5 bg-success text-success-foreground hover:bg-success/90"
          aria-label={`Approve password reset for ${name}`}
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          Approve
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setRejectDialogItem(req)
            setRejectReason("")
          }}
          disabled={busy}
          className="h-11 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label={`Reject password reset for ${name}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          Reject
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email or Oscar..."
            aria-label="Search password reset requests"
            className="pl-9 bg-card border-border/60"
          />
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <div className="inline-flex min-w-0 max-w-full overflow-x-auto rounded-lg border border-border/60 p-0.5 bg-card/60 text-caption [scrollbar-width:none]" role="group" aria-label="Filter by status">
            {['all', 'pending', 'approved', 'completed', 'rejected', 'expired'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilterStatus(s)}
                aria-pressed={filterStatus === s}
                className={`min-h-10 shrink-0 px-3 py-1.5 rounded-md font-medium transition-colors ${
                  filterStatus === s
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {s === 'pending' && pendingCount > 0 ? (
                  <span className="flex items-center gap-1.5">
                    Pending
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-warning px-1 text-caption font-bold text-warning-foreground">
                      {pendingCount}
                    </span>
                  </span>
                ) : (
                  FILTER_LABEL[s]
                )}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-11 px-3 shrink-0"
            title="Refresh requests"
            aria-label="Refresh requests"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Table Container */}
      {/* A failed load is not "no requests": say so and offer a retry. */}
      {isError && requests.length === 0 ? (
        <div className="rounded-xl border border-border/60 bg-card shadow-sm">
          <ErrorState title="Could not load password reset requests" onRetry={() => { void refetch() }} retrying={isFetching} />
        </div>
      ) : isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading password reset requests">
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-28 rounded-xl sm:h-16" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState icon={KeyRound} title={emptyText.title} description={emptyText.body} />
      ) : (
      <>
      {/* Phones: a card each, so the device, the time and both decisions are in view together. */}
      <ul className="space-y-3 sm:hidden" aria-label="Password reset requests">
        {filtered.map((req) => (
          <li key={req.id} className="space-y-3 rounded-xl border border-border/60 bg-card p-4 shadow-sm">
            <Requester req={req} />
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge kind="reset" status={req.status} />
              <span className="text-caption text-muted-foreground">Requested {requestedAgo(req.requested_at)}</span>
            </div>
            <p className="text-caption text-muted-foreground">
              {req.user?.oscar || req.user?.unit || "No unit"} · {officerRoleLabel(req.user?.role)} · {deviceName(req.user_agent)}
            </p>
            {req.rejection_reason && <p className="break-words text-sm">Reason: {req.rejection_reason}</p>}
            {req.status === 'pending' && actions(req)}
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border border-border/60 bg-card overflow-x-auto shadow-sm sm:block">
        <Table className="min-w-[720px]">
          <TableHeader>
            <TableRow className="border-border/60 hover:bg-transparent">
              <TableHead className="w-[30%]">Officer</TableHead>
              <TableHead className="w-[20%]">Unit / Oscar</TableHead>
              <TableHead className="w-[20%]">Status</TableHead>
              <TableHead className="w-[15%]">Requested</TableHead>
              <TableHead className="w-[15%] text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((req) => (
              <TableRow key={req.id} className="border-border/60 hover:bg-muted/40 transition-colors">
                <TableCell><Requester req={req} /></TableCell>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-caption font-medium text-foreground">{req.user?.oscar || req.user?.unit || "No unit"}</span>
                    <span className="text-caption text-muted-foreground">{officerRoleLabel(req.user?.role)}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1 items-start">
                    <StatusBadge kind="reset" status={req.status} />
                    {req.rejection_reason && (
                      <span className="max-w-xs break-words text-caption text-muted-foreground">Reason: {req.rejection_reason}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <span className="block text-caption text-muted-foreground" title={formatLagosDateTime(req.requested_at)}>{requestedAgo(req.requested_at)}</span>
                  <span className="block text-caption text-muted-foreground">{deviceName(req.user_agent)}</span>
                </TableCell>
                <TableCell className="text-right">{req.status === 'pending' && actions(req)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      </>
      )}

      {/* Whoever holds the phone that asked sets the new password, so the
          administrator sees who, from what device and when, and calls first. */}
      <Dialog open={Boolean(approveItem)} onOpenChange={(open) => !open && !approveMutation.isPending && setApproveItem(null)}>
        {approveItem && (
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Approve this password reset?</DialogTitle>
              <DialogDescription>
                Call the officer to confirm they asked for this. Once you approve, the person who sent the request can choose a new password for this account.
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 py-2 text-sm">
              <dt className="text-muted-foreground">Officer</dt>
              <dd className="break-words font-medium">{approveItem.user?.full_name || "Name not recorded"}</dd>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{approveItem.email}</dd>
              <dt className="text-muted-foreground">Requested</dt>
              <dd>{formatLagosDateTime(approveItem.requested_at)} ({requestedAgo(approveItem.requested_at)})</dd>
              <dt className="text-muted-foreground">Expires</dt>
              <dd>{formatLagosDateTime(approveItem.expires_at)}</dd>
              <dt className="text-muted-foreground">Device</dt>
              <dd>{deviceName(approveItem.user_agent)}</dd>
              <dt className="text-muted-foreground">Network address</dt>
              <dd className="break-all">{approveItem.ip_address ? String(approveItem.ip_address) : "Not recorded"}</dd>
            </dl>
            {approveItem.user?.phone ? (
              <Button asChild variant="outline" className="h-11 w-full">
                <a href={`tel:${approveItem.user.phone.replace(/[^+\d]/g, "")}`}>
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  Call {approveItem.user.phone}
                </a>
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">No phone number is on this profile. Confirm with the officer in person or through their unit head.</p>
            )}
            <DialogFooter className="mt-4">
              <Button variant="outline" className="h-11" onClick={() => setApproveItem(null)} disabled={approveMutation.isPending}>Cancel</Button>
              <Button
                className="h-11 bg-success text-success-foreground hover:bg-success/90"
                pending={approveMutation.isPending}
                disabled={approveMutation.isPending}
                onClick={() => approveMutation.mutate(approveItem.id)}
              >
                {approveMutation.isPending ? "Approving…" : "Confirmed, approve"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* Reject Confirmation Dialog */}
      <Dialog open={Boolean(rejectDialogItem)} onOpenChange={(open) => !open && setRejectDialogItem(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              Reject this password reset?
            </DialogTitle>
            <DialogDescription>
              <strong className="font-medium text-foreground">{rejectDialogItem?.user?.full_name || rejectDialogItem?.email}</strong> will have to send a new request to change the password.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <label htmlFor="reject-reason" className="text-sm font-medium">
              Reason (optional)
            </label>
            <Input
              id="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. The officer did not ask for this"
            />
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              className="h-11"
              onClick={() => setRejectDialogItem(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (rejectDialogItem) {
                  rejectMutation.mutate({
                    requestId: rejectDialogItem.id,
                    reason: rejectReason.trim() || undefined,
                  })
                }
              }}
              disabled={rejectMutation.isPending}
              className="h-11"
            >
              {rejectMutation.isPending ? "Rejecting…" : "Reject request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
