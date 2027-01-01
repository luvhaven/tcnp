"use client"

import { useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ChevronDown, Phone } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { normalizeOscarLabel, SIGNUP_DECLINED_WINDOW_DAYS } from "@/lib/utils"
import { formatLagosDate } from "@/lib/lagos-date"
import { ListSkeleton } from "@/components/journeys/ListSkeleton"
import { OfficerFace, teamLabel } from "@/components/officers/OfficerRows"
import { PageHood } from "@/components/route/PageHood"
import { Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { DeclineSignupDialog, sendSignupDecision as sendDecision } from "@/components/officers/DeclineSignupDialog"
import ProgramAdditionApprovals from "@/components/programs/ProgramAdditionApprovals"

type PendingSignup = {
  id: string
  full_name: string | null
  email: string
  phone: string | null
  oscar: string | null
  team: string | null
  photo_url: string | null
  created_at: string
}

type DeclinedSignup = {
  id: string
  full_name: string | null
  email: string
  oscar: string | null
  reason: string | null
  declined_at: string
  declined_by_name: string | null
}

type ApprovalsResponse = {
  pending: PendingSignup[]
  scope: "all" | "unit" | "none"
  canReopen?: boolean
  declined?: DeclinedSignup[] | null
  declinedFailed?: boolean
}

const QUERY_KEY = ["signup-approvals"]

export default function ApprovalsClient() {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [declining, setDeclining] = useState<PendingSignup | null>(null)

  // `null` means the viewer may not manage signups (403) — e.g. the Head of
  // Command without admin access, who reaches this page for programme
  // additions only. The signups section is then hidden rather than shown as a failure.
  const { data, isLoading, isError, refetch, isRefetching } = useQuery<ApprovalsResponse | null>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const res = await fetch("/api/officers/signup-approvals")
      if (res.status === 403) return null
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(body.error || "Couldn't load pending signups")
      return body
    },
    // Approving on the Officers page changes this list without touching this
    // query, so never show a cached pending list when the page opens.
    staleTime: 0,
    refetchOnMount: "always",
  })
  const signupsHidden = data === null
  const showPending = !signupsHidden && data?.scope !== "none"
  const canReopen = data?.canReopen === true

  // Optimistic: the card leaves the list at once and comes back if the server refuses.
  const removePending = async (id: string) => {
    await queryClient.cancelQueries({ queryKey: QUERY_KEY })
    const previous = queryClient.getQueryData<ApprovalsResponse | null>(QUERY_KEY)
    queryClient.setQueryData<ApprovalsResponse | null>(QUERY_KEY, prev =>
      prev ? { ...prev, pending: prev.pending.filter(p => p.id !== id) } : prev)
    return { previous }
  }
  const restore = (context: { previous?: ApprovalsResponse | null } | undefined) => {
    if (context && context.previous !== undefined) queryClient.setQueryData(QUERY_KEY, context.previous)
  }
  const settle = () => {
    queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    queryClient.invalidateQueries({ queryKey: ["officers"] })
  }

  const approve = useMutation({
    mutationFn: (applicant: PendingSignup) => sendDecision(applicant.id, "approve"),
    onMutate: applicant => removePending(applicant.id),
    onSuccess: (_, applicant) => toast.success(`${applicant.full_name || applicant.email} can now sign in`),
    onError: (err, _, context) => {
      restore(context)
      notifyError(err, "Couldn't approve this signup")
    },
    onSettled: settle,
  })

  const decline = useMutation({
    mutationFn: ({ applicant, reason }: { applicant: PendingSignup; reason: string }) =>
      sendDecision(applicant.id, "decline", reason),
    onMutate: ({ applicant }) => removePending(applicant.id),
    onSuccess: (_, { applicant }) => toast.success(`${applicant.full_name || applicant.email}'s signup was declined`),
    // The card comes back; the message is shown inside the dialog.
    onError: (_err, _, context) => restore(context),
    onSettled: settle,
  })

  const reopen = useMutation({
    mutationFn: (person: DeclinedSignup) => sendDecision(person.id, "reopen"),
    onMutate: async person => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY })
      const previous = queryClient.getQueryData<ApprovalsResponse | null>(QUERY_KEY)
      queryClient.setQueryData<ApprovalsResponse | null>(QUERY_KEY, prev =>
        prev ? { ...prev, declined: (prev.declined ?? []).filter(p => p.id !== person.id) } : prev)
      return { previous }
    },
    onSuccess: (_, person) => toast.success(`${person.full_name || person.email} is back in the pending list`),
    onError: (err, _, context) => {
      restore(context)
      notifyError(err, "Couldn't reopen this signup")
    },
    onSettled: settle,
  })

  const busy = approve.isPending || decline.isPending
  const askReopen = async (person: DeclinedSignup) => {
    const ok = await confirm({
      title: "Reopen this signup?",
      message: `${person.full_name || person.email} goes back to the pending list, where their unit head or an admin can approve or decline it again. They still cannot sign in until it is approved.`,
      confirmText: "Reopen",
    })
    if (ok) reopen.mutate(person)
  }

  const pending = data?.pending ?? []
  const declined = data?.declined ?? []

  return (
    <>
      <PageHood
        title="Approvals"
        badge={data ? (data.scope === "all" ? "All units" : data.scope === "unit" ? "Your unit" : undefined) : undefined}
        description={showPending && data ? (pending.length === 0 ? "No sign-ups waiting" : `${pending.length} ${pending.length === 1 ? "sign-up" : "sign-ups"} waiting for access`) : undefined}
      />

      <ProgramAdditionApprovals
        emptyFallback={!showPending
          ? <EmptyState className="rounded-xl bg-card" road="finished" title="Nothing waiting for you" description={signupsHidden ? "Programme additions that need your decision will appear here." : "Unit heads and admins decide new signups. You can reopen a declined one below."} />
          : null}
      />

      {showPending && (
        <Section title="Sign-ups" count={data ? pending.length : null}>
          <p className="mb-2 max-w-prose px-2 text-body text-muted-foreground nav:px-0">
            {data?.scope === "unit"
              ? "People who signed up into your unit. Approving lets them sign in; declining keeps them out and records your reason."
              : "Unit heads can decide for their own unit; you can decide for everyone."}
          </p>
          {isError && data && (
            <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
              <span className="min-w-0 flex-[1_1_14rem]"><b className="font-bold">The list could not be refreshed.</b> This is the last one we loaded.</span>
              <Button variant="outline" onClick={() => refetch()} pending={isRefetching}>Try again</Button>
            </div>
          )}
          {isLoading ? (
            <ListSkeleton label="Loading signups" rows={3} />
          ) : isError && !data ? (
            <ErrorState className="rounded-xl bg-card" title="Sign-ups did not load" onRetry={() => refetch()} retrying={isRefetching} />
          ) : pending.length === 0 ? (
            <EmptyState className="rounded-xl bg-card" road="finished" title="No pending signups" description={data?.scope === "unit" ? "New signups for your unit will appear here." : "New signups will appear here."} />
          ) : (
            <Rows aria-label="Pending signups">
              {pending.map(applicant => {
                const name = applicant.full_name || applicant.email
                return (
                  <li key={applicant.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border px-3.5 py-3 first:border-t-0 nav:px-4">
                    <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
                      <OfficerFace officer={applicant} />
                      <div className="min-w-0">
                        <p className="break-words text-row">{name}</p>
                        <p className="break-words text-caption">
                          {[normalizeOscarLabel(applicant.oscar), teamLabel(applicant.team), `signed up ${formatLagosDate(applicant.created_at)}`].filter(Boolean).join(", ")}
                        </p>
                        <p className="flex flex-wrap gap-x-4 text-caption text-muted-foreground">
                          {applicant.phone && <a href={`tel:${applicant.phone.replace(/[^+\d]/g, "")}`} aria-label={`Call ${name} on ${applicant.phone}`} className="inline-flex min-h-11 items-center gap-1.5 tabular-nums text-foreground underline underline-offset-4"><Phone className="h-4 w-4 shrink-0" aria-hidden="true" />{applicant.phone}</a>}
                          <a href={`mailto:${applicant.email}`} aria-label={`Email ${name}`} className="inline-flex min-h-11 min-w-0 items-center break-all underline-offset-4 hover:underline">{applicant.email}</a>
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
                      <Button variant="outline" disabled={busy} onClick={() => setDeclining(applicant)} aria-label={`Decline ${name}`}>Decline</Button>
                      <Button variant="dark" disabled={busy} onClick={() => approve.mutate(applicant)} aria-label={`Approve ${name}`}>Approve</Button>
                    </div>
                  </li>
                )
              })}
            </Rows>
          )}
        </Section>
      )}

      {!signupsHidden && canReopen && (
        <section aria-labelledby="declined-heading">
          <details open={!showPending || undefined} className="group rounded-xl bg-card text-card-foreground">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3.5 py-3 nav:px-4 [&::-webkit-details-marker]:hidden">
              <span id="declined-heading" className="text-title-sm font-extrabold">
                Declined (last {SIGNUP_DECLINED_WINDOW_DAYS} days){data?.declined ? ` · ${declined.length}` : ""}
              </span>
              <ChevronDown className="h-5 w-5 shrink-0 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="px-3.5 pb-2 nav:px-4">
              <p className="pb-3 text-body text-muted-foreground">
                Declined accounts are kept for the record and cannot sign in. Reopen one to send it back to the pending list.
              </p>
              {isLoading ? (
                <Skeleton className="mb-2 h-16 rounded-lg" />
              ) : data?.declinedFailed ? (
                <ErrorState title="We couldn't load declined signups" onRetry={() => refetch()} retrying={isRefetching} />
              ) : declined.length === 0 ? (
                <p className="pb-2 text-body text-muted-foreground">No signups were declined in the last {SIGNUP_DECLINED_WINDOW_DAYS} days.</p>
              ) : (
                <ul role="list" aria-label="Declined signups">
                  {declined.map(person => {
                    const name = person.full_name || person.email
                    const reopening = reopen.isPending && reopen.variables?.id === person.id
                    return (
                      <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border py-3">
                        <div className="min-w-0 flex-[1_1_16rem]">
                          <p className="break-words text-row">{name}</p>
                          <p className="break-words text-caption text-muted-foreground">{person.oscar && `${normalizeOscarLabel(person.oscar)}, `}<span className="break-all">{person.email}</span></p>
                          {person.reason && <p className="mt-1 break-words text-body"><span className="text-muted-foreground">Reason: </span>{person.reason}</p>}
                          <p className="mt-1 text-caption text-muted-foreground">
                            Declined {formatLagosDate(person.declined_at)}{person.declined_by_name ? ` by ${person.declined_by_name}` : ""}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          className="w-full shrink-0 sm:w-auto"
                          pending={reopening}
                          disabled={reopen.isPending}
                          onClick={() => askReopen(person)}
                          aria-label={`Reopen ${name}'s signup`}
                        >
                          Reopen
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </details>
        </section>
      )}

      <DeclineSignupDialog
        applicant={declining}
        pending={decline.isPending}
        onClose={() => setDeclining(null)}
        onDecline={async reason => { if (declining) await decline.mutateAsync({ applicant: declining, reason }) }}
      />
    </>
  )
}
