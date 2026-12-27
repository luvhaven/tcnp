"use client"

import { FormEvent, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, Crown, Plus, Trophy, Vote } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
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

export default function AwardsPanel({ year, userId, canManage }: { year: number; userId: string | null; canManage: boolean }) {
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
    onSuccess: () => { toast.success("Award category added"); setForm({ name: "", description: "" }); refresh() },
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

  if (categories.isPending) return <div className="space-y-3"><Skeleton className="h-32 w-full" /><Skeleton className="h-32 w-full" /></div>
  if (categories.isError && !categories.data) return <RecognitionLoadError query={categories} title="Could not load the awards" />

  const onCreate = (event: FormEvent) => { event.preventDefault(); createCategory.mutate() }

  return (
    <div className="space-y-4">
      {canManage && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><Plus className="h-4 w-4" aria-hidden="true" />Add an award for {year}</CardTitle>
            <CardDescription>Nominate from the Activity tab, open voting, then close it and declare the winner from the votes.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
              <div className="space-y-1.5"><Label htmlFor="award-name">Award</Label><Input id="award-name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Protocol Officer of the Year" /></div>
              <div className="space-y-1.5"><Label htmlFor="award-description">What it recognises</Label><Input id="award-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Most duties carried out to the SOP" /></div>
              <Button type="submit" pending={createCategory.isPending}>Add award</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {(categories.data ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No awards for {year} yet.</p>
      ) : (categories.data ?? []).map((category) => {
        const nominees = (details.data?.nominees ?? []).filter((n) => n.category_id === category.id)
        const myVote = details.data?.myVotes.get(category.id) ?? null
        const tally = details.data?.tallies[category.id] ?? {}
        const hasTally = Object.keys(tally).length > 0
        const ranked = [...nominees].sort((a, b) => (tally[b.user_id] ?? 0) - (tally[a.user_id] ?? 0))
        const front = leaders(nominees, tally)
        const topVotes = front[0] ? tally[front[0].user_id] ?? 0 : 0
        const winner = category.winner_user_id ? details.data?.people.get(category.winner_user_id) : null
        return (
          <Card key={category.id}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base"><Trophy className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{category.name}</CardTitle>
                  {category.description && <CardDescription className="mt-1">{category.description}</CardDescription>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={category.status === "voting" ? "default" : "outline"}>{AWARD_STATUS_LABEL[category.status]}</Badge>
                  {category.status !== "nominating" && details.data && <Badge variant="secondary">{details.data.turnout[category.id] ?? 0} voted</Badge>}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {category.winner_user_id && details.data && (
                <p className="flex items-center gap-2 rounded-lg border border-warning-edge/40 bg-warning-wash p-3 text-sm font-medium">
                  <Crown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />Winner: {winner?.full_name ?? "An officer whose profile is no longer listed"}{winner?.oscar ? ` · ${winner.oscar}` : ""}
                </p>
              )}
              {!details.data ? (
                details.isError ? <RecognitionLoadError query={details} title="Could not load the nominees and votes" /> : <Skeleton className="h-20 w-full" />
              ) : nominees.length === 0 ? (
                <p className="text-sm text-muted-foreground">No nominees yet.</p>
              ) : (
                <ul className="space-y-2" aria-label={`${category.name} nominees`}>
                  {(hasTally ? ranked : nominees).map((nominee) => {
                    const person = details.data?.people.get(nominee.user_id)
                    const isMe = nominee.user_id === userId
                    const chosen = myVote === nominee.user_id
                    return (
                      <li key={nominee.id} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3", chosen && "border-primary bg-primary/5")}>
                        <div className="flex min-w-0 items-center gap-3">
                          {person?.photo_url
                            ? <img src={person.photo_url} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                            : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold" aria-hidden="true">{(person?.full_name ?? "?").slice(0, 1)}</span>}
                          <div className="min-w-0">
                            <p className="truncate font-medium">{person?.full_name ?? "Officer"}{isMe ? " (you)" : ""}</p>
                            <p className="truncate text-caption text-muted-foreground">
                              {[person?.oscar, typeof nominee.evidence?.score === "number" ? `activity score ${nominee.evidence.score}` : null].filter(Boolean).join(" · ")}
                            </p>
                            {nominee.reason && <p className="mt-1 text-caption text-muted-foreground">{nominee.reason}</p>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {hasTally && <Badge variant="outline" className="tabular-nums">{tally[nominee.user_id] ?? 0} vote{(tally[nominee.user_id] ?? 0) === 1 ? "" : "s"}</Badge>}
                          {category.status === "voting" && (
                            isMe
                              ? <span className="text-caption text-muted-foreground">You cannot vote for yourself</span>
                              : chosen
                                ? <span className="flex items-center gap-1 text-sm font-medium text-primary"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Your vote</span>
                                : <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={castVote.isPending} onClick={() => castVote.mutate({ categoryId: category.id, nomineeId: nominee.user_id })}><Vote className="h-4 w-4" aria-hidden="true" />{myVote ? "Change vote" : "Vote"}</Button>
                          )}
                          {canManage && category.status === "nominating" && (
                            <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${person?.full_name ?? "this officer"}`} onClick={async () => {
                              if (await confirm({ title: "Remove this nomination?", message: `Remove ${person?.full_name ?? "this officer"} from ${category.name}?`, confirmText: "Remove", variant: "destructive" })) removeNominee.mutate(nominee.id)
                            }}>Remove</Button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}

              {canManage && (
                <div className="flex flex-wrap gap-2 border-t pt-3">
                  {category.status === "nominating" && details.data && (
                    <Button type="button" size="sm" disabled={nominees.length < 2 || setStatus.isPending} onClick={async () => {
                      if (await confirm({ title: "Open voting?", message: `Nominations for ${category.name} close and every officer can vote once.`, confirmText: "Open voting" })) setStatus.mutate({ category, status: "voting" })
                    }}>{nominees.length < 2 ? "Needs two nominees to open voting" : "Open voting"}</Button>
                  )}
                  {category.status === "voting" && (
                    <Button type="button" size="sm" disabled={setStatus.isPending} onClick={async () => {
                      if (await confirm({ title: "Close voting?", message: `No more votes for ${category.name} can be cast or changed.`, confirmText: "Close voting" })) setStatus.mutate({ category, status: "closed" })
                    }}>Close voting</Button>
                  )}
                  {category.status === "closed" && !category.winner_user_id && hasTally && front.length === 1 && (
                    <Button type="button" size="sm" className="gap-1.5" disabled={setStatus.isPending} onClick={() => { void declare(category, front[0], topVotes, false) }}>
                      <Crown className="h-4 w-4" aria-hidden="true" />Declare the winner from the votes
                    </Button>
                  )}
                  {category.status === "closed" && !category.winner_user_id && hasTally && front.length > 1 && (
                    <div role="group" aria-label={`Settle the tie for ${category.name}`} className="w-full space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
                      <p className="text-sm">{front.length} nominees are tied on {topVotes} vote{topVotes === 1 ? "" : "s"}. Choose the winner.</p>
                      <div className="flex flex-wrap gap-2">
                        {front.map((nominee) => (
                          <Button key={nominee.id} type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal sm:min-h-8" disabled={setStatus.isPending} onClick={() => { void declare(category, nominee, topVotes, true) }}>
                            <Crown className="h-4 w-4" aria-hidden="true" />{details.data?.people.get(nominee.user_id)?.full_name ?? "Officer"}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive" disabled={deleteCategory.isPending} onClick={async () => {
                    if (await confirm({ title: "Delete this award?", message: `${category.name} and all its nominees and votes will be removed. This cannot be undone.`, confirmText: "Delete award", variant: "destructive" })) deleteCategory.mutate(category)
                  }}>Delete award</Button>
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
