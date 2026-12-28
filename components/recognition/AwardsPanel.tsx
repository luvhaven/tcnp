"use client"

import { FormEvent, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { notifyError, UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { cn } from "@/lib/utils"
import { RecognitionLoadError } from "@/components/recognition/RecognitionLoadError"
import { leaders } from "@/components/recognition/recognition-logic"

export type AwardCategory = { id: string; year: number; name: string; description: string | null; status: "nominating" | "voting" | "closed"; winner_user_id: string | null }
type Nominee = { id: string; category_id: string; user_id: string; reason: string | null; evidence: any }
type Person = { id: string; full_name: string | null; oscar: string | null; photo_url: string | null }

export const AWARD_STATUS_LABEL: Record<AwardCategory["status"], string> = { nominating: "Nominations open", voting: "Voting open", closed: "Closed" }

export function useAwardCategories(year: number) {
  const supabase = createClient()
  return useQuery({
    queryKey: ["award-categories", year],
    queryFn: async (): Promise<AwardCategory[]> => {
      const { data, error } = await (supabase as any).from("award_categories").select("id, year, name, description, status, winner_user_id").eq("year", year).order("created_at")
      if (error) throw error
      return data ?? []
    },
  })
}

/** The award a vote is open on comes first, then the ones taking nominations. */
const STATUS_ORDER: Record<AwardCategory["status"], number> = { voting: 0, nominating: 1, closed: 2 }

export default function AwardsPanel({ year, userId, canManage, adding = false, onAddingChange }: {
  year: number
  userId: string | null
  canManage: boolean
  /** The "Add an award" form, opened from the page's hood. */
  adding?: boolean
  onAddingChange?: (open: boolean) => void
}) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const categories = useAwardCategories(year)
  const categoryIds = (categories.data ?? []).map((c) => c.id)

  const details = useQuery({
    queryKey: ["award-details", year, categoryIds.join(","), userId],
    enabled: categoryIds.length > 0 && Boolean(userId),
    queryFn: async () => {
      const [nominees, votes] = await Promise.all([
        (supabase as any).from("award_nominees").select("id, category_id, user_id, reason, evidence").in("category_id", categoryIds),
        (supabase as any).from("award_votes").select("category_id, nominee_user_id").eq("voter_id", userId),
      ])
      if (nominees.error) throw nominees.error
      if (votes.error) throw votes.error
      const ids = [...new Set((nominees.data ?? []).map((n: Nominee) => n.user_id))]
      // Tallies: leadership any time, everyone once closed (the database decides).
      const tallies: Record<string, Record<string, number>> = {}
      const turnout: Record<string, number> = {}
      const [people] = await Promise.all([
        ids.length ? (supabase as any).from("users").select("id, full_name, oscar, photo_url").in("id", ids) : { data: [], error: null },
        ...categoryIds.map(async (id) => {
          const [results, count] = await Promise.all([
            (supabase as any).rpc("award_results", { target_category: id }),
            (supabase as any).rpc("award_turnout", { target_category: id }),
          ])
          // A failed count must not read as "0 votes" on a real ballot.
          if (results.error) throw results.error
          if (count.error) throw count.error
          tallies[id] = Object.fromEntries((results.data ?? []).map((r: any) => [r.nominee_user_id, Number(r.votes)]))
          turnout[id] = Number(count.data ?? 0)
        }),
      ])
      if (people.error) throw people.error
      return {
        nominees: (nominees.data ?? []) as Nominee[],
        myVotes: new Map<string, string>((votes.data ?? []).map((v: any) => [v.category_id, v.nominee_user_id])),
        people: new Map<string, Person>((people.data ?? []).map((p: Person) => [p.id, p])),
        tallies, turnout,
      }
    },
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["award-categories", year] })
    void queryClient.invalidateQueries({ queryKey: ["award-details"] })
  }

  const castVote = useMutation({
    mutationFn: async ({ categoryId, nomineeId }: { categoryId: string; nomineeId: string }) => {
      if (!userId) throw new UserFacingError("Sign in again to vote")
      if (nomineeId === userId) throw new UserFacingError("You cannot vote for yourself")
      const { error } = await (supabase as any).from("award_votes").upsert(
        { category_id: categoryId, voter_id: userId, nominee_user_id: nomineeId, updated_at: new Date().toISOString() },
        { onConflict: "category_id,voter_id" })
      if (error) throw error
    },
    onSuccess: () => { toast.success("Your vote is in. You can change it until voting closes."); refresh() },
    onError: (error) => notifyError(error, "Your vote could not be saved"),
  })

  const [form, setForm] = useState({ name: "", description: "" })
  const createCategory = useMutation({
    mutationFn: async () => {
      const name = form.name.trim()
      if (!name) throw new UserFacingError("Give the award a name")
      const { error } = await (supabase as any).from("award_categories").insert({ year, name, description: form.description.trim() || null })
      if (error) throw error
    },
    onSuccess: () => { toast.success("Award category added"); setForm({ name: "", description: "" }); onAddingChange?.(false); refresh() },
    onError: (error) => notifyError(error, "The category could not be added"),
  })

  const setStatus = useMutation({
    mutationFn: async ({ category, status, winner }: { category: AwardCategory; status: AwardCategory["status"]; winner?: string | null }) => {
      const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
      if (winner !== undefined) patch.winner_user_id = winner
      await mustSave((supabase as any).from("award_categories").update(patch).eq("id", category.id).select("id"))
    },
    onSuccess: () => refresh(),
    onError: (error) => notifyError(error, "The award could not be updated"),
  })

  // Deleting an award removes its nominees and votes with it (a rehearsal, or
  // one added by mistake). The winner is cleared first so nothing points at a
  // nominee being removed.
  const deleteCategory = useMutation({
    mutationFn: async (category: AwardCategory) => {
      if (category.winner_user_id) {
        await mustSave((supabase as any).from("award_categories").update({ winner_user_id: null }).eq("id", category.id).select("id"))
      }
      await mustSave((supabase as any).from("award_categories").delete().eq("id", category.id).select("id"))
    },
    onSuccess: () => { toast.success("Award deleted"); refresh() },
    onError: (error) => notifyError(error, "The award could not be deleted"),
  })

  const removeNominee = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("award_nominees").delete().eq("id", id).select("id"))
    },
    onSuccess: () => { toast.success("Nomination removed"); refresh() },
    onError: (error) => notifyError(error, "The nomination could not be removed"),
  })

  const declare = async (category: AwardCategory, nominee: Nominee, votes: number, tied: boolean) => {
    const name = details.data?.people.get(nominee.user_id)?.full_name ?? "this officer"
    const count = `${votes} vote${votes === 1 ? "" : "s"}`
    const ok = await confirm({
      title: `Declare ${name} the winner?`,
      message: tied
        ? `${category.name} ended in a tie on ${count}. Declaring ${name} settles it, and every officer will see the result.`
        : `${name} wins ${category.name} with ${count}. Every officer will see the result.`,
      confirmText: "Declare winner",
    })
    if (ok) setStatus.mutate({ category, status: "closed", winner: nominee.user_id })
  }

  if (categories.isPending) return <div role="status" className="space-y-3"><span className="sr-only">Loading</span><Skeleton className="h-32 w-full rounded-xl" /><Skeleton className="h-32 w-full rounded-xl" /></div>
  if (categories.isError && !categories.data) return <RecognitionLoadError query={categories} title="Could not load the awards" />

  const onCreate = (event: FormEvent) => { event.preventDefault(); createCategory.mutate() }
  const list = [...(categories.data ?? [])].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])

  return (
    <div className="space-y-6">
      {(categories.isError || (details.isError && details.data)) && (
        <PanelNotice onRetry={() => { void categories.refetch(); if (categoryIds.length > 0) void details.refetch() }} retrying={categories.isFetching || details.isFetching}>
          The awards could not be refreshed and may be out of date.
        </PanelNotice>
      )}

      {list.length === 0 ? (
        <EmptyState title={`No awards for ${year} yet`} description={canManage ? "Add one with Add award, then nominate officers from the Activity tab." : "You can vote here once an award opens."} />
      ) : list.map((category) => {
        const nominees = (details.data?.nominees ?? []).filter((n) => n.category_id === category.id)
        const myVote = details.data?.myVotes.get(category.id) ?? null
        const tally = details.data?.tallies[category.id] ?? {}
        const hasTally = Object.keys(tally).length > 0
        const ranked = [...nominees].sort((a, b) => (tally[b.user_id] ?? 0) - (tally[a.user_id] ?? 0))
        const front = leaders(nominees, tally)
        const topVotes = front[0] ? tally[front[0].user_id] ?? 0 : 0
        const winner = category.winner_user_id ? details.data?.people.get(category.winner_user_id) : null
        const facts = [category.description?.trim().replace(/\.$/, ''), category.status !== "nominating" && details.data ? `${details.data.turnout[category.id] ?? 0} voted` : null].filter(Boolean)
        return (
          <Section
            key={category.id}
            title={category.name}
            actions={<Badge variant={category.status === "voting" ? "default" : category.status === "closed" ? "secondary" : "outline"}>{AWARD_STATUS_LABEL[category.status]}</Badge>}
          >
            {facts.length > 0 && <p className="mb-2.5 max-w-prose px-2 text-caption text-muted-foreground nav:px-0">{facts.join(". ")}</p>}

            <div className="overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]">
              {category.winner_user_id && details.data && (
                <div className="flex items-center gap-3 border-b border-border bg-primary-wash px-3.5 py-3.5 [--sf:var(--primary-wash)]">
                  <Avatar className="h-14 w-14">
                    {winner?.photo_url ? <AvatarImage src={winner.photo_url} /> : <AvatarFallback className="bg-card text-title-sm" aria-hidden="true">{(winner?.full_name ?? "?").slice(0, 1)}</AvatarFallback>}
                  </Avatar>
                  <p className="min-w-0">
                    <span className="block text-caption">Winner</span>
                    <span className="block break-words text-title">{winner?.full_name ?? "An officer whose profile is no longer listed"}</span>
                    {winner?.oscar && <span className="block text-caption">{winner.oscar}</span>}
                  </p>
                </div>
              )}

              {!details.data ? (
                details.isError ? <RecognitionLoadError query={details} title="Could not load the nominees and votes" /> : <div className="p-3.5" role="status"><span className="sr-only">Loading</span><Skeleton className="h-20 w-full" /></div>
              ) : nominees.length === 0 ? (
                <p className="px-3.5 py-5 text-body text-muted-foreground">No nominees yet.</p>
              ) : (
                <Rows className="rounded-none" aria-label={`${category.name} nominees`}>
                  {(hasTally ? ranked : nominees).map((nominee) => {
                    const person = details.data?.people.get(nominee.user_id)
                    const isMe = nominee.user_id === userId
                    const chosen = myVote === nominee.user_id
                    const votes = tally[nominee.user_id] ?? 0
                    const second = [person?.oscar, typeof nominee.evidence?.score === "number" ? `activity score ${nominee.evidence.score}` : null].filter(Boolean).join(", ")
                    return (
                      <PanelRow key={nominee.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5", chosen && "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)]")}>
                        <Avatar>
                          {person?.photo_url ? <AvatarImage src={person.photo_url} /> : <AvatarFallback aria-hidden="true">{(person?.full_name ?? "?").slice(0, 1)}</AvatarFallback>}
                        </Avatar>
                        <div className="min-w-0 flex-[1_1_9rem]">
                          <p className="break-words text-row">{person?.full_name ?? "Officer"}{isMe ? " (you)" : ""}</p>
                          {second && <p className={cn("break-words text-caption", !chosen && "text-muted-foreground")}>{second}</p>}
                          {nominee.reason && <p className={cn("mt-1 break-words text-caption", !chosen && "text-muted-foreground")}>{nominee.reason}</p>}
                          {category.status === "voting" && isMe && <p className="mt-1 text-caption text-muted-foreground">You cannot vote for yourself</p>}
                        </div>
                        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                          {hasTally && <span className="text-caption font-semibold tabular-nums">{votes} vote{votes === 1 ? "" : "s"}</span>}
                          {category.status === "voting" && !isMe && (chosen
                            ? <Badge variant="success">Your vote</Badge>
                            : <Button type="button" variant={myVote ? "outline" : "dark"} aria-label={`${myVote ? "Change vote to" : "Vote for"} ${person?.full_name ?? "this officer"}`} disabled={castVote.isPending} onClick={() => castVote.mutate({ categoryId: category.id, nomineeId: nominee.user_id })}>{myVote ? "Change vote" : "Vote"}</Button>
                          )}
                          {canManage && category.status === "nominating" && (
                            <Button type="button" variant="ghost" aria-label={`Remove ${person?.full_name ?? "this officer"}`} onClick={async () => {
                              if (await confirm({ title: "Remove this nomination?", message: `Remove ${person?.full_name ?? "this officer"} from ${category.name}?`, confirmText: "Remove", variant: "destructive" })) removeNominee.mutate(nominee.id)
                            }}>Remove</Button>
                          )}
                        </div>
                      </PanelRow>
                    )
                  })}
                </Rows>
              )}

              {canManage && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border px-3.5 py-3">
                  {category.status === "nominating" && details.data && (nominees.length < 2
                    ? <p className="min-w-0 flex-1 text-caption text-muted-foreground">Needs two nominees to open voting</p>
                    : <Button type="button" variant="dark" disabled={setStatus.isPending} onClick={async () => {
                        if (await confirm({ title: "Open voting?", message: `Nominations for ${category.name} close and every officer can vote once.`, confirmText: "Open voting" })) setStatus.mutate({ category, status: "voting" })
                      }}>Open voting</Button>
                  )}
                  {category.status === "voting" && (
                    <Button type="button" variant="outline" disabled={setStatus.isPending} onClick={async () => {
                      if (await confirm({ title: "Close voting?", message: `No more votes for ${category.name} can be cast or changed.`, confirmText: "Close voting" })) setStatus.mutate({ category, status: "closed" })
                    }}>Close voting</Button>
                  )}
                  {category.status === "closed" && !category.winner_user_id && hasTally && front.length === 1 && (
                    <Button type="button" variant="dark" disabled={setStatus.isPending} onClick={() => { void declare(category, front[0], topVotes, false) }}>Declare the winner</Button>
                  )}
                  {category.status === "closed" && !category.winner_user_id && hasTally && front.length > 1 && (
                    <div role="group" aria-label={`Settle the tie for ${category.name}`} className="w-full space-y-2.5 rounded-lg bg-warning-wash p-3.5">
                      <p className="text-body">{front.length} nominees are tied on {topVotes} vote{topVotes === 1 ? "" : "s"}. Choose the winner.</p>
                      <div className="flex flex-wrap gap-2">
                        {front.map((nominee) => (
                          <Button key={nominee.id} type="button" variant="outline" className="h-auto min-h-11 whitespace-normal py-2" disabled={setStatus.isPending} onClick={() => { void declare(category, nominee, topVotes, true) }}>
                            {details.data?.people.get(nominee.user_id)?.full_name ?? "Officer"}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  <Button type="button" variant="ghost" className="ml-auto text-destructive-text" disabled={deleteCategory.isPending} onClick={async () => {
                    if (await confirm({ title: "Delete this award?", message: `${category.name} and all its nominees and votes will be removed. This cannot be undone.`, confirmText: "Delete award", variant: "destructive" })) deleteCategory.mutate(category)
                  }}>Delete award</Button>
                </div>
              )}
            </div>
          </Section>
        )
      })}

      <Dialog open={adding && canManage} onOpenChange={(open) => { if (createCategory.isPending) return; if (!open) setForm({ name: "", description: "" }); onAddingChange?.(open) }} dirty={Boolean(form.name.trim() || form.description.trim())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add an award for {year}</DialogTitle>
            <DialogDescription>Nominate from the Activity tab, open voting, then close it and declare the winner from the votes.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onCreate} className="mt-4 space-y-4">
            <Field id="award-name" label="Award" required>
              {(control) => <Input {...control} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Protocol Officer of the Year" />}
            </Field>
            <Field id="award-description" label="What it recognises">
              {(control) => <Input {...control} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Most duties carried out to the SOP" />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createCategory.isPending}>Add award</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
